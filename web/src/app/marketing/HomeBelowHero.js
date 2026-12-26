const CURL_EXAMPLE = `curl -X POST https://api.sendemail.ai/v1/emails/send \\
  -H "Authorization: Bearer se_live_..." \\
  -d '{"to":"vip@customer.com","verify_before_send":true,"subject":"Order Confirmed"}'`;

const CAPABILITIES = [
  {
    title: 'Pre-Send Verification',
    body: 'Automatically filter invalid, disposable, and high-risk addresses before a message ever leaves your domain.',
  },
  {
    title: '4-Layer Bounce Protection',
    body: 'Monitor DSN, Gmail API, and ISP feedback loops in real time with automatic circuit breakers to protect sender reputation.',
  },
  {
    title: 'DAG Automations & Goal Cancellation',
    body: 'Build multi-step email flows with A/B testing that automatically cancel follow-ups the moment a conversion event fires.',
  },
];

const STEPS = [
  {
    step: '1',
    title: 'Verify your domain',
    body: 'Add SPF, DKIM, and DMARC records with built-in DNS checks.',
  },
  {
    step: '2',
    title: 'Create an API key',
    body: 'Generate live or sandbox keys directly from the console.',
  },
  {
    step: '3',
    title: 'Send & monitor',
    body: 'Track delivery rates, webhooks, and suppressions in real time.',
  },
];

const TEAM_CARDS = [
  { title: 'Sandbox & Suppressions', body: 'Test sends safely and keep bounced or complained addresses off later campaigns.' },
  { title: 'Real-Time Webhooks', body: 'Receive delivery, bounce, and engagement events as they happen.' },
  { title: 'Reusable Templates', body: 'Save branded HTML and text templates for product and transactional mail.' },
  { title: 'Multi-Currency Billing', body: 'Review plans in your display currency, then continue in the console.', href: '/pricing' },
];

export function homeNeedsDefaultSections(blocks) {
  return !(blocks || []).some((block) => block.collection && block.collection !== 'block_hero');
}

export default function HomeBelowHero() {
  return (
    <>
      <section className="se-www-code-card">
        <h2>Quickstart</h2>
        <pre>{CURL_EXAMPLE}</pre>
      </section>

      <section className="se-www-section">
        <h2 className="se-www-h2 se-www-h2-center">Core Capabilities</h2>
        <div className="se-www-home-grid-3">
          {CAPABILITIES.map((item) => (
            <div key={item.title} className="se-www-card">
              <div className="se-www-card-title">{item.title}</div>
              <p className="se-www-card-body">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="se-www-section">
        <h2 className="se-www-h2 se-www-h2-center">How It Works</h2>
        <div className="se-www-home-grid-3">
          {STEPS.map((item) => (
            <div key={item.step} className="se-www-card">
              <div className="se-www-home-step">{item.step}</div>
              <div className="se-www-card-title">{item.title}</div>
              <p className="se-www-card-body">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="se-www-section">
        <h2 className="se-www-h2 se-www-h2-center">Built for Product Teams</h2>
        <div className="se-www-home-grid-4">
          {TEAM_CARDS.map((item) => (
            <div key={item.title} className="se-www-card">
              <div className="se-www-card-title">{item.title}</div>
              <p className="se-www-card-body">{item.body}</p>
              {item.href ? (
                <p className="se-www-card-body" style={{ marginTop: 10 }}>
                  <a href={item.href} className="se-www-card-link">
                    View pricing
                  </a>
                </p>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      <section className="se-www-cta">
        <h2>Ready to send email that arrives?</h2>
        <p>Start with 1,000 emails/mo and 500 verify credits free.</p>
        <div className="se-www-cta-actions">
          <a href="https://app.sendemail.ai" className="se-www-btn">
            Start free
          </a>
          <a href="/pricing" className="se-www-btn se-www-btn-outline">
            View pricing
          </a>
        </div>
      </section>
    </>
  );
}
