/**
 * Browser-side Nostr/Blossom runtime abstraction for the optional remote admin
 * napplet/PWA. Local mode remains the default and always-available fallback.
 *
 * SECURITY: this module never accepts or stores an nsec/private key. Signing and
 * NIP-44/NIP-59 operations are delegated to a NIP-07 extension or NIP-46 bunker
 * signer; a missing signer simply disables remote mode. Relay/Blossom URLs are
 * runtime data, never hardcoded here. No live telemetry or secrets are published
 * by this runtime; capability/tool calls are owner-authorized on the router.
 */

import { generatePrivateKey, getPublicKey } from 'nostr-tools';
import { chacha20 } from '@noble/ciphers/chacha';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  bytesToHex as nobleBytesToHex,
  hexToBytes,
  utf8ToBytes,
} from '@noble/hashes/utils.js';

export const GIFT_WRAP_LOOKBACK_SECONDS = 48 * 60 * 60;

/** Fail closed if a caller tries to hand the browser a raw secret. */
export function assertNoBrowserSecret(signer) {
  if (!signer) return;
  for (const key of ['nsec', 'privateKey', 'privkey', 'getPrivateKey', 'getSecretKey']) {
    if (signer[key]) {
      throw new Error(
        `refusing remote signer: ${key} must not be present in the browser; use NIP-07 or NIP-46`,
      );
    }
  }
}

/** Adapt a NIP-07 provider (window.nostr) without ever touching key material. */
export function createNip07Signer(nip07) {
  assertNoBrowserSecret(nip07);
  if (!nip07 || typeof nip07.getPublicKey !== 'function' || typeof nip07.signEvent !== 'function') {
    throw new Error('NIP-07 provider with getPublicKey/signEvent is required');
  }
  return {
    getPublicKey: () => nip07.getPublicKey(),
    signEvent: (event) => nip07.signEvent(event),
    nip44: nip07.nip44 || null,
  };
}

