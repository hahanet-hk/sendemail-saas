import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';
import {
  getPageResult,
  getNavigation,
  getSettings,
  getCurrencies,
  getSiteSettings,
  getNavigationItems,
  resolveHeaderItems,
  resolveFooterItems,
  groupFooterItems,
  DEFAULT_SITE_CHROME,
  safeJsonLd,
} from '../../../lib/cms';
import MarketingShell from '../MarketingShell';
import BlockHero from '../blocks/BlockHero';
import renderBlocks, { collectFaqSchemas } from '../blocks/renderBlocks';
import HomeBelowHero, { homeNeedsDefaultSections } from '../HomeBelowHero';

const DEFAULT_HOME_HERO = {
  eyebrow: 'Email delivery platform',
  title: 'Send email that arrives',
  subtitle: 'API-first delivery, bounce protection, and automation for product teams.',
  primary_label: 'Open console',
  primary_href: 'https://app.sendemail.ai',
  secondary_label: 'View pricing',
  secondary_href: '/pricing',
};

export async function generateMetadata({ params, searchParams }) {
  const p = await params;
  const sp = await searchParams;
  const slug = p?.slug?.[0] || 'home';
  const lang = sp?.lang || 'en';
  const { isEnabled } = await draftMode();
  const mode = isEnabled ? 'preview' : 'published';

  let page = null;
  let settings = { locales: ['en'] };
  try {
    const [pageResult, nextSettings] = await Promise.all([
      getPageResult(slug, lang, mode),
      getSettings(mode).catch(() => ({ locales: ['en'] })),
    ]);
    page = pageResult.outcome === 'ok' ? pageResult.page : null;
    settings = nextSettings || settings;
  } catch (err) {
    console.error('[marketing] metadata fetch failed', err instanceof Error ? err.message : 'error');
  }

  const path = slug === 'home' ? '/' : `/${slug}`;
  const locales = settings?.locales || ['en'];
  const languages = Object.fromEntries(
    locales.map((code) => [code, `https://www.sendemail.ai${path}?lang=${code}`]),
  );

  return {
    title: page?.seo_title || 'SendEmail.ai',
    description: page?.seo_description || 'Enterprise Email API & Automation',
    alternates: {
      canonical: `https://www.sendemail.ai${path}${lang && lang !== 'en' ? `?lang=${lang}` : ''}`,
      languages,
    },
  };
}

export default async function MarketingPage({ params, searchParams }) {
  const p = await params;
  const sp = await searchParams;
  const slug = p?.slug?.[0] || 'home';
  const lang = sp?.lang || 'en';
  const { isEnabled } = await draftMode();
  const mode = isEnabled ? 'preview' : 'published';

  let pageResult = { outcome: 'unavailable' };
  let navigation = { header_links: [], footer_links: [], footer_note: null };
  let settings = { default_locale: 'en', locales: ['en'], gtm_container_id: null, meta_pixel_id: null };
  let currencyPack = { currencies: [], default_currency: 'USD' };
  let siteChrome = DEFAULT_SITE_CHROME;
  let navItems = null;

  try {
    [pageResult, navigation, settings, currencyPack, siteChrome, navItems] = await Promise.all([
      getPageResult(slug, lang, mode),
      getNavigation(lang, mode).catch((err) => {
        console.error('[marketing] navigation fetch failed', err instanceof Error ? err.message : 'error');
        return { header_links: [], footer_links: [], footer_note: null };
      }),
      getSettings(mode).catch((err) => {
        console.error('[marketing] settings fetch failed', err instanceof Error ? err.message : 'error');
        return { default_locale: 'en', locales: ['en'], gtm_container_id: null, meta_pixel_id: null };
      }),
      getCurrencies(lang, mode),
      getSiteSettings(mode),
      getNavigationItems(mode),
    ]);
  } catch (err) {
    console.error('[marketing] page fetch failed', err instanceof Error ? err.message : 'error');
    pageResult = { outcome: 'unavailable' };
  }

  if (pageResult.outcome === 'missing') notFound();

  const page = pageResult.outcome === 'ok' ? pageResult.page : null;
  const headerItems = resolveHeaderItems(navItems, navigation?.header_links);
  const footerGroups = groupFooterItems(resolveFooterItems(navItems, navigation?.footer_links));

  const orgSchema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'SendEmail.ai',
    url: 'https://www.sendemail.ai',
  };
  const schemas = [orgSchema];
  if (page?.schema_jsonld) schemas.push(page.schema_jsonld);
  if (page?.blocks) schemas.push(...collectFaqSchemas(page.blocks));

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schemas) }} />
      <div lang={lang}>
        <MarketingShell
          locale={lang}
          locales={settings?.locales || ['en']}
          currentSlug={slug}
          navigation={navigation}
          siteChrome={siteChrome}
          headerItems={headerItems}
          footerGroups={footerGroups}
          draftMode={isEnabled}
        >
          {page
            ? renderBlocks(page.blocks, {
                currencies: currencyPack?.currencies || [],
                defaultCurrency: currencyPack?.default_currency || 'USD',
              })
            : slug === 'home'
              ? <BlockHero fields={DEFAULT_HOME_HERO} />
              : null}
          {slug === 'home' && (!page || homeNeedsDefaultSections(page.blocks)) ? <HomeBelowHero /> : null}
        </MarketingShell>
      </div>
    </>
  );
}
