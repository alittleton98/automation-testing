import {
  MATTERS,
  addDays,
  daysBetween,
  isDay,
  jurisdictionOf,
  matterOf,
  newCase,
  workflowOf,
  type Doc,
} from '@outcome/core';
import { desksOf } from '../auth';
import { bodyOf, need, needPassword, now, param, refuse, str, today, uid, type App, type Deps } from '../deps';

export async function deadlinesOfMember(d: Deps, user: Doc) {
  const cases = await d.db.list('member_cases', { member_id: user.id });
  return cases
    .filter((c) => c.status !== 'closed')
    .flatMap((c) =>
      (c.deadlines as Doc[]).map((x) => ({
        case_id: c.id,
        case_title: c.title as string,
        id: x.id,
        title: x.title as string,
        day: x.day as string,
        days_left: daysBetween(today(user), x.day),
        simulated: true,
      })),
    )
    .sort((a, b) => a.day.localeCompare(b.day));
}

export function memberRoutes(app: App, d: Deps) {
  const setProfile = (id: string, change: (p: Doc) => void) => d.identity.update('profiles', id, change);

  app.post('/session', async (c) => c.json({ user: c.get('user'), desks: await desksOf(d, c.get('user')) }));
  app.get('/profile', async (c) => c.json({ user: c.get('user'), desks: await desksOf(d, c.get('user')) }));
  app.put('/profile', async (c) => {
    const b = await bodyOf(c);
    const display_name = need(b, 'display_name', 80);
    return c.json({ user: await setProfile(c.get('user').id, (p) => void (p.display_name = display_name)) });
  });
  app.put('/profile/language', async (c) => {
    const language = need(await bodyOf(c), 'language', 10);
    return c.json({ user: await setProfile(c.get('user').id, (p) => void (p.language = language)) });
  });
  app.post('/feedback/general', async (c) => {
    const text = need(await bodyOf(c), 'text');
    await d.db.put('general_feedback', { id: uid(), user_id: c.get('user').id, text, at: now() });
    return c.json({ ok: true });
  });
  app.get('/history', async (c) => c.json({ events: await d.db.list('audit_log', { who: c.get('user').id }) }));
  app.post('/subjects', async (c) => {
    const name = need(await bodyOf(c), 'name', 80);
    return c.json(await d.identity.put('subjects', { id: uid(), account_user_id: c.get('user').id, name }), 201);
  });

  app.get('/member/terms', (c) => c.json({ accepted_at: c.get('user').terms_at, text: 'Placeholder terms.' }));
  app.post('/member/terms/accept', async (c) => {
    await setProfile(c.get('user').id, (p) => void (p.terms_at ??= now()));
    return c.json({ ok: true });
  });

  app.get('/member/home', async (c) => {
    const user = c.get('user');
    const cases = await d.db.list('member_cases', { member_id: user.id });
    return c.json({
      first_name: String(user.display_name).split(' ')[0],
      today: today(user),
      cases: cases.reverse().map((x) => {
        const w = workflowOf(x);
        const next = w.boxes.find((b) => b.id === w.next)?.title ?? null;
        return {
          id: x.id,
          title: x.title,
          status: x.status,
          jurisdiction: x.jurisdiction,
          done: w.done,
          total: w.total,
          next,
        };
      }),
      deadlines: await deadlinesOfMember(d, user),
      matters: MATTERS,
    });
  });

  app.post('/member/case', async (c) => {
    const b = await bodyOf(c);
    const user = c.get('user');
    const incident_day = str(b, 'incident_day') || today(user);
    if (!isDay(incident_day)) return refuse(400, 'invalid_body', { field: 'incident_day' });
    if (incident_day > today(user)) return refuse(400, 'date_in_future', { field: 'incident_day' });
    const made = newCase({
      id: uid(),
      member_id: user.id,
      matter: matterOf(b.matter),
      jurisdiction: jurisdictionOf(b.jurisdiction),
      incident_day,
      what_happened: str(b, 'what_happened', 2000),
      now: now(),
    });
    await d.db.put('member_cases', made);
    return c.json(made, 201);
  });

  // Calendar
  const calendar = async (user: Doc) => ({
    deadlines: await deadlinesOfMember(d, user),
    events: (await d.db.list('member_events', { member_id: user.id })).sort((a, b) => a.day.localeCompare(b.day)),
  });
  app.get('/member/calendar', async (c) => c.json({ today: today(c.get('user')), ...(await calendar(c.get('user'))) }));
  app.post('/member/calendar/event', async (c) => {
    const b = await bodyOf(c);
    const day = need(b, 'day');
    if (!isDay(day)) return refuse(400, 'invalid_body', { field: 'day' });
    const e = { id: uid(), member_id: c.get('user').id, day, title: need(b, 'title', 200), source: 'member' };
    return c.json(await d.db.put('member_events', e), 201);
  });
  app.delete('/member/calendar/event/:id', async (c) => {
    const e = await d.db.get('member_events', param(c, 'id'));
    if (!e || e.member_id !== c.get('user').id) return refuse(404, 'not_found');
    await d.db.remove('member_events', e.id);
    return c.json({ ok: true });
  });
  app.get('/member/calendar/ics', async (c) => {
    const { deadlines, events } = await calendar(c.get('user'));
    const esc = (s: string) => s.replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\r?\n/g, '\\n');
    const compact = (day: string) => day.replaceAll('-', '');
    const stamp = now().replace(/[-:]|\.\d+/g, '');
    const items = [
      ...deadlines.map((x) => ({ id: `${x.case_id}-${x.id}`, day: x.day, title: `${x.title} (placeholder)` })),
      ...events.map((x) => ({ id: x.id, day: x.day as string, title: x.title as string })),
    ];
    const lines = items.flatMap((x) => [
      'BEGIN:VEVENT',
      `UID:${x.id}@keeper.sim`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(x.day)}`,
      `DTEND;VALUE=DATE:${compact(addDays(x.day, 1))}`,
      `SUMMARY:${esc(x.title)}`,
      'END:VEVENT',
    ]);
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//keeper skeleton//EN', ...lines, 'END:VCALENDAR', ''].join(
      '\r\n',
    );
    return c.body(ics, 200, {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'attachment; filename=keeper.ics',
    });
  });
  app.put('/member/timezone', async (c) => {
    const timezone = need(await bodyOf(c), 'timezone', 60);
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone });
    } catch {
      return refuse(400, 'invalid_body', { field: 'timezone' });
    }
    await setProfile(c.get('user').id, (p) => void (p.timezone = timezone));
    return c.json({ ok: true });
  });
  app.put('/member/reminders/consent', async (c) => {
    const on = (await bodyOf(c)).on === true;
    await setProfile(c.get('user').id, (p) => void (p.reminders = on));
    return c.json({ on });
  });

  // Phone: the code Keeper texts is the password here.
  app.get('/member/phone', (c) => c.json({ phone: c.get('user').phone }));
  for (const [path, channel] of [
    ['start', 'sms'],
    ['call-code', 'call'],
  ] as const)
    app.post(`/member/phone/${path}`, async (c) => {
      const to = need(await bodyOf(c), 'phone', 20);
      if (!/^\+1\d{10}$/.test(to)) return refuse(400, 'bad_number');
      await d.vendors.verify.start({ to, channel });
      await setProfile(c.get('user').id, (p) => void (p.phone = { number: to, verified: false }));
      return c.json({ started: true });
    });
  app.post('/member/phone/check', async (c) => {
    if (!c.get('user').phone) return refuse(409, 'not_started');
    needPassword(d, await bodyOf(c), 'code');
    await setProfile(c.get('user').id, (p) => void (p.phone.verified = true));
    return c.json({ verified: true });
  });
  app.delete('/member/phone', async (c) => {
    await setProfile(c.get('user').id, (p) => void (p.phone = null));
    return c.json({ ok: true });
  });

  // Address and places
  app.post('/member/places/suggest', async (c) =>
    c.json({ places: await d.vendors.places.suggest(str(await bodyOf(c), 'q', 200)) }),
  );
  app.post('/member/places/pick', async (c) =>
    c.json(await d.vendors.places.pick(need(await bodyOf(c), 'place_id', 100))),
  );
  app.put('/member/address', async (c) => {
    const b = await bodyOf(c);
    const address = {
      line1: need(b, 'line1', 200),
      city: need(b, 'city', 100),
      state: need(b, 'state', 2).toUpperCase(),
      postal_code: need(b, 'postal_code', 10),
    };
    const check = await d.vendors.mail.validateAddress(address);
    if (!check.valid) return refuse(400, 'undeliverable');
    await setProfile(c.get('user').id, (p) => void (p.address = address));
    return c.json({ address });
  });

  // Keepsake
  app.get('/member/keepsake', async (c) => {
    const entries = await d.db.list('member_keepsake', { member_id: c.get('user').id });
    return c.json({ entries: entries.reverse() });
  });
  app.post('/member/keepsake/entry', async (c) => {
    const text = need(await bodyOf(c), 'text');
    return c.json(await d.db.put('member_keepsake', { id: uid(), member_id: c.get('user').id, text, at: now() }), 201);
  });

  // Safety Net: each item is a saved answer, signed with the password.
  app.get('/member/safety-net', (c) => c.json({ items: c.get('user').safety_net }));
  for (const item of ['will', 'poa-property', 'health-care-poa'])
    app.post(`/member/safety-net/${item}`, async (c) => {
      const b = await bodyOf(c);
      const text = need(b, 'text');
      needPassword(d, b);
      const notary =
        b.notarize === true ? await d.vendors.notary.createSession({ signer: c.get('user').id, document: item }) : null;
      const session = notary?.provider_id ?? null;
      if (session)
        await d.db.put('notary_sessions', { id: session, user_id: c.get('user').id, item, status: 'awaiting_signer' });
      const user = await setProfile(c.get('user').id, (p) => {
        p.safety_net[item] = { text, signed_at: now(), notary: session, notarized: false };
      });
      return c.json({ items: user!.safety_net });
    });

  app.post('/member/assistant/turn', async (c) => {
    const b = await bodyOf(c);
    const text = need(b, 'text', 1000);
    const answer = await d.vendors.llm.turn({ text, route: str(b, 'route', 300) });
    await d.db.put('assistant_turns', { id: uid(), member_id: c.get('user').id, text, answer: answer.text, at: now() });
    return c.json(answer);
  });
  app.post('/member/assistant/feedback', async (c) => {
    const b = await bodyOf(c);
    await d.db.put('general_feedback', {
      id: uid(),
      user_id: c.get('user').id,
      text: `assistant: ${need(b, 'text')}`,
      at: now(),
    });
    return c.json({ ok: true });
  });
  app.post('/member/intake/voice', async (c) =>
    c.json(await d.vendors.voice.transcribe(str(await bodyOf(c), 'audio_base64', 8_000_000).length)),
  );
  app.post('/member/emergency-text', async (c) => {
    const b = await bodyOf(c);
    const to = need(b, 'to', 20);
    return c.json(
      await d.vendors.sms.send({ to, body: str(b, 'text', 500) || `${c.get('user').display_name} needs help.` }),
    );
  });

  // The union side a member sees
  app.get('/member/locals', async (c) => c.json({ locals: await d.db.list('locals'), mine: c.get('user').local_id }));
  app.put('/member/local', async (c) => {
    const id = need(await bodyOf(c), 'local_id', 80);
    if (!(await d.db.get('locals', id))) return refuse(404, 'not_found');
    await setProfile(c.get('user').id, (p) => void (p.local_id = id));
    return c.json({ local_id: id });
  });
  app.get('/member/local/stewards', async (c) => {
    const local_id = c.get('user').local_id;
    const roles = local_id ? await d.db.list('union_roles', { local_id, role: 'steward', revoked_at: null }) : [];
    const people = await Promise.all(roles.map((r) => d.identity.get('profiles', r.user_id)));
    return c.json({ stewards: people.flatMap((p) => (p ? [{ id: p.id, name: p.display_name }] : [])) });
  });

  // Lawyer listing
  const listings = async (practice?: string) =>
    (await d.db.list('firm_listings', { published: true, ...(practice ? { practice } : {}) })).map(
      ({ id, name, practice: p }) => ({ id, name, practice: p }),
    );
  app.get('/member/lawyers', async (c) => c.json({ listings: await listings() }));
  app.get('/member/lawyers/il-comp', async (c) => c.json({ listings: await listings('il-comp') }));
  app.get('/member/lawyers/feca', async (c) => c.json({ listings: await listings('feca') }));

  const threads = async (user: Doc) => {
    const rows = await d.db.list('case_threads', { member_id: user.id });
    return Promise.all(
      rows.map(async (t) => ({ ...t, messages: await d.db.list('case_thread_messages', { thread_id: t.id }) })),
    );
  };
  app.get('/member/messages', async (c) => c.json({ threads: await threads(c.get('user')) }));
  app.get('/member/threads', async (c) => c.json({ threads: await threads(c.get('user')) }));
}
