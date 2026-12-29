// external
import { useState, useRef, useEffect } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import classNames from 'classnames';

// internal
import Background from './components/Background.jsx'
import Cashu from './components/Cashu.jsx'
import Lightning from './components/Lightning.jsx'
import GatewayObjectivePicker from './components/GatewayObjectivePicker.jsx'
import { Error } from './components/Status.jsx';
import DemoBanner from './components/DemoBanner.jsx';
import { AccessGrantedIcon, RadioButtonIcon, ErrorIcon } from './components/Icon.jsx'

// helpers
import { fetchTollgateData, fetchOwnerPayoutStatus, getStepSizeValues, getTollgateBaseUrl, getPortalBaseUrl } from './helpers/tollgate.js'
import { probeLightningCapability } from './helpers/lightning.js'

// styles and assets
import './App.scss'

// import the tollgate logos
import logoWhite from './assets/logo/TollGate_Logo-C-white.png';
import logoBlack from './assets/logo/TollGate_Logo-C-black.png';
import cobradorLogoWhite from './assets/brand/cobrador/logo-white.png';

// main component
const THEME_LOGO_WHITE = import.meta.env.VITE_THEME === 'cobrador-island' ? cobradorLogoWhite : logoWhite;

export const App = () => {
  const { t, ready } = useTranslation();
  const [method, setMethod] = useState('cashu');
  const [tollgateDetails, setTollgateDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [lightningAvailable, setLightningAvailable] = useState(null);
  const [ownerLightningSet, setOwnerLightningSet] = useState(null);
  const retryIntervalRef = useRef(null);

  // probe the backend once for lightning support; the tab stays disabled until
  // the probe confirms the gateway exposes a working /ln-invoice endpoint
  useEffect(() => {
    let active = true;
    probeLightningCapability().then((result) => {
      if (active) setLightningAvailable(!!result.supported);
    });
    return () => {
      active = false;
    };
  }, []);

  // The payout setup status is intentionally independent from the purchase
  // flow. A missing endpoint means an older backend, not proof that the owner
  // omitted their LNURL, so only an explicit false renders the alert.
  useEffect(() => {
    let active = true;
    fetchOwnerPayoutStatus().then((set) => {
      if (active) setOwnerLightningSet(set);
    });
    return () => { active = false; };
  }, []);

  // initial data fetch on translation ready
  useEffect(() => {
    if (ready) {
      const fetch = async () => {
        setLoading(true);
        const response = await fetchTollgateData(t);

        if (!response.status) {
          setRetrying(true);
          setError(response);
        } else {
          setTollgateDetails(response);
        }

        setLoading(false);
      };

      fetch();

      // cleanup on unmount
      return () => {
        if (retryIntervalRef.current) {
          clearInterval(retryIntervalRef.current);
        }
      };
    }
  }, [ready]);

  // set up retry mechanism when there's an error
  useEffect(() => {
    // only set up retry if there's an error and no existing retry interval
    if (!error || tollgateDetails || retryIntervalRef.current) {
      return;
    }

    console.log('setting up retry interval for tollgate details');
    setRetrying(true);

    // set up the retry interval
    retryIntervalRef.current = setInterval(async () => {
      console.log('retrying to fetch tollgate details...');
      const response = await fetchTollgateData(t);

      // if successful, clear the interval
      if (response.status) {
        clearInterval(retryIntervalRef.current);
        retryIntervalRef.current = null;
        setTollgateDetails(response);
        setRetrying(false);
        setError(false);
      }
    }, 5000);

    // cleanup function
    return () => {
      if (retryIntervalRef.current) {
        clearInterval(retryIntervalRef.current);
        retryIntervalRef.current = null;
      }
    };
  }, [error, tollgateDetails]);

  // main render
  return (
    <div id="tollgate-captive-portal" className="tollgate-captive-portal">
      <DemoBanner />
      <Background />

      <div className="tollgate-captive-portal-interface">
        <Header />

        <div className="tollgate-captive-portal-content">
          <div className="tollgate-captive-portal-content-container">

            <TrustNotice />

            <div className="tollgate-captive-portal-tabs" aria-label={t('tab_aria_label')} data-hidden={!loading && !!error}>
              <Tab type="cashu" method={method} setMethod={setMethod} />
              <Tab type="lightning" method={method} setMethod={setMethod} available={lightningAvailable} />
            </div>

            <div className="tollgate-captive-portal-view">
              {ownerLightningSet === false && (
                <div className="owner-payout-alert" role="alert">
                  <strong>Owner payout address required.</strong> This TollGate has not configured its owner's Lightning address. Until it is set, all payout revenue is redirected to the development split.
                </div>
              )}
              {loading && <Loading />}

              {!loading && error && error.isBackendNotice && <div className="tollgate-captive-portal-error">
                <Error label={error.label} code={error.code} message={error.message} />
                {retrying && <div className="tollgate-captive-portal-retrying">
                  <span className="spinner"></span>
                  {t('retrying')}
                </div>}
              </div>}

              {!loading && error && !error.isBackendNotice && <div className="tollgate-captive-portal-error">
                <Error label={error.label} code={error.code} message={error.message} />
                {retrying && <div className="tollgate-captive-portal-retrying">
                  <span className="spinner"></span>
                  {t('retrying')}
                </div>}
              </div>}

              {/* show cashu or lightning based on selection */}
              {!loading && !error && method === 'cashu' && <Cashu tollgateDetails={tollgateDetails.value} />}
              {!loading && !error && method === 'lightning' && <Lightning tollgateDetails={tollgateDetails.value} />}
            </div>

            {/* Gateway objective picker, pre-purchase: the buyer states how
                their traffic should leave the internet BEFORE paying, because
                the router derives the mix at session start. The component
                renders nothing at all (not even a wrapper) unless the backend
                serves the objectives endpoint, so no dead block is left here. */}
            {!loading && !error && <GatewayObjectivePicker />}

          </div>
        </div>

        <Footer />
      </div>

    </div>
  );
}

// header component showing tollgate logo above container
//
// Two assets, swapped by the palette: the wordmark is white, so on the light
// palette it disappears (white on a near-white ground). A <picture> swaps the
// dark-ink wordmark in under `prefers-color-scheme: light` without JS, keeping
// one code path and no flash.
export const Header = () => {
  const { t } = useTranslation();

  return <div className="tollgate-captive-portal-header">
    <picture>
      <source srcSet={logoBlack} media="(prefers-color-scheme: light)" />
      <img src={THEME_LOGO_WHITE} alt={t('header_image_alt')}></img>
    </picture>
  </div>
}

// tab component for the container header
const Tab = ({ type, method, setMethod, available }) => {
  const { t } = useTranslation();
  const isLightning = type === 'lightning';
  // lightning is gated on the backend capability probe (null = still probing)
  const isDisabled = isLightning && available !== true;

  return <button
    onClick={() => !isDisabled && setMethod(type)}
    data-active={method === type}
    data-disabled={isDisabled}
    className={`tollgate-captive-portal-tabs-tab tollgate-captive-portal-tabs-tab-${type} ellipsis ${isDisabled ? 'disabled' : ''}`}
    label={t(`${type}_tab`)}
    id={`tab-${type}`}
    aria-controls={`tab-${type}`}
    disabled={isDisabled}>
    {isLightning && available === false ? `${t(`${type}_tab`)} (${t('lightning_unavailable')})` : t(`${type}_tab`)}
  </button>
}

// loading component shows a spinner
export const Loading = () => {
  const { t } = useTranslation();

  return <div className="tollgate-captive-portal-loading">
    <span className="spinner big"></span>
    {t('loading')}
  </div>
}

// processing component shows a spinner
export const Processing = ({ label }) => {
  const { t } = useTranslation();

  if (!label || "string" !== typeof label || !label.length) label = t('processing')

  return <div className="tollgate-captive-portal-processing">
    <span className="spinner big"></span>
    {label}
  </div>
}

// shows access granted message if payment succeeded
export const AccessGranted = ({ allocation, metric, onRenew }) => {
  const { t } = useTranslation();
  const [authCompleted, setAuthCompleted] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [liveUsage, setLiveUsage] = useState(null);
  const [usageUnreachable, setUsageUnreachable] = useState(false);

  // Auto-submit the auth form via fetch to complete captive portal authentication.
  // Using fetch instead of form.submit() intercepts the redirect to '/' so the
  // portal UI stays visible — the user is not kicked out and can view their balance.
  // Internet access was already granted by the payment POST in submitToken(); this
  // GET request finalises the captive portal detection flow without navigating away.
  useEffect(() => {
    const timer = setTimeout(() => {
      fetch('/', { method: 'GET' })
        .then(() => setAuthCompleted(true))
        .catch(() => setAuthCompleted(true)); // proceed regardless — auth already granted
    }, 900);
    return () => clearTimeout(timer);
  }, []);

  // Session-expiry heartbeat.
  //
  // NoDogSplash deauthenticates clients when their purchased time/data limit is
  // reached. At that point the client loses internet access, but the portal page
  // (if still open) gives no feedback — the user sees mysterious connection errors.
  //
  // We poll the /usage endpoint (always reachable on port 2121 even for
  // unauthenticated clients — which is exactly why an expired session can buy
  // more time right here, without a Wi-Fi disconnect/reconnect). It returns
  // "used/total" while the session is active, and "-1/-1" once the backend no
  // longer knows the session.
  //
  // The two failure signals are deliberately kept apart:
  //   * a "-1/-1" body is DEFINITIVE — 2 consecutive readings declare expiry;
  //   * a transport/HTTP error is INDETERMINATE — the merchant API may just be
  //     momentarily unreachable, so it never declares expiry (it only raises the
  //     notice below) and polling continues.
  // On expiry the interval is cleared (no leaked timer) and the view the user
  // lands on is actionable: SessionExpired hands control back to the purchase
  // flow in page.
  useEffect(() => {
    if (!authCompleted || sessionExpired) return;

    let expiredReadings = 0;
    let failures = 0;
    let cancelled = false;

    const checkUsage = async () => {
      if (cancelled) return;

      let text;
      try {
        const resp = await fetch(`${getTollgateBaseUrl()}/usage`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        text = await resp.text();
      } catch {
        // indeterminate: an unreachable merchant API is not an expired session
        failures++;
        expiredReadings = 0;
        if (failures >= 2) setUsageUnreachable(true);
        return;
      }

      failures = 0;
      setUsageUnreachable(false);

      if (text.includes('-1/-1')) {
        expiredReadings++;
        if (expiredReadings >= 2) {
          setSessionExpired(true);
          clearInterval(heartbeat);
        }
        return;
      }

      expiredReadings = 0;
      const parts = text.trim().split('/');
      if (parts.length === 2) {
        const used = Number(parts[0]);
        const total = Number(parts[1]);
        if (!isNaN(used) && !isNaN(total) && total > 0 && used >= 0) {
          setLiveUsage({ used, total, remaining: total - used });
        }
      }
    };
    // Fetch immediately so the remaining allocation is visible inline right
    // after payment, before a mobile OS captive-portal sheet can auto-close;
    // the 30s interval keeps it updated while the sheet stays open.
    checkUsage();
    const heartbeat = setInterval(checkUsage, 30000);

    return () => {
      cancelled = true;
      clearInterval(heartbeat);
    };
  }, [authCompleted, sessionExpired]);

  // Buy more time, in page. The merchant API on :2121 answers unauthenticated
  // clients (see the heartbeat comment above), so renewing needs NEITHER a
  // reload/navigation NOR a Wi-Fi disconnect: drop the expired state, stop the
  // heartbeat and hand control back to the payment method, which re-renders its
  // token/purchase UI.
  const handleBuyMoreTime = () => {
    setSessionExpired(false);
    setLiveUsage(null);
    setUsageUnreachable(false);
    setAuthCompleted(false); // the session is gone — nothing left to poll
    if (typeof onRenew === 'function') onRenew();
  };

  if (sessionExpired) {
    return <SessionExpired onBuyMoreTime={handleBuyMoreTime} />;
  }

  // build the persistent standalone balance-page URL from the gateway host.
  // the balance page is served by the portal on :2051 (not the :2121 backend,
  // which has no /portal route).
  //
  // `/balance/` is the canonical address on purpose: it is short enough to
  // retype from memory when the user wants their remaining balance later and
  // the tab is long gone. It resolves without any client state — the backend
  // identifies the client from the request socket (DHCP-lease MAC), so a bare
  // reopened URL works for a MAC-authenticated session. `/balance.html` keeps
  // working for old links and bookmarks.
  const balanceUrl = `${getPortalBaseUrl()}/balance/`;

  return <div className="tollgate-captive-portal-access-granted">
    <div id="captive-portal-access-granted-checkmark" className="tollgate-captive-portal-access-granted-checkmark">
      <AccessGrantedIcon />
    </div>
    <div className="tollgate-captive-portal-access-granted-label">
      <h2>{t('access_granted_title')}</h2>
      <p dangerouslySetInnerHTML={{ __html: t('access_granted_subtitle', { purchased: `<strong>${allocation}</strong>` }) }}></p>

      {/* show the access duration the user purchased */}
      <div className="tollgate-captive-portal-access-granted-duration">
        <span className="tollgate-captive-portal-access-granted-duration-label">
          {t('access_duration_label')}
        </span>
        {/* explicit separator: JSX drops the whitespace between the two spans
            and these classes have no stylesheet rule, which rendered the
            label and the value glued together ("Access purchased21.00 MiB") */}
        {' '}
        <span className="tollgate-captive-portal-access-granted-duration-value">
          {allocation}
        </span>
      </div>

      {/* live usage display — updates every 30s from GET /usage */}
      {liveUsage && (() => {
        const pct = Math.min(100, Math.round((liveUsage.used / liveUsage.total) * 100));
        const remainingPct = 100 - pct;
        const fmtValue = (v) => {
          if (metric === 'milliseconds') {
            if (v >= 3600000) return Math.round(v / 3600000) + ' hours';
            if (v >= 60000) return Math.round(v / 60000) + ' min';
            return Math.round(v / 1000) + ' sec';
          }
          if (v < 1024) return `${v} B`;
          if (v < 1048576) return `${(v / 1024).toFixed(1)} KiB`;
          if (v < 1073741824) return `${(v / 1048576).toFixed(1)} MiB`;
          return `${(v / 1073741824).toFixed(2)} GiB`;
        };
        return (
          <div className="tollgate-captive-portal-access-granted-usage">
            <div className="tollgate-captive-portal-access-granted-usage-bar">
              <div className="tollgate-captive-portal-access-granted-usage-bar-fill" style={{ width: `${remainingPct}%` }} />
            </div>
            <div className="tollgate-captive-portal-access-granted-usage-text">
              {fmtValue(liveUsage.remaining)} remaining of {fmtValue(liveUsage.total)}
            </div>
          </div>
        );
      })()}

      {/* the usage poll could not reach the merchant API — say so instead of
          pretending the session expired (it may well still be alive) */}
      {usageUnreachable && <p
        className="muted small tollgate-captive-portal-usage-unreachable"
        data-testid="usage-unreachable">
        {t('usage_unreachable_notice')}
      </p>}

      {/* link to the persistent balance page so the user can return later.
          `target=_blank` on purpose: the portal must not lose the payment
          screen. The address itself is printed underneath, because the reported
          bug is that once this tab is closed the page is unreachable again — a
          URL the user can retype (or bookmark) is the durable part. */}
      <a
        href={balanceUrl}
        target="_blank"
        rel="noreferrer"
        className="cta tollgate-captive-portal-access-granted-balance-link"
      >
        {t('view_balance')}
      </a>
      <p className="small" data-testid="balance-url-hint">
        {t('balance_link_hint', { url: balanceUrl })}
      </p>
    </div>
  </div>
}

// shown when the heartbeat detects the session has expired.
//
// The session can be renewed HERE: the merchant API on :2121 keeps answering
// unauthenticated clients, so the portal needs no reload and the operator needs
// no Wi-Fi disconnect/reconnect. Reconnecting is kept only as an optional
// fallback hint, never as the required way back online.
const SessionExpired = ({ onBuyMoreTime }) => {
  const { t } = useTranslation();
  return <div
    className="tollgate-captive-portal-access-granted tollgate-captive-portal-session-expired"
    data-testid="session-expired">
    <div className="tollgate-captive-portal-access-granted-checkmark">
      <ErrorIcon />
    </div>
    <div className="tollgate-captive-portal-access-granted-label">
      <h2>{t('session_expired_title')}</h2>
      <p>{t('session_expired_message')}</p>
      <button
        className="cta tollgate-captive-portal-session-expired-buy-more"
        data-testid="buy-more-time"
        onClick={onBuyMoreTime}>
        {t('session_expired_buy_more')}
      </button>
      <p className="small tollgate-captive-portal-session-expired-hint">{t('session_expired_hint')}</p>
    </div>
  </div>
}

// Safety notice, shown before purchase.
//
// The network is never trusted: the customer's own VPN is the only
// confidentiality guarantee, and the portal must not imply the gateway
// provides one. This is a statement about the uplink, not a warranty.
export const TrustNotice = () => {
  const { t } = useTranslation();
  return <div
    className="tollgate-captive-portal-trust-notice"
    role="note"
    data-testid="untrusted-network-notice">
    <p>{t('untrusted_network_notice')}</p>
  </div>
}

// footer component below container
export const Footer = () => {
  const { t } = useTranslation();
  return <div className="tollgate-captive-portal-footer">
    <p><Trans i18nKey="powered_by" components={{ 1: <a href="https://tollgate.me/" target="_blank" rel="noreferrer"></a> }} /></p>
    <p className="tollgate-captive-portal-operator">{t('operator_identity')}</p>
  </div>
}

// mint access options component
export const AccessOptions = ({ pricingInfo, selectedMint, setSelectedMint }) => {
  const { t } = useTranslation();
  return <>
    {/* render a button for each available mint option */}
    {pricingInfo.length > 0 && pricingInfo.map(mint => {
      if (!mint.price || !mint.url) return null;
      let mintAddressStripped = mint.url.replace('https://', '');
      mintAddressStripped = mintAddressStripped.replace('http://', '');

      const stepSizeInfo = getStepSizeValues(mint, t);
      const formattedStepSize = stepSizeInfo ? `${stepSizeInfo.value} ${stepSizeInfo.unit}` : "[step_size_formatted]";
      const pricePerStep = mint.price / (mint.min_steps || 1);
      let mintPriceFormatted = `${pricePerStep.toFixed((pricePerStep % 1 !== 0) ? 2 : 0)} ${mint.unit} / ${formattedStepSize}`;

      return <button
        key={mintAddressStripped}
        // selectedMint is null when the pasted note's mint is not among the
        // advertised options — the purchase page clears the selection and asks
        // the user to pick, so no option may render as active (and the
        // comparison must not dereference null).
        className={classNames('ghost', 'ellipsis', { 'cta active': mint.url === selectedMint?.url })}
        onClick={() => {
          setSelectedMint(mint);
        }}>
        <span className="mint-price ellipsis">
          <RadioButtonIcon />
          {mint.price} {mint.unit}
        </span>
        <span className="mint-meta">
          <span className="mint-meta-address">{mintAddressStripped}</span>
          <span className="mint-meta-price-per-step">{mintPriceFormatted}</span>
        </span>
      </button>
    })}
  </>
}

export default App