import 'server-only';
import { directusFetch, type CmsTokenMode } from './client';
import { resolveBlocksFallback, resolveLocaleFallback } from './resolveLocaleFallback';
import type { DirectusPage, PageTranslation } from './directus-schema';

const PAGE_FIELDS = [
  'id',
  'status',
  'slug',
  'date_updated',
  'translations.id',
  'translations.languages_code',
  'translations.seo_title',
  'translations.seo_description',
  'translations.og_image',
  'translations.schema_jsonld',
  'blocks.id',
  'blocks.sort',
  'blocks.collection',
  'blocks.item.id',
  'blocks.item.translations.*',
].join(',');

export type ResolvedMarketingPage = {
  slug: string;
  status: string;
  seo_title: string | null;
  seo_description: string | null;
  og_image: string | null;
  schema_jsonld: Record<string, unknown> | null;
  blocks: Array<{ collection: string; fields: Record<string, unknown> }>;
  locale: string;
};

function ogImageUrl(value: PageTranslation['og_image']): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && 'id' in value) return String(value.id);
  return null;
}

export async function getPage(
  slug: string,
  locale: string,
  mode: CmsTokenMode,
): Promise<ResolvedMarketingPage | null> {
  const filter: Record<string, unknown> = { slug: { _eq: slug } };
  if (mode === 'published') {
    filter.status = { _eq: 'published' };
  }

  const data = await directusFetch<{ data: DirectusPage[] }>({
    mode,
    path: '/items/pages',
    tags: mode === 'published' ? [`cms:page:${slug}`, 'cms:sitemap'] : [],
    searchParams: {
      filter: JSON.stringify(filter),
      fields: PAGE_FIELDS,
      limit: '1',
      deep: JSON.stringify({
        blocks: { _sort: ['sort'] },
      }),
    },
  });

  const page = data?.data?.[0];
  if (!page) return null;

  const seo = resolveLocaleFallback<PageTranslation & Record<string, unknown>>(
    { translations: (page.translations || []) as Array<PageTranslation & Record<string, unknown>> },
    locale,
    'en',
  );
  if (!seo) return null;

  const rawBlocks = (page.blocks || [])
    .slice()
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .map((j) => ({
      collection: j.collection,
      item: typeof j.item === 'object' && j.item ? (j.item as unknown as Record<string, unknown>) : null,
    }));

  const blocks = resolveBlocksFallback(rawBlocks, locale, 'en');

  return {
    slug: page.slug,
    status: page.status,
    seo_title: (seo.seo_title as string) || null,
    seo_description: (seo.seo_description as string) || null,
    og_image: ogImageUrl(seo.og_image as PageTranslation['og_image']),
    schema_jsonld: (seo.schema_jsonld as Record<string, unknown>) || null,
    blocks,
    locale,
  };
}
