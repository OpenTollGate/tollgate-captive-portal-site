/**
 * Mock ubus layer for demo deployments.
 * Activated when VITE_MOCK=true.
 *
 * Returns data matching tollgate --json CLI response shapes.
 */
import { BRAND } from '../brand';

const MOCK_SESSION = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';

const now = () => Math.floor(Date.now() / 1000);

// Every config_set the board makes, recorded as {key, value_len} — NEVER the
// value. It exists so a browser test can assert that the board SENT a
// passphrase (one call, the right key, the right length) while also asserting
// that nothing in the rendered page carries it: if the mock kept the value,
// the test could not tell "the board sent it" from "the board echoed it".
function recordConfigSet(key: string, value: string) {
  try {
    const calls = JSON.parse(window.sessionStorage.getItem('tg.mock.config_set') || '[]');
    calls.push({ key, value_len: value.length });
    window.sessionStorage.setItem('tg.mock.config_set', JSON.stringify(calls));
  } catch {
    // sessionStorage unavailable (private mode, sandboxed frame): recording is
    // best-effort and only the tests depend on it.
  }
}

// Raw uci writes, recorded as {config, section} for the same reason: a test
// must be able to prove a guest-radio edit took the UCI path while proving a
// private-radio edit did not.
function recordUciSet(config: unknown, section: unknown) {
  try {
    const calls = JSON.parse(window.sessionStorage.getItem('tg.mock.uci_set') || '[]');
    calls.push({ config: String(config), section: String(section) });
    window.sessionStorage.setItem('tg.mock.uci_set', JSON.stringify(calls));
  } catch {
    // best-effort, tests only
  }
}

// Every write the board makes through `system.password_set` is recorded as
// {username, value_len} — NEVER the value — for the same reason config_set is:
// a browser test must be able to prove the board SENT the owner's chosen
// password while also proving the rendered page never carried it.
function recordAdminPasswordSet(username: string, value: string) {
  try {
    const calls = JSON.parse(
      window.sessionStorage.getItem('tg.mock.admin_password_set') || '[]'
    );
    calls.push({ username, value_len: value.length });
    window.sessionStorage.setItem('tg.mock.admin_password_set', JSON.stringify(calls));
  } catch {
    // sessionStorage unavailable: recording is best-effort, tests only.
  }
}

// The provisional marker, as a mock fact. `?mockProvisional=1` says the
// installer GENERATED the admin credential (the board must force a password
// choice); the claim below clears the fact for the rest of the session, so a
// reload models the router on which
// /etc/tollgate/admin-credential-provisional is gone. `?mockClaimFail=1` makes
// the claim fail so the fail-closed path is exercisable without a router.
function mockProvisionalConfigured(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const asked = new URLSearchParams(window.location.search).get('mockProvisional');
  return asked === '1' || asked === 'true';
}

// The private-WiFi companion marker. `?mockWifiProvisional=1` says the private
// (management) WiFi key is still the package default, so the first-run screen
// must REQUIRE a WiFi passphrase.
function mockWifiProvisionalConfigured(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const asked = new URLSearchParams(window.location.search).get('mockWifiProvisional');
  return asked === '1' || asked === 'true';
}

function provisionalAlreadyClaimed(): boolean {
  try {
    const claims = JSON.parse(
      window.sessionStorage.getItem('tg.mock.credential_claim') || '[]'
    );
    return Array.isArray(claims) && claims.length > 0;
  } catch {
    return false;
  }
}

function recordCredentialClaim() {
  try {
    const claims = JSON.parse(
      window.sessionStorage.getItem('tg.mock.credential_claim') || '[]'
    );
    claims.push({ at: now() });
    window.sessionStorage.setItem('tg.mock.credential_claim', JSON.stringify(claims));
  } catch {
    // best-effort, tests only
  }
}

// A value the module cannot converge is reported the same way whichever reply
// path carried it: `applied: [{status: 'refused'}]`, with `success` still true.
// Nothing but a real router (an `admin_access` naming a bridge it does not have)
// can produce one, so a test or a demo asks for it with the URL query
// `?mockRefuse=<key>` — or `?mockRefuse=config_save` for the wholesale path —
// mirroring how `mockCredentialState` selects the fail-closed screen. The
// refusal deliberately carries NO `warning`, only `detail`: that is the harsher
// of the two shapes the module can send, and the one the board used to render as
// a green save.
function mockRefusedKey(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return new URLSearchParams(window.location.search).get('mockRefuse') || '';
}

// A transport-level failure (ubus rejects the call, the connection dies) is a
// different shape from a module refusal: `ubusCall` throws and there is no
// reply to inspect at all. `?mockThrow=<key>` makes the mock reject that
// config_set the same way, so the board's throw path is exercisable too.
function mockThrowKey(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return new URLSearchParams(window.location.search).get('mockThrow') || '';
}

// The refusal detail is the one the module actually sends for that key — its
// validators (src/cli/operator_settings.go) refuse by bounds for the private
// credentials and by bridge existence for admin_access — so a spec copies no
// text the router would never produce.
function refusalDetail(key: string): string {
  switch (key) {
    case 'admin_access':
      return 'admin_access names a bridge this router does not have; the board keeps its previous scope';
    case 'private_key':
      return 'private_key must be between 8 and 63 characters (WPA2-PSK bounds); the router keeps its previous passphrase';
    case 'private_ssid':
      return 'private_ssid must be at most 32 bytes (SSID bounds); the router keeps its previous SSID';
    default:
      return `${key} was refused; the router keeps its previous value`;
  }
}

