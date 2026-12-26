import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HEADER_ITEMS,
  DEFAULT_SITE_CHROME,
  groupFooterItems,
  mergeSiteChrome,
  normalizeNavItem,
  publicLogoUrl,
  resolveFooterItems,
  resolveHeaderItems,
  visibilityClass,
} from './chromeDefaults.ts';

describe('mergeSiteChrome', () => {
  it('returns defaults when Directus fields are empty', () => {
    const chrome = mergeSiteChrome({});
    assert.equal(chrome.site_name, DEFAULT_SITE_CHROME.site_name);
    assert.equal(chrome.header_cta_label, 'Console');
    assert.equal(chrome.header_cta_url, 'https://app.sendemail.ai');
    assert.equal(chrome.footer_text, DEFAULT_SITE_CHROME.footer_text);
    assert.equal(chrome.footer_text_mobile, DEFAULT_SITE_CHROME.footer_text);
    assert.equal(chrome.logo_desktop_url, null);
    assert.equal(chrome.announcement_text, null);
  });

  it('uses footer_text when footer_text_mobile is blank', () => {
    const chrome = mergeSiteChrome({ footer_text: 'Desktop only', footer_text_mobile: '  ' });
    assert.equal(chrome.footer_text, 'Desktop only');
    assert.equal(chrome.footer_text_mobile, 'Desktop only');
  });

  it('builds public logo URLs with size limits', () => {
    const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const chrome = mergeSiteChrome({ logo_desktop: id });
    assert.equal(chrome.logo_desktop_url, `/cms-assets/${id}?w=240&h=48`);
    assert.equal(chrome.logo_mobile_url, chrome.logo_desktop_url);
    assert.equal(publicLogoUrl(id, 999, 999), `/cms-assets/${id}?w=240&h=48`);
  });

  it('rejects unsafe CTA URLs', () => {
    const chrome = mergeSiteChrome({ header_cta_url: 'javascript:alert(1)' });
    assert.equal(chrome.header_cta_url, DEFAULT_SITE_CHROME.header_cta_url);
  });
});

describe('navigation items', () => {
  it('falls back to default header when items and legacy links are empty', () => {
    const header = resolveHeaderItems([], []);
    assert.deepEqual(
      header.map((item) => item.label),
      DEFAULT_HEADER_ITEMS.map((item) => item.label),
    );
    assert.ok(header.every((item) => item.visibility === 'both'));
  });

  it('uses legacy navigation JSON when navigation_items are missing', () => {
    const header = resolveHeaderItems(null, [{ label: 'Legacy', href: '/legacy' }]);
    assert.equal(header.length, 1);
    assert.equal(header[0].label, 'Legacy');
  });

  it('drops inactive or unsafe items', () => {
    assert.equal(normalizeNavItem({ label: 'X', href: '/x', is_active: false }), null);
    assert.equal(normalizeNavItem({ label: 'X', href: 'javascript:alert(1)', is_active: true }), null);
  });

  it('groups footer items and keeps desktop/mobile visibility classes', () => {
    const footer = resolveFooterItems(
      [
        normalizeNavItem({
          label: 'Docs',
          href: '/docs',
          location: 'footer',
          group: 'Product',
          visibility: 'desktop_only',
          sort: 2,
          is_active: true,
        }),
        normalizeNavItem({
          label: 'Console',
          href: 'https://app.sendemail.ai',
          location: 'footer',
          group: 'Product',
          visibility: 'mobile_only',
          sort: 1,
          is_active: true,
        }),
      ],
      [],
    );
    const grouped = groupFooterItems(footer);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].group, 'Product');
    assert.equal(footer[0].visibility, 'mobile_only');
    assert.equal(footer[1].visibility, 'desktop_only');
    assert.equal(visibilityClass('desktop_only'), 'se-www-vis-desktop');
    assert.equal(visibilityClass('mobile_only'), 'se-www-vis-mobile');
    assert.equal(visibilityClass('both'), 'se-www-vis-all');
  });

  it('defaults missing or unknown visibility to both', () => {
    const missing = normalizeNavItem({ label: 'Home', href: '/', is_active: true });
    const unknown = normalizeNavItem({ label: 'Home', href: '/', visibility: 'all', is_active: true });
    assert.equal(missing.visibility, 'both');
    assert.equal(unknown.visibility, 'both');
  });
});
