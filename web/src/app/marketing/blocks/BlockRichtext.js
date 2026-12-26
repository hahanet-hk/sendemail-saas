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
    <section className="se-www-prose">
      {paragraphs.map((p, i) => (
        <p key={i} dangerouslySetInnerHTML={{ __html: escapeHtml(p).replace(/\n/g, '<br/>') }} />
      ))}
    </section>
  );
}
