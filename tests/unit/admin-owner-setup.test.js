import { afterEach, expect, it, vi } from 'vitest';
import { adminCredentialSetup, fetchCredentialStatus, saveOwnerLightning } from '../../admin/src/lib/ubus';

const reply = (data) => ({ ok: true, json: async () => ({ result: [0, data] }) });
afterEach(() => vi.unstubAllGlobals());

it.each([{}, undefined, { success: false }, { success: true, provisional: true }])(
  'first-run rejects an unconfirmed response %j', async (data) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(data)));
    await expect(adminCredentialSetup('chosen-password', 'chosen-password', '', 'owner@wallet.example')).rejects.toThrow();
  },
);

it('first-run uses zero session and refuses stale owner state', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(reply({ success: true, provisional: false }))
    .mockResolvedValueOnce(reply({ state: 'set', owner_lightning_set: false }));
  vi.stubGlobal('fetch', fetch);
  await expect(adminCredentialSetup('chosen-password', 'chosen-password', '', 'owner@wallet.example')).rejects.toThrow(/not confirmed/);
  const params = JSON.parse(fetch.mock.calls[0][1].body).params;
  expect(params.slice(0, 3)).toEqual(['00000000000000000000000000000000', 'tollgate', 'admin_credential_setup']);
});

it.each([false, null, 'true', undefined])('owner save refuses unverified status %j', async (fact) => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(reply({ success: true }))
    .mockResolvedValueOnce(reply({ state: 'set', owner_lightning_set: fact })));
  await expect(saveOwnerLightning('owner@wallet.example')).rejects.toThrow(/not confirmed/);
});

it.each([[true, true], [false, false], [1, true], [0, false], ['true', null], [undefined, null]])(
  'parses public owner fact %j as %j', async (fact, expected) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({ state: 'set', owner_lightning_set: fact })));
    expect((await fetchCredentialStatus()).ownerLightningSet).toBe(expected);
  },
);
