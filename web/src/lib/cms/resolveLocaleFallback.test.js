import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLocaleFallback, resolveBlocksFallback } from './resolveLocaleFallback.ts';

describe('resolveLocaleFallback', () => {
  it('uses entire en row when locale translation is missing', () => {
    const rows = [
      { languages_code: 'en', title: 'Hello', subtitle: 'World' },
    ];
    const out = resolveLocaleFallback(rows, 'zh-Hant');
    assert.equal(out.title, 'Hello');
    assert.equal(out.subtitle, 'World');
  });

  it('returns null when neither locale nor en exists (page → 404)', () => {
    assert.equal(resolveLocaleFallback([{ languages_code: 'zh-Hans', title: 'X' }], 'zh-Hant'), null);
    assert.equal(resolveLocaleFallback([], 'zh-Hant'), null);
  });

  it('fills blank string fields from en while keeping translated fields', () => {
    const rows = [
      { languages_code: 'en', title: 'EN Title', subtitle: 'EN Sub' },
      { languages_code: 'zh-Hant', title: '繁中標題', subtitle: '   ' },
    ];
    const out = resolveLocaleFallback(rows, 'zh-Hant');
    assert.equal(out.title, '繁中標題');
    assert.equal(out.subtitle, 'EN Sub');
  });

  it('merges items arrays by index field-level', () => {
    const rows = [
      {
        languages_code: 'en',
        items: [
          { title: 'A', body: 'Body A' },
          { title: 'B', body: 'Body B' },
        ],
      },
      {
        languages_code: 'zh-Hant',
        items: [
          { title: '甲', body: '' },
          { title: '', body: '乙文' },
        ],
      },
    ];
    const out = resolveLocaleFallback(rows, 'zh-Hant');
    assert.equal(out.items[0].title, '甲');
    assert.equal(out.items[0].body, 'Body A');
    assert.equal(out.items[1].title, 'B');
    assert.equal(out.items[1].body, '乙文');
  });

  it('skips empty locale blocks when English is also empty', () => {
    const blocks = resolveBlocksFallback(
      [
        {
          collection: 'block_hero',
          item: {
            translations: [
              { languages_code: 'zh-Hant', title: '', subtitle: null },
              { languages_code: 'en', title: '', subtitle: '' },
            ],
          },
        },
        {
          collection: 'block_cta',
          item: {
            translations: [
              { languages_code: 'en', title: 'Go', label: 'Start', href: '/' },
            ],
          },
        },
      ],
      'zh-Hant',
    );
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].collection, 'block_cta');
    assert.equal(blocks[0].fields.title, 'Go');
  });

  it('replaces empty locale block object with English block', () => {
    const blocks = resolveBlocksFallback(
      [
        {
          collection: 'block_hero',
          item: {
            translations: [
              { languages_code: 'zh-Hant' },
              { languages_code: 'en', title: 'Hero EN', subtitle: 'Sub' },
            ],
          },
        },
      ],
      'zh-Hant',
    );
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].fields.title, 'Hero EN');
  });
});
