import { mockUbusCall, mockLogin, mockSessionId, mockCredentialStatus, mockUiLinks } from './ubus.mock';
import { parseUiLinks, emptyUiLinks, type UiLinks } from './ui-links';
import { BRAND } from '../brand';

const MOCK = import.meta.env.VITE_MOCK === 'true';

export function isMock(): boolean {
  return MOCK;
}

const UBUS_URL = '/ubus';
const SESSION_KEY = BRAND.sessionKey;
const SESSION_USER = BRAND.sessionUser;

let sessionId: string = MOCK ? mockSessionId() : '00000000000000000000000000000000';

const saved = localStorage.getItem(SESSION_KEY);
if (saved) sessionId = saved;

let rpcId = 0;

const UBUS_ZERO = '00000000000000000000000000000000';

// ─── Router root credential state ────────────────────────────────────
//
// The admin board must NOT authenticate against a router whose root
// /etc/shadow hash is unset. rpcd's rpc_login_test_password()
// (rpcd/session.c) starts with `if (!hash || !*hash) return true;`, so on an
// empty hash session.login accepts ANY password — including "" — and the
// session it returns carries this board's ACL (file exec,
// system.password_set, wallet_drain_cashu). "I got a session" is therefore not
// evidence of anything while the hash is empty.
//
// So the board asks for the credential STATE first, through the rpcd plugin's
// `tollgate auth_status` method (callable pre-auth via the `unauthenticated`
// ACL group), and refuses to render a login form at all when it reports no
// usable credential.
//
// States: `set` (a real hash — only the real password matches), `locked`
// ('!'/'*' — nobody can authenticate by password), `empty` (any password,
// including "", authenticates), `unknown` (could not be determined: older
// package, no plugin, unreachable router).
export type CredentialState = 'set' | 'locked' | 'empty' | 'unknown';

export interface CredentialStatus {
  state: CredentialState;
  passwordSet: boolean;
  username: string;
  // True while /etc/tollgate/admin-credential-provisional stands, i.e. the
  // admin password on this router is the package DEFAULT (or one a past
  // installer GENERATED) rather than chosen by its owner. The board forces a
  // password choice before it becomes usable (lib/provisional.ts).
  // Like `state`, this is a fact ABOUT the credential and never a value.
  provisional: boolean;
  // True while /etc/tollgate/private-wifi-credential-provisional stands, i.e.
  // the private (management) WiFi key is the package default. The board forces
  // a WiFi passphrase choice too (lib/provisional.ts).
  privateWifiProvisional: boolean;
  // Public setup fact only; no owner Lightning address is ever returned.
  ownerLightningSet: boolean | null;
}

function parseCredentialStatus(data: any): CredentialStatus {
  const raw = typeof data?.state === 'string' ? data.state.toLowerCase() : '';
  const state: CredentialState =
    raw === 'set' || raw === 'locked' || raw === 'empty' ? raw : 'unknown';
  return {
    state,
    // Be strict about the boolean: only an explicit true/1 counts as "set".
    passwordSet: data?.password_set === true || data?.password_set === 1,
    username: typeof data?.username === 'string' && data.username
      ? data.username
      : 'root',
    // Same strictness, same reason: a string "1" is not the marker standing.
    provisional: data?.provisional === true || data?.provisional === 1,
    privateWifiProvisional:
      data?.private_wifi_provisional === true ||
      data?.private_wifi_provisional === 1,
    ownerLightningSet:
      data?.owner_lightning_set === true || data?.owner_lightning_set === 1 ? true :
      data?.owner_lightning_set === false || data?.owner_lightning_set === 0 ? false : null,
  };
}

// A credential state we could not read must not be silently treated as safe,
// but it must not lock an owner out of a board that is probably fine either:
// `unknown` warns in the UI and the ROUTER-side plugin still refuses every
// privileged call while the hash is unset (defense in depth).
//
// `provisional` is deliberately FALSE here: "could not ask" is not "the marker
// stands", and forcing a password choice on an unreadable marker would strand a
// correctly provisioned owner on the forced screen forever.
function unknownCredentialStatus(): CredentialStatus {
  return {
    state: 'unknown',
    passwordSet: false,
    username: 'root',
    provisional: false,
    privateWifiProvisional: false,
    ownerLightningSet: null,
  };
}

// fetchCredentialStatus never throws.
export async function fetchCredentialStatus(): Promise<CredentialStatus> {
  if (MOCK) {
    return parseCredentialStatus(mockCredentialStatus());
  }
  try {
    const res = await fetch(UBUS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++rpcId,
        method: 'call',
        params: [UBUS_ZERO, 'tollgate', 'auth_status', {}],
      }),
    });
    const json = await res.json();
    if (json.error || !json.result || json.result[0] !== 0) {
      return unknownCredentialStatus();
    }
    return parseCredentialStatus(json.result[1]);
  } catch {
    return unknownCredentialStatus();
  }
}

