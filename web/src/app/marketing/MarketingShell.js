'use client';

import { useRouter } from 'next/navigation';

function withLocale(href, locale) {
  if (!href || href.startsWith('http://') || href.startsWith('https://')) return href;
  return href.includes('?') ? `${href}&lang=${locale}` : `${href}?lang=${locale}`;
}

function visClass(visibility) {
  if (visibility === 'desktop_only') return 'se-www-vis-desktop';
  if (visibility === 'mobile_only') return 'se-www-vis-mobile';
  return '';
}

function NavAnchor({ item, locale, currentSlug, className }) {
  const href = withLocale(item.href, locale);
  const active =
    (currentSlug === 'home' && (item.href === '/' || item.href === '')) || item.href === `/${currentSlug}`;
  const extra = visClass(item.visibility);
  const classes = [className, extra, active ? 'is-active' : ''].filter(Boolean).join(' ');
  const external = item.open_in_new_tab || item.href.startsWith('http');
  return (
    <a
      href={href}
      className={classes}
      {...(item.open_in_new_tab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      {...(!item.open_in_new_tab && external && item.href.startsWith('http')
        ? { rel: 'noopener noreferrer' }
        : {})}
    >
      {item.label}
    </a>
  );
}

export default function MarketingShell({
  locale,
  locales = [],
  currentSlug,
  navigation,
  siteChrome,
  headerItems,
  footerGroups,
  children,
  draftMode = false,
}) {
  const router = useRouter();
  const base = currentSlug === 'home' ? '/' : `/${currentSlug}`;
  const localeOptions = locales.length ? locales : ['en', 'zh-Hant', 'zh-Hans'];
  const chrome = siteChrome || {};
  const siteName = chrome.site_name || 'SendEmail.ai';
  const ctaLabel = chrome.header_cta_label || 'Console';
  const ctaUrl = chrome.header_cta_url || 'https://app.sendemail.ai';
  const footerText = chrome.footer_text || navigation?.footer_note || 'SendEmail.ai — email delivery & automation.';
  const footerTextMobile = chrome.footer_text_mobile || footerText;
  const links =
    headerItems?.length > 0
      ? headerItems
      : navigation?.header_links?.length > 0
        ? navigation.header_links.map((link) => ({ ...link, visibility: 'both', open_in_new_tab: false }))
        : [
            { label: 'Home', href: '/', visibility: 'both' },
            { label: 'Features', href: '/features', visibility: 'both' },
            { label: 'Pricing', href: '/pricing', visibility: 'both' },
            { label: 'Security', href: '/security', visibility: 'both' },
            { label: 'Docs', href: '/docs', visibility: 'both' },
          ];
  const groups =
    footerGroups?.length > 0
      ? footerGroups
      : navigation?.footer_links?.length
        ? [{ group: '', items: navigation.footer_links.map((link) => ({ ...link, visibility: 'both' })) }]
        : [];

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

      {chrome.announcement_text ? <div className="se-www-announce">{chrome.announcement_text}</div> : null}

      <header className="se-www-header">
        <div className="se-www-header-nav">
          <a
            href={`/?lang=${locale}`}
            className={[
              'se-www-brand',
              chrome.logo_desktop_url ? 'has-desktop-logo' : '',
              chrome.logo_mobile_url || chrome.logo_desktop_url ? 'has-mobile-logo' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {chrome.logo_desktop_url ? (
              <img
                className="se-www-logo se-www-logo-desktop"
                src={chrome.logo_desktop_url}
                alt={siteName}
                width={240}
                height={48}
              />
            ) : null}
            {chrome.logo_mobile_url || chrome.logo_desktop_url ? (
              <img
                className="se-www-logo se-www-logo-mobile"
                src={chrome.logo_mobile_url || chrome.logo_desktop_url}
                alt={siteName}
                width={240}
                height={48}
              />
            ) : null}
            <span className="se-www-brand-text">{siteName}</span>
          </a>
          {links.map((link) => (
            <NavAnchor
              key={`${link.href}-${link.label}`}
              item={link}
              locale={locale}
              currentSlug={currentSlug}
              className="se-www-nav-link"
            />
          ))}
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
          <a href={ctaUrl} className="se-www-btn">
            {ctaLabel}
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
        {groups.length ? (
          <div className="se-www-footer-groups">
            {groups.map((group) => (
              <div key={group.group || 'default'} className="se-www-footer-group">
                {group.group ? <div className="se-www-footer-group-title">{group.group}</div> : null}
                <div className="se-www-footer-links">
                  {(group.items || []).map((link) => (
                    <NavAnchor
                      key={`${link.href}-${link.label}`}
                      item={link}
                      locale={locale}
                      currentSlug={currentSlug}
                      className=""
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : null}
        <div className="se-www-footer-text se-www-vis-desktop">{footerText}</div>
        <div className="se-www-footer-text se-www-vis-mobile">{footerTextMobile}</div>
        {chrome.copyright_text ? <div className="se-www-footer-copy">{chrome.copyright_text}</div> : null}
      </footer>
    </div>
  );
}
