import { VENDORS, VendorError } from '@outcome/specialty';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { authRoutes, requireAdmin, requireUser } from './auth';
import type { App, Deps, Env } from './deps';
import { refuse } from './deps';
import keeperRoutes from './keeper-routes.json';
import { adminRoutes } from './routes/admin';
import { caseRoutes } from './routes/case';
import { connectionRoutes } from './routes/connections';
import { firmRoutes } from './routes/firm';
import { internalRoutes } from './routes/internal';
import { lendingRoutes } from './routes/lending';
import { mailRoutes } from './routes/mail';
import { memberRoutes } from './routes/member';
import { simRoutes } from './routes/sim';
import { stewardRoutes } from './routes/steward';

const key = (method: string, path: string) => `${method} ${path.replace(/:\w+/g, ':x')}`;

export function createApp(d: Deps, opts: { log?: boolean } = {}): App {
  const app = new Hono<Env>();
  if (opts.log) app.use('*', logger());
  app.use('*', bodyLimit({ maxSize: 12 * 1024 * 1024, onError: (c) => c.json({ error: 'body_too_large' }, 413) }));
  app.onError((err, c) => {
    if (err instanceof VendorError) return c.json({ error: 'vendor_unavailable', vendor: err.vendor }, 502);
    if (err instanceof HTTPException) return err.getResponse();
    console.error('[api]', c.req.method, c.req.path, err);
    return c.json({ error: 'internal' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  app.get('/public-config', (c) => c.json({ simulated: true, vendors: VENDORS }));
  app.get('/health', async (c) => {
    const ok = (await d.db.ping()) && (await d.identity.ping());
    return c.json({ ok }, ok ? 200 : 503);
  });
  authRoutes(app, d);

  const signedIn = requireUser(d);
  for (const p of [
    'session',
    'profile',
    'profile/*',
    'history',
    'subjects',
    'feedback/*',
    'member/*',
    'union/*',
    'steward/*',
    'firm/*',
    'lending/*',
    'admin/*',
    'sim/*',
  ])
    app.use(`/${p}`, signedIn);
  app.use('/admin/*', requireAdmin);
  // The terms come first, as in Keeper: no member page reads or writes before they are accepted.
  app.use('/member/*', async (c, next) => {
    if (!c.get('user').terms_at && !c.req.path.startsWith('/member/terms')) refuse(403, 'terms_required');
    await next();
  });

  memberRoutes(app, d);
  caseRoutes(app, d);
  mailRoutes(app, d);
  connectionRoutes(app, d);
  stewardRoutes(app, d);
  firmRoutes(app, d);
  lendingRoutes(app, d);
  adminRoutes(app, d);
  internalRoutes(app, d);

  const built = new Set(app.routes.filter((r) => r.method !== 'ALL').map((r) => key(r.method, r.path)));
  const [done, left] = [[] as string[], [] as string[]];
  for (const line of keeperRoutes as string[]) {
    const [method = '', path = ''] = line.split(' ');
    (built.has(key(method, path)) ? done : left).push(line);
  }
  simRoutes(app, d, { built: done, not_built: left });

  // Every other route keeper-app has answers 501 by name, so a missing piece never looks like a broken one.
  for (const line of left) {
    const [method = '', path = ''] = line.split(' ');
    app.on(method, path, (c) => c.json({ error: 'not_in_skeleton', route: line }, 501));
  }
  return app;
}
