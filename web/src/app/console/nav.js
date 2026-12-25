/** Hard-coded console tabs. Billing stays Billing. No SuperAdmin Command Center. */
export const NAV_GROUPS = [
  {
    id: 'overview',
    label: '總覽',
    items: [{ id: 'overview', label: 'Overview', short: 'Ov' }],
  },
  {
    id: 'send',
    label: '寄信與開發',
    items: [
      { id: 'tools', label: 'Verify & Send', short: 'VS' },
      { id: 'templates', label: 'Templates', short: 'Tp' },
      { id: 'keys', label: 'API Keys', short: 'Ky' },
      { id: 'webhooks', label: 'Webhooks & Events', short: 'Wh' },
      { id: 'playground', label: 'API Playground', short: 'Pg' },
      { id: 'apidocs', label: 'API Docs', short: 'Dc' },
    ],
  },
  {
    id: 'domain',
    label: '網域與管理',
    items: [
      { id: 'domains', label: 'Domains & Channels', short: 'Dm' },
      { id: 'sandbox', label: 'Sandbox & Suppressions', short: 'Sb' },
      { id: 'ops', label: 'Ops & Bounces', short: 'Op' },
      { id: 'automations', label: 'Automations & A/B', short: 'Ab' },
    ],
  },
  {
    id: 'account',
    label: '帳務與設定',
    items: [
      { id: 'billing', label: 'Billing', short: 'Bl' },
      { id: 'profile', label: 'Profile', short: 'Pr' },
    ],
  },
];

export const TAB_LABELS = Object.fromEntries(
  NAV_GROUPS.flatMap((g) => g.items.map((item) => [item.id, item.label])),
);
