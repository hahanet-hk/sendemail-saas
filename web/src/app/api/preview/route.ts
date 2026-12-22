import { draftMode } from 'next/headers';
import { redirect } from 'next/navigation';
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

export async function GET(request: Request) {
  const secret = process.env.CMS_PREVIEW_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const provided = searchParams.get('secret') || '';
  const slug = searchParams.get('slug') || '';
  const locale = searchParams.get('locale') || 'en';

  if (!provided || !safeEqual(provided, secret)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  if (!isValidSlug(slug)) {
    return NextResponse.json({ ok: false, error: 'invalid_slug' }, { status: 400 });
  }

  const draft = await draftMode();
  draft.enable();

  const path = slug === 'home' ? '/' : `/${slug}`;
  const dest = `${path}?lang=${encodeURIComponent(locale)}`;
  redirect(dest);
}
