export default function BlockColumns({ fields }) {
  const heading = fields?.heading;
  const items = Array.isArray(fields?.items) ? fields.items.slice(0, 3) : [];
  if (!heading && items.length === 0) return null;
  return (
    <section style={{ marginBottom: 48 }}>
      {heading ? <h2 style={{ fontSize: 24, fontWeight: 700, textAlign: 'center', marginBottom: 24 }}>{heading}</h2> : null}
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(items.length, 1)}, 1fr)`, gap: 16 }}>
        {items.map((item, i) => (
          <div key={i} style={{ background: '#111827', border: '1px solid #1e293b', borderRadius: 10, padding: 20 }}>
            {item.title ? <div style={{ fontWeight: 700, marginBottom: 8 }}>{item.title}</div> : null}
            {item.body ? <p style={{ color: '#94a3b8', margin: 0, fontSize: 14, lineHeight: 1.5 }}>{item.body}</p> : null}
          </div>
        ))}
      </div>
    </section>
  );
}
