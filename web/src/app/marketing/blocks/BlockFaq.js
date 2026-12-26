export default function BlockFaq({ fields }) {
  const heading = fields?.heading;
  const items = Array.isArray(fields?.items) ? fields.items : [];
  if (!heading && items.length === 0) return null;
  return (
    <section className="se-www-faq">
      {heading ? <h2 className="se-www-h2" style={{ marginBottom: 20 }}>{heading}</h2> : null}
      <div className="se-www-faq-list">
        {items.map((item, i) => (
          <details key={i} className="se-www-faq-item">
            <summary>{item.question}</summary>
            <p>{item.answer}</p>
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
