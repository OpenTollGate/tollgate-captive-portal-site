import { useState, useEffect } from 'preact/hooks';
import { useRoute, navigate, type Route } from '../lib/router';
import { getSessionUser, logout as doLogout, fetchUiLinks } from '../lib/ubus';
import type { UiLinks } from '../lib/ui-links';
import BrandLogo from './brand-logo';
import ParticleBg from './particle-bg';
import UiCrossLink from './ui-cross-link';
import LanguageSwitcher from './language-switcher';
import CobradorMark from './cobrador-mark';
import Dashboard from '../routes/dashboard';
import Wifi from '../routes/wifi';
import Peering from '../routes/peering';
import Devices from '../routes/devices';
import Settings from '../routes/settings';
import Wallet from '../routes/wallet';
import AddressPlan from '../routes/address-plan';
import Maintenance from '../routes/maintenance';


function IconDashboard() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}

function IconWifi() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M5 12.55a11 11 0 0 1 14.08 0" />
      <path d="M1.42 9a16 16 0 0 1 21.16 0" />
      <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
      <circle cx="12" cy="20" r="1" fill="currentColor" />
    </svg>
  );
}

function IconPeering() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <circle cx="7" cy="8" r="3" />
      <circle cx="17" cy="16" r="3" />
      <path d="M9.5 10.2l5 3.6M10.5 16H5a3 3 0 0 1-3-3V7" />
      <path d="M13.5 8l4.5-3M19 12v1" />
    </svg>
  );
}

function IconDevices() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="17" x2="12" y2="21" />
    </svg>
  );
}

function IconSettings() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function IconWallet() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M16 12h.01" />
      <path d="M2 10h20" />
    </svg>
  );
}

function IconAddressPlan() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="4" width="18" height="6" rx="1" />
      <rect x="3" y="14" width="18" height="6" rx="1" />
      <circle cx="7" cy="7" r="1" fill="currentColor" />
      <circle cx="7" cy="17" r="1" fill="currentColor" />
      <line x1="11" y1="7" x2="18" y2="7" />
      <line x1="11" y1="17" x2="18" y2="17" />
    </svg>
  );
}

function IconLogout() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

interface NavItem {
  route: Route;
  label: string;
  icon: () => any;
}

const NAV_ITEMS: NavItem[] = [
  { route: 'dashboard', label: 'Home', icon: IconDashboard },
  { route: 'wifi', label: 'WiFi', icon: IconWifi },
  { route: 'peering', label: 'Peering', icon: IconPeering },
  { route: 'devices', label: 'Devices', icon: IconDevices },
  { route: 'settings', label: 'Settings', icon: IconSettings },
  { route: 'wallet', label: 'Wallet', icon: IconWallet },
  { route: 'address-plan', label: 'Address Plan', icon: IconAddressPlan },
  { route: 'maintenance', label: 'Maintain', icon: IconSettings },
];

function RouteContent({ route }: { route: Route }) {
  switch (route) {
    case 'dashboard':
      return <Dashboard />;
    case 'wifi':
      return <Wifi />;
    case 'peering':
      return <Peering />;
    case 'devices':
      return <Devices />;
    case 'settings':
      return <Settings />;
    case 'wallet':
      return <Wallet />;
    case 'address-plan':
      return <AddressPlan />;
    case 'maintenance':
      return <Maintenance />;
    default:
      return <Dashboard />;
  }
}

export default function Layout() {
  const route = useRoute();
  const user = getSessionUser() || 'root';
  // The cross-link to the other admin UI is a ROUTER ANSWER: read it from
  // `tollgate ui links` over ubus (never from location.hostname + a guessed
  // port). null while the call is in flight, so nothing dead is shown.
  const [uiLinks, setUiLinks] = useState<UiLinks | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const links = await fetchUiLinks();
      if (!cancelled) setUiLinks(links);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleLogout() {
    doLogout();
    navigate('login');
  }

  return (
    <>
      <ParticleBg />

      {/* Header */}
      <header className="app-header">
        <div className="header-brand">
          <BrandLogo height="26px" marginBottom="0" />
          <span
            className="cobrador-mark-wrap"
            role="img"
            aria-label="What is a c08r4d0r?"
            title="c08r4d0r is a shared pseudonym for TollGate operators. It’s leetspeak for cobrador, Spanish and Portuguese for “fee collector.”"
          >
            <CobradorMark size={22} />
          </span>
          <span className="header-user">{user}</span>
        </div>
        <div className="header-actions">
          <LanguageSwitcher compact />
          <UiCrossLink payload={uiLinks} />
          <button className="btn-logout" onClick={handleLogout}>
            <IconLogout />
            <span>Logout</span>
          </button>
        </div>
      </header>

      {/* Content */}
      <main className="app-content">
        <RouteContent route={route} />
      </main>

      <nav className="app-nav">
        {NAV_ITEMS.map((item) => {
          const active = route === item.route;
          return (
            <button
              key={item.route}
              onClick={() => navigate(item.route)}
              className={`nav-item ${active ? 'nav-item-active' : ''}`}
            >
              <item.icon />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
