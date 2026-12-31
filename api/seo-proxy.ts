import { isInstitutionalHost } from '../src/utils/institutionalHost.js';
import { institutionalHomepage } from '../src/utils/institutionalHomepage.js';

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const originalPath = url.searchParams.get('originalPath') || '/';
  const originalUrl = new URL(originalPath, 'https://parametros.smartdent.com.br');
  // 'path' is the capture Vercel's `/:path*` rewrite appends; forwarding it makes seo-proxy 404 every inner page.
  for (const [key,value] of url.searchParams) if (key !== 'originalPath' && key !== 'path' && !originalUrl.searchParams.has(key)) originalUrl.searchParams.append(key,value);
  if (isInstitutionalHost(url.hostname) && originalPath === '/') {
    return new Response(institutionalHomepage(), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300, s-maxage=300' },
    });
  }
  const upstream = `https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/seo-proxy?originalPath=${encodeURIComponent(originalUrl.pathname + originalUrl.search)}`;

  try {
    const res = await fetch(upstream, {
      redirect: 'manual',
      headers: {
        'user-agent': req.headers.get('user-agent') || 'bot',
        'accept': 'text/html',
      },
    });

    const html = await res.text();
    const headers = new Headers({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': res.headers.get('Cache-Control') || 'public, max-age=300, s-maxage=300',
      'X-SSR-Source': 'seo-proxy-internal',
    });
    const robots = res.headers.get('X-Robots-Tag');
    if (robots) headers.set('X-Robots-Tag', robots);
    if (res.status >= 400) headers.set('Cache-Control', 'no-store');
    const location = res.headers.get('Location');
    if (location) headers.set('Location', location);
    return new Response(html, {
      status: res.status,
      headers,
    });
  } catch (err) {
    return new Response(
      '<!doctype html><html><head><title>Service unavailable</title></head><body>Service temporarily unavailable.</body></html>',
      {
        status: 503,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-SSR-Source': 'seo-proxy-internal-error',
          'Cache-Control': 'no-store',
          'Retry-After': '120',
        },
      },
    );
  }
}
