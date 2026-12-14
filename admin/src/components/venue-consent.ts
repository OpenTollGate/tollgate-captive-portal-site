// Venue consent panel.
//
// Lists what the map says about networks the operator already declared, and
// lets them approve one. Two rules are visible in the UI because they are
// rules, not preferences:
//
//   * a network the manifest does not name is never listed, so there is
//     nothing to approve by accident;
//   * "auto-approve" removes the per-venue click for networks that publish a
//     consent record. It does not approve an undeclared network, and it cannot
//     make an expired or denying record usable. The caption says so.
//
// Written with h() rather than JSX: this repo's vitest runs a React JSX
// runtime, and a Preact component written with JSX fails to mount here. The
// component also takes its ubus call by injection, so the tests exercise it
// without a router or a module mock.
import { h } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { ubusCall } from '../lib/ubus';

export interface Suggestion {
  ssid: string;
  geohash: string;
  security?: string;
  captive?: boolean;
  hidden?: boolean;
}

export type UbusCall = (
  service: string,
  method: string,
  args?: Record<string, unknown>,
) => Promise<any>;

export interface VenueConsentProps {
  call?: UbusCall;
}

interface Message {
  text: string;
  isError: boolean;
}

export default function VenueConsent({ call = ubusCall }: VenueConsentProps) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState<Message | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);

  const loadConfig = useCallback(async () => {
    const res = await call('tollgate', 'config_get');
    const wifi = res?.data?.config?.upstream_wifi ?? {};
    setAuto(Boolean(wifi.auto_approve_consented));
    return res?.data?.config ?? null;
  }, [call]);

  const discover = useCallback(async () => {
    setLoading(true);
    setError('');
    setMessage(null);
    try {
      const res = await call('tollgate', 'upstream_discover');
      if (!res?.success) {
        setSuggestions([]);
        setError(res?.error || 'discovery failed');
      } else {
        setSuggestions(Array.isArray(res.data) ? res.data : []);
      }
    } catch (e: any) {
      setSuggestions([]);
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  }, [call]);

  useEffect(() => {
    loadConfig().catch(() => {});
    discover();
  }, [loadConfig, discover]);

  const approve = useCallback(
    async (sug: Suggestion) => {
      setBusy(sug.ssid);
      setMessage(null);
      try {
        // config_set cannot append to an array, so approval is a
        // read-modify-write of the whole config — the same path the settings
        // page uses for complex values.
        const config = await loadConfig();
        if (!config) {
          setMessage({ text: 'Could not read the configuration', isError: true });
          return;
        }
        const wifi = config.upstream_wifi ?? (config.upstream_wifi = {});
        const manifest = Array.isArray(wifi.consent_manifest) ? wifi.consent_manifest : [];
        if (!manifest.some((e: any) => e?.match === sug.ssid)) {
          manifest.push({ match: sug.ssid, consent: 'pre-accepted' });
        }
        wifi.consent_manifest = manifest;

        const res = await call('tollgate', 'config_save', { json: JSON.stringify(config) });
        if (!res?.success) {
          setMessage({ text: res?.error || 'the module refused the change', isError: true });
          return;
        }
        setMessage({ text: `Approved ${sug.ssid}`, isError: false });
        setSuggestions(prev => prev.filter(s => s.ssid !== sug.ssid));
      } finally {
        setBusy(null);
      }
    },
    [call, loadConfig],
  );

  // Publishing is about the operator's own guest network: open by design, so
  // no credential is involved. The method defaults to the router's guest SSID
  // when called without one.
  const publishOwn = useCallback(async () => {
    setBusy('publish');
    setMessage(null);
    try {
      const res = await call('tollgate', 'upstream_publish', {});
      if (!res?.success) {
        setMessage({ text: res?.error || 'the module refused to publish', isError: true });
        return;
      }
      setMessage({ text: 'Published this router\'s guest network', isError: false });
    } finally {
      setBusy(null);
    }
  }, [call]);

  const toggleAuto = useCallback(
    async (next: boolean) => {
      setBusy('auto');
      setMessage(null);
      try {
        const res = await call('tollgate', 'config_set', {
          key: 'upstream_wifi.auto_approve_consented',
          value: next ? 'true' : 'false',
        });
        if (!res?.success) {
          setMessage({ text: res?.error || 'the module refused the change', isError: true });
          return;
        }
        setAuto(next);
        setMessage({
          text: next
            ? 'Auto-approving venues that publish a valid consent record'
            : 'Per-venue approval restored',
          isError: false,
        });
      } finally {
        setBusy(null);
      }
    },
    [call],
  );

  return h(
    'div',
    { className: 'card animate-in-delay-3', 'data-testid': 'venue-consent' },
    h('div', { className: 'card-header' }, h('div', { className: 'card-title' }, 'Venue consent')),
    h(
      'div',
      { className: 'card-body flex flex-col gap-sm' },
      h(
        'p',
        { className: 'text-dim' },
        'Networks you have already declared, as the map reports them. This lists ' +
          'suggestions only: no key from the map is ever used, and nothing is ' +
          'joined from here.',
      ),

      error
        ? h('p', { className: 'error-text', 'data-testid': 'venue-consent-error' }, error)
        : null,

      loading
        ? h('p', { className: 'text-dim', 'data-testid': 'venue-consent-loading' }, 'Looking up declared venues…')
        : null,

      suggestions.length > 0
        ? h(
            'ul',
            { className: 'list', 'data-testid': 'venue-consent-list' },
            ...suggestions.map(sug =>
              h(
                'li',
                { key: sug.ssid, className: 'flex items-center justify-between gap-sm' },
                h(
                  'span',
                  null,
                  h('strong', null, sug.ssid),
                  h('span', { className: 'text-dim' }, ` · ${sug.geohash}`),
                  sug.security ? h('span', { className: 'text-dim' }, ` · ${sug.security}`) : null,
                ),
                h(
                  'button',
                  {
                    className: 'btn btn-primary btn-sm',
                    disabled: busy === sug.ssid,
                    onClick: () => approve(sug),
                  },
                  busy === sug.ssid ? 'Approving…' : 'Approve',
                ),
              ),
            ),
          )
        : !loading && !error
          ? h(
              'p',
              { className: 'text-dim', 'data-testid': 'venue-consent-empty' },
              'No declared venue was seen near this router.',
            )
          : null,

      h(
        'label',
        { className: 'flex items-center gap-sm', 'data-testid': 'venue-consent-auto' },
        h('input', {
          type: 'checkbox',
          checked: auto,
          disabled: busy === 'auto',
          onChange: (ev: Event) => toggleAuto((ev.target as HTMLInputElement).checked),
        }),
        h(
          'span',
          null,
          'Approve automatically — only venues that publish a valid consent ',
          'record, within the configured radius, up to the bonded-venue limit. ',
          'A network with no record is still never approved.',
        ),
      ),

      message
        ? h(
            'p',
            {
              className: message.isError ? 'error-text' : 'success-text',
              'data-testid': 'venue-consent-message',
            },
            message.text,
          )
        : null,

      h(
        'div',
        { className: 'flex items-center gap-sm' },
        h(
          'button',
          {
            className: 'btn btn-sm',
            onClick: discover,
            disabled: loading,
          },
          'Refresh',
        ),
        h(
          'button',
          {
            className: 'btn btn-primary btn-sm',
            'data-testid': 'venue-consent-publish',
            onClick: publishOwn,
            disabled: busy === 'publish',
          },
          busy === 'publish' ? 'Publishing…' : 'Publish my guest network',
        ),
      ),
    ),
  );
}
