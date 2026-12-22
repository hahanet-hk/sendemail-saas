import { draftMode } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const draft = await draftMode();
  draft.disable();

  const { searchParams } = new URL(request.url);
  const slug = searchParams.get('slug') || 'home';
  const locale = searchParams.get('locale') || 'en';

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return NextResponse.json({ ok: false, error: 'invalid_slug' }, { status: 400 });
  }

  const path = slug === 'home' ? '/' : `/${slug}`;
  redirect(`${path}?lang=${encodeURIComponent(locale)}`);
}