function refusedReply(key: string, value: string, wholesale = false) {
  // The message mirrors the module's own rule, including the one that matters
  // most here: a refusal must never echo a value back, and a secret's value is
  // never in the message at all — a mock that leaked one would teach whatever
  // spec copies it to assert on leaked text.
  const secret = key === 'private_key';
  const what = secret ? `Set ${key} (value withheld)` : `Set ${key} = ${value}`;
  return {
    success: true,
    message: wholesale
      ? 'Configuration saved; runtime: 0 applied, 1 refused'
      : `${what}; runtime: 0 applied, 1 refused`,
    data: {
      ...(wholesale ? {} : { key, value }),
      applied: [
        {
          setting: key,
          status: 'refused',
          detail: refusalDetail(key),
        },
      ],
    },
  };
}

const board = {
  hostname: `${BRAND.id}-gw1`,
  model: 'GL.iNet GL-MT3000',
  kernel: '5.15.134',
  system: 'MediaTek MT7981B',
  release: {
    distribution: 'OpenWrt',
    version: '23.05.2',
    revision: 'r23630-842932a63d',
    target: 'mediatek/filogic',
    description: 'OpenWrt 23.05.2 r23630-842932a63d',
  },
};

function info() {
  const uptime = 3 * 86400 + 7 * 3600 + 42 * 60 + 13;
  return {
    uptime,
    localtime: now(),
    memory: {
      total: 512 * 1048576,
      free: 200 * 1048576,
      buffered: 32 * 1048576,
      shared: 4 * 1048576,
    },
  };
}

const interfaceDump = {
  interface: [
    {
      interface: 'lan',
      up: true,
      proto: 'static',
      'ipv4-address': [{ address: '192.168.1.1', mask: 24 }],
      route: [{ target: '0.0.0.0', mask: 0, nexthop: '192.168.1.1' }],
      'dns-server': ['192.168.1.1'],
    },
    {
      interface: 'wan',
      up: true,
      proto: 'dhcp',
      'ipv4-address': [{ address: '192.168.1.142', mask: 24 }],
      route: [{ target: '0.0.0.0', mask: 0, nexthop: '192.168.1.1' }],
      'dns-server': ['1.1.1.1', '8.8.8.8'],
    },
  ],
};

const wirelessStatus = {
  radio0: {
    up: true,
    config: { channel: 6, hwmode: '11g', htmode: 'HT40', country: 'NO' },
    interfaces: [
      // Guest ifaces carry a section too — netifd always reports one, and a
      // mock without sections would let the board conflate `ifname` with the
      // UCI section on the raw-uci edit path.
      { section: 'default_radio0', ifname: 'wlan0', ssid: BRAND.id, encryption: 'psk2', hidden: false, mode: 'Master', network: ['lan'] },
      // The private (management) SSID, served by its own wifi-iface. Its UCI
      // section name is what the WiFi page keys on to route an edit through
      // `tollgate config_set` instead of raw `uci set` — the module owns these
      // credentials, so a UCI write here would be reverted at the next service
      // start.
      { section: 'private_radio0', ifname: 'wlan0-private', ssid: `${BRAND.id}-private`, encryption: 'psk2+ccmp', hidden: false, mode: 'Master', network: ['private'] },
    ],
  },
  radio1: {
    up: true,
    config: { channel: 36, hwmode: '11a', htmode: 'VHT80', country: 'NO' },
    interfaces: [
      { section: 'default_radio1', ifname: 'wlan1', ssid: `${BRAND.id}-5g`, encryption: 'psk2', hidden: false, mode: 'Master', network: ['lan'] },
      // The 5 GHz half of the private network. The module provisions
      // private_radio0 AND private_radio1 with the same credentials
      // (99-tollgate-setup), so the mock carries both — the WiFi page must
      // route edits of EITHER through the module's writer.
      { section: 'private_radio1', ifname: 'wlan1-private', ssid: `${BRAND.id}-private`, encryption: 'psk2+ccmp', hidden: false, mode: 'Master', network: ['private'] },
    ],
  },
};

const dhcpLeases = {
  device: {
    br_lan: {
      leases: [
        { hostname: 'iPhone-15-Pro', ipaddr: '192.168.1.101', macaddr: 'A4:83:E7:2B:1F:3A', expires: 43200 },
        { hostname: 'MacBook-Air', ipaddr: '192.168.1.102', macaddr: '3C:22:FB:9D:44:17', expires: 43180 },
        { hostname: 'Galaxy-S24', ipaddr: '192.168.1.103', macaddr: 'D8:6B:D7:11:AE:5C', expires: 42960 },
        { hostname: 'Nest-Thermostat', ipaddr: '192.168.1.105', macaddr: '18:B4:30:AA:CC:22', expires: 41500 },
      ],
    },
  },
};

const mockAddressPlanClear = {
  clear: true,
  entries: [
    { label: 'Guest / LAN', role: 'guest', interface: 'lan', device: 'br-lan', address: '192.168.1.1/24', cidr: '192.168.1.0/24', detail: 'Router address 192.168.1.1', source: 'uci' },
    { label: 'Management / private', role: 'management', interface: 'private', device: 'br-private', address: '192.168.97.1/24', cidr: '192.168.97.0/24', detail: 'Router address 192.168.97.1', source: 'uci' },
    { label: 'Upstream / WAN', role: 'upstream', device: 'phy1-sta0', address: '10.249.238.92/24', cidr: '10.249.238.0/24', gateway: '10.249.238.174', detail: 'Runtime uplink phy1-sta0', source: 'runtime' },
    { label: 'DHCP pool', role: 'dhcp', interface: 'lan', device: 'br-lan', range: '192.168.1.100 - 192.168.1.249', detail: 'start 100, limit 150, lease 12h', source: 'uci' },
    { label: 'DHCP pool', role: 'dhcp', interface: 'private', device: 'br-private', range: '192.168.97.100 - 192.168.97.249', detail: 'start 100, limit 150, lease 12h', source: 'uci' },
  ],
  reservations: [
    { kind: 'cidr', value: '192.168.2.0/24' },
    { kind: 'gateway', value: '192.168.2.1' },
  ],
  conflicts: [],
};

