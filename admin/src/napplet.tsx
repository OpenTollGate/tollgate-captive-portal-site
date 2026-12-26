import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { ubusCall } from './lib/ubus';
import {
  buildDiscoveryFilters,
  createAdminTransport,
  createContextVMClient,
  createNip07Signer,
  createNip59Codec,
  createNostrRuntime,
  createWebSocketTransport,
  latestReplaceable,
} from './lib/nostr-runtime.js';

const STORE_KEY = 'tollgate.napplet.settings';

type Settings = { relays: string; ownerHex: string; routerPubkey: string };

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    return { relays: raw.relays || '', ownerHex: raw.ownerHex || '', routerPubkey: raw.routerPubkey || '' };
  } catch {
    return { relays: '', ownerHex: '', routerPubkey: '' };
  }
}

function localToolCall(tool: string, args: Record<string, unknown>) {
  // Only existing safe rpcd methods are mapped; unknown tools fail closed and
  // the local-first transport then tries the explicitly configured remote path.
  const localMap: Record<string, string> = {
    config_schema: 'config_schema',
    config_get: 'config_get',
    status: 'status',
  };
  const method = localMap[tool];
  if (!method) return Promise.reject(new Error(`no local rpcd mapping for ${tool}`));
  return ubusCall('tollgate', method, args);
}

function RemoteNapplet() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [log, setLog] = useState<string[]>([]);
  const [discovered, setDiscovered] = useState<any[]>([]);
  const [tool, setTool] = useState('config_schema');
  const [argsText, setArgsText] = useState('{}');
  const [result, setResult] = useState('');
  const [runtime, setRuntime] = useState<any>(null);
  const append = (line: string) => setLog((prev) => [...prev.slice(-20), line]);

  useEffect(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  }, [settings]);

  const remote = useMemo(() => {
    if (!runtime || !settings.routerPubkey) return null;
    try {
      // NIP-07 nip44/NIP-46 bunker provides encrypt/decrypt/sign; the
      // one-time gift-wrap key is generated locally and discarded. A host may
      // still override with globalThis.tollgateContextVMCodec if needed.
      const codec =
        (globalThis as any).tollgateContextVMCodec ||
        createNip59Codec({ signer: runtime.signer });
      return createContextVMClient({ runtime, codec, routerPubkey: settings.routerPubkey });
    } catch (err: any) {
      append(`remote codec unavailable: ${err?.message || String(err)}`);
      return null;
    }
  }, [runtime, settings.routerPubkey]);

  const transport = useMemo(
    () => createAdminTransport({ local: { callTool: localToolCall }, remote: remote || undefined }),
    [remote],
  );

  async function connect() {
    try {
      const relays = settings.relays.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
      const signer = createNip07Signer((globalThis as any).nostr);
      const rt = createNostrRuntime({ signer, transport: createWebSocketTransport(), relays });
      rt.connect();
      setRuntime(rt);
      append(`connecting ${relays.length} relay(s) via NIP-07 signer`);
      if (settings.ownerHex) {
        rt.subscribe(buildDiscoveryFilters(settings.ownerHex, { nowSec: Math.floor(Date.now() / 1000) }), (evt: any) => {
          if (evt?.kind === 11316 || evt?.kind === 11317) {
            setDiscovered((prev) => {
              const next = [...prev.filter((e) => e.id !== evt.id), evt];
              return latestReplaceable(next, evt.kind).slice(0, 20);
            });
          }
        });
      }
    } catch (err: any) {
      append(`remote unavailable: ${err?.message || String(err)} (local-first mode still works)`);
    }
  }

  async function runTool() {
    try {
      const args = JSON.parse(argsText || '{}');
      const out = await transport.callTool(tool, args);
      setResult(JSON.stringify(out, null, 2));
      append(`called ${tool} via ${(out as any).via}`);
    } catch (err: any) {
      setResult(`error: ${err?.message || String(err)}`);
      append(`call failed: ${err?.message || String(err)}`);
    }
  }

  return (
    <div style={{ maxWidth: 860, margin: '2rem auto', padding: '1rem', fontFamily: 'system-ui' }}>
      <h1>TollGate remote admin napplet</h1>
      <p>
        Local-first schema-driven admin. Remote mode uses NIP-07/NIP-46 and the configured relays; no nsec is
        stored in this page. A NIP-44/NIP-59 ContextVM codec must be provided by the host to send remote calls.
      </p>
      <label>Relays (comma/newline)<br />
        <textarea rows={3} style={{ width: '100%' }} value={settings.relays}
          onInput={(e) => setSettings({ ...settings, relays: (e.target as HTMLTextAreaElement).value })} />
      </label>
      <label>Owner hex pubkey<br />
        <input style={{ width: '100%' }} value={settings.ownerHex}
          onInput={(e) => setSettings({ ...settings, ownerHex: (e.target as HTMLInputElement).value })} />
      </label>
      <label>Router pubkey<br />
        <input style={{ width: '100%' }} value={settings.routerPubkey}
          onInput={(e) => setSettings({ ...settings, routerPubkey: (e.target as HTMLInputElement).value })} />
      </label>
      <div style={{ margin: '1rem 0' }}>
        <button type="button" onClick={connect}>Connect / discover</button>
      </div>
      <p>Discovered routers: {discovered.length}</p>
      <label>Tool<br />
        <select value={tool} onChange={(e) => setTool((e.target as HTMLSelectElement).value)}>
          <option value="config_schema">config_schema</option>
          <option value="config_get">config_get</option>
          <option value="status">status</option>
          <option value="transport_status">transport_status</option>
          <option value="stealth_suggestions">stealth_suggestions</option>
        </select>
      </label>
      <label>Arguments JSON<br />
        <textarea rows={2} style={{ width: '100%' }} value={argsText}
          onInput={(e) => setArgsText((e.target as HTMLTextAreaElement).value)} />
      </label>
      <div style={{ margin: '1rem 0' }}>
        <button type="button" onClick={runTool}>Call tool</button>
      </div>
      <pre style={{ whiteSpace: 'pre-wrap', background: '#14161d', color: '#e6e6e6', padding: '1rem' }}>{result}</pre>
      <pre style={{ whiteSpace: 'pre-wrap' }}>{log.join('\n')}</pre>
    </div>
  );
}

render(<RemoteNapplet />, document.getElementById('napplet')!);
