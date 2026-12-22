/** Escape HTML then allow a minimal markdown-ish subset as plain paragraphs. */
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default function BlockRichtext({ fields }) {
  const body = fields?.body;
  if (!body || !String(body).trim()) return null;
  const paragraphs = String(body)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <section style={{ marginBottom: 48, maxWidth: 720, marginLeft: 'auto', marginRight: 'auto', textAlign: 'left' }}>
      {paragraphs.map((p, i) => (
        <p
          key={i}
          style={{ color: '#cbd5e1', fontSize: 16, lineHeight: 1.65 }}
          dangerouslySetInnerHTML={{ __html: escapeHtml(p).replace(/\n/g, '<br/>') }}
        />
      ))}
    </section>
  );
}
