export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue | undefined };

const ITEM_KEY_FIELDS = ['title', 'body', 'question', 'answer', 'label', 'href'] as const;

function isBlankString(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function langCode(row: Record<string, unknown> | null | undefined): string | null {
  if (!row) return null;
  const raw = row.languages_code;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && 'code' in (raw as object)) {
    return String((raw as { code: string }).code);
  }
  return null;
}

function pickTranslationRow<T extends Record<string, unknown>>(
  rows: T[] | null | undefined,
  locale: string,
): T | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows.find((r) => langCode(r) === locale) || null;
}

function mergeItemsByIndex(
  localeItems: unknown,
  fallbackItems: unknown,
): Array<Record<string, unknown>> | unknown {
  if (!Array.isArray(localeItems) && !Array.isArray(fallbackItems)) {
    return isBlankString(localeItems) ? fallbackItems : localeItems;
  }
  const loc = Array.isArray(localeItems) ? localeItems : [];
  const fb = Array.isArray(fallbackItems) ? fallbackItems : [];
  const len = Math.max(loc.length, fb.length);
  const out: Array<Record<string, unknown>> = [];
  for (let i = 0; i < len; i++) {
    const a = (loc[i] && typeof loc[i] === 'object' ? loc[i] : {}) as Record<string, unknown>;
    const b = (fb[i] && typeof fb[i] === 'object' ? fb[i] : {}) as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...b, ...a };
    for (const key of ITEM_KEY_FIELDS) {
      if (isBlankString(a[key]) && !isBlankString(b[key])) {
        merged[key] = b[key];
      }
    }
    // Drop empty shells
    const hasContent = Object.values(merged).some((v) => !isBlankString(v));
    if (hasContent) out.push(merged);
  }
  return out;
}

function isEmptyObject(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([k]) => k !== 'id' && k !== 'languages_code' && !k.endsWith('_id'),
  );
  if (entries.length === 0) return true;
  return entries.every(([, v]) => isBlankString(v) || (Array.isArray(v) && v.length === 0));
}

/**
 * Field-level English fallback for Directus translation rows / block field maps.
 *
 * Rules (LOCKED):
 * 1. Missing translation row → use entire `en` row. No `en` row → return null (caller 404s for pages).
 * 2. Per string field: null / undefined / blank → use `en` same field.
 * 3. JSON item arrays: index-align; only fill missing keys from `en` at that index.
 * 4. Empty locale block object → use English block; English also empty → null (skip render).
 * 5. Pure function — no network.
 */
export function resolveLocaleFallback<T extends Record<string, unknown>>(
  value: { translations?: T[] | null } | T[] | T | null | undefined,
  locale: string,
  fallback = 'en',
): T | null {
  // Normalize to translation rows when given a parent with translations
  let rows: T[] | null | undefined;
  let single: T | null = null;

  if (Array.isArray(value)) {
    rows = value;
  } else if (value && typeof value === 'object' && 'translations' in value) {
    rows = (value as { translations?: T[] | null }).translations;
  } else if (value && typeof value === 'object') {
    single = value as T;
  } else {
    return null;
  }

  if (single) {
    // Treat as already-selected locale map vs optional parallel en map via __fallback
    const fb = (single as Record<string, unknown>).__fallback as T | undefined;
    if (!fb) {
      return isEmptyObject(single) ? null : single;
    }
    if (isEmptyObject(single)) {
      return isEmptyObject(fb) ? null : fb;
    }
    return mergeFields(single, fb) as T;
  }

  const localeRow = pickTranslationRow(rows, locale);
  const fallbackRow = pickTranslationRow(rows, fallback);

  if (!localeRow) {
    if (!fallbackRow) return null;
    return { ...fallbackRow };
  }

  if (!fallbackRow || locale === fallback) {
    if (isEmptyObject(localeRow)) return null;
    return { ...localeRow };
  }

  if (isEmptyObject(localeRow)) {
    return isEmptyObject(fallbackRow) ? null : { ...fallbackRow };
  }

  return mergeFields(localeRow, fallbackRow) as T;
}

function mergeFields(localeRow: Record<string, unknown>, fallbackRow: Record<string, unknown>): Record<string, unknown> {
  const keys = new Set([...Object.keys(localeRow), ...Object.keys(fallbackRow)]);
  const out: Record<string, unknown> = { ...fallbackRow, ...localeRow };

  for (const key of keys) {
    if (key === 'id' || key === 'languages_code' || key.endsWith('_id')) continue;
    const lv = localeRow[key];
    const fv = fallbackRow[key];

    if (key === 'items' || (Array.isArray(lv) || Array.isArray(fv))) {
      if (key === 'items' || (Array.isArray(lv) && Array.isArray(fv))) {
        out[key] = mergeItemsByIndex(lv, fv);
        continue;
      }
    }

    if (isBlankString(lv) && !isBlankString(fv)) {
      out[key] = fv;
    }
  }

  return out;
}

/** Resolve each M2A block; skip blocks with no usable locale or English content. */
export function resolveBlocksFallback(
  blocks: Array<{ collection: string; item?: Record<string, unknown> | string | null }> | null | undefined,
  locale: string,
  fallback = 'en',
): Array<{ collection: string; fields: Record<string, unknown> }> {
  if (!Array.isArray(blocks)) return [];
  const resolved: Array<{ collection: string; fields: Record<string, unknown> }> = [];

  for (const junction of blocks) {
    const collection = junction.collection;
    const item = typeof junction.item === 'object' && junction.item ? junction.item : null;
    if (!item || !collection) continue;

    const fields = resolveLocaleFallback(
      item as { translations?: Record<string, unknown>[] },
      locale,
      fallback,
    );
    if (!fields) continue;
    resolved.push({ collection, fields });
  }

  return resolved;
}
