import 'server-only';
import { directusFetch } from './client';

export async function getPublishedSlugs(): Promise<string[]> {
  const data = await directusFetch<{ data: Array<{ slug: string }> }>({
    mode: 'published',
    path: '/items/pages',
    tags: ['cms:sitemap'],
    searchParams: {
      filter: JSON.stringify({ status: { _eq: 'published' } }),
      fields: 'slug',
      limit: '-1',
    },
  });
  return (data?.data || []).map((p) => p.slug).filter(Boolean);
}
