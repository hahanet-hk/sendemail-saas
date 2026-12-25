'use client';
import { useState, useEffect } from 'react';
import { Button, Card, Input, Select } from './ui';
import './console.css';

/** Slim local fallback only — Directus-backed /api/v1/public/cms currencies.plan_prices is the display source of truth. Plan names stay on FALLBACK_PLANS when page.content_blocks is absent. */
const FALLBACK_PLANS = [
  { code: 'free', name: 'Free Sandbox', quota: '1,000 emails/mo', credits: '500 verify credits', usd: 0, hkd: 0, twd: 0, desc: '即時沙盒測試、雙向 DNS 校驗與基礎 API' },
  { code: 'starter', name: 'Starter Growth', quota: '25,000 emails/mo', credits: '5,000 verify credits', usd: 29, hkd: 228, twd: 920, desc: '全自動 SPF/DKIM/DMARC 體檢、10 條 DAG 自動化流' },
  { code: 'growth', name: 'Growth Scale', quota: '150,000 emails/mo', credits: '30,000 verify credits', usd: 99, hkd: 775, twd: 3150, desc: '專屬發信 IP、雙源退信熔斷保護與原生 A/B 自動勝出' },
  { code: 'enterprise', name: 'Enterprise', quota: '1,000,000 emails/mo', credits: '200,000 verify credits', usd: 399, hkd: 3120, twd: 12800, desc: '專屬投遞顧問、多通道負載均衡與 SLA 保障' },
];

const DEFAULT_SYMBOLS = { USD: '$', HKD: 'HK$', TWD: 'NT$' };

function priceFromCurrencies(currencies, code, planCode, fallback) {
  const row = (currencies || []).find((c) => c.currency_code === code);
  const n = row?.plan_prices?.[planCode];
  return typeof n === 'number' ? n : fallback;
}

function mergePlansFromCms(cms) {
  const currencies = cms?.currencies || [];
  const blocks = cms?.page?.content_blocks || {};
  const meta = blocks.plans || blocks.plan_cards || {};
  return FALLBACK_PLANS.map((p) => {
    const m = meta[p.code] || {};
    return {
      ...p,
      name: m.name || p.name,
      quota: m.quota || m.emails || p.quota,
      credits: m.credits || p.credits,
      desc: m.desc || m.description || p.desc,
      usd: priceFromCurrencies(currencies, 'USD', p.code, p.usd),
      hkd: priceFromCurrencies(currencies, 'HKD', p.code, p.hkd),
      twd: priceFromCurrencies(currencies, 'TWD', p.code, p.twd),
    };
  });
}

function resolvePlanAmount(plan, currency, currencies) {
  const row = (currencies || []).find((c) => c.currency_code === currency);
  if (row && typeof row.plan_prices?.[plan.code] === 'number') return row.plan_prices[plan.code];
  if (currency === 'HKD') return plan.hkd;
  if (currency === 'TWD') return plan.twd;
  return plan.usd;
}

function formatPlanPrice(plan, currency, symbols, currencies) {
  const amount = resolvePlanAmount(plan, currency, currencies);
  const sym = symbols[currency] || DEFAULT_SYMBOLS[currency] || '';
  return `${sym}${Number(amount).toLocaleString()}`;
}

