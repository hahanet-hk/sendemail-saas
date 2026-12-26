import 'server-only';
import { directusFetch, type CmsTokenMode } from './client';
import {
  CMS_CHROME_TIMEOUT_MS,
  DEFAULT_SITE_CHROME,
  mergeSiteChrome,
  type SiteChrome,
} from './chromeDefaults';
import type { DirectusSiteSettings } from './directus-schema';

export type { SiteChrome };

/**
 * www header/footer chrome from Directus site_settings.
 * Always returns defaults on timeout, 403, missing collection, or empty fields.
 */
export async function getSiteSettings(mode: CmsTokenMode = 'published'): Promise<SiteChrome> {
  try {
    const data = await directusFetch<{ data: DirectusSiteSettings }>({
      mode,
      path: '/items/site_settings',
      tags: mode === 'published' ? ['cms:settings'] : [],
      timeoutMs: CMS_CHROME_TIMEOUT_MS,
      searchParams: {
        fields:
          'site_name,logo_desktop,logo_mobile,header_cta_label,header_cta_url,footer_text,footer_text_mobile,copyright_text,announcement_text',
      },
    });
    if (!data?.data) return { ...DEFAULT_SITE_CHROME };
    return mergeSiteChrome(data.data as unknown as Record<string, unknown>);
  } catch (err) {
    console.error('[cms] site_settings fetch failed', err instanceof Error ? err.message : 'error');
    return { ...DEFAULT_SITE_CHROME };
  }
}
