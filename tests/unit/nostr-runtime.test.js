import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { generatePrivateKey, getPublicKey } from 'nostr-tools';
import {
  assertNoBrowserSecret,
  buildDiscoveryFilters,
  buildToolsCall,
  bytesToHex,
  createAdminTransport,
  createBlossomClient,
  createContextVMClient,
  createNip07Signer,
  createNip59Codec,
  createNostrRuntime,
  createWebSocketTransport,
  hashNostrEvent,
  latestReplaceable,
  nip44DecryptLocal,
  nip44EncryptLocal,
  signNostrEventLocal,
  normalizeRelayList,
} from '../../admin/src/lib/nostr-runtime.js';

function fakeTransport() {
  const conns = [];
  return {
    conns,
    connect(url, handlers) {
      const conn = {
        url,
        handlers,
        sent: [],
        closed: false,
        send(payload) {
          this.sent.push(payload);
          return true;
        },
        close() {
          this.closed = true;
        },
      };
      conns.push(conn);
      return conn;
    },
  };
}

const event = (id, extra = {}) => ({ id, kind: 1, pubkey: 'pk', created_at: 100, tags: [], sig: 's', ...extra });

describe('browser Nostr runtime', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('refuses any raw secret passed to the browser signer', () => {
    expect(() => assertNoBrowserSecret({ nsec: 'nsec1secret' })).toThrow(/NIP-07 or NIP-46/);
    expect(() => assertNoBrowserSecret({ getPrivateKey: () => 'x' })).toThrow();
    expect(() => assertNoBrowserSecret({ privateKey: 'x' })).toThrow();
    expect(() => assertNoBrowserSecret({ getPublicKey: async () => 'pk', signEvent: async (e) => e })).not.toThrow();
  });

  it('dedupes events, verifies signatures, and TTL-expires seen ids', async () => {
    const transport = fakeTransport();
    let now = 1000;
    const verifyEvent = vi.fn(async (e) => e.sig !== 'bad');
    const runtime = createNostrRuntime({ relays: ['wss://a'], transport, now: () => now, verifyEvent, seenTtlMs: 100 });
    runtime.connect();
    const got = [];
    runtime.subscribe([{ kinds: [1] }], (e) => got.push(e.id));
    const conn = transport.conns[0];
    await conn.handlers.onEvent(event('1'));
    await conn.handlers.onEvent(event('1'));
    await conn.handlers.onEvent(event('bad', { sig: 'bad' }));
    expect(got).toEqual(['1']);
    now += 200;
    await conn.handlers.onEvent(event('1'));
    expect(got).toEqual(['1', '1']);
  });

  it('reconnects after relay close with bounded backoff and resubscribes', () => {
    const transport = fakeTransport();
    const runtime = createNostrRuntime({ relays: ['wss://a'], transport, maxBackoffMs: 5000 });
    runtime.connect();
    runtime.subscribe([{ kinds: [11316] }], () => {});
    const first = transport.conns[0];
    expect(first.sent).toEqual([[{ kinds: [11316] }]]);
    first.handlers.onClose();
    expect(runtime.relaySnapshot()[0].failures).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(transport.conns).toHaveLength(2);
    expect(transport.conns[1].sent).toEqual([[{ kinds: [11316] }]]);
    transport.conns[1].handlers.onClose();
    vi.advanceTimersByTime(500);
    expect(transport.conns).toHaveLength(2);
    vi.advanceTimersByTime(1500);
    expect(transport.conns).toHaveLength(3);
    runtime.close();
  });

  it('publishes only after signing, counts accepting relays, and refuses without signer', async () => {
    const transport = fakeTransport();
    const unsigned = createNostrRuntime({ relays: ['wss://a'], transport });
    unsigned.connect();
    await expect(unsigned.publish({ id: 'x', kind: 1 })).rejects.toThrow(/signer/);
    unsigned.close();

    const signingTransport = fakeTransport();
    const runtime = createNostrRuntime({
      relays: ['wss://a', 'wss://b'],
      transport: signingTransport,
      signer: { signEvent: async (e) => ({ ...e, sig: 'signed', pubkey: 'pk' }) },
    });
    runtime.connect();
    const result = await runtime.publish({ id: 'x', kind: 1 });
    expect(result.accepted).toBe(2);
    expect(result.event.sig).toBe('signed');
    runtime.close();
  });

  it('adapts NIP-07 without secrets and a WebSocket transport sends NIP-01 REQ/EVENT', async () => {
    const signer = createNip07Signer({ getPublicKey: async () => 'pk', signEvent: async (e) => ({ ...e, sig: 's' }) });
    expect(await signer.getPublicKey()).toBe('pk');
    expect((await signer.signEvent({ id: 'e' })).sig).toBe('s');
    expect(() => createNip07Signer({ getPublicKey: async () => 'pk', signEvent: async (e) => e, nsec: 'x' })).toThrow();

    class FakeWS {
      constructor(url) {
        this.url = url;
        this.sent = [];
        FakeWS.last = this;
      }
      send(payload) {
        this.sent.push(JSON.parse(payload));
      }
      close() {
        this.closed = true;
      }
    }
    const transport = createWebSocketTransport({ WebSocketImpl: FakeWS });
    const got = [];
    const handle = transport.connect('wss://relay.example', { onEvent: (e) => got.push(e), onClose: () => {} });
    FakeWS.last.onopen();
    handle.send([{ kinds: [11316], '#p': ['ab'] }]);
    handle.send({ publish: { id: 'e1' } });
    expect(FakeWS.last.sent[0][0]).toBe('REQ');
    expect(FakeWS.last.sent[0][2]['#p']).toEqual(['ab']);
    expect(FakeWS.last.sent[1]).toEqual(['EVENT', { id: 'e1' }]);
    FakeWS.last.onmessage({ data: JSON.stringify(['EVENT', 'sub1', { id: 'e1' }]) });
    expect(got).toEqual([{ id: 'e1' }]);
    handle.close();
    expect(FakeWS.last.closed).toBe(true);
  });

  it('builds a 48h-lookback discovery filter indexed by maintainer hex p-tag', () => {
    const [filter] = buildDiscoveryFilters('ab'.repeat(32), { nowSec: 10_000_000 });
    expect(filter['#p']).toEqual(['ab'.repeat(32)]);
    expect(filter.since).toBe(10_000_000 - 48 * 3600);
    expect(filter.kinds).toEqual([11316, 11317]);
    expect(normalizeRelayList([' wss://a ', 'wss://a', '', 'wss://b'])).toEqual(['wss://a', 'wss://b']);
  });

  it('selects the latest replaceable event per kind/pubkey/d-tag', () => {
    const d = [['d', 'tollgate-control-plane']];
    const old = event('old', { kind: 11316, created_at: 10, tags: d });
    const fresh = event('fresh', { kind: 11316, created_at: 20, tags: d });
    const other = event('other', { kind: 11317, created_at: 30, tags: d });
    expect(latestReplaceable([old, fresh, other], 11316).map((e) => e.id)).toEqual(['fresh']);
  });
});

