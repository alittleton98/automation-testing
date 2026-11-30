import { NextResponse, type NextRequest } from 'next/server';
import { apiBase, COOKIE, crossSite } from '@/lib/proxy';

export async function POST(req: NextRequest) {
  if (crossSite(req)) return NextResponse.json({ error: 'cross_site' }, { status: 403 });
  const token = req.cookies.get(COOKIE)?.value ?? '';
  await fetch(`${apiBase()}/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${token}` } }).catch(
    () => null,
  );
  const out = NextResponse.json({ ok: true });
  out.cookies.delete(COOKIE);
  return out;
}
