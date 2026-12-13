import 'server-only';
import { directusFetch, type CmsTokenMode } from './client';
import { resolveLocaleFallback } from './resolveLocaleFallback';
import type { DirectusNavigation, NavigationTranslation } from './directus-schema';

export type ResolvedNavigation = {
  header_links: Array<{ label: string; href: string }>;
  footer_links: Array<{ label: string; href: string }>;
  footer_note: string | null;
};

function normalizeLinks(raw: unknown): Array<{ label: string; href: string }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const label = String((item as { label?: unknown }).label || '').trim();
      const href = String((item as { href?: unknown }).href || '').trim();
      if (!label || !href) return null;
      return { label, href };
    })
    .filter(Boolean) as Array<{ label: string; href: string }>;
}

export async function getNavigation(locale: string, mode: CmsTokenMode): Promise<ResolvedNavigation> {
  const data = await directusFetch<{ data: DirectusNavigation }>({
    mode,
    path: '/items/navigation',
    tags: mode === 'published' ? ['cms:nav'] : [],
    searchParams: {
      fields: 'id,translations.*',
    },
  });

  const nav = data?.data;
  const resolved = resolveLocaleFallback<NavigationTranslation & Record<string, unknown>>(
    { translations: (nav?.translations || []) as Array<NavigationTranslation & Record<string, unknown>> },
    locale,
    'en',
  );

  if (!resolved) {
    return { header_links: [], footer_links: [], footer_note: null };
  }

  return {
    header_links: normalizeLinks(resolved.header_links),
    footer_links: normalizeLinks(resolved.footer_links),
    footer_note: (resolved.footer_note as string) || null,
  };
}
