export default function BlockFaq({ fields }) {
  const heading = fields?.heading;
  const items = Array.isArray(fields?.items) ? fields.items : [];
  if (!heading && items.length === 0) return null;
  return (
    <section style={{ marginBottom: 48, maxWidth: 720, marginLeft: 'auto', marginRight: 'auto', textAlign: 'left' }}>
      {heading ? <h2 style={{ fontSize: 24, fontWeight: 700, marginBottom: 20 }}>{heading}</h2> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {items.map((item, i) => (
          <details key={i} style={{ background: '#111827', border: '1px solid #1e293b', borderRadius: 8, padding: '12px 16px' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{item.question}</summary>
            <p style={{ color: '#94a3b8', margin: '10px 0 0', fontSize: 14, lineHeight: 1.5 }}>{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function faqJsonLd(fields) {
  const items = Array.isArray(fields?.items) ? fields.items : [];
  if (!items.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items
      .filter((i) => i?.question && i?.answer)
      .map((i) => ({
        '@type': 'Question',
        name: i.question,
        acceptedAnswer: { '@type': 'Answer', text: i.answer },
      })),
  };
}
