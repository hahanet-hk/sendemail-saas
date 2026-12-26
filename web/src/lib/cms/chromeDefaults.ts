export const CMS_CHROME_TIMEOUT_MS = 4000;
export const LOGO_MAX_WIDTH = 240;
export const LOGO_MAX_HEIGHT = 48;
export const CMS_ASSET_MAX_BYTES = 512 * 1024;

export const DEFAULT_SITE_CHROME = {
  site_name: 'SendEmail.ai',
  logo_desktop_url: null as string | null,
  logo_mobile_url: null as string | null,
  header_cta_label: 'Console',
  header_cta_url: 'https://app.sendemail.ai',
  footer_text: 'SendEmail.ai — email delivery & automation.',
  footer_text_mobile: 'SendEmail.ai — email delivery & automation.',
  copyright_text: null as string | null,
  announcement_text: null as string | null,
};

export type SiteChrome = typeof DEFAULT_SITE_CHROME;

export type ChromeNavItem = {
  label: string;
  href: string;
  location: 'header' | 'footer';
  group: string;
  visibility: 'both' | 'desktop_only' | 'mobile_only';
  sort: number;
  open_in_new_tab: boolean;
};

export const DEFAULT_HEADER_ITEMS: ChromeNavItem[] = [
  { label: 'Home', href: '/', location: 'header', group: '', visibility: 'both', sort: 10, open_in_new_tab: false },
  { label: 'Features', href: '/features', location: 'header', group: '', visibility: 'both', sort: 20, open_in_new_tab: false },
  { label: 'Pricing', href: '/pricing', location: 'header', group: '', visibility: 'both', sort: 30, open_in_new_tab: false },
  { label: 'Security', href: '/security', location: 'header', group: '', visibility: 'both', sort: 40, open_in_new_tab: false },
  { label: 'Docs', href: '/docs', location: 'header', group: '', visibility: 'both', sort: 50, open_in_new_tab: false },
];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function blankToNull(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

export function fileIdFromValue(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return UUID_RE.test(trimmed) ? trimmed : null;
  }
  if (typeof value === 'object' && value && 'id' in value) {
    return fileIdFromValue((value as { id?: unknown }).id);
  }
  return null;
}

export function publicLogoUrl(fileId: string | null, width = LOGO_MAX_WIDTH, height = LOGO_MAX_HEIGHT): string | null {
  if (!fileId || !UUID_RE.test(fileId)) return null;
  const w = Math.min(Math.max(1, Math.floor(width) || LOGO_MAX_WIDTH), LOGO_MAX_WIDTH);
  const h = Math.min(Math.max(1, Math.floor(height) || LOGO_MAX_HEIGHT), LOGO_MAX_HEIGHT);
  return `/cms-assets/${fileId}?w=${w}&h=${h}`;
}

export function isSafeHref(href: string): boolean {
  const value = href.trim();
  if (!value) return false;
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeVisibility(value: unknown): ChromeNavItem['visibility'] {
  const raw = String(value || 'both').trim().toLowerCase();
  if (raw === 'desktop_only' || raw === 'mobile_only') return raw;
  return 'both';
}

export function isTruthyFlag(value: unknown, defaultValue = false): boolean {
  if (value == null) return defaultValue;
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function mergeSiteChrome(raw: Record<string, unknown> | null | undefined): SiteChrome {
  const siteName = blankToNull(raw?.site_name) || DEFAULT_SITE_CHROME.site_name;
  const footerText = blankToNull(raw?.footer_text) || DEFAULT_SITE_CHROME.footer_text;
  const footerMobile = blankToNull(raw?.footer_text_mobile) || footerText;
  const ctaLabel = blankToNull(raw?.header_cta_label) || DEFAULT_SITE_CHROME.header_cta_label;
  const ctaUrlRaw = blankToNull(raw?.header_cta_url) || DEFAULT_SITE_CHROME.header_cta_url;
  const ctaUrl = isSafeHref(ctaUrlRaw) ? ctaUrlRaw : DEFAULT_SITE_CHROME.header_cta_url;
  const desktopId = fileIdFromValue(raw?.logo_desktop);
  const mobileId = fileIdFromValue(raw?.logo_mobile) || desktopId;

  return {
    site_name: siteName,
    logo_desktop_url: publicLogoUrl(desktopId),
    logo_mobile_url: publicLogoUrl(mobileId),
    header_cta_label: ctaLabel,
    header_cta_url: ctaUrl,
    footer_text: footerText,
    footer_text_mobile: footerMobile,
    copyright_text: blankToNull(raw?.copyright_text),
    announcement_text: blankToNull(raw?.announcement_text),
  };
}

export function normalizeNavItem(raw: unknown): ChromeNavItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (!isTruthyFlag(row.is_active, true)) return null;
  const label = blankToNull(row.label);
  const href = blankToNull(row.href);
  if (!label || !href || !isSafeHref(href)) return null;
  const location = String(row.location || 'header').trim().toLowerCase() === 'footer' ? 'footer' : 'header';
  return {
    label,
    href,
    location,
    group: blankToNull(row.group) || '',
    visibility: normalizeVisibility(row.visibility),
    sort: Number.isFinite(Number(row.sort)) ? Number(row.sort) : 0,
    open_in_new_tab: isTruthyFlag(row.open_in_new_tab, false),
  };
}

export function resolveHeaderItems(
  items: ChromeNavItem[] | null | undefined,
  legacyLinks?: Array<{ label: string; href: string }> | null,
): ChromeNavItem[] {
  const header = (items || []).filter((item) => item.location === 'header');
  if (header.length) return header.slice().sort((a, b) => a.sort - b.sort);
  if (legacyLinks?.length) {
    return legacyLinks
      .filter((link) => link?.label && link?.href && isSafeHref(link.href))
      .map((link, index) => ({
        label: link.label,
        href: link.href,
        location: 'header' as const,
        group: '',
        visibility: 'both' as const,
        sort: (index + 1) * 10,
        open_in_new_tab: /^https?:\/\//i.test(link.href),
      }));
  }
  return DEFAULT_HEADER_ITEMS;
}

export function resolveFooterItems(
  items: ChromeNavItem[] | null | undefined,
  legacyLinks?: Array<{ label: string; href: string }> | null,
): ChromeNavItem[] {
  const footer = (items || []).filter((item) => item.location === 'footer');
  if (footer.length) return footer.slice().sort((a, b) => a.sort - b.sort);
  if (legacyLinks?.length) {
    return legacyLinks
      .filter((link) => link?.label && link?.href && isSafeHref(link.href))
      .map((link, index) => ({
        label: link.label,
        href: link.href,
        location: 'footer' as const,
        group: '',
        visibility: 'both' as const,
        sort: (index + 1) * 10,
        open_in_new_tab: /^https?:\/\//i.test(link.href),
      }));
  }
  return [];
}

export function groupFooterItems(items: ChromeNavItem[]): Array<{ group: string; items: ChromeNavItem[] }> {
  const groups: Array<{ group: string; items: ChromeNavItem[] }> = [];
  const index = new Map<string, number>();
  for (const item of items) {
    const key = item.group || '';
    const existing = index.get(key);
    if (existing == null) {
      index.set(key, groups.length);
      groups.push({ group: key, items: [item] });
    } else {
      groups[existing].items.push(item);
    }
  }
  return groups;
}

export function visibilityClass(visibility: ChromeNavItem['visibility']): string {
  if (visibility === 'desktop_only') return 'se-www-vis-desktop';
  if (visibility === 'mobile_only') return 'se-www-vis-mobile';
  return 'se-www-vis-all';
}
