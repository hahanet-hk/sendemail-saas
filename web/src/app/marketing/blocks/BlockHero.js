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
    <section className="se-www-hero">
      {eyebrow ? <div className="se-www-hero-eyebrow">{eyebrow}</div> : null}
      {title ? <h1>{title}</h1> : null}
      {subtitle ? <p className="se-www-hero-sub">{subtitle}</p> : null}
      <div className="se-www-hero-actions">
        {primary_label && primary_href ? (
          <a href={primary_href} className="se-www-btn">
            {primary_label}
          </a>
        ) : null}
        {secondary_label && secondary_href ? (
          <a href={secondary_href} className="se-www-btn se-www-btn-outline">
            {secondary_label}
          </a>
        ) : null}
      </div>
    </section>
  );
}
