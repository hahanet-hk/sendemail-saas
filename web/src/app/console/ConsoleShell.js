'use client';

import { useState } from 'react';
import { NAV_GROUPS, TAB_LABELS } from './nav';
import { Button } from './ui';

export default function ConsoleShell({ user, tenant, tab, onTab, onLogout, children }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  function selectTab(next) {
    onTab(next);
    setMobileOpen(false);
  }

  const shellClass = [
    'se-console',
    'se-shell',
    collapsed ? 'is-collapsed' : '',
    mobileOpen ? 'is-mobile-open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={shellClass}>
      {mobileOpen ? (
        <button type="button" className="se-backdrop" aria-label="Close menu" onClick={() => setMobileOpen(false)} />
      ) : null}

      <aside className="se-sidebar">
        <div className="se-sidebar-brand">
          <div className="se-brand-mark">
            <div className="se-brand-short">SE</div>
            <div className="se-brand-text">
              <div className="se-brand-name">SendEmail.ai</div>
              <div className="se-brand-sub">Console</div>
            </div>
          </div>
          <button
            type="button"
            className="se-icon-btn se-collapse-desktop"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? '»' : '«'}
          </button>
        </div>

        <nav className="se-nav" aria-label="Console">
          {NAV_GROUPS.map((group) => (
            <div key={group.id} className="se-nav-group">
              <div className="se-nav-group-label">{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`se-nav-item${tab === item.id ? ' is-active' : ''}`}
                  onClick={() => selectTab(item.id)}
                  title={item.label}
                >
                  <span className="se-nav-short">{item.short}</span>
                  <span className="se-nav-label">{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="se-sidebar-footer">
          <div className="se-footer-meta">
            <div className="se-footer-email">{user?.email}</div>
            <div className="se-footer-workspace">{tenant?.name}</div>
          </div>
          <Button variant="outline" block onClick={onLogout}>
            Sign Out
          </Button>
        </div>
      </aside>

      <div className="se-main">
        <header className="se-topbar">
          <button
            type="button"
            className="se-icon-btn"
            aria-label="Open menu"
            onClick={() => setMobileOpen(true)}
          >
            ☰
          </button>
          <div className="se-topbar-title">{TAB_LABELS[tab] || 'Console'}</div>
        </header>
        <div className="se-content">
          <h1 className="se-content-title">{TAB_LABELS[tab] || 'Console'}</h1>
          {children}
        </div>
      </div>
    </div>
  );
}
