import { describe, it, expect, vi, afterEach } from 'vitest';
import { requestInvoice } from '../../src/helpers/lightning.js';
import en from '../../public/locales/en.json';

const i18n = (key, opts) => {
  let value = en[key] || key;
  if (opts && typeof opts === 'object') {
    for (const [k, v] of Object.entries(opts)) value = value.replace(`{{${k}}}`, v);
  }
  return value;
};

const makeResponse = (status, body, contentType = 'application/json') => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => contentType },
  json: async () => {
    if (contentType === 'application/json') return typeof body === 'string' ? JSON.parse(body) : body;
    throw new SyntaxError('not json');
  },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

const stubFetch = (response) => {
  const mock = vi.fn(async () => response);
  vi.stubGlobal('fetch', mock);
  return mock;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('requestInvoice structured backend errors', () => {
  it('maps mint-invoice-failed to LN005 with the backend message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(makeResponse(502, {
      status: 0,
      code: 'mint-invoice-failed',
      error: 'The mint could not create a Lightning invoice — please choose another mint or try again later.',
    }));

    const result = await requestInvoice(1, 'https://mint.example', i18n, null);

    expect(result.status).toBe(0);
    expect(result.code).toBe('LN005');
    expect(result.backendCode).toBe('mint-invoice-failed');
    expect(result.label).toBe(en.LN005_label);
    expect(result.message).toContain('could not create a Lightning invoice');
  });

  it('maps mint-rate-limited to LN006', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(makeResponse(429, {
      status: 0,
      code: 'mint-rate-limited',
      error: 'The mint is rate-limiting invoice requests right now — please choose another mint or retry in a few seconds.',
      retry_after: 5,
    }));

    const result = await requestInvoice(1, 'https://mint.example', i18n, null);

    expect(result.code).toBe('LN006');
    expect(result.backendCode).toBe('mint-rate-limited');
    expect(result.retryAfter).toBe(5);
    expect(result.label).toBe(en.LN006_label);
    expect(result.message).toMatch(/rate-limiting/);
  });

  it('maps mint-closing to LN010 with closing guidance', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(makeResponse(502, {
      status: 0,
      code: 'mint-closing',
      error: 'The selected mint is closing and cannot create invoices — please choose another mint.',
    }));

    const result = await requestInvoice(1, 'https://mint.example', i18n, null);

    expect(result.status).toBe(0);
    expect(result.code).toBe('LN010');
    expect(result.backendCode).toBe('mint-closing');
    expect(result.label).toBe(en.LN010_label);
    expect(result.message).toContain('closing');
  });

  it('maps quote-table-full to LN007 and keeps retry_after', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(makeResponse(429, {
      status: 0,
      code: 'quote-table-full',
      error: 'Too many unpaid invoices are already waiting. Pay an existing invoice or retry in a few minutes.',
      retry_after: 60,
    }));

    const result = await requestInvoice(1, 'https://mint.example', i18n, null);

    expect(result.code).toBe('LN007');
    expect(result.backendCode).toBe('quote-table-full');
    expect(result.retryAfter).toBe(60);
    expect(result.label).toBe(en.LN007_label);
    expect(result.message).toMatch(/unpaid invoices/);
  });

  it('keeps generic LN003 when backend has no structured code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(makeResponse(400, { status: 0, error: 'failed to create lightning invoice' }));

    const result = await requestInvoice(1, 'https://mint.example', i18n, null);

    expect(result.code).toBe('LN003');
    expect(result.label).toBe(en.LN003_label);
    expect(result.message).toBe('failed to create lightning invoice');
  });

  it('falls back to LN003 on non-JSON error bodies without throwing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(makeResponse(502, '<html>bad gateway</html>', 'text/html'));

    const result = await requestInvoice(1, 'https://mint.example', i18n, null);

    expect(result.status).toBe(0);
    expect(result.code).toBe('LN003');
    expect(result.label).toBe(en.LN003_label);
    expect(result.message).toBe(en.LN003_message);
  });
});