const mockAddressPlanConflict = {
  clear: false,
  entries: [
    { label: 'Guest / LAN', role: 'guest', interface: 'lan', device: 'br-lan', address: '192.168.1.1/24', cidr: '192.168.1.0/24', detail: 'Router address 192.168.1.1', source: 'uci' },
    { label: 'Management / private', role: 'management', interface: 'private', device: 'br-private', address: '192.168.2.1/24', cidr: '192.168.2.0/24', detail: 'Router address 192.168.2.1', source: 'uci' },
    { label: 'Upstream / WAN', role: 'upstream', device: 'phy1-sta0', address: '192.168.2.134/24', cidr: '192.168.2.0/24', gateway: '192.168.2.1', detail: 'Runtime uplink phy1-sta0', source: 'runtime' },
  ],
  reservations: [
    { kind: 'cidr', value: '192.168.2.0/24' },
    { kind: 'gateway', value: '192.168.2.1' },
  ],
  conflicts: [
    {
      code: 'management-upstream-overlap',
      severity: 'error',
      message: 'Management / private subnet 192.168.2.0/24 overlaps upstream network 192.168.2.0/24',
      subjects: ['private', 'upstream:phy1-sta0'],
      remediation: 'Choose a subnet outside the upstream range (pin management with: tollgate network private set-address <a.b.c.1/24>)',
    },
    {
      code: 'reserved-gateway-overlap',
      severity: 'error',
      message: 'Management / private subnet 192.168.2.0/24 contains reserved gateway 192.168.2.1',
      subjects: ['private', 'reserved:192.168.2.1'],
      remediation: 'Choose a subnet that does not contain the reserved gateway, or update the reservation',
    },
  ],
};

const mockConfigSchema = {
  success: true,
  message: 'Configuration schema',
  data: {
    config: [
      { name: 'LogLevel', json_key: 'log_level', type: 'string', description: 'Logging verbosity', default: 'info', required: true, editable: true, enum: ['debug', 'info', 'warn', 'error'] },
      { name: 'Metric', json_key: 'metric', type: 'string', description: 'Metering metric type', default: 'bytes', required: true, editable: true, enum: ['bytes', 'milliseconds'] },
      { name: 'StepSize', json_key: 'step_size', type: 'uint64', description: 'Step size', default: 22020096, required: true, editable: true },
      { name: 'Margin', json_key: 'margin', type: 'float64', description: 'Margin factor (0.0-1.0)', default: 0.1, required: false, editable: true, min: 0, max: 1 },
      { name: 'ShowSetup', json_key: 'show_setup', type: 'bool', description: 'Show setup wizard', default: true, required: true, editable: true },
      { name: 'ResellerMode', json_key: 'reseller_mode', type: 'bool', description: 'Buy upstream access from a peer and resell it to customers.', default: true, required: true, editable: true },
      { name: 'SSIDSuffix', json_key: 'ssid_suffix', type: 'string', description: 'Suffix appended to both the guest and private SSIDs.', default: '', required: false, editable: true, max_length: 12 },
      { name: 'PrivateSSIDOperator', json_key: 'private_ssid_operator', type: 'string', description: 'Operator token in the private SSID (Private-<operator>-<suffix>). All TollGate operators share c08r4d0r — a shared pseudonym from cobrador, Spanish and Portuguese for “fee collector.” Empty keeps the stored token; a brand build can override the default. Changing it renames the private network only.', default: '', required: false, editable: true, max_length: 32 },
      { name: 'PrivateSSID', json_key: 'private_ssid', type: 'string', description: 'Private network (management) SSID. Empty keeps the SSID the router minted at setup.', default: '', required: false, editable: true },
      { name: 'PrivateKey', json_key: 'private_key', type: 'string', description: 'Private network WPA passphrase (8-63 characters). Empty keeps the passphrase the router already has. Write-only.', default: '', required: false, editable: true, secret: true },
      { name: 'PrivateEncryption', json_key: 'private_encryption', type: 'string', description: 'Private network encryption.', default: 'psk2+ccmp', required: true, editable: true, enum: ['psk2+ccmp', 'psk2+tkip+ccmp', 'psk-mixed+ccmp'] },
      { name: 'AdminAccess', json_key: 'admin_access', type: 'string', description: 'Which network may reach the administration surfaces.', default: 'both', required: true, editable: true, enum: ['br-private', 'br-mgmt', 'both', 'loopback-only'] },
      { name: 'AcceptedMints', json_key: 'accepted_mints', type: 'array', description: 'Accepted Cashu mints', required: true, editable: true, children: [
        { name: 'URL', json_key: 'url', type: 'string', description: 'Mint URL', required: true, editable: true },
        { name: 'PricePerStep', json_key: 'price_per_step', type: 'uint64', description: 'Price per step in sats', default: 1, required: true, editable: true },
        { name: 'MinBalance', json_key: 'min_balance', type: 'uint64', description: 'Minimum balance (sats)', default: 64, required: true, editable: true },
        { name: 'BalanceTolerancePercent', json_key: 'balance_tolerance_percent', type: 'uint64', description: 'Tolerance percentage for balance checks', default: 10, required: true, editable: true },
        { name: 'PayoutIntervalSeconds', json_key: 'payout_interval_seconds', type: 'uint64', description: 'Seconds between payout rounds', default: 60, required: true, editable: true },
        { name: 'MinPayoutAmount', json_key: 'min_payout_amount', type: 'uint64', description: 'Minimum payout amount in sats', default: 128, required: true, editable: true },
        { name: 'PriceUnit', json_key: 'price_unit', type: 'string', description: 'Price unit', default: 'sat', required: true, editable: true },
        { name: 'MinPurchaseSteps', json_key: 'purchase_min_steps', type: 'uint64', description: 'Minimum purchase steps', default: 1, required: true, editable: true, min: 1 },
      ]},
      { name: 'UpstreamDetector', json_key: 'upstream_detector', type: 'object', description: 'Upstream gateway detector', required: true, editable: true, children: [
        { name: 'ProbeTimeout', json_key: 'probe_timeout', type: 'duration', description: 'Timeout for each probe', default: '10s', required: true, editable: true },
        { name: 'ProbeRetryCount', json_key: 'probe_retry_count', type: 'int', description: 'Number of probe retries', default: 3, required: true, editable: true },
        { name: 'ProbeRetryDelay', json_key: 'probe_retry_delay', type: 'duration', description: 'Delay between retries', default: '2s', required: true, editable: true },
        { name: 'RequireValidSignature', json_key: 'require_valid_signature', type: 'bool', description: 'Require valid NIP-70 signature', default: true, required: true, editable: true },
        { name: 'IgnoreInterfaces', json_key: 'ignore_interfaces', type: 'array', description: 'Interfaces to ignore', default: ['lo', 'docker0', 'br-lan', 'hostap0'], required: false, editable: true, children: [{ type: 'string' }] },
        { name: 'OnlyInterfaces', json_key: 'only_interfaces', type: 'array', description: 'Only probe these interfaces (empty = all)', default: [], required: false, editable: true, children: [{ type: 'string' }] },
        { name: 'DiscoveryTimeout', json_key: 'discovery_timeout', type: 'duration', description: 'Deduplication window', default: '5m0s', required: true, editable: true },
      ]},
      { name: 'UpstreamWifi', json_key: 'upstream_wifi', type: 'object', description: 'Upstream Wi-Fi scanning', required: true, editable: true, children: [
        { name: 'ScanIntervalSeconds', json_key: 'scan_interval_seconds', type: 'int', description: 'Seconds between full Wi-Fi scans', default: 300, required: true, editable: true, min: 10, max: 3600 },
        { name: 'FastCheckSeconds', json_key: 'fast_check_seconds', type: 'int', description: 'Seconds between signal checks', default: 30, required: true, editable: true, min: 5, max: 300 },
        { name: 'ManualPauseSeconds', json_key: 'manual_pause_seconds', type: 'int', description: 'Seconds to pause scanning after manual changes', default: 120, required: true, editable: true, min: 10, max: 600 },
      ]},
      { name: 'ProfitShare', json_key: 'profit_share', type: 'array', description: 'Profit sharing config', required: true, editable: true, children: [
        { name: 'Factor', json_key: 'factor', type: 'float64', description: 'Share ratio (0.0-1.0)', required: true, editable: true, min: 0, max: 1 },
        { name: 'Identity', json_key: 'identity', type: 'string', description: 'Identity name', required: true, editable: true },
      ]},
    ],
    identities: [],
  },
};

