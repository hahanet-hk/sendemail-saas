/**
 * Hand-maintained Directus schema types for the marketing CMS.
 * After changing Directus fields: update this file (or regenerate via `npm run cms:types`) and run `npm run typecheck`.
 */
export interface DirectusLanguage {
  code: string;
  name: string;
  direction?: string | null;
  default_currency?: string | null;
  is_active?: boolean | number | null;
  sort_order?: number | null;
}

export interface DirectusSupportedCurrency {
  currency_code: string;
  symbol: string;
  exchange_rate_to_usd?: number | string | null;
  plan_prices?: Record<string, number> | string | null;
  topup_prices?: Record<string, number> | string | null;
  is_active?: boolean | number | null;
}

export interface DirectusOpsSettings {
  turnstile_site_key?: string | null;
  cloudflare_zone_id?: string | null;
  airwallex_client_id?: string | null;
  airwallex_env?: string | null;
  airwallex_api_version?: string | null;
  default_locale?: string | null;
  ops_telegram_chat_id?: string | null;
}

export interface PageTranslation {
  id?: string;
  languages_code: string | DirectusLanguage;
  seo_title?: string | null;
  seo_description?: string | null;
  og_image?: string | { id: string } | null;
  schema_jsonld?: Record<string, unknown> | null;
}

export interface BlockHeroTranslation {
  languages_code: string | DirectusLanguage;
  eyebrow?: string | null;
  title?: string | null;
  subtitle?: string | null;
  primary_label?: string | null;
  primary_href?: string | null;
  secondary_label?: string | null;
  secondary_href?: string | null;
}

export interface BlockColumnsTranslation {
  languages_code: string | DirectusLanguage;
  heading?: string | null;
  items?: Array<{ title?: string | null; body?: string | null }> | null;
}

export interface BlockRichtextTranslation {
  languages_code: string | DirectusLanguage;
  body?: string | null;
}

export interface BlockFaqTranslation {
  languages_code: string | DirectusLanguage;
  heading?: string | null;
  items?: Array<{ question?: string | null; answer?: string | null }> | null;
}

export interface BlockCtaTranslation {
  languages_code: string | DirectusLanguage;
  title?: string | null;
  body?: string | null;
  label?: string | null;
  href?: string | null;
}

export interface BlockPricingTranslation {
  languages_code: string | DirectusLanguage;
  heading?: string | null;
  footnote?: string | null;
}

export type BlockCollection =
  | 'block_hero'
  | 'block_columns'
  | 'block_richtext'
  | 'block_faq'
  | 'block_cta'
  | 'block_pricing';

export interface DirectusBlockItem {
  id: string;
  collection: BlockCollection | string;
  translations?: Array<Record<string, unknown>> | null;
}

export interface PagesBlocksJunction {
  id?: number;
  collection: BlockCollection | string;
  item: DirectusBlockItem | string;
  sort?: number | null;
}

export interface DirectusPage {
  id: string;
  status: 'draft' | 'published' | string;
  slug: string;
  translations?: PageTranslation[] | null;
  blocks?: PagesBlocksJunction[] | null;
  date_updated?: string | null;
}

export interface NavigationTranslation {
  languages_code: string | DirectusLanguage;
  header_links?: Array<{ label?: string | null; href?: string | null }> | null;
  footer_links?: Array<{ label?: string | null; href?: string | null }> | null;
  footer_note?: string | null;
}

export interface DirectusNavigation {
  id: number;
  translations?: NavigationTranslation[] | null;
}

export interface DirectusSiteSettings {
  id: number;
  default_locale?: string | null;
  locales?: string[] | null;
  gtm_container_id?: string | null;
  meta_pixel_id?: string | null;
  site_name?: string | null;
  logo_desktop?: string | { id: string } | null;
  logo_mobile?: string | { id: string } | null;
  header_cta_label?: string | null;
  header_cta_url?: string | null;
  footer_text?: string | null;
  footer_text_mobile?: string | null;
  copyright_text?: string | null;
  announcement_text?: string | null;
}

export interface DirectusNavigationItem {
  id: number;
  location?: string | null;
  group?: string | null;
  label?: string | null;
  href?: string | null;
  visibility?: string | null;
  sort?: number | null;
  open_in_new_tab?: boolean | number | null;
  is_active?: boolean | number | null;
}

export interface CmsSchema {
  languages: DirectusLanguage[];
  pages: DirectusPage[];
  navigation: DirectusNavigation;
  navigation_items: DirectusNavigationItem[];
  site_settings: DirectusSiteSettings;
  supported_currencies: DirectusSupportedCurrency[];
  ops_settings: DirectusOpsSettings;
  block_hero: DirectusBlockItem[];
  block_columns: DirectusBlockItem[];
  block_richtext: DirectusBlockItem[];
  block_faq: DirectusBlockItem[];
  block_cta: DirectusBlockItem[];
  block_pricing: DirectusBlockItem[];
}
