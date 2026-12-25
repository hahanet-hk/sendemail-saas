'use client';

import OverviewAnalytics from '../overviewAnalytics';
import { Button, Card } from './ui';

function asCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function formatTotalSent(stats) {
  if (stats?.total_sent !== undefined && stats?.total_sent !== null && stats?.total_sent !== '') {
    return asCount(stats.total_sent);
  }
  return asCount(stats?.sent_recipients);
}

export function formatDeliverableRate(verifyStats) {
  const total = asCount(verifyStats?.total_checked);
  if (total <= 0) return '—';
  let deliverable = verifyStats?.deliverable_count;
  if (deliverable === undefined || deliverable === null || deliverable === '') {
    deliverable = total - asCount(verifyStats?.blocked_invalid);
  }
  const n = Number(deliverable);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round((n / total) * 100)}%`;
}

const ONBOARD_STEPS = [
  {
    n: 1,
    title: 'Verify a domain',
    detail: 'Add SPF, DKIM, and DMARC so mail can leave your domain.',
    tab: 'domains',
    action: 'Open Domains & Channels',
  },
  {
    n: 2,
    title: 'Create an API key',
    detail: 'Issue a live or test key for your backend.',
    tab: 'keys',
    action: 'Open API Keys',
  },
  {
    n: 3,
    title: 'Send the first test email',
    detail: 'Use Verify & Send to deliver a sandbox or live test.',
    tab: 'tools',
    action: 'Open Verify & Send',
  },
];

export default function OverviewPanel({ tenant, stats, verifyStats, recentDispatches, onTab }) {
  const totalSent = formatTotalSent(stats);
  const showOnboarding = totalSent === 0;

  return (
    <>
      <div className="se-kpi-grid">
        <Card>
          <div className="se-kpi-label">Verify Credits</div>
          <div className="se-kpi-value">{tenant.credit_balance}</div>
        </Card>
        <Card>
          <div className="se-kpi-label">Monthly Quota</div>
          <div className="se-kpi-value">
            {tenant.used_quota} / {tenant.monthly_quota}
          </div>
        </Card>
        <Card>
          <div className="se-kpi-label">Total Sent</div>
          <div className="se-kpi-value">{totalSent}</div>
        </Card>
        <Card>
          <div className="se-kpi-label">Deliverable Rate</div>
          <div className="se-kpi-value">{formatDeliverableRate(verifyStats)}</div>
        </Card>
      </div>

      {showOnboarding ? (
        <Card className="se-onboard">
          <h3>Get started</h3>
          <p>No mail has been sent yet. Complete these three steps to send the first message.</p>
          <div className="se-onboard-list">
            {ONBOARD_STEPS.map((step) => (
              <div key={step.n} className="se-onboard-step">
                <div>
                  <strong>
                    {step.n}. {step.title}
                  </strong>
                  <span>{step.detail}</span>
                </div>
                <Button onClick={() => onTab(step.tab)}>{step.action}</Button>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <OverviewAnalytics />

      <Card>
        <h3>Recent Dispatches</h3>
        {recentDispatches?.length ? (
          recentDispatches.map((d) => (
            <div key={d.dispatch_uid} className="se-dispatch-row">
              <strong>{d.subject}</strong> · {d.mode} ({d.recipient_count}) — <span>{d.status}</span>
            </div>
          ))
        ) : (
          <p className="se-muted">No dispatches yet. Use Verify & Send or your API key to start.</p>
        )}
      </Card>
    </>
  );
}