const mockConfigGet = {
  success: true,
  message: 'Configuration retrieved',
  data: {
    config: {
      config_version: 'v0.0.7',
      log_level: 'info',
      metric: 'bytes',
      step_size: 22020096,
      margin: 0.1,
      show_setup: true,
      reseller_mode: true,
      ssid_suffix: '',
      private_ssid_operator: 'c08r4d0r',
      private_ssid: 'Private-c08r4d0r-MOCK',
      private_encryption: 'psk2+ccmp',
      admin_access: 'both',
      accepted_mints: [
        { url: 'https://testnut-compat.mints.orangesync.tech', min_balance: 64, balance_tolerance_percent: 10, payout_interval_seconds: 60, min_payout_amount: 128, price_per_step: 1, price_unit: 'sats', purchase_min_steps: 0 },
      ],
      profit_share: [
        { factor: 0.8, identity: 'owner' },
        { factor: 0.2, identity: 'treasury' },
      ],
      upstream_detector: {
        probe_timeout: '10s',
        probe_retry_count: 3,
        probe_retry_delay: '2s',
        require_valid_signature: true,
        ignore_interfaces: ['lo', 'docker0', 'br-lan', 'hostap0'],
      },
      upstream_wifi: {
        enabled: false,
        ssid: '',
        passphrase: '',
        encryption: 'none',
        radio: '',
        manual_pause_seconds: 120,
        vendor_ie_discovery: true,
      },
    },
    identities: {
      config_version: 'v0.0.1',
      owned_identities: [{ name: 'router', privatekey: '' }],
      public_identities: [
        { name: 'owner', lightning_address: 'owner@example.com', pubkey: 'synthetic-owner-pubkey' },
        { name: 'treasury', lightning_address: 'treasury@example.com', pubkey: 'synthetic-treasury-pubkey' },
        { name: 'venue', lightning_address: 'venue@example.com' },
      ],
    },
    // Which write-only fields have a stored value. The module reports this
    // INSTEAD of the value (`private_key` is blanked on every read path), and
    // the board's passphrase input is prefilled from nothing because of it.
    secret_set: { private_key: true },
  },
};

const mockWalletBalance = {
  success: true,
  message: 'Total wallet balance: 14250 sats',
  data: { balance: 14250 },
};

const mockWalletInfo = {
  success: true,
  message: 'Wallet info - Total: 14250 sats across 1 mints',
  data: {
    total_balance: 14250,
    mint_count: 1,
    mint_balances: { 'https://testnut-compat.mints.orangesync.tech': 14250 },
  },
};

const mockStatus = {
  success: true,
  message: 'Service status retrieved',
  data: {
    running: true,
    version: { version: '0.7.0-dev', commit: 'abc1234', build_date: '2025-01-15' },
    uptime: '72h15m30s',
    config_ok: true,
    wallet_ok: true,
    network_ok: true,
  },
};

