import { addEvent, workflowOf, type Doc } from '@outcome/core';
import {
  audit,
  bodyOf,
  hasAccess,
  need,
  needPassword,
  now,
  openThread,
  param,
  refuse,
  sayIn,
  threadView,
  uid,
  type App,
  type Ctx,
  type Deps,
} from '../deps';
import { documentFile, documentsOf } from './case';

export function firmRoutes(app: App, d: Deps) {
  const seat = async (c: Ctx) =>
    (await d.db.list('firm_users', { user_id: c.get('user').id, ended_at: null }))[0] ?? refuse(403, 'firm_only');
  // The second step: Keeper asks for an authenticator code, the skeleton for the password.
  app.use('/firm/*', async (c, next) => {
    await seat(c);
    const open = c.req.path === '/firm/me' || c.req.path.startsWith('/firm/mfa/');
    if (!open && !c.get('session').firm_ok) refuse(403, 'second_step_required');
    await next();
  });
  const pass = async (c: Ctx) => {
    needPassword(d, await bodyOf(c), 'code');
    await d.identity.update('sessions', c.get('session').id, (s) => void (s.firm_ok = true));
    return c.json({ ok: true });
  };
  app.post('/firm/mfa/setup', (c) => c.json({ simulated: true, hint: 'The code is the password.' }));
  app.post('/firm/mfa/confirm', pass);
  app.post('/firm/mfa/verify', pass);
  app.get('/firm/me', async (c) => {
    const s = await seat(c);
    return c.json({ seat: s, firm: await d.db.get('firms', s.firm_id), second_step: c.get('session').firm_ok });
  });
  app.get('/firm/people', async (c) =>
    c.json({ people: await d.db.list('firm_users', { firm_id: (await seat(c)).firm_id, ended_at: null }) }),
  );

  const held = async (firm_id: string) => {
    const access = await d.db.list('case_access', { grantee_id: firm_id, revoked_at: null });
    return (await Promise.all(access.map((a) => d.db.get('member_cases', a.case_id)))).filter(
      (x): x is Doc => x !== null,
    );
  };
  const row = (x: Doc) => {
    const w = workflowOf(x);
    return { id: x.id, title: x.title, status: x.status, done: w.done, total: w.total, deadlines: x.deadlines };
  };

  // Requests carry the case's kind and state only, until the firm is let in.
  app.get('/firm/inbox', async (c) => {
    const { firm_id } = await seat(c);
    const requests = await d.db.list('review_requests', { firm_id });
    return c.json({
      requests: requests.reverse(),
      packets: (await d.db.list('engagement_packets', { firm_id })).reverse(),
    });
  });
  const request = async (c: Ctx) => {
    const r = await d.db.get('review_requests', param(c, 'id'));
    return r && r.firm_id === (await seat(c)).firm_id ? r : refuse(404, 'not_found');
  };
  app.post('/firm/requests/:id/clear-conflicts', async (c) => {
    const r = await request(c);
    return c.json(await d.db.update('review_requests', r.id, (x) => void (x.conflicts_clear = true)));
  });
  app.post('/firm/requests/:id/accept', async (c) => {
    const r = await request(c);
    const s = await seat(c);
    if (s.role !== 'lawyer') return refuse(403, 'lawyer_only');
    const after = await d.db.update('review_requests', r.id, (x) => {
      if (x.status !== 'sent') refuse(409, 'not_open');
      if (!x.conflicts_clear) refuse(409, 'conflicts_first');
      x.status = 'accepted';
    });
    await d.db.insert('engagement_packets', {
      id: `packet_${r.id}`,
      request_id: r.id,
      case_id: r.case_id,
      member_id: r.member_id,
      firm_id: r.firm_id,
      firm_name: r.firm_name,
      status: 'offered',
      text: 'Placeholder engagement agreement. Not a contract.',
      member_signature: null,
      firm_signature: null,
      at: now(),
    });
    return c.json(after);
  });
  app.post('/firm/requests/:id/decline', async (c) => {
    const r = await request(c);
    return c.json(
      await d.db.update('review_requests', r.id, (x) => {
        if (x.status !== 'sent') refuse(409, 'not_open');
        x.status = 'declined';
      }),
    );
  });
  const packet = async (c: Ctx) => {
    const p = await d.db.get('engagement_packets', param(c, 'id'));
    return p && p.firm_id === (await seat(c)).firm_id ? p : refuse(404, 'not_found');
  };
  app.get('/firm/packets/:id', async (c) => c.json(await packet(c)));
  app.post('/firm/packets/:id/countersign', async (c) => {
    const p = await packet(c);
    const s = await seat(c);
    if (s.role !== 'lawyer') return refuse(403, 'lawyer_only');
    needPassword(d, await bodyOf(c));
    const done = await d.db.update('engagement_packets', p.id, (x) => {
      if (x.status !== 'member_signed') refuse(409, 'member_signs_first');
      x.status = 'signed';
      x.firm_signature = { name: c.get('user').display_name, at: now() };
    });
    await d.db.put('case_access', {
      id: `${p.case_id}:${p.firm_id}`,
      case_id: p.case_id,
      member_id: p.member_id,
      grantee_id: p.firm_id,
      grantee_kind: 'firm',
      grantee_name: p.firm_name,
      scope: 'status_documents',
      accepted_at: p.member_signature.at,
      revoked_at: null,
    });
    await d.db.update('member_cases', p.case_id, (x) => addEvent(x, 'engaged', `${p.firm_name} took the case`));
    return c.json(done);
  });

  const heldCase = async (c: Ctx) => {
    const { firm_id } = await seat(c);
    const kase = await d.db.get('member_cases', param(c, 'id'));
    return kase && (await hasAccess(d, kase.id, firm_id))
      ? { kase, firm_id: firm_id as string }
      : refuse(404, 'not_found');
  };
  app.get('/firm/board', async (c) => c.json({ cases: (await held((await seat(c)).firm_id)).map(row) }));
  app.get('/firm/calendar', async (c) => {
    const cases = await held((await seat(c)).firm_id);
    const days = cases.flatMap((x) =>
      (x.deadlines as Doc[]).map((t) => ({ case_id: x.id, case_title: x.title, title: t.title, day: t.day as string })),
    );
    return c.json({ deadlines: days.sort((a, b) => a.day.localeCompare(b.day)) });
  });
  app.get('/firm/cases/:id', async (c) => {
    const { kase, firm_id } = await heldCase(c);
    await audit(d, c.get('user').id, 'firm read the case', kase.id);
    const of = { case_id: kase.id, firm_id };
    return c.json({
      ...row(kase),
      events: kase.events,
      documents: await documentsOf(d, kase.id),
      notes: await d.db.list('firm_case_notes', of),
      tasks: await d.db.list('firm_case_tasks', of),
    });
  });
  app.get('/firm/cases/:id/documents/:docId', async (c) =>
    documentFile(d, (await heldCase(c)).kase.id, param(c, 'docId')),
  );
  app.get('/firm/cases/:id/notes', async (c) => {
    const { kase, firm_id } = await heldCase(c);
    return c.json({ notes: await d.db.list('firm_case_notes', { case_id: kase.id, firm_id }) });
  });
  app.post('/firm/cases/:id/notes', async (c) => {
    const { kase, firm_id } = await heldCase(c);
    const text = need(await bodyOf(c), 'text');
    return c.json(
      await d.db.put('firm_case_notes', {
        id: uid(),
        case_id: kase.id,
        firm_id,
        text,
        by: c.get('user').display_name,
        at: now(),
      }),
      201,
    );
  });
  app.post('/firm/cases/:id/tasks', async (c) => {
    const { kase, firm_id } = await heldCase(c);
    const title = need(await bodyOf(c), 'title', 200);
    return c.json(
      await d.db.put('firm_case_tasks', { id: uid(), case_id: kase.id, firm_id, title, done: false, at: now() }),
      201,
    );
  });
  app.post('/firm/cases/:id/tasks/:taskId', async (c) => {
    const { kase, firm_id } = await heldCase(c);
    const t = await d.db.get('firm_case_tasks', param(c, 'taskId'));
    if (!t || t.case_id !== kase.id || t.firm_id !== firm_id) return refuse(404, 'not_found');
    const done = (await bodyOf(c)).done === true;
    return c.json(await d.db.update('firm_case_tasks', t.id, (x) => void (x.done = done)));
  });
  app.get('/firm/tasks', async (c) =>
    c.json({ tasks: await d.db.list('firm_case_tasks', { firm_id: (await seat(c)).firm_id }) }),
  );
  app.get('/firm/mail', async (c) => c.json(await d.vendors.microsoft.messages()));

  const requestThread = async (c: Ctx) => {
    const r = await request(c);
    if (!(await hasAccess(d, r.case_id, r.firm_id))) return refuse(403, 'not_engaged');
    const kase = (await d.db.get('member_cases', r.case_id)) ?? refuse(404, 'not_found');
    return openThread(d, kase, 'firm', r.firm_id);
  };
  app.get('/firm/requests/:id/thread', async (c) => c.json(await threadView(d, await requestThread(c))));
  app.post('/firm/requests/:id/thread/messages', async (c) => {
    const t = await requestThread(c);
    return c.json(await sayIn(d, t, c.get('user'), need(await bodyOf(c), 'text')), 201);
  });
}
