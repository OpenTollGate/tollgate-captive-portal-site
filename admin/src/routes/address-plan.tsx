import { useState, useEffect, useCallback } from 'preact/hooks';
import { ubusCall } from '../lib/ubus';
import { t } from '../lib/i18n';

interface PlanEntry {
  label: string;
  role: string;
  interface?: string;
  device?: string;
  address?: string;
  cidr?: string;
  gateway?: string;
  range?: string;
  detail?: string;
  source?: string;
}

interface PlanReservation {
  kind: string;
  value: string;
}

interface PlanConflict {
  code: string;
  severity: string;
  message: string;
  subjects?: string[];
  remediation: string;
}

interface AddressPlanData {
  clear: boolean;
  entries: PlanEntry[];
  reservations: PlanReservation[];
  conflicts: PlanConflict[];
}

function roleLabel(role: string): string {
  switch (role) {
    case 'management':
      return t('Management / private');
    case 'guest':
      return t('Guest / LAN');
    case 'lan':
      return t('LAN');
    case 'upstream':
      return t('Upstream / WAN');
    case 'dhcp':
      return t('DHCP pool');
    default:
      return role || t('LAN');
  }
}

function entryLabel(entry: PlanEntry): string {
  switch (entry.role) {
    case 'management':
      return t('Management / private');
    case 'guest':
      return t('Guest / LAN');
    case 'lan':
      return t('LAN');
    case 'upstream':
      return t('Upstream / WAN');
    case 'dhcp':
      return t('DHCP pool');
    default:
      return entry.label || roleLabel(entry.role);
  }
}

export default function AddressPlan() {
  const [plan, setPlan] = useState<AddressPlanData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchPlan = useCallback(async () => {
    try {
      const res = await ubusCall('tollgate', 'address_plan', {});
      if (!res || res.success === false) {
        throw new Error(res?.error || res?.message || t('Failed to load address plan'));
      }
      setPlan(res.data as AddressPlanData);
      setError('');
    } catch (err: any) {
      if (err?.message === 'SESSION_EXPIRED') {
        setError('Session expired. Please log in again.');
      } else {
        setError(err?.message || t('Failed to load address plan'));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPlan();
    const interval = setInterval(fetchPlan, 15000);
    return () => clearInterval(interval);
  }, [fetchPlan]);

  if (loading) {
    return (
      <div className="loading-page">
        <div className="loading-spinner loading-spinner-lg" />
      </div>
    );
  }

  if (error && !plan) {
    return (
      <div className="loading-page flex-col gap-sm">
        <p className="error-text">{error}</p>
        <button className="btn btn-secondary btn-sm" onClick={fetchPlan}>
          {t('Retry')}
        </button>
      </div>
    );
  }

  const entries = plan?.entries || [];
  const reservations = plan?.reservations || [];
  const conflicts = plan?.conflicts || [];
  const clear = plan?.clear !== false && conflicts.length === 0;

  return (
    <div className="flex flex-col gap-md">
      <div className="flex items-center justify-between animate-in">
        <div>
          <h2 style={{ fontSize: 'var(--font-size-large)', fontWeight: 700 }}>
            {t('Address Plan')}
          </h2>
          <p className="text-dim" style={{ fontSize: 'var(--font-size-small)', margin: '0.2rem 0 0' }}>
            {t('Network address inventory and collision checks')}
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={fetchPlan}>
          {t('Refresh')}
        </button>
      </div>

      <div className={`card animate-in ${clear ? '' : 'address-plan-conflict-card'}`}>
        <div className="card-header">
          <div className="card-title">
            {clear ? t('No address conflicts detected') : `${conflicts.length} ${t('address conflict(s) detected')}`}
          </div>
          <span className={`badge ${clear ? 'badge-success' : 'badge-error'}`}>
            {clear ? t('Clear') : t('Conflict')}
          </span>
        </div>
        <div className="card-body">
          {clear ? (
            <p className="text-dim" style={{ fontSize: 'var(--font-size-small)', margin: 0 }}>
              {t('All local subnets, upstream networks, DHCP pools and reserved ranges are disjoint.')}
            </p>
          ) : (
            <div className="flex flex-col gap-sm">
              {conflicts.map((c, idx) => (
                <div key={`${c.code}-${idx}`} className="stat-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: '0.2rem' }}>
                  <div className="flex items-center gap-sm">
                    <span className="badge badge-error">{c.code}</span>
                  </div>
                  <div style={{ fontWeight: 600 }}>{c.message}</div>
                  <div className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
                    {t('Recommended action')}: {c.remediation}
                  </div>
                </div>
              ))}
            </div>
          )}
          {error && (
            <p className="error-text" style={{ marginTop: '0.5rem', fontSize: 'var(--font-size-small)' }}>
              {error}
            </p>
          )}
        </div>
      </div>

      <div className="card animate-in-delay-1">
        <div className="card-header">
          <div className="card-title">{t('Address inventory')}</div>
        </div>
        <div className="card-body">
          {entries.length === 0 ? (
            <p className="text-dim" style={{ fontSize: 'var(--font-size-small)', margin: 0 }}>
              {t('No address entries')}
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-small)' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--text-dim)' }}>
                    <th style={{ padding: '0.35rem 0.5rem' }}>{t('Role')}</th>
                    <th style={{ padding: '0.35rem 0.5rem' }}>{t('Interface')}</th>
                    <th style={{ padding: '0.35rem 0.5rem' }}>{t('Address')}</th>
                    <th style={{ padding: '0.35rem 0.5rem' }}>{t('Subnet')}</th>
                    <th style={{ padding: '0.35rem 0.5rem' }}>{t('Gateway')}</th>
                    <th style={{ padding: '0.35rem 0.5rem' }}>{t('DHCP range')}</th>
                    <th style={{ padding: '0.35rem 0.5rem' }}>{t('Details')}</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e, idx) => (
                    <tr key={`${e.role}-${e.interface || ''}-${idx}`} style={{ borderTop: '1px solid var(--border)' }}>
                      <td style={{ padding: '0.4rem 0.5rem', fontWeight: 600 }}>{entryLabel(e)}</td>
                      <td style={{ padding: '0.4rem 0.5rem' }}>
                        {[e.interface, e.device].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td style={{ padding: '0.4rem 0.5rem' }}>{e.address || '—'}</td>
                      <td style={{ padding: '0.4rem 0.5rem' }}>{e.cidr || '—'}</td>
                      <td style={{ padding: '0.4rem 0.5rem' }}>{e.gateway || '—'}</td>
                      <td style={{ padding: '0.4rem 0.5rem' }}>{e.range || '—'}</td>
                      <td style={{ padding: '0.4rem 0.5rem' }} className="text-dim">{e.detail || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="card animate-in-delay-2">
        <div className="card-header">
          <div className="card-title">{t('Reserved ranges and gateways')}</div>
        </div>
        <div className="card-body">
          {reservations.length === 0 ? (
            <p className="text-dim" style={{ fontSize: 'var(--font-size-small)', margin: 0 }}>
              {t('No reservations declared')}
            </p>
          ) : (
            <div className="flex flex-col gap-sm">
              {reservations.map((r, idx) => (
                <div key={`${r.kind}-${r.value}-${idx}`} className="stat-row">
                  <span className="stat-label">
                    {r.kind === 'gateway' ? t('Reserved gateway') : t('Reserved range')}
                  </span>
                  <span className="stat-value">{r.value}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