const mockHealth = {
  success: true,
  message: 'healthy',
  data: {
    status: 'ok',
    version: '0.7.0-dev',
    config_ok: true,
    wallet_ok: true,
    uptime: '72h15m30s',
  },
};

// Owner-setup scenarios use the same daemon response shapes as a real router.
// The only persisted join fact is the SSID, never its passphrase.
function ownerScenario(): string {
  return new URLSearchParams(window.location.search).get('mockInternet') || '';
}

function joinedSSID(): string {
  return window.sessionStorage.getItem('tg.mock.joined_ssid') || 'UpstreamWiFi';
}

function ownerInterfaces() {
  if (!ownerScenario()) return interfaceDump;
  const wifi = {
    interface: 'wwan', up: true, l3_device: 'phy0-sta0', proto: 'dhcp',
    'ipv4-address': [{ address: '192.0.2.10', mask: 24 }],
    route: [{ target: '0.0.0.0', mask: 0, nexthop: '192.0.2.1', metric: 20 }],
  };
  return {
    interface: ['wired', 'equal-routes'].includes(ownerScenario())
      ? [wifi, { ...interfaceDump.interface[1], metric: ownerScenario() === 'equal-routes' ? 20 : 10 }]
      : [wifi],
  };
}

function profitMode(): string {
  return new URLSearchParams(window.location.search).get('mockProfit') || '';
}
function redactMockSecrets(value: any): any {
  if (Array.isArray(value)) return value.map(redactMockSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    /^(password|privatekey|private_key|passphrase|token)$/.test(key) && typeof item === 'string' && item ? '[withheld]' : redactMockSecrets(item)]));
}
function profitRecord(call: Record<string, unknown>) {
  const calls = JSON.parse(sessionStorage.getItem('tg.mock.profit_writes') || '[]');
  calls.push(redactMockSecrets(call));
  sessionStorage.setItem('tg.mock.profit_writes', JSON.stringify(calls));
}
function currentMockConfig() {
  return JSON.parse(sessionStorage.getItem('tg.mock.profit_config') || JSON.stringify(mockConfigGet));
}
function saveMockConfig(config: any) {
  const clean = JSON.parse(JSON.stringify(config));
  function clear(value: any) { if (!value || typeof value !== 'object') return; for (const key of Object.keys(value)) { if (/^(password|privatekey|private_key|passphrase|token)$/.test(key) && typeof value[key] === 'string') value[key] = ''; else clear(value[key]); } }
  clear(clean); sessionStorage.setItem('tg.mock.profit_config', JSON.stringify(clean));
}
function readMockConfig() {
  const next = currentMockConfig();
  const reads = Number(sessionStorage.getItem('tg.mock.profit_reads') || '0') + 1;
  sessionStorage.setItem('tg.mock.profit_reads', String(reads));
  if (profitMode() === 'address-conflict' && reads >= 3) next.data.identities.public_identities[0].lightning_address = 'changed-elsewhere@example.com';
  return next;
}

function privateAction(action: string, address?: string) {
  const calls = JSON.parse(sessionStorage.getItem('tg.mock.maintenance_writes') || '[]');
  calls.push(action === 'address' ? { method: 'private_set_address', address } : `private_${action}`);
  sessionStorage.setItem('tg.mock.maintenance_writes', JSON.stringify(calls));
  if (maintenanceMode() === 'uncertain') throw new Error('connection reset');
  return { success: true, message: action === 'address' ? 'Address pinned; reconnect.' : 'Wireless command completed' };
}
function maintenanceMode() { return new URLSearchParams(location.search).get('mockMaintenance') || ''; }
function maintenanceAction(action: string) {
  const calls = JSON.parse(sessionStorage.getItem('tg.mock.maintenance_writes') || '[]');
  calls.push(`service_${action}`);
  sessionStorage.setItem('tg.mock.maintenance_writes', JSON.stringify(calls));
  if (maintenanceMode() === 'uncertain') throw new Error('connection reset');
  if (maintenanceMode() === 'refused') return { success: false, error: 'partial service failure' };
  sessionStorage.setItem('tg.mock.service_stopped', action === 'stop' ? '1' : '0');
  return { success: true };
}

