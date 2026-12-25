'use client';
import { useState, useEffect } from 'react';
import { Button, Card } from './console/ui';

export default function OverviewAnalytics() {
  const [days, setDays] = useState(14);
  const [data, setData] = useState(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/v1/analytics?days=${days}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (active && d) setData(d); });
    return () => { active = false; };
  }, [days]);

  if (!data) return <Card className="se-muted">Loading analytics...</Card>;

  const { series, suppressions, summary } = data;
  const maxVal = Math.max(1, ...series.map((d) => d.sent + d.failed + d.queued));
  const totalSup = suppressions.reduce((acc, s) => acc + s.count, 0);

  const reasonColors = {
    hard_bounce: '#ef4444',
    complaint: '#f97316',
    unsubscribe: '#eab308',
    manual: '#64748b'
  };

  const deliveryRate = summary.delivery_rate !== null && summary.delivery_rate !== undefined
    ? `${summary.delivery_rate}%`
    : '—';
  const webhookRate = summary.webhook_success_rate !== null && summary.webhook_success_rate !== undefined
    ? `${summary.webhook_success_rate}%`
    : '—';

  return (
    <div className="se-analytics-grid">
      <Card>
        <div className="se-analytics-head">
          <div>
            <h3>Dispatch Volume & Delivery</h3>
            <span className="se-muted">
              Delivery Rate: <strong>{deliveryRate}</strong> · Webhook Success: <strong>{webhookRate}</strong>
            </span>
          </div>
          <div className="se-range">
            {[7, 14, 30].map((d) => (
              <Button
                key={d}
                variant={days === d ? 'default' : 'outline'}
                onClick={() => setDays(d)}
              >
                {d}D
              </Button>
            ))}
          </div>
        </div>

        <div className="se-bars">
          {series.map((item) => {
            const sentH = Math.round((item.sent / maxVal) * 124);
            const failH = Math.round(((item.failed + item.queued) / maxVal) * 124);
            return (
              <div key={item.date} title={`${item.date}: Sent ${item.sent}, Failed/Queued ${item.failed + item.queued}`} className="se-bar-col">
                <div className="se-bar-stack">
                  {failH > 0 && <div className="se-bar-fail" style={{ height: Math.max(failH, 4), borderRadius: sentH > 0 ? '4px 4px 0 0' : 4 }} />}
                  {sentH > 0 && <div className="se-bar-sent" style={{ height: Math.max(sentH, 4), borderRadius: failH > 0 ? '0 0 4px 4px' : 4 }} />}
                  {sentH === 0 && failH === 0 && <div className="se-bar-empty" />}
                </div>
              </div>
            );
          })}
        </div>

        <div className="se-analytics-foot">
          <span>{series[0]?.label}</span>
          <span className="se-legend">
            <span><i className="se-swatch" style={{ background: '#4338ca' }} />Sent ({summary.sent_recipients})</span>
            <span><i className="se-swatch" style={{ background: '#f87171' }} />Failed/Blocked ({summary.failed_recipients})</span>
          </span>
          <span>{series[series.length - 1]?.label}</span>
        </div>
      </Card>

      <Card>
        <h3>Suppression Breakdown</h3>
        <div className="se-muted" style={{ marginBottom: 14 }}>Total suppressed: <strong>{totalSup}</strong></div>

        {suppressions.length === 0 ? (
          <p className="se-muted">No suppressed addresses yet. Clean sender reputation.</p>
        ) : (
          <div>
            {suppressions.map((s) => {
              const pct = totalSup > 0 ? Math.round((s.count / totalSup) * 100) : 0;
              return (
                <div key={s.reason} className="se-suppress-row">
                  <div className="se-suppress-meta">
                    <span style={{ fontWeight: 600, textTransform: 'capitalize' }}>{s.reason.replace('_', ' ')}</span>
                    <span className="se-muted">{s.count} ({pct}%)</span>
                  </div>
                  <div className="se-progress">
                    <span style={{ width: `${pct}%`, background: reasonColors[s.reason] || '#4338ca' }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