// fetchUiLinks reads the router's answer for the OTHER admin UI's link
// (`tollgate ui links --json` via the plugin's `ui_links` method). The board
// must never guess the other UI's host or port: whether LuCI answers :8080 or
// :8090 depends on the live mapping (docs/architecture/
// default-ui-and-entry-port-decision.md D5/D6). Never throws — an unreachable
// router yields a payload with no link and a reason to surface.
export async function fetchUiLinks(): Promise<UiLinks> {
  if (MOCK) {
    return parseUiLinks(mockUiLinks());
  }
  try {
    const data = await ubusCall('tollgate', 'ui_links', {});
    return parseUiLinks(data);
  } catch {
    return emptyUiLinks();
  }
}

// ubus status results we surface by name (rpcd returns these in result[0]).
const UBUS_STATUS: Record<number, string> = {
  2: 'not-found',
  3: 'not-found',
  4: 'no-data',
  5: 'invalid-argument',
  6: 'permission-denied',
};

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
  sessionId = UBUS_ZERO;
}

// probeSessionValid asks the daemon whether the current session can call
// session.access, WITHOUT throwing. Used to tell a genuinely dead session
// (rpcd -32002 that is not an ACL denial) from a plain access-denied, so we
// stop mislabeling permission errors as SESSION_EXPIRED.
async function probeSessionValid(): Promise<boolean> {
  if (MOCK) return true;
  if (sessionId === UBUS_ZERO) return false;
  try {
    const res = await fetch(UBUS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++rpcId,
        method: 'call',
        params: [
          sessionId,
          'session',
          'access',
          { scope: 'ubus', object: 'session', function: 'login' },
        ],
      }),
    });
    const json = await res.json();
    return !json.error && !!json.result && json.result[0] === 0;
  } catch {
    return false;
  }
}

export async function ubusCall(
  obj: string,
  method: string,
  params: Record<string, any> = {}
): Promise<any> {
  if (MOCK) {
    return mockUbusCall(obj, method, params);
  }

  const res = await fetch(UBUS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++rpcId,
      method: 'call',
      params: [sessionId, obj, method, params],
    }),
  });
  const json = await res.json();
  if (json.error) {
    // rpcd returns -32002 ("access denied") for BOTH an invalid/expired
    // session and an ACL denial. Confirm with a session probe before
    // declaring the session dead; otherwise it is an access/permission error.
    if (json.error.code === -32002) {
      if (!(await probeSessionValid())) {
        clearSession();
        // Let the app redirect to login regardless of which route noticed.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tollgate:session-expired'));
        }
        throw new Error('SESSION_EXPIRED');
      }
      throw new Error('ACCESS_DENIED');
    }
    throw new Error(`ubus error: ${json.error.message || 'unknown'}`);
  }
  if (!json.result) throw new Error('No result from ubus');
  if (json.result[0] !== 0) {
    // result codes are object-level errors (3 not-found, 5 invalid-arg,
    // 6 permission-denied). None of these mean the session expired.
    const code = json.result[0];
    throw new Error(
      `ubus error ${code}: ${json.result[1] || UBUS_STATUS[code] || 'unknown'}`
    );
  }
  return json.result[1];
}

export async function login(
  username: string,
  password: string
): Promise<any> {
  // A blank credential is NEVER sent. On a router whose root hash is unset an
  // empty password authenticates (rpcd returns true for any password against
  // an empty hash), so accepting one here would hand out a session that proves
  // nothing — exactly the state the board refuses to run against. The router
  // also rejects an empty password at `passwd`, so there is no legitimate case
  // for an empty one.
  if (!username.trim()) {
    throw new Error('Username is required');
  }
  if (password === '') {
    throw new Error(
      'Enter the router password — an empty password is not accepted'
    );
  }

  if (MOCK) {
    const data = await mockLogin(username, password);
    sessionId = data.ubus_rpc_session;
    localStorage.setItem(SESSION_KEY, sessionId);
    localStorage.setItem(SESSION_USER, username);
    return data;
  }

  const res = await fetch(UBUS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++rpcId,
      method: 'call',
      params: [
        '00000000000000000000000000000000',
        'session',
        'login',
        { username, password },
      ],
    }),
  });

  let json: any;
  try {
    json = await res.json();
  } catch {
    throw new Error('Invalid username or password');
  }

  if (!json.result || json.result[0] !== 0) {
    throw new Error('Invalid username or password');
  }
  const data = json.result[1];
  sessionId = data.ubus_rpc_session;
  localStorage.setItem(SESSION_KEY, sessionId);
  localStorage.setItem(SESSION_USER, username);
  return data;
}

// ─── Forced password choice (the provisional credential) ─────────────
//
// /etc/tollgate/admin-credential-provisional records that the installer
// GENERATED this router's admin password instead of the operator choosing one
// (99-tollgate-setup). The board consumes that marker: while it stands the
// owner must choose their own password before the dashboard opens, and the
// choice drops the marker. Both halves of that live here; the gate and the
// policy are pure and live in lib/provisional.ts.

