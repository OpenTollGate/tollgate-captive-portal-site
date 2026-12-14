// Venue consent panel: the two rules that must be visible in the UI, and the
// two writes it performs.
//
// The module already filters discovery to declared venues, so the component's
// job is narrower than it looks: render what came back, append one manifest
// entry on approval, and write the auto-approve flag. These tests hold it to
// that, including the caption that stops "auto-approve" from being read as
// "approve anything".
import { describe, it, expect, afterEach, vi } from 'vitest';
import { h, render } from 'preact';
import VenueConsent from '../../admin/src/components/venue-consent';

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 5));
};

function mount(call) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  render(h(VenueConsent, { call }), host);
  return host;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('VenueConsent', () => {
  it('shows the module reason when discovery is disabled, and no list', async () => {
    const call = vi.fn(async (_s, method) => {
      if (method === 'config_get') return { data: { config: { upstream_wifi: {} } } };
      return { success: false, error: 'discovery is disabled: upstream_wifi.location_geohash is empty' };
    });

    const host = mount(call);
    await flush();

    expect(host.querySelector('[data-testid="venue-consent-error"]')?.textContent).toContain(
      'location_geohash is empty',
    );
    expect(host.querySelector('[data-testid="venue-consent-list"]')).toBeNull();
  });

  it('renders only what the module returned', async () => {
    const call = vi.fn(async (_s, method) => {
      if (method === 'config_get') return { data: { config: { upstream_wifi: {} } } };
      return {
        success: true,
        data: [
          { ssid: 'Cafe-Guest', geohash: 'ezjmq', security: 'WPA2' },
          { ssid: 'Library', geohash: 'ezjmq' },
        ],
      };
    });

    const host = mount(call);
    await flush();

    const items = host.querySelectorAll('[data-testid="venue-consent-list"] li');
    expect(items.length).toBe(2);
    expect(host.textContent).toContain('Cafe-Guest');
    expect(host.textContent).toContain('Library');
  });

  it('approval appends one manifest entry and saves the whole config', async () => {
    let saved = null;
    const call = vi.fn(async (_s, method, args) => {
      if (method === 'config_get') {
        return {
          data: {
            config: {
              upstream_wifi: {
                consent_manifest: [{ match: 'Existing', consent: 'pre-accepted' }],
              },
            },
          },
        };
      }
      if (method === 'upstream_discover') {
        return { success: true, data: [{ ssid: 'Cafe-Guest', geohash: 'ezjmq' }] };
      }
      if (method === 'config_save') {
        saved = JSON.parse(args.json);
        return { success: true };
      }
      return { success: true };
    });

    const host = mount(call);
    await flush();
    const button = [...host.querySelectorAll('button')].find(
      b => b.textContent === 'Approve',
    );
    expect(button).toBeTruthy();
    button.click();
    await flush();

    const manifest = saved?.upstream_wifi?.consent_manifest;
    expect(manifest).toEqual([
      { match: 'Existing', consent: 'pre-accepted' },
      { match: 'Cafe-Guest', consent: 'pre-accepted' },
    ]);
    expect(host.querySelector('[data-testid="venue-consent-message"]')?.textContent).toContain(
      'Approved Café-Guest'.replace('Café', 'Cafe'),
    );
  });

  it('does not duplicate an entry the manifest already has', async () => {
    let saved = null;
    const call = vi.fn(async (_s, method, args) => {
      if (method === 'config_get') {
        return {
          data: {
            config: {
              upstream_wifi: { consent_manifest: [{ match: 'Cafe-Guest', consent: 'pre-accepted' }] },
            },
          },
        };
      }
      if (method === 'upstream_discover') return { success: true, data: [{ ssid: 'Cafe-Guest', geohash: 'e' }] };
      if (method === 'config_save') {
        saved = JSON.parse(args.json);
        return { success: true };
      }
      return { success: true };
    });

    const host = mount(call);
    await flush();
    ([...host.querySelectorAll('button')].find(b => b.textContent === 'Approve')).click();
    await flush();

    expect(saved.upstream_wifi.consent_manifest).toEqual([
      { match: 'Cafe-Guest', consent: 'pre-accepted' },
    ]);
  });

  it('auto-approve writes the flag and says what it does not cover', async () => {
    const writes = [];
    const call = vi.fn(async (_s, method, args) => {
      if (method === 'config_get') {
        return { data: { config: { upstream_wifi: { auto_approve_consented: false } } } };
      }
      if (method === 'upstream_discover') return { success: true, data: [] };
      if (method === 'config_set') {
        writes.push(args);
        return { success: true };
      }
      return { success: true };
    });

    const host = mount(call);
    await flush();

    const box = host.querySelector('[data-testid="venue-consent-auto"] input');
    expect(box).toBeTruthy();
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flush();

    expect(writes).toEqual([
      { key: 'upstream_wifi.auto_approve_consented', value: 'true' },
    ]);

    const caption = host.querySelector('[data-testid="venue-consent-auto"]')?.textContent || '';
    expect(caption).toContain('only venues that publish a valid consent record');
    expect(caption).toContain('A network with no record is still never approved');
  });

  it('a refused save is shown, not swallowed', async () => {
    const call = vi.fn(async (_s, method) => {
      if (method === 'config_get') return { data: { config: { upstream_wifi: {} } } };
      if (method === 'upstream_discover') return { success: true, data: [{ ssid: 'Cafe', geohash: 'e' }] };
      if (method === 'config_save') return { success: false, error: 'validation failed for consent_manifest' };
      return { success: true };
    });

    const host = mount(call);
    await flush();
    ([...host.querySelectorAll('button')].find(b => b.textContent === 'Approve')).click();
    await flush();

    const msg = host.querySelector('[data-testid="venue-consent-message"]');
    expect(msg?.className).toContain('error-text');
    expect(msg?.textContent).toContain('validation failed');
  });
});


describe('VenueConsent publishing', () => {
  it('publishes the guest network and reports it', async () => {
    const writes = [];
    const call = vi.fn(async (_s, method, args) => {
      if (method === 'config_get') return { data: { config: { upstream_wifi: {} } } };
      if (method === 'upstream_discover') return { success: true, data: [] };
      if (method === 'upstream_publish') {
        writes.push(args);
        return { success: true, message: 'Published' };
      }
      return { success: true };
    });

    const host = mount(call);
    await flush();
    host.querySelector('[data-testid="venue-consent-publish"]').click();
    await flush();

    expect(writes).toEqual([{}]);
    expect(host.querySelector('[data-testid="venue-consent-message"]')?.textContent)
      .toContain('guest network');
  });

  it('shows a refusal instead of claiming success', async () => {
    const call = vi.fn(async (_s, method) => {
      if (method === 'config_get') return { data: { config: { upstream_wifi: {} } } };
      if (method === 'upstream_discover') return { success: true, data: [] };
      if (method === 'upstream_publish') {
        return { success: false, error: 'refusing to publish the management network' };
      }
      return { success: true };
    });

    const host = mount(call);
    await flush();
    host.querySelector('[data-testid="venue-consent-publish"]').click();
    await flush();

    const msg = host.querySelector('[data-testid="venue-consent-message"]');
    expect(msg?.className).toContain('error-text');
    expect(msg?.textContent).toContain('management');
  });
});