function policyMode(): string { return new URLSearchParams(location.search).get('mockPolicy') || ''; }
function mockInternetPolicy() {
  const mode = policyMode();
  if (mode === 'old-plugin') throw new Error('method not found');
  if (mode === 'unavailable') throw new Error('status unavailable');
  const reads = Number(sessionStorage.getItem('tg.mock.policy_reads') || '0') + 1;
  sessionStorage.setItem('tg.mock.policy_reads', String(reads));
  const saved = sessionStorage.getItem('tg.mock.policy_enabled');
  const enabled = saved === null ? !['', 'disabled', 'uncertain', 'conflict'].includes(mode) : saved === '1';
  const state = (name: string, health = 'online', reason = '') => ({ interface: name, link_up: true, health, reason });
  const profile = {
    success: true, supported: true, enabled: mode === 'conflict' && reads >= 2 ? true : enabled,
    controller_running: enabled && mode !== 'stopped', policy: 'ethernet-first', check_method: 'bound-dns-http',
    ipv4: { active: mode === 'wifi' ? 'wwan' : 'wan', primary: state('wan'), backup: state('wwan') },
    ipv6: { active: mode === 'split' ? 'wwan6' : 'none', primary: state('wan6', 'offline'), backup: state('wwan6', 'offline', 'not-configured') },
  };
  if (mode === 'wifi') profile.ipv4.primary = state('wan', 'offline', 'no-http');
  if (mode === 'backup-blocked') profile.ipv4.backup = state('wwan', 'offline', 'captive-or-blocked');
  if (mode === 'checking') profile.ipv4.backup = state('wwan', 'checking');
  if (mode === 'backup-unknown') profile.ipv4.backup = state('wwan', 'unavailable');
  if (mode === 'split') profile.ipv6.backup = state('wwan6');
  if (mode === 'ipv4-backup') {
    profile.ipv4.active = 'wwan'; profile.ipv4.primary = state('wan', 'offline', 'no-http');
    profile.ipv6.backup = state('wwan6', 'unavailable', 'ipv6-backup-unsupported');
    Object.assign(profile.ipv6, { backup_supported: false });
  }
  if (mode === 'profile-issue') Object.assign(profile, { error: 'Profile changed outside TollGate; review it before another change.' });
  if (mode === 'unsupported-issue') Object.assign(profile, { supported: false, enabled: false, controller_running: false, error: 'Previous change is unconfirmed. Inspect the protected backup before another action.' });
  return profile;
}
function mockSetInternetPolicy(params: Record<string, any>) {
  if (typeof params.enabled !== 'boolean') return { success: false, error: 'enabled must be boolean' };
  const calls = JSON.parse(sessionStorage.getItem('tg.mock.policy_writes') || '[]');
  calls.push({ enabled: params.enabled });
  sessionStorage.setItem('tg.mock.policy_writes', JSON.stringify(calls));
  if (policyMode() === 'uncertain') throw new Error('connection reset');
  sessionStorage.setItem('tg.mock.policy_enabled', params.enabled ? '1' : '0');
  return { success: true };
}

