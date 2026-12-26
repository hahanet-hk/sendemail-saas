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
    <section className="se-www-section">
      <div className="se-www-section-head">
        {heading ? <h2 className="se-www-h2">{heading}</h2> : <span />}
        {currencies.length > 0 ? (
          <select
            value={cur?.currency_code || currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="se-www-select"
            aria-label="Currency"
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
        <div className="se-www-pricing-grid">
          {TIERS.map((t) => (
            <div key={t} className="se-www-card se-www-price-card">
              <div className="se-www-price-tier">{t}</div>
              <div className="se-www-price-amount">
                {cur.symbol}
                {cur.plan_prices?.[t] ?? '—'}
              </div>
              <a href="https://app.sendemail.ai" className="se-www-price-cta">
                Start
              </a>
            </div>
          ))}
        </div>
      ) : (
        <p className="se-www-unavailable">
          Pricing is temporarily unavailable. {heading || footnote || ''}
        </p>
      )}

      {footnote ? <p className="se-www-footnote">{footnote}</p> : null}
    </section>
  );
}
