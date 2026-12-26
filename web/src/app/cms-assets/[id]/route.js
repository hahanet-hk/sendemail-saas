import { CMS_ASSET_MAX_BYTES, LOGO_MAX_HEIGHT, LOGO_MAX_WIDTH } from '../../../lib/cms/chromeDefaults';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function clampSize(raw, max) {
  const n = Number.parseInt(String(raw || ''), 10);
  if (!Number.isFinite(n) || n <= 0) return max;
  return Math.min(n, max);
}

export async function GET(request, { params }) {
  const p = await params;
  const id = String(p?.id || '');
  if (!UUID_RE.test(id)) {
    return new Response('Not found', { status: 404 });
  }

  const base = (process.env.DIRECTUS_URL || '').replace(/\/$/, '');
  const token = process.env.DIRECTUS_READ_TOKEN;
  if (!base || !token) {
    return new Response('Not found', { status: 404 });
  }

  const url = new URL(request.url);
  const width = clampSize(url.searchParams.get('w'), LOGO_MAX_WIDTH);
  const height = clampSize(url.searchParams.get('h'), LOGO_MAX_HEIGHT);
  const assetUrl = `${base}/assets/${id}?width=${width}&height=${height}&fit=inside`;

  try {
    const res = await fetch(assetUrl, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'force-cache',
      next: { tags: ['cms:settings'] },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return new Response('Not found', { status: 404 });
    }
    const type = res.headers.get('content-type') || '';
    if (!type.startsWith('image/')) {
      return new Response('Not found', { status: 404 });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > CMS_ASSET_MAX_BYTES) {
      return new Response('Not found', { status: 404 });
    }
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