export function mockUbusCall(
  obj: string,
  method: string,
  _params: Record<string, any> = {}
): Promise<any> {
  const key = `${obj}.${method}`;

  const handlers: Record<string, () => any> = {
    'session.access': () => ({ access: true }),
    'system.board': () => board,
    'system.info': () => info(),
    'system.password_set': () => {
      // The admin board's forced password choice goes through here. Record the
      // call (username + length only) and answer like rpcd does.
      if (_params?.username !== 'root') throw new Error('username is required');
      recordAdminPasswordSet(String(_params.username), String(_params?.password ?? ''));
      return {};
    },
    'network.interface.dump': () => ownerInterfaces(),
    // rpcd exposes the wireless object under the `network.` namespace (see
    // openwrt/rpcd/tollgate_acl.json: "network.wireless": ["status","reload"]).
    // The admin WiFi page calls it that way; keep the short aliases too.
    'network.wireless.status': () => wirelessStatus,
    'network.wireless.reload': () => ({}),
    'wireless.status': () => wirelessStatus,
    'wireless.reload': () => ({}),
    'dhcp.ipv4leases': () => dhcpLeases,
    'uci.get': () => {
      if (_params?.config === 'tollgate' && _params?.section === 'lnurl') {
        return { value: { lnurl: `lnurlp://pay.${BRAND.id}.com/.well-known/lnurlp/root` } };
      }
      if (_params?.config === 'system') return { values: { cfgSystem: { '.name': 'cfgSystem', '.type': 'system', hostname: sessionStorage.getItem('tg.mock.hostname') || board.hostname } } };
      return {};
    },
    'uci.set': () => {
      recordUciSet(_params?.config, _params?.section);
      if (_params?.config === 'system' && _params?.values?.hostname) sessionStorage.setItem('tg.mock.hostname', _params.values.hostname);
      return {};
    },
    'uci.commit': () => ({}),

    // tollgate --json methods
    'tollgate.internet_policy_get': async () => {
      sessionStorage.setItem('tg.mock.policy_requests', String(Number(sessionStorage.getItem('tg.mock.policy_requests') || '0') + 1));
      const delay = Number(new URLSearchParams(location.search).get('mockPolicyDelay'));
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, Math.min(delay, 25000)));
      return mockInternetPolicy();
    },
    'tollgate.internet_policy_set': () => mockSetInternetPolicy(_params),
    'tollgate.auth_status': () => ({ internet_policy_supported: policyMode() !== 'old-plugin', ...mockCredentialStatus(), service_restart_supported: profitMode() !== 'old-plugin' && maintenanceMode() !== 'old-plugin', service_controls_supported: maintenanceMode() !== 'old-plugin', private_network_supported: maintenanceMode() !== 'old-plugin', private_address_supported: maintenanceMode() !== 'old-plugin' }),
    'tollgate.admin_credential_claim': () => {
      // The board finished the forced password choice: the marker is the last
      // thing to drop. `?mockClaimFail=1` models a router that will not let go
      // of it (the fail-closed branch: the board must stay shut).
      if (typeof window !== 'undefined' && window.location
          && new URLSearchParams(window.location.search).get('mockClaimFail') === '1') {
        return {
          success: false,
          provisional: true,
          error: 'the provisional credential marker could not be removed',
        };
      }
      recordCredentialClaim();
      return {
        success: true,
        provisional: false,
        message: 'the admin credential is now the operator’s own',
      };
    },
    'tollgate.config_schema': () => mockConfigSchema,
    'tollgate.config_get': () => readMockConfig(),
    'tollgate.config_set': () => {
      const key = String(_params?.key ?? '');
      const value = String(_params?.value ?? '');
      // A secret is NEVER echoed back: the module answers `Set private_key
      // (value withheld)` and withholds it from `data` too, and the mock has to
      // do the same or the board's write-only rendering would never be
      // exercised. Record the call first (key + length only, never the value)
      // so a browser test can prove the board SENT it without the secret ever
      // being rendered into the page.
      recordConfigSet(key, value);
      if (key.startsWith('identities.public_identities.')) {
        profitRecord({ method: 'config_set', key, value });
        const index = Number(key.split('.')[2]);
        const current = currentMockConfig();
        current.data.identities.public_identities[index].lightning_address = value;
        saveMockConfig(current);
        if (profitMode() === 'address-uncertain') return { success: false, error: 'Persistence failed after memory changed' };
      }

      if (mockThrowKey() === key) {
        throw new Error('ubus: call failed (connection reset by peer)');
      }
      if (mockRefusedKey() === key) return refusedReply(key, value);
      const secret = key === 'private_key';
      return {
        success: true,
        message: secret
          ? `Set ${key} (value withheld); runtime: 1 applied`
          : `Set ${key} = ${value} (restart tollgate-wrt to apply); runtime: 1 applied`,
        data: {
          key,
          ...(secret ? {} : { value }),
          applied: [{ setting: key, status: 'applied' }],
        },
      };
    },
    // The wholesale save reports per setting what happened, exactly like
    // `config_set` (see the module's `data.applied`): the board renders a
    // declined or failed step from this array, so the mock mirrors its shape.
    'tollgate.config_save': () => {
      if (mockRefusedKey() === 'config_save') return refusedReply('admin_access', 'br-mgmt', true);
      const config = JSON.parse(String(_params.json));
      profitRecord({ method: 'config_save', config });
      const current = currentMockConfig(); current.data.config = config; saveMockConfig(current);
      return { success: true, message: 'Configuration saved', data: { applied: [{ setting: 'configuration', status: 'applied' }] } };
    },
    'tollgate.private_network_get': () => ({ success: true, address: '10.9.8.1', pinned_address: '', radio0: 'Configured enabled', radio1: 'Configured enabled' }),
    'tollgate.private_enable': () => privateAction('enable'),
    'tollgate.private_disable': () => privateAction('disable'),
    'tollgate.private_set_address': () => privateAction('address', String(_params.address)),
    'tollgate.service_start': () => maintenanceAction('start'),
    'tollgate.service_stop': () => maintenanceAction('stop'),
    'tollgate.service_restart': () => {
      if (new URLSearchParams(location.search).has('mockMaintenance')) return maintenanceAction('restart');
      profitRecord({ method: 'service_restart' });
      if (profitMode() === 'restart-uncertain') throw new Error('connection reset');
      if (profitMode() === 'restart-failed') return { success: false, error: 'Partial restart' };
      return { success: true, message: 'Restart commands completed' };
    },
    'tollgate.config_save_identities': () => ({ success: true, message: 'Identities saved (restart tollgate-wrt to apply)' }),
    'tollgate.wallet_balance': () => mockWalletBalance,
    'tollgate.wallet_info': () => mockWalletInfo,
    'tollgate.wallet_fund': () => ({
      success: true,
      message: `Successfully funded wallet with ${_params.amount || 100} sats`,
      data: { amount_received: _params.amount || 100 },
    }),
    'tollgate.wallet_drain_cashu': () => ({
      success: true,
      message: 'Successfully drained 14250 sats from 1 mints',
      data: {
        success: true,
        tokens: [{ mint_url: 'https://testnut-compat.mints.orangesync.tech', balance_sats: 14250, token: 'cashuAeyJ0b2tlbiI6Im1vY2sifQ' }],
        total_sats: 14250,
      },
    }),
    'tollgate.status': async () => {
      if (sessionStorage.getItem('tg.mock.service_stopped') === '1') return { success: false, error: 'service unavailable' };
      const delay = Number(new URLSearchParams(window.location.search).get('mockStatusDelay'));
      const result = ownerScenario() === 'unknown'
        ? { success: false, error: 'Status check unavailable' }
        : { ...mockStatus, data: { ...mockStatus.data, network_ok: ownerScenario() !== 'offline' } };
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(delay, 1000)));
      return result;
    },
    'tollgate.health': () => sessionStorage.getItem('tg.mock.service_stopped') === '1' ? { success: false } : mockHealth,
    'tollgate.ui_links': () => mockUiLinks(),
    'tollgate.address_plan': () => {
      const conflict = typeof window !== 'undefined' && window.location
        && new URLSearchParams(window.location.search).get('mockConflict') === '1';
      const plan = conflict ? mockAddressPlanConflict : mockAddressPlanClear;
      return {
        success: true,
        message: plan.clear ? 'Address plan is clear: no address conflicts detected' : 'Address plan has 2 address conflict(s)',
        data: plan,
      };
    },
    'tollgate.upstream_scan': () => ({
      success: true,
      message: 'Found 3 network(s)',
      data: [
        { ssid: '!TollGate-AB12', signal: -42, encryption: 'none', bssid: 'AA:BB:CC:DD:EE:01', radio: 'radio0', is_tollgate: true, price_per_step: 1, step_size: 22020096, is_reseller: true, has_internet: true, open_network: true, mint_url: 'https://mint.minibits.cash/Bitcoin', pubkey: 'aa'.repeat(32) },
        { ssid: '!TollGate-CD34', signal: -66, encryption: 'none', bssid: 'AA:BB:CC:DD:EE:02', radio: 'radio0', is_tollgate: true, price_per_step: 2, step_size: 22020096, is_reseller: false, has_internet: true, open_network: true, mint_url: 'https://mint.example.org', pubkey: 'bb'.repeat(32) },
        { ssid: 'UpstreamWiFi', signal: -45, encryption: 'WPA2', bssid: 'AA:BB:CC:DD:EE:FF', radio: 'radio0' },
        { ssid: 'NeighborNet', signal: -72, encryption: 'WPA2', bssid: '11:22:33:44:55:66', radio: 'radio0' },
        { ssid: 'OpenNet', signal: -80, encryption: 'none', bssid: '77:88:99:AA:BB:CC', radio: 'radio1', band: '5g' },
        ...(ownerScenario() === 'self-scan' ? [{ ssid: `${BRAND.id}-5g`, signal: -25, encryption: 'none', bssid: '00:00:00:00:00:01', radio: 'radio1' }] : []),
      ],
    }),
    'tollgate.upstream_connect': () => {
      if (ownerScenario() === 'join-failed') return { success: false, error: 'Could not join this network' };
      window.sessionStorage.setItem('tg.mock.joined_ssid', String(_params.ssid));
      return { success: true, message: `Connected to '${_params.ssid}'` };
    },
    'tollgate.upstream_list': () => ({
      success: true,
      message: '1 upstream STA(s) configured',
      data: [{ ssid: joinedSSID(), status: 'ACTIVE', radio: 'radio0', encryption: 'WPA2' }],
    }),
    'tollgate.upstream_remove': () => ({ success: true, message: `Removed upstream '${_params.ssid}'` }),
    'tollgate.upstream_disconnect': () => ({ success: true, message: "Stopped peering; fell back to 'HomeWiFi'" }),
    'tollgate.upstream_known': () => ({
      success: true,
      message: '2 TollGates discovered across 4 scans',
      data: {
        total_scans: 4,
        tollgate_count: 2,
        regular_count: 3,
        known_tollgates: [
          { ssid: '!TollGate-AB12', bssid: 'AA:BB:CC:DD:EE:01', best_signal: -42, price_per_step: 1, step_size: 22020096, last_seen: new Date().toISOString() },
          { ssid: '!TollGate-CD34', bssid: 'AA:BB:CC:DD:EE:02', best_signal: -66, price_per_step: 2, step_size: 22020096, last_seen: new Date(Date.now() - 3600000).toISOString() },
        ],
      },
    }),
    'tollgate.upstream_status': () => ({
      success: true,
      message: '1 active peer session(s)',
      data: [{
        gateway_ip: '10.0.0.1',
        interface_name: 'upstream_tollgate_ab12',
        pubkey: 'aa'.repeat(32),
        mint_url: 'https://mint.minibits.cash/Bitcoin',
        metric: 'bytes',
        price_per_step: 1,
        price_unit: 'sat',
        step_size: 22020096,
        total_allotment: 44040192,
        total_spent_sats: 2,
        usage: 12000000,
        remaining: 32040192,
        status: 'active',
        bootstrap_phase: 'complete',
        bootstrap_active: false,
      }],
    }),
  };

  const handler = handlers[key];
  if (!handler) {
    return Promise.reject(new Error(`mock: unknown call ${key}`));
  }

  return Promise.resolve(handler());
}

