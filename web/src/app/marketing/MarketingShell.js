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
    <div style={{ minHeight: '100vh', background: '#090d16', color: '#f8fafc', padding: 24 }}>
      {draftMode ? (
        <div
          style={{
            background: '#854d0e',
            color: '#fef3c7',
            padding: '8px 12px',
            borderRadius: 6,
            marginBottom: 16,
            display: 'flex',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            fontSize: 13,
          }}
        >
          <span>Draft preview is on — visitors without this cookie still see published content.</span>
          <a href={`/api/draft/disable?slug=${encodeURIComponent(currentSlug)}&locale=${encodeURIComponent(locale)}`} style={{ color: '#fff' }}>
            Exit preview
          </a>
        </div>
      ) : null}

      <header style={{ display: 'flex', justifyContent: 'space-between', maxWidth: 1100, margin: '0 auto 40px', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <a href={`/?lang=${locale}`} style={{ fontWeight: 800, fontSize: 20, color: '#38bdf8', textDecoration: 'none' }}>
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
                style={{ color: active ? '#38bdf8' : '#cbd5e1', textDecoration: 'none', fontSize: 14 }}
              >
                {link.label}
              </a>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select
            value={locale}
            onChange={(e) => router.push(`${base}?lang=${e.target.value}`)}
            style={{ background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '4px 8px' }}
          >
            {localeOptions.map((code) => (
              <option key={code} value={typeof code === 'string' ? code : code.locale_code || code}>
                {typeof code === 'string' ? code : code.label || code.locale_code}
              </option>
            ))}
          </select>
          <a
            href="https://app.sendemail.ai"
            style={{ background: '#0284c7', color: '#fff', padding: '6px 12px', borderRadius: 6, textDecoration: 'none', fontSize: 13 }}
          >
            Console
          </a>
        </div>
      </header>

      {currentSlug !== 'home' ? (
        <nav style={{ maxWidth: 1000, margin: '0 auto 20px', fontSize: 13, color: '#94a3b8' }}>
          <a href={`/?lang=${locale}`} style={{ color: '#94a3b8' }}>
            Home
          </a>
          <span> / </span>
          <span style={{ color: '#e2e8f0' }}>{currentSlug}</span>
        </nav>
      ) : null}

      <main style={{ maxWidth: 1000, margin: '0 auto' }}>{children}</main>

      <footer style={{ maxWidth: 1000, margin: '64px auto 0', borderTop: '1px solid #1e293b', paddingTop: 24, color: '#94a3b8', fontSize: 13 }}>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
          {footerLinks.map((link) => (
            <a key={`${link.href}-${link.label}`} href={link.href} style={{ color: '#cbd5e1', textDecoration: 'none' }}>
              {link.label}
            </a>
          ))}
        </div>
        <div>{navigation?.footer_note || 'SendEmail.ai'}</div>
      </footer>
    </div>
  );
}