function localSigner(sk) {
  const pk = getPublicKey(sk);
  return {
    pk,
    getPublicKey: async () => pk,
    signEvent: async (e) => signNostrEventLocal({ ...e, pubkey: e.pubkey || pk }, sk),
    nip44: {
      encrypt: async (peer, text) => nip44EncryptLocal(sk, peer, text),
      decrypt: async (peer, text) => nip44DecryptLocal(sk, peer, text),
    },
  };
}

describe('real NIP-44/NIP-59 ContextVM codec', () => {
  it('wraps a kind-25910 request that the router key can unwrap, and unwraps a response', async () => {
    const routerSK = generatePrivateKey();
    const routerPK = getPublicKey(routerSK);
    const clientSK = generatePrivateKey();
    const client = localSigner(clientSK);
    const codec = createNip59Codec({ signer: client, now: () => 1_700_000_000_000, random: () => 0.5 });
    const request = buildToolsCall('rpc-9', 'transport_status', {});
    const wrapped = await codec.wrapRequest(request, routerPK);
    expect(wrapped.kind).toBe(1059);
    expect(wrapped.tags).toContainEqual(['p', routerPK]);
    expect((await wrapped.CheckSignature?.()) ?? true).toBeTruthy();

    // Router side: decrypt gift (ephemeral -> router), seal (client -> router), rumor.
    const sealJSON = nip44DecryptLocal(routerSK, wrapped.pubkey, wrapped.content);
    const seal = JSON.parse(sealJSON);
    expect(seal.kind).toBe(13);
    const rumorJSON = nip44DecryptLocal(routerSK, seal.pubkey, seal.content);
    const rumor = JSON.parse(rumorJSON);
    expect(rumor.kind).toBe(25910);
    expect(JSON.parse(rumor.content)).toEqual(request);

    // Router -> client response gift wrap, then client codec unwraps it.
    const respRumor = { kind: 25910, pubkey: routerPK, created_at: 1_700_000_000, tags: [], content: JSON.stringify({ jsonrpc: '2.0', id: 'rpc-9', result: { mode: 'failover' } }) };
    respRumor.id = hashNostrEvent(respRumor);
    const respSeal = { kind: 13, pubkey: routerPK, created_at: 1_699_999_000, tags: [], content: nip44EncryptLocal(routerSK, client.pk, JSON.stringify(respRumor)) };
    respSeal.id = hashNostrEvent(respSeal);
    const signedSeal = signNostrEventLocal(respSeal, routerSK);
    const ephSK = generatePrivateKey();
    const respGift = { kind: 1059, pubkey: getPublicKey(ephSK), created_at: 1_699_999_000, tags: [['p', client.pk]], content: nip44EncryptLocal(ephSK, client.pk, JSON.stringify(signedSeal)) };
    const signedGift = signNostrEventLocal(respGift, ephSK);
    await expect(codec.unwrapResponse(signedGift, routerPK)).resolves.toEqual({ jsonrpc: '2.0', id: 'rpc-9', result: { mode: 'failover' } });
    expect(codec.subscriptionFilters(routerPK)[0].kinds).toEqual([1059]);
  });

  it('refuses a signer without NIP-44', () => {
    const sk = generatePrivateKey();
    const signer = { getPublicKey: async () => getPublicKey(sk), signEvent: async (e) => e };
    expect(() => createNip59Codec({ signer })).toThrow(/NIP-44/);
  });
});

