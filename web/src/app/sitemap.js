import { getPublishedSlugs } from '../lib/cms';

export const dynamic = 'force-dynamic';

export default async function sitemap() {
  let slugs = ['home', 'pricing', 'features', 'security', 'docs'];
  try {
    const fromCms = await getPublishedSlugs();
    if (fromCms.length) slugs = fromCms;
  } catch (err) {
    console.error('[sitemap] Directus fetch failed; using fallback slugs', err instanceof Error ? err.message : 'error');
  }

  return slugs.map((slug) => {
    const path = slug === 'home' ? '' : `/${slug}`;
    return {
      url: `https://www.sendemail.ai${path}`,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: slug === 'home' ? 1.0 : 0.8,
    };
  });
}
