import 'server-only';

export type CmsTokenMode = 'published' | 'preview';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not configured`);
  }
  return value;
}

/** Runtime Directus base URL (never baked for client). */
export function getDirectusUrl(): string {
  return requiredEnv('DIRECTUS_URL').replace(/\/$/, '');
}

export function getCmsToken(mode: CmsTokenMode): string {
  if (mode === 'preview') {
    return requiredEnv('DIRECTUS_PREVIEW_TOKEN');
  }
  return requiredEnv('DIRECTUS_READ_TOKEN');
}

export type DirectusFetchOptions = {
  mode: CmsTokenMode;
  path: string;
  tags?: string[];
  searchParams?: Record<string, string>;
  timeoutMs?: number;
};

/**
 * Server-only Directus REST fetch.
 * Published: force-cache + tags. Preview (Draft Mode): no-store, no tags.
 */
export async function directusFetch<T>(options: DirectusFetchOptions): Promise<T | null> {
  const { mode, path, tags = [], searchParams, timeoutMs } = options;
  const url = new URL(`${getDirectusUrl()}${path.startsWith('/') ? path : `/${path}`}`);
  if (searchParams) {
    for (const [k, v] of Object.entries(searchParams)) {
      url.searchParams.set(k, v);
    }
  }

  const token = getCmsToken(mode);
  const init: RequestInit & { next?: { tags?: string[] } } = {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };

  if (mode === 'preview') {
    init.cache = 'no-store';
  } else {
    init.cache = 'force-cache';
    if (tags.length) {
      init.next = { tags };
    }
  }

  if (timeoutMs && timeoutMs > 0) {
    init.signal = AbortSignal.timeout(timeoutMs);
  }

  const res = await fetch(url.toString(), init);
  if (res.status === 404) return null;
  if (!res.ok) {
    console.error(`[cms] Directus ${res.status} for ${path}`);
    return null;
  }
  return (await res.json()) as T;
}

export type DirectusFetchDetailed<T> =
  | { outcome: 'ok'; data: T }
  | { outcome: 'missing' }
  | { outcome: 'unavailable'; status: number };

/**
 * Same fetch as directusFetch, but distinguishes a real empty/404 answer
 * from Directus being unreachable or returning 403/5xx.
 */
export async function directusFetchDetailed<T>(
  options: DirectusFetchOptions,
): Promise<DirectusFetchDetailed<T>> {
  try {
    const { mode, path, tags = [], searchParams, timeoutMs } = options;
    const url = new URL(`${getDirectusUrl()}${path.startsWith('/') ? path : `/${path}`}`);
    if (searchParams) {
      for (const [k, v] of Object.entries(searchParams)) {
        url.searchParams.set(k, v);
      }
    }

    const token = getCmsToken(mode);
    const init: RequestInit & { next?: { tags?: string[] } } = {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    };

    if (mode === 'preview') {
      init.cache = 'no-store';
    } else {
      init.cache = 'force-cache';
      if (tags.length) {
        init.next = { tags };
      }
    }

    if (timeoutMs && timeoutMs > 0) {
      init.signal = AbortSignal.timeout(timeoutMs);
    }

    const res = await fetch(url.toString(), init);
    if (res.status === 404) return { outcome: 'missing' };
    if (!res.ok) {
      console.error(`[cms] Directus ${res.status} for ${path}`);
      return { outcome: 'unavailable', status: res.status };
    }
    return { outcome: 'ok', data: (await res.json()) as T };
  } catch (err) {
    console.error('[cms] Directus fetch failed', err instanceof Error ? err.message : 'error');
    return { outcome: 'unavailable', status: 0 };
  }
}