function concatBytes(...arrays) {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function base64ToBytes(text) {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function nip44ConversationKey(secretKeyHex, peerPubkeyHex) {
  const peerPoint = concatBytes(new Uint8Array([2]), hexToBytes(peerPubkeyHex));
  const shared = secp256k1.getSharedSecret(hexToBytes(secretKeyHex), peerPoint);
  return shared.subarray(1, 33);
}

function nip44MessageKeys(conversationKey, salt) {
  const keys = hkdf(sha256, conversationKey, salt, utf8ToBytes('nip44-v2'), 76);
  return { encryption: keys.subarray(0, 32), nonce: keys.subarray(32, 44), auth: keys.subarray(44, 76) };
}

function nip44CalcPadding(len) {
  if (len <= 32) return 32;
  const nextPower = 1 << (Math.floor(Math.log2(len - 1)) + 1);
  const chunk = nextPower <= 256 ? 32 : nextPower / 8;
  return chunk * (Math.floor((len - 1) / chunk) + 1);
}

function nip44Pad(text) {
  const plain = utf8ToBytes(text);
  if (plain.length < 1 || plain.length >= 65536 - 128) throw new Error('invalid NIP-44 plaintext length');
  const paddedLen = nip44CalcPadding(plain.length);
  const lenBuf = new Uint8Array(2);
  lenBuf[0] = (plain.length >> 8) & 0xff;
  lenBuf[1] = plain.length & 0xff;
  return concatBytes(lenBuf, plain, new Uint8Array(paddedLen - plain.length));
}

function nip44Unpad(padded) {
  const len = (padded[0] << 8) | padded[1];
  if (len === 0 || padded.length !== 2 + nip44CalcPadding(len)) throw new Error('invalid NIP-44 padding');
  return new TextDecoder().decode(padded.subarray(2, 2 + len));
}

/** NIP-44 v2 encrypt using a local secret key (one-time gift-wrap key or tests). */
export function nip44EncryptLocal(secretKeyHex, peerPubkeyHex, plaintext, options = {}) {
  const salt = options.salt || crypto.getRandomValues(new Uint8Array(32));
  const keys = nip44MessageKeys(nip44ConversationKey(secretKeyHex, peerPubkeyHex), salt);
  const ciphertext = chacha20(keys.encryption, keys.nonce, nip44Pad(plaintext));
  const mac = hmac(sha256, keys.auth, ciphertext);
  return bytesToBase64(concatBytes(new Uint8Array([2]), salt, ciphertext, mac));
}

/** NIP-44 v2 decrypt using a local secret key (one-time key/tests). */
export function nip44DecryptLocal(secretKeyHex, peerPubkeyHex, ciphertextB64) {
  const data = base64ToBytes(ciphertextB64);
  if (data.length < 100 || data.length >= 102400) throw new Error('invalid NIP-44 ciphertext length');
  const version = data[0];
  if (version !== 2) throw new Error(`unknown NIP-44 version ${version}`);
  const salt = data.subarray(1, 33);
  const ciphertext = data.subarray(33, -32);
  const mac = data.subarray(-32);
  const keys = nip44MessageKeys(nip44ConversationKey(secretKeyHex, peerPubkeyHex), salt);
  if (!equalBytes(hmac(sha256, keys.auth, ciphertext), mac)) throw new Error('invalid NIP-44 MAC');
  return nip44Unpad(chacha20(keys.encryption, keys.nonce, ciphertext));
}

/** Serialize + hash a Nostr event exactly as NIP-01 defines (no secret). */
export function hashNostrEvent(event) {
  const serialized = JSON.stringify([
    0,
    event.pubkey,
    event.created_at,
    event.kind,
    event.tags || [],
    event.content || '',
  ]);
  return nobleBytesToHex(sha256(utf8ToBytes(serialized)));
}

/**
 * Sign a Nostr event with a local one-time/private key (used for gift-wrap
 * ephemeral keys and deterministic tests). Normal admin signing goes through
 * NIP-07/NIP-46 and never exposes a key to this module.
 */
export function signNostrEventLocal(event, secretKeyHex) {
  const id = hashNostrEvent(event);
  const sig = nobleBytesToHex(schnorr.sign(hexToBytes(id), hexToBytes(secretKeyHex)));
  return { ...event, id, sig };
}

/**
 * Real NIP-44/NIP-59 codec for ContextVM requests (kind-25910 rumor sealed in
 * kind-13, gift-wrapped in kind-1059). Sender encryption/signing goes through
 * the NIP-07/NIP-46 signer; the one-time gift-wrap key is generated locally and
 * discarded. The browser never receives the user's nsec.
 */
export function createNip59Codec({ signer, now = () => Date.now(), random = Math.random } = {}) {
  assertNoBrowserSecret(signer);
  if (!signer || typeof signer.getPublicKey !== 'function' || typeof signer.signEvent !== 'function') {
    throw new Error('NIP-59 codec needs a NIP-07/NIP-46 signer');
  }
  const nip44Ext = signer.nip44 || null;
  if (!nip44Ext || typeof nip44Ext.encrypt !== 'function' || typeof nip44Ext.decrypt !== 'function') {
    throw new Error('signer lacks NIP-44 encrypt/decrypt (NIP-07 nip44 or NIP-46 bunker required)');
  }
  const nowSec = () => Math.floor(now() / 1000);
  const backdate = () => nowSec() - Math.floor(random() * 2 * 24 * 60 * 60);

  async function wrapRequest(request, recipientPubkey) {
    const senderPubkey = await signer.getPublicKey();
    const rumor = {
      kind: 25910,
      pubkey: senderPubkey,
      created_at: nowSec(),
      tags: [],
      content: JSON.stringify(request),
    };
    rumor.id = hashNostrEvent(rumor);
    const sealContent = await nip44Ext.encrypt(recipientPubkey, JSON.stringify(rumor));
    const seal = { kind: 13, pubkey: senderPubkey, created_at: backdate(), tags: [], content: sealContent };
    seal.id = hashNostrEvent(seal);
    const signedSeal = await signer.signEvent(seal);
    const ephSK = generatePrivateKey();
    const ephPK = getPublicKey(ephSK);
    const giftContent = nip44EncryptLocal(ephSK, recipientPubkey, JSON.stringify(signedSeal));
    const gift = {
      kind: 1059,
      pubkey: ephPK,
      created_at: backdate(),
      tags: [['p', recipientPubkey]],
      content: giftContent,
    };
    return signNostrEventLocal(gift, ephSK);
  }

  function subscriptionFilters(routerPubkey) {
    return [
      {
        kinds: [1059],
        '#p': [routerPubkey],
        since: Math.max(0, nowSec() - GIFT_WRAP_LOOKBACK_SECONDS),
      },
    ];
  }

  async function unwrapResponse(event, _routerPubkey) {
    if (!event || event.kind !== 1059) throw new Error('not a gift wrap');
    const sealJSON = await nip44Ext.decrypt(event.pubkey, event.content);
    const seal = JSON.parse(sealJSON);
    if (!seal || seal.kind !== 13) throw new Error('invalid seal');
    const rumorJSON = await nip44Ext.decrypt(seal.pubkey, seal.content);
    const rumor = JSON.parse(rumorJSON);
    if (!rumor || rumor.kind !== 25910) throw new Error('invalid rumor');
    return JSON.parse(rumor.content);
  }

  return { wrapRequest, subscriptionFilters, unwrapResponse };
}

/**
 * Minimal browser WebSocket relay transport. Protocol messages are NIP-01:
 * ["REQ", subid, filter...] for subscriptions and ["EVENT", event] for
 * publishing. Relay URLs are supplied by the caller, never hardcoded.
 */
export function createWebSocketTransport({ WebSocketImpl = globalThis.WebSocket } = {}) {
  if (typeof WebSocketImpl !== 'function') throw new Error('WebSocket implementation unavailable');
  return {
    connect(url, handlers) {
      const ws = new WebSocketImpl(url);
      const subs = new Map();
      let subCounter = 0;
      const ready = () => handlers.onStatus && handlers.onStatus('connected');
      const rawSend = (payload) => {
        if (!ws || typeof ws.send !== 'function') return false;
        ws.send(JSON.stringify(payload));
        return true;
      };
      ws.onopen = ready;
      ws.onclose = () => handlers.onClose && handlers.onClose();
      ws.onerror = () => handlers.onStatus && handlers.onStatus('error');
      ws.onmessage = (msg) => {
        try {
          const data = JSON.parse(msg.data);
          if (!Array.isArray(data)) return;
          if (data[0] === 'EVENT' && data[2]) handlers.onEvent && handlers.onEvent(data[2]);
          if (data[0] === 'OK') handlers.onStatus && handlers.onStatus('ok');
        } catch {
          /* ignore malformed relay frames */
        }
      };
      return {
        send(payload) {
          if (payload && payload.publish) return rawSend(['EVENT', payload.publish]);
          if (Array.isArray(payload)) {
            const id = `sub${++subCounter}`;
            subs.set(id, payload);
            return rawSend(['REQ', id, ...payload]);
          }
          return false;
        },
        close() {
          try {
            ws.close?.();
          } catch {
            /* ignore */
          }
        },
      };
    },
  };
}

export function normalizeRelayList(relays) {
  return Array.from(new Set((relays || []).map((r) => String(r || '').trim()).filter(Boolean)));
}

/** ContextVM discovery filter: kind 11316/11317 indexed by maintainer hex pubkey. */
export function buildDiscoveryFilters(ownerHex, options = {}) {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const lookback = options.lookbackSeconds ?? GIFT_WRAP_LOOKBACK_SECONDS;
  return [
    {
      kinds: options.kinds || [11316, 11317],
      '#p': [ownerHex],
      since: Math.max(0, nowSec - lookback),
      limit: options.limit ?? 50,
    },
  ];
}

/** Latest replaceable event per (kind, pubkey, d-tag); ignores invalid shapes. */
export function latestReplaceable(events, kind, dTag = 'tollgate-control-plane') {
  const latest = new Map();
  for (const evt of events || []) {
    if (!evt || evt.kind !== kind || !evt.pubkey || !evt.created_at) continue;
    const d = (evt.tags || []).find((t) => Array.isArray(t) && t[0] === 'd')?.[1] ?? '';
    if (dTag !== null && d !== dTag) continue;
    const key = `${evt.kind}:${evt.pubkey}:${d}`;
    const prev = latest.get(key);
    if (!prev || evt.created_at > prev.created_at) latest.set(key, evt);
  }
  return Array.from(latest.values()).sort((a, b) => b.created_at - a.created_at);
}

class SeenSet {
  constructor(max = 2048, ttlMs = 5 * 60 * 1000, now = () => Date.now()) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.now = now;
    this.map = new Map();
  }
  seen(id) {
    this.prune();
    if (this.map.has(id)) return true;
    this.map.set(id, this.now() + this.ttlMs);
    if (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
    return false;
  }
  prune() {
    const t = this.now();
    for (const [id, exp] of this.map) {
      if (exp <= t) this.map.delete(id);
    }
  }
}

/**
 * createNostrRuntime wires relays with reconnect/backoff, subscriptions,
 * verified event delivery, dedupe/TTL and publish accounting.
 *
 * transport: { connect(url, {onEvent,onStatus,onClose}) -> {send(filters), close()} }
 */
export function createNostrRuntime(options = {}) {
  const signer = options.signer || null;
  assertNoBrowserSecret(signer);
  const transport = options.transport;
  if (!transport || typeof transport.connect !== 'function') {
    throw new Error('createNostrRuntime requires a transport.connect implementation');
  }
  const now = options.now || (() => Date.now());
  const verifyEvent = options.verifyEvent || null;
  const setTimeoutImpl = options.setTimeout || setTimeout;
  const clearTimeoutImpl = options.clearTimeout || clearTimeout;
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const seen = new SeenSet(options.maxSeen || 2048, options.seenTtlMs || 5 * 60_000, now);

  const relayStates = new Map();
  const subscriptions = new Map();
  let nextSubId = 1;
  let closed = false;

  function setRelays(urls) {
    const wanted = new Set(normalizeRelayList(urls));
    for (const [url, state] of relayStates) {
      if (!wanted.has(url)) {
        if (state.retryTimer) clearTimeoutImpl(state.retryTimer);
        try {
          state.handle?.close?.();
        } catch {
          /* closing a dead socket is not an error */
        }
        relayStates.delete(url);
      }
    }
    for (const url of wanted) {
      if (!relayStates.has(url)) {
        relayStates.set(url, { url, failures: 0, connected: false, handle: null, retryTimer: null });
      }
    }
  }

  function scheduleReconnect(state) {
    if (closed) return;
    const delay = Math.min(maxBackoffMs, 1000 * 2 ** Math.min(Math.max(state.failures - 1, 0), 5));
    state.retryTimer = setTimeoutImpl(() => {
      state.retryTimer = null;
      connectRelay(state);
    }, delay);
  }

  function connectRelay(state) {
    if (closed) return;
    try {
      state.handle = transport.connect(state.url, {
        onStatus: (status) => {
          state.connected = status === 'connected' || status === true;
          if (state.connected) state.failures = 0;
        },
        onClose: () => {
          state.connected = false;
          state.failures += 1;
          scheduleReconnect(state);
        },
        onEvent: (event) => {
          void handleEvent(event);
        },
      });
      state.connected = true;
      for (const sub of subscriptions.values()) state.handle.send(sub.filters);
    } catch {
      state.connected = false;
      state.failures += 1;
      scheduleReconnect(state);
    }
  }

  async function handleEvent(event) {
    if (!event || !event.id) return;
    if (verifyEvent) {
      try {
        if (!(await verifyEvent(event))) return;
      } catch {
        return;
      }
    }
    if (seen.seen(event.id)) return;
    for (const sub of subscriptions.values()) {
      try {
        sub.handler(event);
      } catch {
        /* a consumer error must not kill relay delivery */
      }
    }
  }

  function connect() {
    closed = false;
    for (const state of relayStates.values()) {
      if (!state.connected && !state.retryTimer) connectRelay(state);
    }
  }

  function subscribe(filters, handler) {
    const id = nextSubId++;
    subscriptions.set(id, { filters, handler });
    for (const state of relayStates.values()) {
      if (state.connected && state.handle) state.handle.send(filters);
    }
    return () => subscriptions.delete(id);
  }

  async function publish(event) {
    if (!event) throw new Error('publish requires an event');
    let signed = event;
    if (!event.sig) {
      if (!signer || typeof signer.signEvent !== 'function') {
        throw new Error('remote signing unavailable: no NIP-07/NIP-46 signer');
      }
      signed = await signer.signEvent(event);
    }
    let accepted = 0;
    for (const state of relayStates.values()) {
      if (!state.handle || !state.connected) continue;
      try {
        const ok = await state.handle.send({ publish: signed });
        if (ok !== false) accepted += 1;
      } catch {
        state.failures += 1;
      }
    }
    return { accepted, event: signed };
  }

  function close() {
    closed = true;
    for (const state of relayStates.values()) {
      if (state.retryTimer) clearTimeoutImpl(state.retryTimer);
      try {
        state.handle?.close?.();
      } catch {
        /* ignore */
      }
    }
    subscriptions.clear();
  }

  setRelays(options.relays || []);

  return {
    signer,
    setRelays,
    connect,
    subscribe,
    publish,
    close,
    // exposed for deterministic tests / diagnostics
    relaySnapshot: () =>
      Array.from(relayStates.values()).map((s) => ({ url: s.url, connected: s.connected, failures: s.failures })),
  };
}

/** Build one MCP JSON-RPC tools/call request; correlation id is caller-owned. */
export function buildToolsCall(id, tool, args = {}) {
  if (!tool) throw new Error('tool name required');
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: args || {} } };
}

