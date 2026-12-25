'use client';
import { useState, useEffect } from 'react';
import ConsoleAuthView from './console/ConsoleAuthView';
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
import ProfileTab from './profileTab';
import ConsoleShell from './console/ConsoleShell';
import OverviewPanel from './console/OverviewPanel';
import './console/console.css';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');

  async function loadSession() {
    setLoading(true);
    const r = await fetch('/api/v1/auth/session');
    setData(r.ok ? await r.json() : null);
    setLoading(false);
  }
  useEffect(() => { loadSession(); }, []);

  async function logout() { await fetch('/api/v1/auth/logout', { method: 'POST' }); setData(null); }
  if (loading) {
    return <div className="se-console se-console-loading">Loading workspace...</div>;
  }
  if (!data) return <ConsoleAuthView onSuccess={loadSession} />;
  const { user, tenant, stats, verify_stats, recent_dispatches } = data;
  return (
    <ConsoleShell user={user} tenant={tenant} tab={tab} onTab={setTab} onLogout={logout}>
      {tab === 'overview' && (
        <OverviewPanel
          tenant={tenant}
          stats={stats}
          verifyStats={verify_stats}
          recentDispatches={recent_dispatches}
          onTab={setTab}
        />
      )}
      {tab === 'keys' && <KeysTab />}
      {tab === 'tools' && <ToolsTab onRefresh={loadSession} />}
      {tab === 'templates' && <TemplatesTab onRefresh={loadSession} />}
      {tab === 'domains' && <DomainsTab />}
      {tab === 'sandbox' && <SandboxTab />}
      {tab === 'ops' && <OpsRiskTab />}
      {tab === 'automations' && <AutomationsTab />}
      {tab === 'billing' && <BillingTab onRefresh={loadSession} />}
      {tab === 'webhooks' && <WebhooksTab />}
      {tab === 'playground' && <PlaygroundTab onRefresh={loadSession} />}
      {tab === 'apidocs' && <ApiDocsTab onOpenPlayground={() => setTab('playground')} />}
      {tab === 'profile' && <ProfileTab user={user} tenant={tenant} onRefresh={loadSession} />}
    </ConsoleShell>
  );
}
