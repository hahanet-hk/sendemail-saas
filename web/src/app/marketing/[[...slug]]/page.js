import { draftMode } from 'next/headers';
import { notFound } from 'next/navigation';
import {
  getPage,
  getNavigation,
  getSettings,
  getCurrencies,
  safeJsonLd,
} from '../../../lib/cms';
import MarketingShell from '../MarketingShell';
import renderBlocks, { collectFaqSchemas } from '../blocks/renderBlocks';
import HomeBelowHero, { homeNeedsDefaultSections } from '../HomeBelowHero';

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
    [page, settings] = await Promise.all([getPage(slug, lang, mode), getSettings(mode)]);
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

  let page;
  let navigation;
  let settings;
  let currencyPack;
  try {
    [page, navigation, settings, currencyPack] = await Promise.all([
      getPage(slug, lang, mode),
      getNavigation(lang, mode),
      getSettings(mode),
      getCurrencies(lang, mode),
    ]);
  } catch (err) {
    console.error('[marketing] page fetch failed', err instanceof Error ? err.message : 'error');
    notFound();
  }

  if (!page) notFound();

  const orgSchema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'SendEmail.ai',
    url: 'https://www.sendemail.ai',
  };
  const schemas = [orgSchema];
  if (page.schema_jsonld) schemas.push(page.schema_jsonld);
  schemas.push(...collectFaqSchemas(page.blocks));

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schemas) }} />
      <div lang={lang}>
        <MarketingShell
          locale={lang}
          locales={settings?.locales || ['en']}
          currentSlug={slug}
          navigation={navigation}
          draftMode={isEnabled}
        >
          {renderBlocks(page.blocks, {
            currencies: currencyPack?.currencies || [],
            defaultCurrency: currencyPack?.default_currency || 'USD',
          })}
          {slug === 'home' && homeNeedsDefaultSections(page.blocks) ? <HomeBelowHero /> : null}
        </MarketingShell>
      </div>
    </>
  );
}
