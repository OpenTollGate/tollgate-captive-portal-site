import { useState } from 'preact/hooks';
import { ubusCall } from '../lib/ubus';
import BrandLogo from '../components/brand-logo';
import ParticleBg from '../components/particle-bg';

// Forced after authentication when a router has credentials but no owner payout
// destination (for example, an upgraded installation). This is separate from
// the pre-auth first-run password choice because the latter is deliberately
// unavailable after its provisional marker is removed.
export default function OwnerLightningChoicePage({ onSaved }: { onSaved: () => void }) {
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: Event) {
    event.preventDefault();
    if (!address.trim()) {
      setError("Enter the owner's Lightning address.");
      return;
    }
    setError('');
    setBusy(true);
    try {
      await ubusCall('tollgate', 'config_set_owner_lightning', {
        owner_lightning_address: address.trim(),
      });
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'The router could not save the owner payout address.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <ParticleBg />
    <div style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }}>
      <form onSubmit={submit} style={{ width: '100%', maxWidth: '420px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <BrandLogo height="44px" />
        <h2 style={{ margin: 0 }}>Owner payout setup required</h2>
        <p style={{ margin: 0, color: 'var(--text-dim)', lineHeight: 1.5 }}>
          Set your Lightning address before using the admin board. Until it is set, all payout revenue is redirected to the development split.
        </p>
        <div className="input-group">
          <label className="input-label" htmlFor="owner-lightning-address">Owner Lightning address</label>
          <input id="owner-lightning-address" className="input" type="text" value={address} onInput={(e) => setAddress((e.target as HTMLInputElement).value)} placeholder="you@wallet.example" autocomplete="off" autoFocus />
        </div>
        {error && <div className="error-text">{error}</div>}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
      </form>
    </div>
  </>;
}
