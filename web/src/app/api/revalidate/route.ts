import { revalidateTag } from 'next/cache';
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

const ALLOWED_PREFIXES = ['cms:page:', 'cms:nav', 'cms:settings', 'cms:sitemap'] as const;

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function isAllowedTag(tag: string): boolean {
  if (tag === 'cms:nav' || tag === 'cms:settings' || tag === 'cms:sitemap') return true;
  if (tag.startsWith('cms:page:')) {
    const slug = tag.slice('cms:page:'.length);
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
  }
  return false;
}

export async function POST(request: Request) {
  const secret = process.env.CMS_REVALIDATE_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503 });
  }

  const header = request.headers.get('x-cms-revalidate-secret') || '';
  if (!header || !safeEqual(header, secret)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 });
  }

  const tags = (body as { tags?: unknown })?.tags;
  if (!Array.isArray(tags) || tags.length === 0) {
    return NextResponse.json({ ok: false, error: 'empty_tags' }, { status: 400 });
  }

  const accepted: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string' || !isAllowedTag(raw)) {
      return NextResponse.json(
        { ok: false, error: 'invalid_tag', tag: raw, allowed_prefixes: ALLOWED_PREFIXES },
        { status: 400 },
      );
    }
    revalidateTag(raw);
    accepted.push(raw);
  }

  return NextResponse.json({ ok: true, revalidated: accepted });
}
