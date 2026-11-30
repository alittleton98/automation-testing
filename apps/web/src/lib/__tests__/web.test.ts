import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toCents, wordsFor } from '@/lib/api';
import { forward } from '@/lib/proxy';
import pages from './keeper-pages.json';

afterEach(() => vi.unstubAllGlobals());
const req = (path: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) =>
  new NextRequest(`http://host:3000${path}`, { ...init, headers: { host: 'host:3000', ...(init?.headers as object) } });

describe('proxy', () => {
  it('sends the token from the cookie, the path and the query', async () => {
    const f = vi.fn(async () => Response.json({ ok: 1 }));
    vi.stubGlobal('fetch', f);
    await forward(req('/api/member/case/a%3Ab?x=1', { headers: { cookie: 'keeper_session=tok' } }));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:3001/member/case/a%3Ab?x=1');
    expect(init.headers).toEqual({ authorization: 'Bearer tok' });
  });
  it('keeps the machine routes and other sites out', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    for (const p of [
      '/api/internal/reminders/tick',
      '/api/webhooks/letterstream',
      '/api/%69nternal/mail/refresh',
      '/api/%E0%A4%A',
    ])
      expect((await forward(req(p))).status, p).toBe(404);
    expect((await forward(req('/api/x', { method: 'POST', headers: { origin: 'http://evil.test' } }))).status).toBe(
      403,
    );
    expect((await forward(req('/api/x', { method: 'POST', headers: { origin: 'null' } }))).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
  });
  it('says so when the api is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('refused'))),
    );
    expect((await forward(req('/api/profile'))).status).toBe(502);
  });
});

describe('words and money', () => {
  it('reads dollars as typed', () => {
    expect(['10', '$1,250.50', '0.1', '19.99'].map(toCents)).toEqual([1000, 125050, 10, 1999]);
    expect(['', 'x', '-5', '1.234', '1e5'].map(toCents)).toEqual([null, null, null, null, null]);
  });
  it('has words for a code it does not know', () => {
    expect(wordsFor({ error: 'already_open' }, 409)).toBe('already open');
    expect(wordsFor(null, 500)).toBe('error 500');
  });
});

describe('pages', () => {
  const app = fileURLToPath(new URL('../../app', import.meta.url));
  it.each(pages as string[])('keeper-app page %s exists here', (p) => expect(existsSync(`${app}${p}`)).toBe(true));
  it('nothing on a page is loaded from another site', () => {
    const files = readdirSync(`${app}/..`, { recursive: true })
      .map(String)
      .filter((f) => /\.(tsx|css)$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    for (const f of files) expect(readFileSync(`${app}/../${f}`, 'utf8'), f).not.toMatch(/https?:\/\//);
  });
});
