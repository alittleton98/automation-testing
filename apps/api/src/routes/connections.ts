import { addDays, type Doc } from '@outcome/core';
import { bodyOf, needPassword, now, ownCase, param, refuse, today, type App, type Deps } from '../deps';

const PROVIDERS = ['plaid', 'truv', 'epic', 'google', 'microsoft'] as const;
type Provider = (typeof PROVIDERS)[number];
const isProvider = (v: string): v is Provider => (PROVIDERS as readonly string[]).includes(v);

/** Pulls one feed's data. A calendar feed's events land on the member's calendar, once each. */
export async function syncConnection(d: Deps, conn: Doc) {
  const provider = conn.provider as Provider;
  const data: Record<string, unknown> = await d.vendors[provider].sync();
  const user = await d.identity.get('profiles', conn.member_id);
  for (const e of (data.events as { title: string; in_days: number }[] | undefined) ?? [])
    await d.db.insert('member_events', {
      id: `${conn.id}:${e.title}`,
      member_id: conn.member_id,
      day: addDays(today(user ?? undefined), e.in_days),
      title: e.title,
      source: provider,
    });
  return d.db.update('member_connections', conn.id, (x) => void Object.assign(x, { data, synced_at: now() }));
}

export function connectionRoutes(app: App, d: Deps) {
  const start = {
    plaid: 'link-token',
    truv: 'bridge-token',
    epic: 'authorize',
    google: 'authorize',
    microsoft: 'authorize',
  };
  const finish = { plaid: 'link', truv: 'link', epic: 'exchange', google: 'exchange', microsoft: 'exchange' };
  const idOf = (user: Doc, p: string) => `${user.id}:${p}`;

  app.get('/member/connections', async (c) => {
    const have = await d.db.list('member_connections', { member_id: c.get('user').id });
    return c.json({
      providers: PROVIDERS.map((p) => ({ provider: p, connection: have.find((x) => x.provider === p) ?? null })),
    });
  });
  for (const p of PROVIDERS) {
    app.post(`/member/connections/${p}/${start[p]}`, async (c) => c.json(await d.vendors[p].link()));
    // The vendor's own sign-in page is the password here.
    app.post(`/member/connections/${p}/${finish[p]}`, async (c) => {
      needPassword(d, await bodyOf(c));
      const row = {
        id: idOf(c.get('user'), p),
        member_id: c.get('user').id,
        provider: p,
        data: null,
        linked_at: now(),
        synced_at: null,
      };
      await d.db.put('member_connections', row);
      return c.json(await syncConnection(d, row), 201);
    });
  }
  const drop = async (user: Doc, provider: string, erase: boolean) => {
    if (!isProvider(provider)) return refuse(404, 'not_found');
    const id = idOf(user, provider);
    await d.db.remove('member_connections', id);
    if (erase)
      for (const e of await d.db.list('member_events', { member_id: user.id, source: provider }))
        await d.db.remove('member_events', e.id);
    return { ok: true };
  };
  app.post('/member/connections/:provider/disconnect', async (c) =>
    c.json(await drop(c.get('user'), param(c, 'provider'), false)),
  );
  app.post('/member/connections/:provider/delete', async (c) =>
    c.json(await drop(c.get('user'), param(c, 'provider'), true)),
  );
  app.get('/member/epic/organizations', async (c) => c.json({ organizations: await d.vendors.epic.organizations() }));

  // The same feeds, pulled from inside a case
  for (const [path, p] of [
    ['plaid/sync', 'plaid'],
    ['truv/pull', 'truv'],
    ['epic/pull', 'epic'],
  ] as const)
    app.post(`/member/case/:id/${path}`, async (c) => {
      await ownCase(d, c);
      const conn = await d.db.get('member_connections', idOf(c.get('user'), p));
      return conn ? c.json(await syncConnection(d, conn)) : refuse(409, 'not_connected');
    });
}
