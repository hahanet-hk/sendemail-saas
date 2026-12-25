'use client';
import { useState, useEffect } from 'react';
import AuthView from './authView';
import KeysTab from './keysTab';
import ToolsTab from './toolsTab';
import OpsRiskTab from './opsRiskTab';
import AutomationsTab from './automationsTab';
import BillingTab from './billingTab';
import TemplatesTab from './templatesTab';
import PlaygroundTab from './playgroundTab';
import ApiDocsTab from './apiDocsTab';
import DomainsTab from './domainsTab';
import SandboxTab from './sandboxTab';
import WebhooksTab from './webhooksTab';
import OverviewAnalytics from './overviewAnalytics';
import ProfileTab from './profileTab';

function asCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function formatTotalSent(stats) {
  if (stats?.total_sent !== undefined && stats?.total_sent !== null && stats?.total_sent !== '') {
    return asCount(stats.total_sent);
  }
  return asCount(stats?.sent_recipients);
}

function formatDeliverableRate(verifyStats) {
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

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  async function loadSession() {
    setLoading(true);
    const r = await fetch('/api/v1/auth/session');
    setData(r.ok ? await r.json() : null);
    setLoading(false);
  }
  useEffect(() => { loadSession(); }, []);

  // Probe SuperAdmin via overview (403 → hide CMS & SA ops). Avoid relying on client-side email lists.
  useEffect(() => {
    if (!data?.user) {
      setIsSuperAdmin(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/v1/superadmin/overview');
        if (!cancelled) setIsSuperAdmin(r.ok);
      } catch {
        if (!cancelled) setIsSuperAdmin(false);
      }
    })();
    return () => { cancelled = true; };
  }, [data]);

  async function logout() { await fetch('/api/v1/auth/logout', { method: 'POST' }); setData(null); setIsSuperAdmin(false); }
  if (loading) return <div style={{ padding: 60, textAlign: 'center', color: '#64748b' }}>Loading workspace...</div>;
  if (!data) return <AuthView onSuccess={loadSession} />;
  const { user, tenant, stats, verify_stats, recent_dispatches } = data;
  const kpi = { background: '#fff', padding: 18, borderRadius: 12, boxShadow: '0 2px 10px rgba(15,23,42,.04)', color: '#0f172a' };
  const btn = (k) => ({ padding: '7px 11px', fontSize: 13, borderRadius: 8, border: 0, cursor: 'pointer', fontWeight: 600, background: tab === k ? '#0f172a' : '#e2e8f0', color: tab === k ? '#fff' : '#334155' });
  return (
    <div style={{ maxWidth: 1040, margin: '0 auto', padding: '28px 20px', fontFamily: 'system-ui, sans-serif', color: '#0f172a' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
        <div><h1 style={{ margin: 0, fontSize: 22, color: '#f8fafc' }}>SendEmail.ai Console</h1><span style={{ fontSize: 13, color: '#94a3b8' }}>{user.email} · {tenant.name}</span></div>
        <button onClick={logout} style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', cursor: 'pointer' }}>Sign Out</button>
      </header>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, marginBottom: 22 }}>
        <div style={kpi}><div style={{ fontSize: 12, color: '#64748b' }}>Verify Credits</div><div style={{ fontSize: 22, fontWeight: 700, color: '#0f172a' }}>{tenant.credit_balance}</div></div>
        <div style={kpi}><div style={{ fontSize: 12, color: '#64748b' }}>Monthly Quota</div><div style={{ fontSize: 22, fontWeight: 700, color: '#0f172a' }}>{tenant.used_quota} / {tenant.monthly_quota}</div></div>
        <div style={kpi}><div style={{ fontSize: 12, color: '#64748b' }}>Total Sent</div><div style={{ fontSize: 22, fontWeight: 700, color: '#0f172a' }}>{formatTotalSent(stats)}</div></div>
        <div style={kpi}><div style={{ fontSize: 12, color: '#64748b' }}>Deliverable Rate</div><div style={{ fontSize: 22, fontWeight: 700, color: '#0f172a' }}>{formatDeliverableRate(verify_stats)}</div></div>
      </div>
      <nav style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
        <button style={btn('overview')} onClick={() => setTab('overview')}>Overview</button>
        <button style={btn('keys')} onClick={() => setTab('keys')}>API Keys</button>
        <button style={btn('tools')} onClick={() => setTab('tools')}>Verify & Send</button>
          <button style={btn('templates')} onClick={() => setTab('templates')}>Templates</button>
        <button style={btn('domains')} onClick={() => setTab('domains')}>Domains & Channels</button>
        <button style={btn('sandbox')} onClick={() => setTab('sandbox')}>Sandbox & Suppressions</button>
        <button style={btn('ops')} onClick={() => setTab('ops')}>Ops & Bounces</button>
        <button style={btn('automations')} onClick={() => setTab('automations')}>Automations & A/B</button>
        <button style={btn('billing')} onClick={() => setTab('billing')}>Billing & Admin</button>
        <button style={btn('webhooks')} onClick={() => setTab('webhooks')}>Webhooks & Events</button>
        <button style={btn('playground')} onClick={() => setTab('playground')}>API Playground</button>
        <button style={btn('apidocs')} onClick={() => setTab('apidocs')}>API Docs</button>
        <button style={btn('profile')} onClick={() => setTab('profile')}>Profile</button>
      </nav>
      {tab === 'overview' && <><OverviewAnalytics /><div style={kpi}><h3 style={{ marginTop: 0, color: '#0f172a' }}>Recent Dispatches</h3>{recent_dispatches?.length ? recent_dispatches.map((d) => <div key={d.dispatch_uid} style={{ padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13, color: '#0f172a' }}><strong>{d.subject}</strong> · {d.mode} ({d.recipient_count}) — <span>{d.status}</span></div>) : <p style={{ color: '#64748b', fontSize: 13 }}>No dispatches yet. Use Verify & Send or your API key to start.</p>}</div></>}
      {tab === 'keys' && <KeysTab />}
      {tab === 'tools' && <ToolsTab onRefresh={loadSession} />}
        {tab === 'templates' && <TemplatesTab onRefresh={loadSession} />}
      {tab === 'domains' && <DomainsTab />}
      {tab === 'sandbox' && <SandboxTab />}
      {tab === 'ops' && <OpsRiskTab />}
      {tab === 'automations' && <AutomationsTab />}
      {tab === 'billing' && <BillingTab onRefresh={loadSession} isSuperAdmin={isSuperAdmin} />}
      {tab === 'webhooks' && <WebhooksTab />}
      {tab === 'playground' && <PlaygroundTab onRefresh={loadSession} />}
      {tab === 'apidocs' && <ApiDocsTab onOpenPlayground={() => setTab('playground')} />}
      {tab === 'profile' && <ProfileTab user={user} tenant={tenant} onRefresh={loadSession} />}
    </div>
  );
}
