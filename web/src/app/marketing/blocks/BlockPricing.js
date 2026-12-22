'use client';

import { useState } from 'react';

const TIERS = ['free', 'starter', 'growth', 'enterprise'];

export default function BlockPricing({ fields, currencies = [], defaultCurrency = 'USD' }) {
  const [currency, setCurrency] = useState(defaultCurrency || 'USD');
  const heading = fields?.heading;
  const footnote = fields?.footnote;
  const cur = currencies.find((c) => c.currency_code === currency) || currencies[0] || null;
  const hasPrices = Boolean(cur?.plan_prices && typeof cur.plan_prices === 'object');

  return (
    <section style={{ marginBottom: 48 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
        {heading ? <h2 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{heading}</h2> : <span />}
        {currencies.length > 0 ? (
          <select
            value={cur?.currency_code || currency}
            onChange={(e) => setCurrency(e.target.value)}
            style={{ background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '4px 8px' }}
          >
            {currencies.map((c) => (
              <option key={c.currency_code} value={c.currency_code}>
                {c.currency_code} ({c.symbol})
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {hasPrices ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14 }}>
          {TIERS.map((t) => (
            <div key={t} style={{ background: '#111827', border: '1px solid #1e293b', borderRadius: 10, padding: 20, textAlign: 'center' }}>
              <div style={{ color: '#38bdf8', fontWeight: 700, textTransform: 'uppercase', fontSize: 12 }}>{t}</div>
              <div style={{ fontSize: 28, fontWeight: 800, margin: '10px 0' }}>
                {cur.symbol}
                {cur.plan_prices?.[t] ?? '—'}
              </div>
              <a
                href="https://app.sendemail.ai"
                style={{ color: '#fff', background: '#1e293b', display: 'block', padding: 8, borderRadius: 6, textDecoration: 'none', fontSize: 13 }}
              >
                Start
              </a>
            </div>
          ))}
        </div>
      ) : (
        <p style={{ color: '#94a3b8', textAlign: 'center' }}>Pricing is temporarily unavailable. {heading || footnote || ''}</p>
      )}

      {footnote ? <p style={{ color: '#64748b', fontSize: 13, marginTop: 16, textAlign: 'center' }}>{footnote}</p> : null}
    </section>
  );
}
