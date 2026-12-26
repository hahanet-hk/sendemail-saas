export default function BlockCta({ fields }) {
  const { title, body, label, href } = fields || {};
  if (!title && !body && !(label && href)) return null;
  return (
    <section className="se-www-cta">
      {title ? <h2>{title}</h2> : null}
      {body ? <p>{body}</p> : null}
      {label && href ? (
        <a href={href} className="se-www-btn">
          {label}
        </a>
      ) : null}
    </section>
  );
}