export function mockLogin(username: string, _password: string): Promise<any> {
  return Promise.resolve({
    ubus_rpc_session: MOCK_SESSION,
    username,
    expires: 3600,
  });
}

// mockCredentialStatus answers the `tollgate auth_status` probe with the
// router's root credential STATE. Default `set` (a normally provisioned
// router). A test or a demo can ask for another state with the URL query
// `?mockCredentialState=empty` — which is how the board's fail-closed screen
// is exercised end-to-end (admin/tests/admin-credential-guard.spec.mjs)
// without a router.
//
// `?mockProvisional=1` additionally reports the install-time provisional marker
// (the credential was GENERATED, not chosen), which is what drives the forced
// password choice at first login. Claiming it (the board's
// `admin_credential_claim`) clears the fact, so a reload models a router whose
// /etc/tollgate/admin-credential-provisional is gone.
export function mockCredentialStatus(): {
  state: string;
  password_set: boolean;
  username: string;
  provisional: boolean;
  private_wifi_provisional: boolean;
} {
  let state = 'set';
  if (typeof window !== 'undefined' && window.location) {
    const asked = new URLSearchParams(window.location.search).get(
      'mockCredentialState'
    );
    if (asked) state = asked.toLowerCase();
  }
  if (state !== 'set' && state !== 'locked' && state !== 'empty') {
    state = 'unknown';
  }
  return {
    state,
    password_set: state === 'set',
    username: 'root',
    provisional: mockProvisionalConfigured() && !provisionalAlreadyClaimed(),
    private_wifi_provisional:
      mockWifiProvisionalConfigured() && !provisionalAlreadyClaimed(),
  };
}

export function mockSessionId(): string {
  return MOCK_SESSION;
}

// mockUiLinks answers the `tollgate ui_links` method with the shape the router
// prints for `tollgate ui links --json`: an `entry_ui` name and one entry per
// UI carrying the url it answers on plus, when there is none, the reason.
//
// A demo/test can ask for the no-link answer with the URL query
// `?mockUiLinks=none`, which is how the "no dead button, show the reason"
// branch is exercised without a router.
export function mockUiLinks(): {
  entry_ui: string;
  links: {
    board: { url: string; port: string; tls_port: string; reason: string };
    luci: { url: string; port: string; tls_port: string; reason: string };
  };
} {
  let mode = 'default';
  if (typeof window !== 'undefined' && window.location) {
    const asked = new URLSearchParams(window.location.search).get('mockUiLinks');
    if (asked) mode = asked.toLowerCase();
  }

  const board = {
    url: `https://${BRAND.id}-gw1.lan/`,
    port: '8080',
    tls_port: '443',
    reason: '',
  };

  if (mode === 'none') {
    return {
      entry_ui: 'board',
      links: {
        board,
        luci: {
          url: '',
          port: '8090',
          tls_port: '8443',
          reason: 'no HTTPS listener on 8443',
        },
      },
    };
  }

  // Default: the board owns the entry pair, LuCI answers its own pair and its
  // identity covers this router, so the cross-link is advertised.
  return {
    entry_ui: 'board',
    links: {
      board,
      luci: {
        url: `https://${BRAND.id}-gw1.lan:8443/`,
        port: '8090',
        tls_port: '8443',
        reason: '',
      },
    },
  };
}
