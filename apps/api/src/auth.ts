import { createHash, randomBytes } from 'node:crypto';
import type { Doc } from '@outcome/core';
import type { MiddlewareHandler } from 'hono';
import { bodyOf, now, refuse, str, type App, type Deps, type Env } from './deps';

/** Simulated sign-in: any email with the one shared password. Keeper uses Firebase here. Not security. */
export const profileId = (email: string) => `u_${createHash('sha256').update(email).digest('hex').slice(0, 16)}`;

export async function ensureProfile(d: Deps, rawEmail: string, name = ''): Promise<Doc> {
  const email = rawEmail.trim().toLowerCase();
  const id = profileId(email);
  await d.identity.insert('profiles', {
    id,
    email,
    display_name: name || email.split('@')[0],
    role: 'consumer',
    timezone: 'America/Chicago',
    language: 'en',
    local_id: null,
    terms_at: null,
    reminders: false,
    phone: null,
    address: null,
    safety_net: {},
    created_at: now(),
  });
  return (await d.identity.get('profiles', id))!;
}

export function authRoutes(app: App, d: Deps) {
  app.post('/auth/login', async (c) => {
    const b = await bodyOf(c);
    const email = str(b, 'email', 200);
    if (!/^\S+@\S+$/.test(email)) return refuse(400, 'invalid_email');
    if (b.password !== d.password) return refuse(401, 'wrong_password');
    const user = await ensureProfile(d, email, str(b, 'name', 80));
    const token = randomBytes(24).toString('base64url');
    await d.identity.put('sessions', {
      id: token,
      user_id: user.id,
      created_at: now(),
      firm_ok: false,
      lender_ok: false,
    });
    return c.json({ token, user });
  });
  app.post('/auth/logout', async (c) => {
    await d.identity.remove('sessions', bearer(c.req.header('authorization')));
    return c.json({ ok: true });
  });
  // There is nothing to reset: the password is the server's setting. The email goes to the simulated mailer.
  app.post('/auth/forgot-password', async (c) => {
    const email = str(await bodyOf(c), 'email', 200);
    if (email) {
      const text = 'The password is the APP_PASSWORD set on the server.';
      await d.vendors.email.send({ to: email, subject: 'Your password', text });
    }
    return c.json({ ok: true });
  });
}

const bearer = (h = '') => h.replace(/^Bearer\s+/i, '').trim();

export function requireUser(d: Deps): MiddlewareHandler<Env> {
  return async (c, next) => {
    const token = bearer(c.req.header('authorization'));
    const session = token ? await d.identity.get('sessions', token) : null;
    const user = session && (await d.identity.get('profiles', session.user_id));
    if (!session || !user) return c.json({ error: 'unauthorized' }, 401);
    c.set('session', session);
    c.set('user', user);
    await next();
  };
}
export const requireAdmin: MiddlewareHandler<Env> = async (c, next) => {
  if (c.get('user').role !== 'admin') return c.json({ error: 'forbidden', reason: 'admin_only' }, 403);
  await next();
};

/** What this person can open: the web's nav and the desks read it. */
export async function desksOf(d: Deps, user: Doc) {
  const roles = await d.db.list('union_roles', { user_id: user.id, revoked_at: null });
  return {
    admin: user.role === 'admin',
    steward: roles.length > 0,
    manager: roles.some((r) => r.role === 'business_manager'),
    firm: (await d.db.list('firm_users', { user_id: user.id, ended_at: null })).length > 0,
    lender: (await d.db.list('lender_users', { user_id: user.id, ended_at: null })).length > 0,
  };
}
