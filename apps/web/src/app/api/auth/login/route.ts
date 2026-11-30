import { NextResponse, type NextRequest } from 'next/server';
import { apiBase, COOKIE, crossSite, down } from '@/lib/proxy';

export async function POST(req: NextRequest) {
  if (crossSite(req)) return NextResponse.json({ error: 'cross_site' }, { status: 403 });
  const res = await fetch(`${apiBase()}/auth/login`, {
    method: 'POST',
    body: await req.text(),
    cache: 'no-store',
  }).catch(() => null);
  if (!res) return down();
  const data = await res.json();
  if (!res.ok) return NextResponse.json(data, { status: res.status });
  const out = NextResponse.json({ user: data.user });
  // Not `secure`: the skeleton is meant to run on a plain http address.
  out.cookies.set(COOKIE, data.token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 86400 });
  return out;
}