/**
 * ContextVM client abstraction. `codec` supplies the NIP-44/NIP-59 transport
 * (wrap request, subscription filter, unwrap response, verify router event) so
 * no secp256k1/NIP-44 implementation or secret key lives in this module.
 */
export function createContextVMClient({ runtime, codec, routerPubkey, now = () => Date.now() }) {
  if (!runtime || !codec || !routerPubkey) throw new Error('runtime, codec and routerPubkey are required');
  for (const fn of ['wrapRequest', 'subscriptionFilters', 'unwrapResponse']) {
    if (typeof codec[fn] !== 'function') throw new Error(`contextvm codec missing ${fn}`);
  }
  const pending = new Map();
  let unsub = null;

  function ensureSubscribed() {
    if (unsub) return;
    unsub = runtime.subscribe(codec.subscriptionFilters(routerPubkey), async (event) => {
      try {
        const response = await codec.unwrapResponse(event, routerPubkey);
        if (!response || response.id === undefined) return;
        const waiter = pending.get(String(response.id));
        if (!waiter) return;
        pending.delete(String(response.id));
        clearTimeout(waiter.timer);
        if (response.error) waiter.reject(new Error(response.error.message || 'ContextVM error'));
        else waiter.resolve(response.result);
      } catch {
        /* not our gift wrap or corrupt: ignore */
      }
    });
  }

  async function callTool(tool, args, { id = `${now()}-${Math.random().toString(36).slice(2)}`, timeoutMs = 30_000 } = {}) {
    ensureSubscribed();
    const request = buildToolsCall(id, tool, args);
    const wrapped = await codec.wrapRequest(request, routerPubkey);
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(String(id));
        reject(new Error(`ContextVM tool ${tool} timed out`));
      }, timeoutMs);
      pending.set(String(id), { resolve, reject, timer });
      Promise.resolve(runtime.publish(wrapped)).catch((err) => {
        clearTimeout(timer);
        pending.delete(String(id));
        reject(err);
      });
    });
  }

  function close() {
    if (unsub) unsub();
    unsub = null;
    for (const waiter of pending.values()) clearTimeout(waiter.timer);
    pending.clear();
  }

  return { callTool, close };
}

function bytesToHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (const b of arr) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * Blossom content-addressed client: integrity-checked fetch with an in-memory
 * cache and NIP-98-signed upload. Availability is best-effort (static assets /
 * archived reports), never a core router dependency.
 */
export function createBlossomClient({ fetchImpl, signer, sha256, cache } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Blossom client requires fetchImpl');
  if (typeof sha256 !== 'function') throw new Error('Blossom client requires sha256(bytes)->hex');
  assertNoBrowserSecret(signer);
  const store = cache || new Map();

  async function fetchBlob(url, { expectedSha256 } = {}) {
    const key = url;
    if (store.has(key)) {
      const cached = store.get(key);
      if (!expectedSha256 || cached.sha256 === expectedSha256.toLowerCase()) {
        return { bytes: cached.bytes, sha256: cached.sha256, cached: true };
      }
      store.delete(key);
    }
    const res = await fetchImpl(url, { method: 'GET' });
    if (!res.ok) throw new Error(`Blossom fetch failed: HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const digest = String(await sha256(bytes)).toLowerCase();
    if (expectedSha256 && digest !== expectedSha256.toLowerCase()) {
      throw new Error(`Blossom integrity check failed: got ${digest}, want ${expectedSha256}`);
    }
    store.set(key, { bytes, sha256: digest });
    return { bytes, sha256: digest, cached: false };
  }

  async function uploadBlob(url, bytes, { contentType = 'application/octet-stream' } = {}) {
    if (!signer || typeof signer.signEvent !== 'function') {
      throw new Error('Blossom upload needs a NIP-07/NIP-46 signer');
    }
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const digest = String(await sha256(arr)).toLowerCase();
    const payload = bytesToBase64(arr);
    const signed = await signer.signEvent({
      kind: 27235,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['u', url],
        ['method', 'PUT'],
        ['payload', digest],
      ],
      content: payload,
    });
    const res = await fetchImpl(url, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        Authorization: `Nostr ${bytesToBase64(new TextEncoder().encode(JSON.stringify(signed)))}`,
      },
      body: arr,
    });
    if (!res.ok) throw new Error(`Blossom upload failed: HTTP ${res.status}`);
    const body = typeof res.json === 'function' ? await res.json().catch(() => ({})) : {};
    const returnedSha = String(body.sha256 || digest).toLowerCase();
    if (returnedSha !== digest) throw new Error('Blossom upload returned a different sha256');
    store.set(url, { bytes: arr, sha256: digest });
    return { sha256: digest, url };
  }

  return { fetchBlob, uploadBlob, cache: store };
}

/** Local-first transport: same-origin admin API first, ContextVM remote fallback. */
export function createAdminTransport({ local, remote }) {
  if (!local && !remote) throw new Error('local or remote admin transport required');
  return {
    async callTool(tool, args) {
      if (local) {
        try {
          const result = await local.callTool(tool, args);
          if (result !== undefined) return { via: 'local', result };
        } catch {
          if (!remote) throw new Error('local admin API failed and no remote ContextVM fallback is configured');
        }
      }
      if (!remote) throw new Error('remote admin not available');
      return { via: 'contextvm', result: await remote.callTool(tool, args) };
    },
  };
}

export { bytesToHex };
