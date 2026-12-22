export default function BlockHero({ fields }) {
  const {
    eyebrow,
    title,
    subtitle,
    primary_label,
    primary_href,
    secondary_label,
    secondary_href,
  } = fields || {};
  return (
    <section style={{ textAlign: 'center', marginBottom: 48 }}>
      {eyebrow ? (
        <div style={{ color: '#38bdf8', fontSize: 13, fontWeight: 700, letterSpacing: '0.04em', marginBottom: 8 }}>
          {eyebrow}
        </div>
      ) : null}
      {title ? <h1 style={{ fontSize: 38, fontWeight: 800, margin: '0 0 12px' }}>{title}</h1> : null}
      {subtitle ? <p style={{ color: '#94a3b8', fontSize: 17, margin: '0 0 28px' }}>{subtitle}</p> : null}
      <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
        {primary_label && primary_href ? (
          <a
            href={primary_href}
            style={{ background: '#0284c7', color: '#fff', padding: '10px 16px', borderRadius: 6, textDecoration: 'none', fontSize: 14 }}
          >
            {primary_label}
          </a>
        ) : null}
        {secondary_label && secondary_href ? (
          <a
            href={secondary_href}
            style={{ background: '#1e293b', color: '#e2e8f0', padding: '10px 16px', borderRadius: 6, textDecoration: 'none', fontSize: 14 }}
          >
            {secondary_label}
          </a>
        ) : null}
      </div>
    </section>
  );
}
