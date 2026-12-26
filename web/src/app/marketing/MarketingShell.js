'use client';

import { useRouter } from 'next/navigation';

export default function MarketingShell({
  locale,
  locales = [],
  currentSlug,
  navigation,
  children,
  draftMode = false,
}) {
  const router = useRouter();
  const base = currentSlug === 'home' ? '/' : `/${currentSlug}`;
  const headerLinks =
    navigation?.header_links?.length > 0
      ? navigation.header_links
      : [
          { label: 'Home', href: '/' },
          { label: 'Features', href: '/features' },
          { label: 'Pricing', href: '/pricing' },
          { label: 'Security', href: '/security' },
          { label: 'Docs', href: '/docs' },
        ];
  const footerLinks = navigation?.footer_links || [];
  const localeOptions = locales.length ? locales : ['en', 'zh-Hant', 'zh-Hans'];

  return (
    <div className="se-www">
      {draftMode ? (
        <div className="se-www-draft">
          <span>Draft preview is on — visitors without this cookie still see published content.</span>
          <a href={`/api/draft/disable?slug=${encodeURIComponent(currentSlug)}&locale=${encodeURIComponent(locale)}`}>
            Exit preview
          </a>
        </div>
      ) : null}

      <header className="se-www-header">
        <div className="se-www-header-nav">
          <a href={`/?lang=${locale}`} className="se-www-brand">
            SendEmail.ai
          </a>
          {headerLinks.map((link) => {
            const href = link.href.includes('?') ? `${link.href}&lang=${locale}` : `${link.href}?lang=${locale}`;
            const active =
              (currentSlug === 'home' && (link.href === '/' || link.href === '')) ||
              link.href === `/${currentSlug}`;
            return (
              <a
                key={`${link.href}-${link.label}`}
                href={href.startsWith('http') ? link.href : href}
                className={active ? 'se-www-nav-link is-active' : 'se-www-nav-link'}
              >
                {link.label}
              </a>
            );
          })}
        </div>
        <div className="se-www-header-actions">
          <select
            value={locale}
            onChange={(e) => router.push(`${base}?lang=${e.target.value}`)}
            className="se-www-select"
            aria-label="Language"
          >
            {localeOptions.map((code) => (
              <option key={code} value={typeof code === 'string' ? code : code.locale_code || code}>
                {typeof code === 'string' ? code : code.label || code.locale_code}
              </option>
            ))}
          </select>
          <a href="https://app.sendemail.ai" className="se-www-btn">
            Console
          </a>
        </div>
      </header>

      {currentSlug !== 'home' ? (
        <nav className="se-www-crumb">
          <a href={`/?lang=${locale}`}>Home</a>
          <span> / </span>
          <span className="se-www-crumb-current">{currentSlug}</span>
        </nav>
      ) : null}

      <main className="se-www-main">{children}</main>

      <footer className="se-www-footer">
        <div className="se-www-footer-links">
          {footerLinks.map((link) => (
            <a key={`${link.href}-${link.label}`} href={link.href}>
              {link.label}
            </a>
          ))}
        </div>
        <div>{navigation?.footer_note || 'SendEmail.ai'}</div>
      </footer>
    </div>
  );
}
