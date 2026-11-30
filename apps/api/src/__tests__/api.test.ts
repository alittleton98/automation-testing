import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayIn } from '@outcome/core';
import { createApp } from '../app';
import { profileId } from '../auth';
import { openDeps, type App, type Deps } from '../deps';
import { seed } from '../seed';

const stores: [string, Record<string, string>][] = [['memory', {}]];
if (process.env.TEST_DATABASE_URL && process.env.TEST_IDENTITY_URL)
  stores.push([
    'postgres',
    { DATABASE_URL: process.env.TEST_DATABASE_URL, AUTH_DATABASE_URL: process.env.TEST_IDENTITY_URL },
  ]);

describe.each(stores)('api on %s', (_name, env) => {
  let d: Deps;
  let app: App;
  beforeAll(async () => {
    d = await openDeps({ ...env, APP_PASSWORD: 'pw', INTERNAL_TICK_KEY: 'key' });
    await seed(d);
    await seed(d);
    app = createApp(d);
  });
  afterAll(async () => {
    await d.db.close();
    await d.identity.close();
  });

  type Answer = { status: number; body: any };
  async function call(
    token: string | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    const res = await app.request(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: text.startsWith('{') ? JSON.parse(text) : text };
  }
  const login = async (email: string) =>
    (await call(null, 'POST', '/auth/login', { email, password: 'pw' })).body.token as string;
  /** A fresh member, past the terms, so tests on a shared database never meet. */
  const member = async () => {
    const email = `${crypto.randomUUID()}@t.test`;
    const t = await login(email);
    await call(t, 'POST', '/member/terms/accept');
    return { t, id: profileId(email), email };
  };
  const openCase = async (t: string, extra: object = {}) =>
    (await call(t, 'POST', '/member/case', { matter: 'workers_comp', jurisdiction: 'IL', ...extra })).body.id as string;
  let t: string;
  let id: string;
  let email: string;
  beforeEach(async () => {
    ({ t, id, email } = await member());
  });

  it('signs in with the password only, and out again', async () => {
    expect((await call(null, 'POST', '/auth/login', { email: 'a@b.c', password: 'no' })).status).toBe(401);
    expect((await call(null, 'POST', '/auth/login', { email: 'nope', password: 'pw' })).status).toBe(400);
    expect((await call(null, 'GET', '/member/home')).status).toBe(401);
    expect((await call('made-up', 'GET', '/profile')).status).toBe(401);
    await call(t, 'POST', '/auth/logout');
    expect((await call(t, 'GET', '/profile')).status).toBe(401);
  });
  it('asks for the terms first', async () => {
    const fresh = await login(`${crypto.randomUUID()}@t.test`);
    expect((await call(fresh, 'GET', '/member/home')).body).toEqual({ error: 'terms_required' });
  });
  it('opens a case, refuses a day to come and a day that is not one', async () => {
    const c = await openCase(t);
    expect((await call(t, 'GET', '/member/home')).body.cases[0]).toMatchObject({ id: c, done: 0 });
    expect((await call(t, 'POST', '/member/case', { incident_day: addDays(todayIn(), 1) })).body.error).toBe(
      'date_in_future',
    );
    expect((await call(t, 'POST', '/member/case', { incident_day: '2026-02-30' })).status).toBe(400);
  });
  it("never shows one member another's case, document or letter", async () => {
    const c = await openCase(t);
    const other = (await member()).t;
    for (const [m, p] of [
      ['GET', 'workflow'],
      ['POST', 'journal'],
      ['POST', 'mail/preview'],
      ['GET', 'shares'],
      ['GET', 'loan'],
      ['POST', 'document'],
      ['GET', 'threads'],
    ])
      expect(
        (await call(other, m!, `/member/case/${c}/${p}`, m === 'POST' ? { text: 'x' } : undefined)).status,
        p,
      ).toBe(404);
  });
  it('takes a document, waits for the yes, and gives the same bytes back', async () => {
    const c = await openCase(t);
    const data = Buffer.from([0, 255, 1, 254]).toString('base64');
    const up = await call(t, 'POST', `/member/case/${c}/document`, {
      name: 'denial é.pdf',
      content_type: 'application/pdf',
      data_base64: data,
    });
    expect(up.body).toMatchObject({ kind: 'denial' });
    const res = await app.request(`/member/case/${c}/document/${up.body.id}`, {
      headers: { authorization: `Bearer ${t}` },
    });
    expect(Buffer.from(await res.arrayBuffer()).toString('base64')).toBe(data);
    expect((await call(t, 'POST', `/member/case/${c}/slot/claim_number/confirm`)).body.slots.claim_number.state).toBe(
      'confirmed',
    );
    await call(t, 'POST', `/member/case/${c}/document`, { name: 'b', data_base64: data });
    expect((await call(t, 'GET', `/member/case/${c}/workflow`)).body.case.slots.claim_number).toMatchObject({
      state: 'confirmed',
      doc_id: up.body.id,
    });
    expect((await call(t, 'POST', `/member/case/${c}/document`, { name: 'b', data_base64: '!!' })).status).toBe(400);
    expect((await call(t, 'POST', `/member/case/${c}/slot/constructor/confirm`)).status).toBe(404);
  });
  it('signs with the password, and a closed case takes nothing until it is reopened', async () => {
    const c = await openCase(t);
    const sign = (password: string) =>
      call(t, 'POST', `/member/case/${c}/sign`, { name: 'M', document: 'file_claim', password });
    expect((await sign('no')).status).toBe(403);
    expect((await sign('pw')).body.status).toBe('submitted');
    await call(t, 'POST', `/member/case/${c}/archive`, {});
    expect((await call(t, 'POST', `/member/case/${c}/journal`, { text: 'x' })).body.error).toBe('case_closed');
    await call(t, 'POST', `/member/case/${c}/archive`, { open: true });
    expect((await call(t, 'POST', `/member/case/${c}/journal`, { text: 'x' })).status).toBe(200);
  });

  describe('mail', () => {
    let c: string;
    const m = { channel: 'certified', text: 'Dear', to: 'Boss', kind: 'tell_employer' };
    const address = { line1: '1 A St', city: 'Chicago', state: 'IL', postal_code: '60601' };
    const approve = async () => (await call(t, 'POST', `/member/case/${c}/mail/preview`, m)).body.approval as string;
    const send = async (over: object = {}) =>
      call(t, 'POST', `/member/case/${c}/mail`, { ...m, approval: await approve(), request_id: 'r', ...over });
    beforeEach(async () => {
      c = await openCase(t);
      await call(t, 'PUT', '/member/address', address);
    });
    const callsFor = async () =>
      (await d.db.list('sim_calls', { op: 'sendCertified' })).filter((x) => x.request.reference_id === `${c}:r`);

    it('sends only what was previewed, once, and ticks the box', async () => {
      expect((await send({ text: 'changed' })).body.error).toBe('preview_changed');
      const [a, b] = [await send(), await send()];
      expect(a.body.status).toBe('sent');
      expect(b.body.id).toBe(a.body.id);
      expect(await callsFor()).toHaveLength(1);
      expect((await call(t, 'GET', `/member/case/${c}/workflow`)).body.case.boxes).toHaveProperty('tell_employer');
    });
    it('two sends at the same moment post one letter', async () => {
      await Promise.all([send(), send(), send()]);
      expect(await callsFor()).toHaveLength(1);
    });
    it('needs an address, and refuses one that cannot be delivered to', async () => {
      expect((await call(t, 'PUT', '/member/address', { ...address, postal_code: 'x' })).body.error).toBe(
        'undeliverable',
      );
      const fresh = await member();
      const own = await openCase(fresh.t);
      const approval = (await call(fresh.t, 'POST', `/member/case/${own}/mail/preview`, m)).body.approval;
      expect(
        (await call(fresh.t, 'POST', `/member/case/${own}/mail`, { ...m, approval, request_id: 'r' })).body.error,
      ).toBe('address_needed');
    });
    it('records a vendor failure as failed and ticks nothing', async () => {
      await d.sim.setControl('letterstream', 1, 0);
      expect(await send()).toMatchObject({ status: 502, body: { vendor: 'letterstream' } });
      const w = (await call(t, 'GET', `/member/case/${c}/workflow`)).body;
      expect(w.mail[0].status).toBe('failed');
      expect(w.case.boxes).not.toHaveProperty('tell_employer');
    });
    it('a delivery is final, and the carrier needs the key', async () => {
      const { provider_id } = (await send()).body;
      const hook = (status: string, key = 'key') =>
        call(null, 'POST', '/webhooks/letterstream', { provider_id, status }, { 'x-internal-key': key });
      expect((await hook('delivered', 'no')).status).toBe(403);
      expect((await hook('delivered')).body.status).toBe('delivered');
      expect((await hook('returned')).body.status).toBe('delivered');
      expect((await hook('eaten')).status).toBe(400);
    });
  });

  it('links every feed with the password, and calendar events land once', async () => {
    const finish: Record<string, string> = {
      plaid: 'link',
      truv: 'link',
      epic: 'exchange',
      google: 'exchange',
      microsoft: 'exchange',
    };
    for (const [p, verb] of Object.entries(finish)) {
      expect((await call(t, 'POST', `/member/connections/${p}/${verb}`, { password: 'no' })).status).toBe(403);
      expect((await call(t, 'POST', `/member/connections/${p}/${verb}`, { password: 'pw' })).status).toBe(201);
    }
    await call(null, 'POST', '/internal/calendar/sync', undefined, { 'x-internal-key': 'key' });
    expect((await call(t, 'GET', '/member/calendar')).body.events).toHaveLength(2);
    await call(t, 'POST', '/member/connections/google/delete');
    expect((await call(t, 'GET', '/member/calendar')).body.events).toHaveLength(1);
    expect((await call(t, 'POST', '/member/connections/nope/delete')).status).toBe(404);
  });

  it('reminds once, and again after a failed send', async () => {
    await call(t, 'PUT', '/member/reminders/consent', { on: true });
    await openCase(t, { matter: 'grievance', incident_day: addDays(todayIn(), -3) });
    const tick = () => call(null, 'POST', '/internal/reminders/tick', undefined, { 'x-internal-key': 'key' });
    const mine = async () =>
      (await d.db.list('sim_calls', { vendor: 'resend' })).filter((x) => x.request.to === email).map((x) => x.ok);
    await d.sim.setControl('resend', 100, 0);
    await tick();
    await d.sim.setControl('resend', 0, 0);
    await tick();
    await tick();
    expect(await mine()).toEqual([false, true]);
  });

  it('texts: the phone is checked with the password, replies arrive, STOP stops', async () => {
    const c = await openCase(t);
    const to = `+1${String(Math.floor(Math.random() * 1e10)).padStart(10, '0')}`;
    expect((await call(t, 'POST', `/member/case/${c}/text-threads`, { to })).body.error).toBe('phone_not_verified');
    await call(t, 'POST', '/member/phone/start', { phone: '+13125550100' });
    expect((await call(t, 'POST', '/member/phone/check', { code: 'no' })).status).toBe(403);
    await call(t, 'POST', '/member/phone/check', { code: 'pw' });
    await call(t, 'POST', `/member/case/${c}/text-threads`, { to, text: 'hi' });
    const reply = (text: string) => call(t, 'POST', '/sim/text', { from: to, text });
    expect((await reply('hello')).body.delivered).toBe(1);
    expect((await reply(' Stop ')).body.stopped).toBe(1);
    expect((await reply('again')).body.delivered).toBe(0);
    expect(
      (await call(t, 'GET', `/member/case/${c}/text-threads`)).body.threads[0].messages.map((x: any) => x.text),
    ).toEqual(['hi', 'hello']);
  });

  it('a steward sees a case only while it is shared', async () => {
    const steward = await login('steward@sim.test');
    const sid = profileId('steward@sim.test');
    const c = await openCase(t);
    expect((await call(steward, 'GET', `/steward/cases/${c}`)).status).toBe(404);
    await call(t, 'PUT', '/member/local', { local_id: 'local_1' });
    expect((await call(t, 'POST', `/member/case/${c}/share`, { steward_user_id: sid })).body.error).toBe(
      'consent_required',
    );
    expect((await call(t, 'POST', `/member/case/${c}/share`, { steward_user_id: id, consent: true })).status).toBe(404);
    await call(t, 'POST', `/member/case/${c}/share`, { steward_user_id: sid, consent: true });
    expect((await call(steward, 'GET', `/steward/cases/${c}`)).status).toBe(200);
    await call(steward, 'POST', `/steward/cases/${c}/thread/messages`, { text: 'hi' });
    const { threads } = (await call(t, 'GET', `/member/case/${c}/threads`)).body;
    expect((await call(t, 'POST', `/member/case/${c}/threads/${threads[0].id}/messages`, { text: 'yo' })).status).toBe(
      201,
    );
    await call(t, 'DELETE', `/member/case/${c}/share/${sid}`);
    expect((await call(steward, 'GET', `/steward/cases/${c}`)).status).toBe(404);
    expect(
      (await call(t, 'POST', `/member/case/${c}/threads/${threads[0].id}/messages`, { text: 'yo' })).body.error,
    ).toBe('share_ended');
    expect((await call(t, 'GET', '/steward/cases')).status).toBe(403);
  });

  it('union: only the manager signs a clock', async () => {
    const path = '/union/locals/local_1/clocks/uc_1/sign';
    expect((await call(await login('steward@sim.test'), 'POST', path)).status).toBe(403);
    expect((await call(await login('manager@sim.test'), 'POST', path)).body.signed_by).toBe('Max Manager');
    expect((await call(t, 'GET', '/union/locals/local_1')).status).toBe(404);
  });

  it('firm: second step, conflicts, both signatures, and only then the case', async () => {
    const c = await openCase(t);
    const law = await login('lawyer@sim.test');
    expect((await call(law, 'GET', '/firm/inbox')).body.error).toBe('second_step_required');
    expect((await call(law, 'POST', '/firm/mfa/verify', { code: 'no' })).status).toBe(403);
    await call(law, 'POST', '/firm/mfa/verify', { code: 'pw' });
    const ask = () => call(t, 'POST', `/member/case/${c}/review-requests`, { listing_id: 'listing_1', consent: true });
    const r = (await ask()).body.id;
    expect((await ask()).body.error).toBe('already_asked');
    expect((await call(law, 'POST', `/firm/requests/${r}/accept`)).body.error).toBe('conflicts_first');
    await call(law, 'POST', `/firm/requests/${r}/clear-conflicts`);
    await call(law, 'POST', `/firm/requests/${r}/accept`);
    const p = `packet_${r}`;
    expect((await call(law, 'POST', `/firm/packets/${p}/countersign`, { password: 'pw' })).body.error).toBe(
      'member_signs_first',
    );
    expect(
      (await call(t, 'POST', `/member/case/${c}/engagement/${p}/sign`, { name: 'M', password: 'no' })).status,
    ).toBe(403);
    await call(t, 'POST', `/member/case/${c}/engagement/${p}/sign`, { name: 'M', password: 'pw' });
    expect((await call(law, 'GET', `/firm/cases/${c}`)).status).toBe(404);
    await call(law, 'POST', `/firm/packets/${p}/countersign`, { password: 'pw' });
    expect((await call(law, 'GET', `/firm/cases/${c}`)).status).toBe(200);
    expect((await call(law, 'POST', `/firm/requests/${r}/thread/messages`, { text: 'hi' })).status).toBe(201);
    expect((await call(t, 'GET', '/firm/me')).status).toBe(403);
  });

  it('loan: applied, approved, accepted, drawn to the limit and no further, paid, closed', async () => {
    const c = await openCase(t);
    const len = await login('lender@sim.test');
    expect((await call(len, 'GET', '/lending/loans')).body.error).toBe('second_step_required');
    await call(len, 'POST', '/lending/mfa/verify', { code: 'pw' });
    const apply = (cents: unknown) =>
      call(t, 'POST', `/member/case/${c}/loan/apply`, { asked_cents: cents, need: 'wage_gap', consent: true });
    for (const bad of [0, -5, 1.5, '100', 1e9]) expect((await apply(bad)).status, String(bad)).toBe(400);
    const a = (await apply(50_000)).body.id;
    expect((await apply(50_000)).body.error).toBe('already_open');
    expect((await call(len, 'POST', `/lending/applications/${a}/approve`, { approved_cents: 60_000 })).body.error).toBe(
      'over_asked',
    );
    await call(len, 'POST', `/lending/applications/${a}/approve`, { approved_cents: 40_000 });
    const loan = (await call(t, 'POST', `/member/case/${c}/loan/offer/accept`, { password: 'pw' })).body;
    expect(loan).toMatchObject({ approved_cents: 40_000, apr_bps: 1200 });
    const draw = (cents: number) => call(t, 'POST', `/member/case/${c}/loan/draw`, { cents });
    const draws = await Promise.all([draw(30_000), draw(30_000)]);
    expect(draws.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await call(len, 'POST', `/lending/loans/${loan.id}/close-paid`)).body.error).toBe('balance_left');
    expect((await call(len, 'POST', `/lending/loans/${loan.id}/payments`, { cents: 30_001 })).body.error).toBe(
      'over_balance',
    );
    await call(len, 'POST', `/lending/loans/${loan.id}/payments`, { cents: 30_000 });
    expect((await call(len, 'POST', `/lending/loans/${loan.id}/close-paid`)).body.status).toBe('paid');
  });

  it('Safety Net: signed with the password, notarized by the simulated notary', async () => {
    expect((await call(t, 'POST', '/member/safety-net/will', { text: 'mine', password: 'no' })).status).toBe(403);
    const { items } = (
      await call(t, 'POST', '/member/safety-net/will', { text: 'mine', password: 'pw', notarize: true })
    ).body;
    await call(t, 'POST', '/sim/notary', { provider_id: items.will.notary });
    expect((await call(t, 'GET', '/member/safety-net')).body.items.will.notarized).toBe(true);
  });

  it('admin is for admins', async () => {
    expect((await call(t, 'GET', '/admin/users')).status).toBe(403);
    expect((await call(await login('admin@sim.test'), 'GET', '/admin/users')).status).toBe(200);
  });

  it('bad input is a 400 or a 404, never a 500', async () => {
    const c = await openCase(t);
    for (const raw of ['', '[]', 'null', '{"text":5}', '{bad'])
      for (const p of ['journal', 'mail', 'document', 'sign', 'share', 'loan/apply', 'box-event']) {
        const res = await app.request(`/member/case/${c}/${p}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${t}` },
          body: raw,
        });
        expect(res.status, `${p} ${raw}`).toBeGreaterThanOrEqual(400);
        expect(res.status, `${p} ${raw}`).toBeLessThan(500);
      }
  });

  it('every keeper-app route is either built or says it is not', async () => {
    const { coverage } = (await call(t, 'GET', '/sim/state')).body;
    expect(coverage.built.length + coverage.not_built.length).toBe(472);
    expect(coverage.built.length).toBeGreaterThan(150);
    const admin = await login('admin@sim.test');
    await call(admin, 'POST', '/member/terms/accept');
    for (const line of coverage.not_built as string[]) {
      if (/ \/(firm|lending|steward|internal|webhooks)\//.test(line)) continue; // behind their own gates
      const [method, path] = line.split(' ');
      const res = await call(admin, method!, path!.replace(/:\w+/g, 'x'));
      expect([line, res.status]).toEqual([line, 501]);
    }
  });
});
