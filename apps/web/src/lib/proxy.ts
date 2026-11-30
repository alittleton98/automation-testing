import { NextResponse, type NextRequest } from 'next/server';

export const COOKIE = 'keeper_session';
/** Read when a request comes in, never at build time. */
export const apiBase = () => (process.env.API_URL || 'http://localhost:3001').replace(/\/+$/, '');
export const down = () => NextResponse.json({ error: 'api_down' }, { status: 502 });

/** A write sent here by another site's page. */
export const crossSite = (req: NextRequest) => {
  const origin = req.headers.get('origin');
  return (
    req.method !== 'GET' &&
    origin !== null &&
    (!URL.canParse(origin) || new URL(origin).host !== req.headers.get('host'))
  );
};

export async function forward(req: NextRequest): Promise<Response> {
  if (crossSite(req)) return NextResponse.json({ error: 'cross_site' }, { status: 403 });
  const path = req.nextUrl.pathname.replace(/^\/api/, '');
  // The machine-to-machine routes are not reachable from the browser.
  let plain: string;
  try {
    plain = decodeURIComponent(path);
  } catch {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  if (/^\/(internal|webhooks|google)(\/|$)/.test(plain))
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const token = req.cookies.get(COOKIE)?.value;
  const body = req.method === 'GET' ? undefined : await req.arrayBuffer();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}${req.nextUrl.search}`, {
      method: req.method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: body?.byteLength ? body : undefined,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return down();
  }
  const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const h of ['content-type', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers });
}
