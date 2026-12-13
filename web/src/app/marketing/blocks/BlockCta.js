export default function BlockCta({ fields }) {
  const { title, body, label, href } = fields || {};
  if (!title && !body && !(label && href)) return null;
  return (
    <section
      style={{
        marginBottom: 48,
        textAlign: 'center',
        background: '#111827',
        border: '1px solid #1e293b',
        borderRadius: 12,
        padding: 32,
      }}
    >
      {title ? <h2 style={{ fontSize: 24, fontWeight: 700, margin: '0 0 8px' }}>{title}</h2> : null}
      {body ? <p style={{ color: '#94a3b8', margin: '0 0 20px' }}>{body}</p> : null}
      {label && href ? (
        <a
          href={href}
          style={{ background: '#0284c7', color: '#fff', padding: '10px 18px', borderRadius: 6, textDecoration: 'none', fontSize: 14 }}
        >
          {label}
        </a>
      ) : null}
    </section>
  );
}