// setRootPassword hands the owner's own password to the router's own
// `system.password_set` (rpcd), the method this board's ACL already carries.
// The value is never logged, never echoed, and never kept: it travels in the
// request body and nowhere else. A blank password is refused before any round
// trip — `passwd` rejects one and rpcd accepts ANY password against an unset
// hash, so there is no legitimate case for it.
export async function setRootPassword(password: string): Promise<void> {
  if (password.trim() === '') {
    throw new Error('Enter the new admin password');
  }
  await ubusCall('system', 'password_set', { username: 'root', password });
}

// claimAdminCredential drops the install-time marker through the plugin's
// `admin_credential_claim`. It is called AFTER setRootPassword, never before:
// the marker must only disappear once the owner's password is in place, because
// the marker is what makes the board force the choice again on a router where
// it never took.
//
// Fail closed on both shapes of a non-answer: a refusal (`success:false`) and a
// reply that still reports `provisional:true` (the marker survived) both raise,
// so the caller keeps the operator on the forced screen instead of walking them
// to a dashboard the next load would gate again.
export async function claimAdminCredential(): Promise<void> {
  const data = await ubusCall('tollgate', 'admin_credential_claim', {});
  if (data?.success === false) {
    throw new Error(
      String(data?.error || data?.message || 'the router refused to clear the provisional credential')
    );
  }
  if (data?.provisional === true) {
    throw new Error(
      'the router still reports a provisional admin credential — the marker was not cleared'
    );
  }
}

// adminCredentialSetup is the FIRST-RUN, PRE-AUTH method. While the router's
// install-time marker stands, it sets the owner's own root password AND the
// private-WiFi passphrase in ONE call, WITHOUT a session — the generated
// credential is deliberately never printed, so there is nothing to log in with
// until the owner sets one. The router refuses the method the moment the marker
// is gone, so a replay after setup is inert. Sent with the zero session (the
// `unauthenticated` ACL grants exactly this one method); the values travel in
// the request body and are never logged or kept.
export async function adminCredentialSetup(
  password: string,
  password2: string,
  wifiPassphrase: string,
  ownerLightningAddress: string
): Promise<void> {
  if (password.trim() === '') {
    throw new Error('Enter the new admin password');
  }
  if (ownerLightningAddress.trim() === '') {
    throw new Error("Enter the owner's Lightning address");
  }
  if (MOCK) {
    // The real method sets the root password AND drops the marker in ONE
    // pre-auth round trip. The mock reproduces the two observable effects the
    // specs assert on — `system.password_set` (records the length only) then
    // `admin_credential_claim` (which honours ?mockClaimFail=1 and clears the
    // provisional fact) — so the fail-closed and success paths are exercisable
    // without a router.
    await saveOwnerLightning(ownerLightningAddress);
    await setRootPassword(password);
    await claimAdminCredential();
    return;
  }
  const res = await fetch(UBUS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++rpcId,
      method: 'call',
      params: [
        UBUS_ZERO,
        'tollgate',
        'admin_credential_setup',
        {
            password,
            password2,
            wifi_passphrase: wifiPassphrase,
            owner_lightning_address: ownerLightningAddress,
          },
      ],
    }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`ubus error: ${json.error.message || 'unknown'}`);
  if (!json.result) throw new Error('No result from ubus');
  if (json.result[0] !== 0) {
    throw new Error(`ubus error ${json.result[0]}`);
  }
  const data = json.result[1];
  if (data?.success !== true || data?.provisional !== false) {
    throw new Error(
      String(data?.message || data?.error || 'the router did not confirm the first-run setup')
    );
  }
  const status = await fetchCredentialStatus();
  if (status.provisional || status.privateWifiProvisional || status.ownerLightningSet !== true) {
    throw new Error('The router has not confirmed that owner and credential setup is complete. Refresh and retry.');
  }
}

export async function saveOwnerLightning(address: string): Promise<void> {
  const data = await ubusCall('tollgate', 'config_set_owner_lightning', {
    owner_lightning_address: address.trim(),
  });
  if (data?.success !== true) {
    throw new Error(String(data?.message || data?.error || 'The router did not confirm the owner payout address was saved.'));
  }
  const status = await fetchCredentialStatus();
  if (status.ownerLightningSet !== true) {
    throw new Error('The router has not confirmed the owner payout address. Refresh and retry.');
  }
}

export function logout() {
  localStorage.removeItem(SESSION_USER);
  clearSession();
}

export async function checkSession(): Promise<boolean> {
  return probeSessionValid();
}

export function isLoggedIn(): boolean {
  return sessionId !== '00000000000000000000000000000000';
}

export function getSessionUser(): string {
  return localStorage.getItem(SESSION_USER) || (MOCK ? 'root' : '');
}
