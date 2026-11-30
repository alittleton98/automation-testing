import { addEvent, workflowOf, type Doc } from '@outcome/core';
import {
  audit,
  bodyOf,
  hasAccess,
  need,
  now,
  openThread,
  param,
  refuse,
  sayIn,
  threadView,
  type App,
  type Ctx,
  type Deps,
} from '../deps';
import { documentFile, documentsOf } from './case';

export function stewardRoutes(app: App, d: Deps) {
  const roles = (user: Doc) => d.db.list('union_roles', { user_id: user.id, revoked_at: null });
  app.use('/steward/*', async (c, next) => {
    if (!(await roles(c.get('user'))).length) refuse(403, 'steward_only');
    await next();
  });

  // Access is read on every request, so a share the member ends stops at once.
  const sharedCase = async (c: Ctx) => {
    const kase = await d.db.get('member_cases', param(c, 'id'));
    if (!kase || !(await hasAccess(d, kase.id, c.get('user').id))) return refuse(404, 'not_found');
    return kase;
  };
  const row = (x: Doc) => {
    const w = workflowOf(x);
    return { id: x.id, title: x.title, status: x.status, done: w.done, total: w.total, deadlines: x.deadlines };
  };
  const shared = async (user: Doc) => {
    const access = await d.db.list('case_access', { grantee_id: user.id, revoked_at: null });
    const cases = await Promise.all(access.map((a) => d.db.get('member_cases', a.case_id)));
    return cases.filter((x): x is Doc => x !== null).map(row);
  };
  app.get('/steward/locals', async (c) => c.json({ roles: await roles(c.get('user')) }));
  app.get('/steward/cases', async (c) => c.json({ cases: await shared(c.get('user')) }));
  app.get('/steward/desk', async (c) =>
    c.json({ roles: await roles(c.get('user')), cases: await shared(c.get('user')) }),
  );
  app.get('/steward/cases/:id', async (c) => {
    const kase = await sharedCase(c);
    await audit(d, c.get('user').id, 'steward read the case', kase.id);
    return c.json({ ...row(kase), events: kase.events, documents: await documentsOf(d, kase.id) });
  });
  app.get('/steward/cases/:id/documents/:docId', async (c) => {
    const kase = await sharedCase(c);
    await audit(d, c.get('user').id, 'steward opened a document', kase.id);
    return documentFile(d, kase.id, param(c, 'docId'));
  });
  app.post('/steward/cases/:id/entries', async (c) => {
    const kase = await sharedCase(c);
    const text = need(await bodyOf(c), 'text');
    return c.json(
      await d.db.update('member_cases', kase.id, (x) =>
        addEvent(x, 'steward_entry', `${c.get('user').display_name}: ${text}`),
      ),
      201,
    );
  });
  app.get('/steward/cases/:id/thread', async (c) =>
    c.json(await threadView(d, await openThread(d, await sharedCase(c), 'steward', c.get('user').id))),
  );
  app.post('/steward/cases/:id/thread/messages', async (c) => {
    const kase = await sharedCase(c);
    const text = need(await bodyOf(c), 'text');
    return c.json(await sayIn(d, await openThread(d, kase, 'steward', c.get('user').id), c.get('user'), text), 201);
  });

  // The local's own pages
  const office = async (c: Ctx, managerOnly = false) => {
    const local = await d.db.get('locals', param(c, 'localId'));
    const mine = (await roles(c.get('user'))).filter((r) => r.local_id === local?.id);
    if (!local || !mine.length) return refuse(404, 'not_found');
    if (managerOnly && !mine.some((r) => r.role === 'business_manager')) return refuse(403, 'manager_only');
    return local;
  };
  app.get('/union/locals/mine', async (c) => {
    const ids = [...new Set((await roles(c.get('user'))).map((r) => r.local_id as string))];
    return c.json({ locals: (await Promise.all(ids.map((id) => d.db.get('locals', id)))).filter(Boolean) });
  });
  const roster = async (local_id: string) => {
    const rows = await d.db.list('union_roles', { local_id, revoked_at: null });
    return Promise.all(
      rows.map(async (r) => ({ ...r, name: (await d.identity.get('profiles', r.user_id))?.display_name ?? '' })),
    );
  };
  app.get('/union/locals/:localId', async (c) => {
    const local = await office(c);
    const members = await d.identity.list('profiles', { local_id: local.id });
    return c.json({
      local,
      members: members.length,
      roster: await roster(local.id),
      clocks: await d.db.list('union_clocks', { local_id: local.id }),
    });
  });
  app.get('/union/locals/:localId/roster', async (c) => c.json({ roster: await roster((await office(c)).id) }));
  app.post('/union/locals/:localId/roster/:roleId/end', async (c) => {
    const local = await office(c, true);
    const r = await d.db.get('union_roles', param(c, 'roleId'));
    if (!r || r.local_id !== local.id) return refuse(404, 'not_found');
    if (r.user_id === c.get('user').id) return refuse(409, 'cannot_end_own_role');
    return c.json(await d.db.update('union_roles', r.id, (x) => void (x.revoked_at ??= now())));
  });
  app.get('/union/locals/:localId/clocks', async (c) =>
    c.json({ clocks: await d.db.list('union_clocks', { local_id: (await office(c)).id }) }),
  );
  app.post('/union/locals/:localId/clocks/:clockId/sign', async (c) => {
    const local = await office(c, true);
    const k = await d.db.get('union_clocks', param(c, 'clockId'));
    if (!k || k.local_id !== local.id) return refuse(404, 'not_found');
    return c.json(await d.db.update('union_clocks', k.id, (x) => void (x.signed_by ??= c.get('user').display_name)));
  });
  app.get('/union/report/example', (c) =>
    c.json({ simulated: true, month: '2026-01', members_helped: 12, deadlines_met: 11 }),
  );
}
