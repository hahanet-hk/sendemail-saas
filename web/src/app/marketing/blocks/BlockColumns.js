export default function BlockColumns({ fields }) {
  const heading = fields?.heading;
  const items = Array.isArray(fields?.items) ? fields.items.slice(0, 3) : [];
  if (!heading && items.length === 0) return null;
  return (
    <section className="se-www-section">
      {heading ? <h2 className="se-www-h2 se-www-h2-center">{heading}</h2> : null}
      <div
        className="se-www-columns"
        style={{ gridTemplateColumns: `repeat(${Math.max(items.length, 1)}, 1fr)` }}
      >
        {items.map((item, i) => (
          <div key={i} className="se-www-card">
            {item.title ? <div className="se-www-card-title">{item.title}</div> : null}
            {item.body ? <p className="se-www-card-body">{item.body}</p> : null}
          </div>
        ))}
      </div>
    </section>
  );
}
