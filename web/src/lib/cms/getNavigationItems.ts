import 'server-only';
import { directusFetch, type CmsTokenMode } from './client';
import {
  CMS_CHROME_TIMEOUT_MS,
  normalizeNavItem,
  type ChromeNavItem,
} from './chromeDefaults';
import type { DirectusNavigationItem } from './directus-schema';

export type { ChromeNavItem };

/**
 * Row-based www navigation. Returns null on failure so callers can fall back
 * to legacy navigation JSON or the hardcoded default header.
 */
export async function getNavigationItems(mode: CmsTokenMode = 'published'): Promise<ChromeNavItem[] | null> {
  try {
    const data = await directusFetch<{ data: DirectusNavigationItem[] }>({
      mode,
      path: '/items/navigation_items',
      tags: mode === 'published' ? ['cms:nav'] : [],
      timeoutMs: CMS_CHROME_TIMEOUT_MS,
      searchParams: {
        fields: 'id,location,group,label,href,visibility,sort,open_in_new_tab,is_active',
        limit: '-1',
        sort: 'sort',
      },
    });
    if (!data || !Array.isArray(data.data)) return null;
    return data.data.map(normalizeNavItem).filter(Boolean) as ChromeNavItem[];
  } catch (err) {
    console.error('[cms] navigation_items fetch failed', err instanceof Error ? err.message : 'error');
    return null;
  }
}
