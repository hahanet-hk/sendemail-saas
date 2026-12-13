import 'server-only';
import { directusFetch, type CmsTokenMode } from './client';
import type { DirectusSiteSettings } from './directus-schema';

export type ResolvedSiteSettings = {
  default_locale: string;
  locales: string[];
  gtm_container_id: string | null;
  meta_pixel_id: string | null;
};

export async function getSettings(mode: CmsTokenMode): Promise<ResolvedSiteSettings> {
  const data = await directusFetch<{ data: DirectusSiteSettings }>({
    mode,
    path: '/items/site_settings',
    tags: mode === 'published' ? ['cms:settings'] : [],
    searchParams: {
      fields: 'default_locale,locales,gtm_container_id,meta_pixel_id',
    },
  });

  const s = data?.data;
  const locales = Array.isArray(s?.locales) ? s!.locales!.map(String) : ['en', 'zh-Hant', 'zh-Hans'];
  return {
    default_locale: s?.default_locale || 'en',
    locales: locales.length ? locales : ['en'],
    gtm_container_id: s?.gtm_container_id || null,
    meta_pixel_id: s?.meta_pixel_id || null,
  };
}