export default function ConsoleAuthView({ onSuccess }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [currencyOptions, setCurrencyOptions] = useState([
    { code: 'USD', symbol: '$' },
    { code: 'HKD', symbol: 'HK$' },
    { code: 'TWD', symbol: 'NT$' },
  ]);
  const [plans, setPlans] = useState(FALLBACK_PLANS);
  const [cmsCurrencies, setCmsCurrencies] = useState([]);
  const [tok, setTok] = useState(''); const [info, setInfo] = useState(''); const [err, setErr] = useState(''); useEffect(() => { const t = new URLSearchParams(window.location.search).get('token'); if (t) { setTok(t); setMode('reset'); } }, []);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/v1/public/cms?locale=en&slug=pricing');
        if (!r.ok) throw new Error('cms_unavailable');
        const cms = await r.json();
        if (cancelled || !cms?.ok) return;
        const merged = mergePlansFromCms(cms);
        setPlans(merged);
        setCmsCurrencies(cms.currencies || []);
        if (cms.currencies?.length) {
          setCurrencyOptions(cms.currencies.map((c) => ({
            code: c.currency_code,
            symbol: c.symbol || DEFAULT_SYMBOLS[c.currency_code] || c.currency_code,
          })));
        }
        if (cms.default_currency) setCurrency(cms.default_currency);
      } catch {
        if (!cancelled) {
          setPlans(FALLBACK_PLANS);
          setCmsCurrencies([]);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (mode === 'forgot') { const r = await fetch('/api/v1/auth/forgot-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) }); const d = await r.json(); if (!r.ok) setErr(d.error || 'Failed'); else setInfo('Reset link sent to your email.'); return; } if (mode === 'reset') { const r = await fetch('/api/v1/auth/reset-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tok, new_password: password }) }); const d = await r.json(); if (!r.ok) setErr(d.error || 'Failed'); else { setInfo('Password updated! Please sign in.'); setMode('login'); setPassword(''); } return; } const url = mode === 'login' ? '/api/v1/auth/login' : '/api/v1/auth/register';
      const body = mode === 'login' ? { email, password } : { email, password, full_name: fullName, invite_code: inviteCode };
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) setErr(d.error || 'Authentication failed'); else onSuccess();
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  }

  function ssoLogin(provider) {
    setErr('');
    if (provider === 'google' || provider === 'github') {
      window.location.href = `/api/v1/auth/sso/authorize?provider=${encodeURIComponent(provider)}`;
      return;
    }
    if (provider === 'global_sso') {
      setErr('Unified Portal SSO 需經信任 Hub 以 x-sso-hub-secret 驗證，無法在瀏覽器自報 email 登入。');
      return;
    }
    setErr('需經 OAuth／Hub 驗證後才能登入。');
  }

  const symbols = Object.fromEntries(currencyOptions.map((c) => [c.code, c.symbol]));
  const freePlan = plans.find((p) => p.code === 'free') || FALLBACK_PLANS[0];

  return (
    <div className="se-login">
      <div className="se-login-inner">
        <header className="se-login-header">
          <div className="se-login-brand">
            <strong>SendEmail.ai</strong>
            <span className="se-badge">v4.1 ENTERPRISE</span>
          </div>
          <div className="se-login-nav">
            <a href="#features">Capabilities</a>
            <a href="#pricing">Multi-Currency Pricing</a>
          </div>
        </header>

        <div className="se-login-hero">
          <div>
            <h1>Pre-Verified Email Delivery &amp; DAG Automation Engine</h1>
            <p className="se-login-lead">
              整合深層信箱清洗、Rspamd 垃圾信體檢、雙源退信滑動視窗熔斷，以及支援 Goal Cancellation 與 Time-Travel 的 BullMQ 自動化工作流引擎。
            </p>
            <pre className="se-code">
{`curl -X POST https://api.sendemail.ai/v1/emails/send \\
  -H "Authorization: Bearer se_live_..." \\
  -d '{"to":"vip@customer.com","verify_before_send":true,"subject":"Order Confirmed"}'`}
            </pre>
          </div>

          <Card className="se-login-card">
            <h2>{mode === 'login' ? 'Sign in to Console' : mode === 'register' ? 'Create Free Workspace' : mode === 'forgot' ? 'Forgot Password' : 'Reset Password'}</h2>
            <p className="se-muted se-login-note">{mode === 'reset' ? 'Choose a new password for your workspace.' : mode === 'forgot' ? 'We will email a reset link if the account exists.' : <>Includes {freePlan.quota} &amp; {freePlan.credits}</>}</p>
            <form onSubmit={submit}>
              {mode === 'register' && (
                <>
                  <Input placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
                  <Input placeholder="Beta Invite Code" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} required />
                </>
              )}
              {mode !== 'reset' && (
                <Input type="email" placeholder="Work Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              )}
              {mode === 'reset' && (
                <Input placeholder="Reset Token" value={tok} onChange={(e) => setTok(e.target.value)} required />
              )}
              {mode !== 'forgot' && (
                <Input type="password" placeholder="Password (min 8 chars)" value={password} onChange={(e) => setPassword(e.target.value)} required />
              )}
              {mode === 'login' && (
                <div className="se-forgot">
                  <button type="button" onClick={() => setMode('forgot')}>Forgot password?</button>
                </div>
              )}
              {info && <div className="se-ok">{info}</div>}
              {err && <div className="se-err">{err}</div>}
              <Button type="submit" block disabled={busy} className="se-login-submit">
                {busy ? 'Please wait...' : mode === 'login' ? 'Sign In' : mode === 'register' ? 'Create Free Workspace' : mode === 'forgot' ? 'Send Reset Link' : 'Update Password'}
              </Button>
            </form>

            <div className="se-sso-grid">
              <Button variant="outline" disabled={busy} onClick={() => ssoLogin('google')}>Google SSO</Button>
              <Button variant="outline" disabled={busy} onClick={() => ssoLogin('github')}>GitHub SSO</Button>
              <Button variant="outline" disabled={busy} onClick={() => ssoLogin('global_sso')} title="需 Hub secret，禁止自報 email">Portal SSO</Button>
            </div>

            <div className="se-center">
              <button type="button" className="se-linkish" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>
                {mode === 'login' ? 'Need an account? Sign up free' : 'Already have an account? Sign in'}
              </button>
            </div>
          </Card>
        </div>

        <section id="features" className="se-features">
          {[
            ['Pre-Send Verification', '發信前自動過濾無效、拋棄式與高風險信箱，從源頭鎖住網域信譽。'],
            ['4-Layer Circuit Breaker', 'VERP DSN / Gmail API / ISP FBL 雙源歸因，硬退信 >5% 或投訴 >0.1% 毫秒級自動熔斷。'],
            ['DAG + Goal Cancellation', '收到 orders/paid 目標事件立即取消佇列中後續催單信，支援 Time-Travel 毫秒級快轉。']
          ].map(([t, d]) => (
            <Card key={t}>
              <div className="se-feature-title">{t}</div>
              <div className="se-muted se-feature-copy">{d}</div>
            </Card>
          ))}
        </section>

        <Card>
          <section id="pricing">
            <div className="se-pricing-head">
              <h2>Transparent Multi-Currency Pricing (Airwallex)</h2>
              <Select className="se-currency-select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {currencyOptions.map((c) => (
                  <option key={c.code} value={c.code}>{c.code} ({c.symbol})</option>
                ))}
              </Select>
            </div>
            <div className="se-pricing-grid">
              {plans.map((p) => (
                <div key={p.code} className="se-plan">
                  <div className="se-plan-name">{p.name}</div>
                  <div className="se-plan-price">{formatPlanPrice(p, currency, symbols, cmsCurrencies)}<span>/mo</span></div>
                  <div className="se-plan-quota">{p.quota}</div>
                  <div className="se-plan-credits">{p.credits}</div>
                  <div className="se-muted se-plan-desc">{p.desc}</div>
                </div>
              ))}
            </div>
          </section>
        </Card>
      </div>
    </div>
  );
}