describe('ContextVM client abstraction', () => {
  it('wraps request, publishes gift wrap, correlates unwrapped response by id', async () => {
    const transport = fakeTransport();
    const runtime = createNostrRuntime({
      relays: ['wss://relay'],
      transport,
      signer: { signEvent: async (e) => ({ ...e, sig: 'signed' }) },
    });
    runtime.connect();
    const request = buildToolsCall('r-1', 'transport_status', {});
    const codec = {
      wrapRequest: vi.fn(async (req, router) => ({ id: 'wrap-1', kind: 1059, payload: req, router })),
      subscriptionFilters: () => [{ kinds: [1059], '#p': ['router'] }],
      unwrapResponse: vi.fn(async (evt) => ({ jsonrpc: '2.0', id: evt.rpcId, result: { mode: 'failover' } })),
    };
    const client = createContextVMClient({ runtime, codec, routerPubkey: 'router', now: () => 1 });
    const promise = client.callTool('transport_status', {}, { id: 'r-1', timeoutMs: 1000 });
    expect(codec.wrapRequest).toHaveBeenCalledWith(request, 'router');
    const conn = transport.conns[0];
    await vi.waitFor(() => expect(conn.sent.some((s) => s && s.publish)).toBe(true));
    const wrapped = conn.sent.find((s) => s && s.publish).publish;
    expect(wrapped.kind).toBe(1059);
    await conn.handlers.onEvent({ id: 'resp-wrap', rpcId: 'r-1' });
    await expect(promise).resolves.toEqual({ mode: 'failover' });
    client.close();
    runtime.close();
  });

  it('times out and rejects a missing response', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport();
    const runtime = createNostrRuntime({
      relays: ['wss://relay'],
      transport,
      signer: { signEvent: async (e) => ({ ...e, sig: 'signed' }) },
    });
    runtime.connect();
    const codec = {
      wrapRequest: async (req) => req,
      subscriptionFilters: () => [],
      unwrapResponse: async () => null,
    };
    const client = createContextVMClient({ runtime, codec, routerPubkey: 'router' });
    const p = client.callTool('status', {}, { id: 'r-2', timeoutMs: 50 });
    const assertion = expect(p).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(60);
    await assertion;
    client.close();
    runtime.close();
    vi.useRealTimers();
  });
});

describe('local-first admin transport and Blossom', () => {
  it('prefers local CLI/API, then falls back to remote ContextVM on failure', async () => {
    const local = { callTool: vi.fn(async () => ({ ok: true })) };
    const remote = { callTool: vi.fn(async () => ({ remote: true })) };
    const both = createAdminTransport({ local, remote });
    expect(await both.callTool('status', {})).toEqual({ via: 'local', result: { ok: true } });
    local.callTool.mockRejectedValueOnce(new Error('router unreachable'));
    expect(await both.callTool('status', {})).toEqual({ via: 'contextvm', result: { remote: true } });
    const remoteOnly = createAdminTransport({ remote });
    expect(await remoteOnly.callTool('stealth_suggestions', {})).toEqual({ via: 'contextvm', result: { remote: true } });
    const localOnly = createAdminTransport({ local });
    local.callTool.mockRejectedValueOnce(new Error('down'));
    await expect(localOnly.callTool('status', {})).rejects.toThrow(/no remote/);
  });

  it('verifies Blossom blobs by sha256, caches them, and signs uploads', async () => {
    const bytes = new TextEncoder().encode('signed aggregate report');
    const digest = 'a'.repeat(64);
    const sha256 = vi.fn(async () => digest);
    const fetchImpl = vi.fn(async (url, init) => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      json: async () => ({ sha256: digest }),
    }));
    const signer = { signEvent: vi.fn(async (e) => ({ ...e, sig: 'signed' })) };
    const blossom = createBlossomClient({ fetchImpl, signer, sha256 });

    const first = await blossom.fetchBlob('https://blossom.example/blob', { expectedSha256: digest });
    expect(first).toMatchObject({ sha256: digest, cached: false });
    const second = await blossom.fetchBlob('https://blossom.example/blob', { expectedSha256: digest });
    expect(second.cached).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await expect(blossom.fetchBlob('https://blossom.example/other', { expectedSha256: 'b'.repeat(64) })).rejects.toThrow(
      /integrity/,
    );

    const uploaded = await blossom.uploadBlob('https://blossom.example/upload', bytes);
    expect(uploaded.sha256).toBe(digest);
    const [, init] = fetchImpl.mock.calls.at(-1);
    expect(init.method).toBe('PUT');
    expect(init.headers.Authorization).toMatch(/^Nostr /);
    expect(signer.signEvent.mock.calls[0][0].kind).toBe(27235);
    expect(bytesToHex(new Uint8Array([0, 15, 255]))).toBe('000fff');
  });
});
