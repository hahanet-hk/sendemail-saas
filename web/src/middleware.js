import { NextResponse } from 'next/server';

/** Paths on www that belong to the console — redirect to app host. */
const APP_REDIRECT_PREFIXES = ['/login', '/register', '/reset-password'];

function isReservedPath(pathname) {
  return (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/t/') ||
    pathname.startsWith('/dns-share') ||
    pathname.startsWith('/marketing') ||
    pathname.startsWith('/cms-assets/') ||
    pathname === '/sitemap.xml' ||
    pathname === '/robots.txt'
  );
}

function isAppRedirectPath(pathname) {
  return APP_REDIRECT_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function middleware(request) {
  const { pathname } = request.nextUrl;
  const rawHost = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
  const host = rawHost.split(':')[0].toLowerCase();

  if (isReservedPath(pathname)) {
    return NextResponse.next();
  }

  // 1. www / apex → marketing (any non-console path, including new Directus slugs)
  if (host === 'www.sendemail.ai' || host === 'sendemail.ai') {
    if (isAppRedirectPath(pathname)) {
      const appUrl = new URL(pathname, 'https://app.sendemail.ai');
      return NextResponse.redirect(appUrl);
    }
    const url = request.nextUrl.clone();
    url.pathname = pathname === '/' ? '/marketing' : `/marketing${pathname}`;
    return NextResponse.rewrite(url);
  }

  // Local www-style proxy hosts (optional): treat bare 127.0.0.1:8094 as marketing in local-proxy setups
  // is handled outside this repo; 8095 direct access keeps console at / and marketing at /marketing.

  // 2. app host must never expose marketing shell
  if (host === 'app.sendemail.ai' && pathname.startsWith('/marketing')) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
