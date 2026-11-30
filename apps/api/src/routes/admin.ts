import { ensureProfile } from '../auth';
import { bodyOf, need, now, param, refuse, uid, type App, type Deps } from '../deps';

export function adminRoutes(app: App, d: Deps) {
  app.get('/admin/me', (c) => c.json({ admin: true }));
  app.get('/admin/users', async (c) => c.json({ users: await d.identity.list('profiles') }));
  app.put('/admin/users/:id', async (c) => {
    const role = need(await bodyOf(c), 'role', 20);
    if (!['consumer', 'admin'].includes(role)) return refuse(400, 'invalid_body', { field: 'role' });
    if (param(c, 'id') === c.get('user').id) return refuse(409, 'cannot_change_self');
    const user = await d.identity.update('profiles', param(c, 'id'), (p) => void (p.role = role));
    return user ? c.json(user) : refuse(404, 'not_found');
  });
  app.get('/admin/feedback', async (c) => c.json({ feedback: (await d.db.list('general_feedback')).reverse() }));
  app.get('/admin/usage', async (c) =>
    c.json({ vendor_calls: (await d.db.list('sim_calls')).length, cases: (await d.db.list('member_cases')).length }),
  );
  app.get('/admin/locals', async (c) => c.json({ locals: await d.db.list('locals') }));
  app.post('/admin/locals', async (c) => {
    const b = await bodyOf(c);
    const local = {
      id: `local_${uid().slice(0, 8)}`,
      name: need(b, 'name', 120),
      international: need(b, 'international', 120),
      state: need(b, 'state', 2),
    };
    return c.json(await d.db.put('locals', local), 201);
  });
  app.get('/admin/union-roles', async (c) => c.json({ roles: await d.db.list('union_roles', { revoked_at: null }) }));
  app.post('/admin/union-roles', async (c) => {
    const b = await bodyOf(c);
    const role = need(b, 'role', 30);
    const local_id = need(b, 'local_id', 80);
    const email = need(b, 'email', 200);
    if (!['steward', 'business_agent', 'business_manager'].includes(role))
      return refuse(400, 'invalid_body', { field: 'role' });
    if (!/^\S+@\S+$/.test(email)) return refuse(400, 'invalid_email');
    if (!(await d.db.get('locals', local_id))) return refuse(404, 'no_such_local');
    const user = await ensureProfile(d, email);
    if ((await d.db.list('union_roles', { user_id: user.id, local_id, revoked_at: null })).length)
      return refuse(409, 'already_has_role');
    return c.json(
      await d.db.put('union_roles', {
        id: uid(),
        user_id: user.id,
        local_id,
        role,
        granted_at: now(),
        revoked_at: null,
      }),
      201,
    );
  });
  app.delete('/admin/union-roles/:id', async (c) => {
    const r = await d.db.update('union_roles', param(c, 'id'), (x) => void (x.revoked_at ??= now()));
    return r ? c.json(r) : refuse(404, 'not_found');
  });
  app.get('/admin/firms', async (c) =>
    c.json({ firms: await d.db.list('firms'), listings: await d.db.list('firm_listings') }),
  );
  for (const [verb, published] of [
    ['pause', false],
    ['resume', true],
  ] as const)
    app.post(`/admin/firms/:firmId/${verb}`, async (c) => {
      const firm = await d.db.update(
        'firms',
        param(c, 'firmId'),
        (x) => void (x.status = published ? 'listed' : 'paused'),
      );
      if (!firm) return refuse(404, 'not_found');
      for (const l of await d.db.list('firm_listings', { firm_id: firm.id }))
        await d.db.update('firm_listings', l.id, (x) => void (x.published = published));
      return c.json(firm);
    });
  app.get('/admin/lenders', async (c) => c.json({ lenders: await d.db.list('lenders') }));
}
