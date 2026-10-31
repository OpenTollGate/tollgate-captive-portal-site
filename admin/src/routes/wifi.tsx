import { useState, useEffect, useCallback } from 'preact/hooks';
import { ubusCall } from '../lib/ubus';
import InternetConnection from '../components/internet-connection';
import { navigate } from '../lib/router';
import { isPrivateRadioIface } from '../lib/private-radio';
import { refusalInApplied } from '../lib/module-reply';

interface WifiIface {
  ifname: string;
  ssid: string;
  encryption: string;
  hidden: boolean;
  mode: string;
  network: string[];
  config?: WifiIface;
  section?: string;
}

interface WifiRadio {
  up: boolean;
  config: {
    channel: number;
    hwmode: string;
    htmode: string;
    country?: string;
    band?: string;
  };
  interfaces: WifiIface[];
}

interface ScannedNetwork {
  ssid: string;
  signal: number;
  encryption: string;
  bssid: string;
  radio: string;
  channel: string;
  band?: string;
  // Peering scan entries (other TollGate gateways) also arrive in
  // upstream_scan. They are owned by the Peering page, not this venue join
  // list, so this page filters them out below.
  is_tollgate?: boolean;
}

interface ConfiguredUpstream {
  ssid: string;
  status: string;
  radio: string;
  encryption: string;
}

function signalQuality(dbm: number): { label: string; color: string } {
  // Every branch is a token: the "Good" and "Fair" stops were fixed #4da6ff /
  // #e88a3a, which do not exist in the palette and did not move with it — on
  // the light palette #e88a3a on white is 2.4:1.
  if (dbm >= -50) return { label: 'Excellent', color: 'var(--success)' };
  if (dbm >= -60) return { label: 'Good', color: 'var(--accent)' };
  if (dbm >= -70) return { label: 'Fair', color: 'var(--warning)' };
  return { label: 'Weak', color: 'var(--error)' };
}

function networkBand(network: ScannedNetwork, radio?: WifiRadio): string {
  const band = ['2g', '5g', '6g'].includes(network.band || '') ? network.band : radio?.config?.band;
  if (band === '2g') return '2.4 GHz';
  if (band === '5g') return '5 GHz';
  if (band === '6g') return '6 GHz';
  const hwmode = radio?.config?.hwmode;
  if (hwmode === '11g' || hwmode === '11b') return '2.4 GHz';
  if (hwmode === '11a') return '5 GHz';
  return 'Band not reported';
}

function shortEncryption(enc: string): string {
  if (!enc || enc === 'none') return 'Open';
  if (enc.includes('WPA3')) return 'WPA3';
  if (enc.includes('WPA2') && enc.includes('WPA3')) return 'WPA2/3';
  if (enc.includes('WPA2')) return 'WPA2';
  if (enc.includes('WPA')) return 'WPA';
  return enc.length > 10 ? enc.substring(0, 10) : enc;
}

// The private-radio save writes the passphrase before the SSID; this is what
// the operator is told when the passphrase LANDED but the SSID write did not
// (a refusal, a `success: false`, or a transport-level throw) — both radios
// then carry the previous SSID with the NEW passphrase, and that state must
// be named, not swallowed into a bare failure.
function partialKeyAppliedMessage(reason: string): string {
  return `The passphrase was applied to both private radios, but the SSID change was not — ${reason}. Both radios currently use the previous SSID with the NEW passphrase; retry the SSID on its own.`;
}

export default function Wifi() {
  const [radios, setRadios] = useState<Record<string, WifiRadio>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editSsid, setEditSsid] = useState<string | null>(null);
  const [editPassword, setEditPassword] = useState('');
  const [editName, setEditName] = useState('');
  // Which interface a save message belongs to. The message has to OUTLIVE the
  // edit form: on success the form closes in the same render that sets the
  // message, so a message rendered inside the form was never seen at all — a
  // successful save reported nothing, while a failed one (which leaves the form
  // open) reported in red. That read as "nothing happened" for the private
  // radios, whose save now goes through the module.
  const [saveMsgSection, setSaveMsgSection] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  // Venue Wi-Fi join state. The Peering page owns TollGate peer selection;
  // both pages read upstream_scan independently.
  const [scanResults, setScanResults] = useState<ScannedNetwork[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');

  const [upstreams, setUpstreams] = useState<ConfiguredUpstream[]>([]);

  const [connectTarget, setConnectTarget] = useState<ScannedNetwork | null>(null);
  const [connectPass, setConnectPass] = useState('');
  const [connecting, setConnecting] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const [upstreamMsg, setUpstreamMsg] = useState('');
  const [joinedSsid, setJoinedSsid] = useState('');
  const [connectionRevision, setConnectionRevision] = useState(0);

  function getOwnSSIDs(): Set<string> {
    const ssids = new Set<string>();
    Object.values(radios).forEach((r) => {
      r.interfaces?.forEach((i) => {
        const cfg = i.config || i;
        if (cfg.ssid && cfg.mode !== 'sta' && cfg.mode !== 'Managed') ssids.add(cfg.ssid);
      });
    });
    return ssids;
  }

  const fetchStatus = useCallback(async () => {
    try {
      let data = null;
      try {
        data = await ubusCall('network.wireless', 'status');
      } catch {
        const uciData = await ubusCall('uci', 'get', { config: 'wireless' });
        if (uciData?.values) {
          const radios: Record<string, any> = {};
          const ifaces = [];
          for (const [name, section] of Object.entries(uciData.values)) {
            const s = section as any;
            if (s['.type'] === 'wifi-device') {
              radios[name] = {
                up: s.disabled !== '1',
                config: {
                  channel: parseInt(s.channel) || 0,
                  hwmode: s.hwmode || '',
                  htmode: s.htmode || '',
                  country: s.country,
                  band: s.band,
                },
                interfaces: [],
              };
            } else if (s['.type'] === 'wifi-iface') {
              ifaces.push({
                section: name,
                radio: s.device || '',
                ifname: s.ifname || name,
                ssid: s.ssid || '',
                encryption: s.encryption || 'none',
                hidden: s.hidden === '1',
                mode: s.mode || 'ap',
                network: (s.network || '').split(' '),
              });
            }
          }
          for (const iface of ifaces) {
            if (radios[iface.radio]) {
              radios[iface.radio].interfaces.push(iface);
            }
          }
          data = radios;
        }
      }
      setRadios(data || {});
      setError('');
    } catch (err: any) {
      setError(err.message || 'Failed to load WiFi status');
    } finally {
      setLoading(false);
    }
  }, []);

  async function fetchUpstreams() {
    try {
      const data = await ubusCall('tollgate', 'upstream_list');
      setUpstreams(data?.data || []);
    } catch {
      setUpstreams([]);
    }
  }

  async function doScan() {
    setScanning(true);
    setScanError('');
    try {
      const data = await ubusCall('tollgate', 'upstream_scan');
      if (data?.success) {
        const filtered = (data.data || [])
          .filter(
            (n: ScannedNetwork) =>
              n.ssid !== '(hidden)'
          )
          .sort((a: ScannedNetwork, b: ScannedNetwork) => b.signal - a.signal);
        setScanResults(filtered);
      } else {
        setScanError(data?.error || 'Scan failed');
      }
    } catch (err: any) {
      setScanError(err.message || 'Scan failed');
    } finally {
      setScanning(false);
    }
  }

  async function doConnect() {
    if (!connectTarget) return;
    setConnecting(true);
    setUpstreamMsg('');
    setJoinedSsid('');
    try {
      const params: Record<string, string> = { ssid: connectTarget.ssid };
      if (connectPass) params.passphrase = connectPass;
      const data = await ubusCall('tollgate', 'upstream_connect', params);
      if (data?.success) {
        setJoinedSsid(connectTarget.ssid);
        setConnectTarget(null);
        setConnectPass('');
        setUpstreamMsg('connected');
        fetchUpstreams();
      } else {
        setUpstreamMsg(data?.error || 'Connection failed');
      }
    } catch (err: any) {
      setUpstreamMsg(err.message || 'Connection failed');
    } finally {
      setConnectionRevision((value) => value + 1);
      setConnecting(false);
    }
  }

  async function doRemove() {
    if (!removeTarget) return;
    setRemoving(true);
    setUpstreamMsg('');
    try {
      const data = await ubusCall('tollgate', 'upstream_remove', {
        ssid: removeTarget,
      });
      if (data?.success) {
        setRemoveTarget(null);
        setUpstreamMsg('removed');
        fetchUpstreams();
        setTimeout(() => setUpstreamMsg(''), 3000);
      } else {
        setUpstreamMsg(data?.error || 'Remove failed');
      }
    } catch (err: any) {
      setUpstreamMsg(err.message || 'Remove failed');
    } finally {
      setRemoving(false);
    }
  }

  useEffect(() => {
    fetchStatus();
    fetchUpstreams();
    doScan();
  }, [fetchStatus]);

  function startEdit(ifname: string, ssid: string) {
    setEditSsid(ifname);
    setEditName(ssid);
    setEditPassword('');
    setSaveMsg('');
    setSaveMsgSection(null);
  }

  // The structural half of the private-radio contract (mode, network) lives
  // on the iface object, not on the section name — see lib/private-radio.ts.
  function findIfaceBySection(section: string): WifiIface | undefined {
    for (const radio of Object.values(radios)) {
      const hit = radio.interfaces?.find(
        (i) => (i.section || i.ifname) === section,
      );
      if (hit) return hit;
    }
    return undefined;
  }

  async function saveEdit() {
    if (!editSsid) return;
    // The message is bound to this interface now, while its name is still known.
    setSaveMsgSection(editSsid);
    setSaving(true);
    setSaveMsg('');
    // Set once the passphrase write has landed: a later failure on the SSID
    // write — whatever its shape — leaves a partial state the catch must
    // name too, not only the refusal paths that check it inline.
    let privateKeyApplied = false;
    try {
      // The private (management) radios are owned by the module's config: their
      // SSID and passphrase are `private_ssid`/`private_key` in config.json, and
      // the service writes BOTH radios from it. Editing one section by raw UCI
      // here would be reverted at the next service start, and would leave the
      // 2.4 GHz and 5 GHz SSIDs different — so the edit goes through
      // `config_set` instead, which is the one writer. Which sections count as
      // private is the module's contract, pinned in lib/private-radio.ts.
      if (isPrivateRadioIface(editSsid, findIfaceBySection(editSsid))) {
        // The passphrase goes FIRST. A value the module will refuse (WPA2-PSK
        // bounds) is then refused before anything on the router has changed,
        // so the operator retries from an untouched state instead of from a
        // half-applied save.
        if (editPassword) {
          const keyRes = await ubusCall('tollgate', 'config_set', {
            key: 'private_key',
            value: editPassword,
          });
          const keyFailure = keyRes.success
            ? refusalInApplied(keyRes)
            : `Failed: ${keyRes.error || 'the module could not apply this change'}`;
          if (keyFailure) {
            setSaveMsg(keyFailure);
            return;
          }
          privateKeyApplied = true;
        }
        const res = await ubusCall('tollgate', 'config_set', {
          key: 'private_ssid',
          value: editName,
        });
        const ssidFailure = res.success
          ? refusalInApplied(res)
          : `Failed: ${res.error || 'the module could not apply this change'}`;
        if (ssidFailure) {
          setSaveMsg(editPassword ? partialKeyAppliedMessage(ssidFailure) : ssidFailure);
          return;
        }
        setSaveMsg('saved to both private radios — the service applies it now');
        setEditSsid(null);
        setTimeout(() => fetchStatus(), 2000);
        return;
      }

      await ubusCall('uci', 'set', {
        config: 'wireless',
        section: editSsid,
        values: { ssid: editName },
      });
      if (editPassword) {
        await ubusCall('uci', 'set', {
          config: 'wireless',
          section: editSsid,
          values: { key: editPassword },
        });
      }
      await ubusCall('uci', 'commit', { config: 'wireless' });
      try {
        await ubusCall('network.wireless', 'reload');
      } catch {
        try {
          await ubusCall('file', 'exec', { command: 'wifi', params: ['reload'] });
        } catch {}
      }

      setSaveMsg('saved');
      setEditSsid(null);
      setTimeout(() => fetchStatus(), 2000);
    } catch (err: any) {
      setSaveMsg(
        privateKeyApplied
          ? partialKeyAppliedMessage(err.message || 'the module could not be reached')
          : err.message || 'Failed to save',
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="loading-page">
        <div className="loading-spinner loading-spinner-lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="loading-page flex-col gap-sm">
        <p className="error-text">{error}</p>
        <button className="btn btn-secondary btn-sm" onClick={fetchStatus}>
          Retry
        </button>
      </div>
    );
  }

  const radioEntries = Object.entries(radios);
  // Radio status and scanning arrive independently. Filter using the current
  // AP status at render time, not the empty state captured by the initial scan.
  const ownSSIDs = getOwnSSIDs();
  // upstream_scan also returns other TollGate gateways (is_tollgate). Those
  // belong to the Peering page; this list offers venue networks to join, so a
  // TollGate SSID must not be offered here as a plain venue network.
  const visibleNetworks = scanResults.filter((net) => !ownSSIDs.has(net.ssid) && !net.is_tollgate);

  return (
    <div className="flex flex-col gap-md">
      <div
        className="flex items-center justify-between animate-in"
        style={{ marginBottom: '-0.3rem' }}
      >
        <h2
          style={{
            fontSize: 'var(--font-size-large)',
            fontWeight: 700,
          }}
        >
          WiFi
        </h2>
        <button className="btn btn-secondary btn-sm" onClick={fetchStatus}>
          Refresh
        </button>
      </div>

      <InternetConnection refreshKey={connectionRevision} connecting={connecting} />
      <p className="text-dim">Choose the venue’s Wi-Fi below and enter its password. Your guest Wi-Fi keeps its own name. Switching networks may briefly interrupt Wi-Fi; keep a management cable connected when possible.</p>

      {/* ── Available Networks (scan results) ─────────────────── */}

      <div className="card animate-in-delay-4">
        <div className="card-header">
          <div className="card-title">Available Networks</div>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => { fetchUpstreams(); doScan(); }}
            disabled={scanning}
          >
            {scanning ? 'Scanning...' : 'Rescan'}
          </button>

        </div>
        <div className="card-body">
          {scanning && (
            <div className="flex items-center justify-center gap-sm" style={{ padding: '1.5rem 0' }}>
              <div className="loading-spinner" />
              <span className="text-dim">Scanning...</span>
            </div>
          )}

          {scanError && !scanning && (
            <div className="flex flex-col gap-sm">
              <p className="error-text">{scanError}</p>
              <button className="btn btn-secondary btn-sm" onClick={doScan} style={{ alignSelf: 'flex-start' }}>
                Retry Scan
              </button>
            </div>
          )}

          {!scanning && !scanError && visibleNetworks.length === 0 && (
            <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
              No networks found
            </p>
          )}

          {!scanning && visibleNetworks.map((net) => {
            const sq = signalQuality(net.signal);
            const isEnc = net.encryption && net.encryption !== 'none';
            const isOpen = connectTarget?.bssid === net.bssid;

            return (
              <div key={net.bssid + net.radio} className="scan-item">
                <div className="scan-item-info">
                  <span className="scan-item-ssid">{net.ssid}</span>
                  <span className="signal-strength" style={{ color: sq.color }}>
                    <span className="signal-dot" style={{ background: sq.color }} />
                    {sq.label}
                  </span>
                  <span className="badge badge-muted">{shortEncryption(net.encryption)}</span>
                </div>

                <div className="scan-item-meta">
                  <span className="text-dim">{networkBand(net, radios[net.radio])}</span>

                  {isOpen ? (
                    <div className="connect-form">
                      {isEnc && (
                        <input
                          type="password"
                          className="input"
                          aria-label="Wi-Fi password"
                          autoComplete="off"
                          placeholder="Password"
                          value={connectPass}
                          onInput={(e) =>
                            setConnectPass((e.target as HTMLInputElement).value)
                          }
                          disabled={connecting}
                        />
                      )}
                      <div className="connect-form-row">
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={doConnect}
                          disabled={Boolean(connecting || (isEnc && !connectPass))}
                        >
                          {connecting ? 'Connecting...' : 'Connect'}
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => { setConnectTarget(null); setConnectPass(''); }}
                          disabled={connecting}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setConnectTarget(net);
                        setConnectPass('');
                        setUpstreamMsg('');
                      }}
                      disabled={scanning || connecting}
                    >
                      Connect
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {/* ── Connected Upstream ────────────────────────────────── */}

      <div className="card animate-in-delay-3">
        <div className="card-header">
          <div className="card-title">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2">
              <path d="M5 12.55a11 11 0 0 1 14.08 0" />
              <path d="M1.42 9a16 16 0 0 1 21.16 0" />
              <circle cx="12" cy="20" r="1" fill="var(--accent)" />
            </svg>
            Saved Wi-Fi networks
          </div>
        </div>
        <div className="card-body">
          {upstreams.length === 0 && (
            <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
              No saved Wi-Fi networks
            </p>
          )}

          {upstreams.map((up) => (
            <div key={up.ssid} className="upstream-item">
              <div className="scan-item-info">
                <span className="scan-item-ssid">{up.ssid}</span>
                <span className={`badge ${up.status === 'ACTIVE' ? 'badge-success' : 'badge-muted'}`}>
                  {up.status === 'ACTIVE' ? 'Selected' : 'Saved'}
                </span>
              </div>
              <div className="scan-item-meta">
                {removeTarget === up.ssid ? (
                  <div className="remove-confirm-inline">
                    <span className="text-dim" style={{ fontSize: 'var(--font-size-xsmall)' }}>
                      {up.status === 'ACTIVE'
                        ? 'This will disconnect your internet.'
                        : `Remove ${up.ssid}?`}
                    </span>
                    <div className="flex gap-xs">
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={doRemove}
                        disabled={removing}
                      >
                        {removing ? 'Removing...' : 'Remove'}
                      </button>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => setRemoveTarget(null)}
                        disabled={removing}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setRemoveTarget(up.ssid)}
                    disabled={scanning || connecting || up.status === 'ACTIVE'}
                    title={up.status === 'ACTIVE' ? 'Switch networks before removing this one' : undefined}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}

          {upstreamMsg && upstreamMsg !== 'connected' && upstreamMsg !== 'removed' && (
            <p role="alert" className="error-text" style={{ marginTop: '0.5rem' }}>{upstreamMsg}</p>
          )}
          {upstreamMsg === 'connected' && (
            <p role="status" className="success-text" style={{ marginTop: '0.5rem' }}>Wi-Fi joined: {joinedSsid}. Check the internet result above before sharing access.</p>
          )}
          {upstreamMsg === 'removed' && (
            <p className="success-text" style={{ marginTop: '0.5rem' }}>Upstream removed</p>
          )}
        </div>
      </div>

      <details className="wifi-advanced">
        <summary>Advanced Wi-Fi settings</summary>
        <div className="flex flex-col gap-md" style={{ marginTop: '1rem' }}>
      {radioEntries.length === 0 && (
        <div className="card animate-in-delay-1">
          <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
            No wireless radios found
          </p>
        </div>
      )}

      {radioEntries.map(([radioName, radio], ri) => (
        <div key={radioName} className={`card animate-in-delay-${ri + 1}`}>
          <div className="card-header">
            <div className="card-title">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke={radio.up ? 'var(--success)' : 'var(--error)'}
                stroke-width="2"
              >
                <path d="M5 12.55a11 11 0 0 1 14.08 0" />
                <path d="M1.42 9a16 16 0 0 1 21.16 0" />
                <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                <circle cx="12" cy="20" r="1" fill={radio.up ? 'var(--success)' : 'var(--error)'} />
              </svg>
              {radioName}
            </div>
            <span className={`badge ${radio.up ? 'badge-success' : 'badge-error'}`}>
              {radio.up ? 'Up' : 'Down'}
            </span>
          </div>

          <div className="card-body">
            <div className="stat-row">
              <span className="stat-label">Channel</span>
              <span className="stat-value">{radio.config?.channel || '—'}</span>
            </div>
            <div className="stat-row">
              <span className="stat-label">Mode</span>
              <span className="stat-value">{radio.config?.htmode || '—'}</span>
            </div>

            {radio.interfaces?.map((iface) => {
              const cfg = iface.config || iface;
              const section = iface.section || iface.ifname;
              const ssid = cfg.ssid;
              const mode = cfg.mode;
              const encryption = cfg.encryption;
              const hidden = cfg.hidden;
              const network = cfg.network;
              return (
              <div key={section} style={{ marginTop: '0.75rem' }}>
                <hr className="divider" />
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '0.5rem',
                  }}
                >
                  <span
                    style={{
                      fontWeight: 600,
                      fontSize: 'var(--font-size-small)',
                    }}
                  >
                    {ssid || iface.ifname}
                  </span>
                  <span className="badge badge-accent">{mode}</span>
                </div>
                <div className="stat-row">
                  <span className="stat-label">Interface</span>
                  <span className="stat-value text-mono">{iface.ifname}</span>
                </div>
                <div className="stat-row">
                  <span className="stat-label">Encryption</span>
                  <span className="stat-value">
                    {encryption || 'None'}
                  </span>
                </div>
                <div className="stat-row">
                  <span className="stat-label">Hidden</span>
                  <span className="stat-value">{hidden ? 'Yes' : 'No'}</span>
                </div>
                <div className="stat-row">
                  <span className="stat-label">Network</span>
                  <span className="stat-value">
                    {network?.join(', ') || '—'}
                  </span>
                </div>

                {editSsid === section ? (
                  <div
                    className="flex flex-col gap-sm"
                    style={{ marginTop: '0.75rem' }}
                  >
                    <div className="input-group">
                      <label className="input-label">SSID Name</label>
                      <input
                        type="text"
                        className="input"
                        value={editName}
                        onInput={(e) =>
                          setEditName((e.target as HTMLInputElement).value)
                        }
                      />
                    </div>
                    <div className="input-group">
                      <label className="input-label">Password</label>
                      <input
                        type="password"
                        className="input"
                        value={editPassword}
                        onInput={(e) =>
                          setEditPassword((e.target as HTMLInputElement).value)
                        }
                        placeholder="Leave blank to keep current"
                      />
                    </div>
                    <div className="flex gap-sm">
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={saveEdit}
                        disabled={saving}
                      >
                        {saving ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => setEditSsid(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="btn btn-secondary btn-sm"
                    style={{ marginTop: '0.6rem' }}
                    onClick={() => startEdit(section, ssid)}
                  >
                    Edit
                  </button>
                )}
                {saveMsg && saveMsgSection === section && (
                  saveMsg.startsWith('saved') ? (
                    <p className="success-text" id="wifi-save-message">
                      {saveMsg === 'saved' ? 'Changes applied' : saveMsg}
                    </p>
                  ) : (
                    <p className="error-text" id="wifi-save-message">{saveMsg}</p>
                  )
                )}
              </div>
              );
            })}
          </div>
        </div>
      ))}

        </div>
      </details>

      <div className="card animate-in-delay-3">
        <div className="card-header"><div className="card-title">Peering</div></div>
        <div className="card-body flex flex-col gap-sm">
          <p className="text-dim">Find fellow TollGate operators, peer with them, and stack SATs.</p>
          <button className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => navigate('peering')}>
            Manage peering →
          </button>
        </div>
      </div>
    </div>
  );
}
