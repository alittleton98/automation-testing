import { VENDORS, isVendor } from '@outcome/specialty';
import { bodyOf, need, now, refuse, type App, type Deps } from '../deps';
import { JOBS, inboundText, notaryDone } from './internal';
import { carrierEvent } from './mail';

/** The simulator console: what went out, and the outside world's side of it. No counterpart in keeper-app. */
export function simRoutes(app: App, d: Deps, coverage: { built: string[]; not_built: string[] }) {
  app.get('/sim/state', async (c) => {
    const controls = await d.db.list('sim_controls');
    return c.json({
      vendors: Object.entries(VENDORS).map(([id, name]) => {
        const k = controls.find((x) => x.id === id);
        return { id, name, fail_next: k?.fail_next ?? 0, latency_ms: k?.latency_ms ?? 0 };
      }),
      calls: (await d.db.list('sim_calls')).slice(-100).reverse(),
      mail: (await d.db.list('mail_pieces')).filter((p) => ['sent', 'in_transit'].includes(p.status)),
      texts: await d.db.list('text_threads', { state: 'active' }),
      notary: await d.db.list('notary_sessions', { status: 'awaiting_signer' }),
      jobs: Object.keys(JOBS),
      coverage,
    });
  });
  app.post('/sim/control', async (c) => {
    const b = await bodyOf(c);
    if (!isVendor(b.vendor)) return refuse(400, 'invalid_body', { field: 'vendor' });
    return c.json(await d.sim.setControl(b.vendor, Number(b.fail_next), Number(b.latency_ms)));
  });
  app.post('/sim/mail', async (c) => {
    const b = await bodyOf(c);
    return c.json(await carrierEvent(d, need(b, 'provider_id', 100), need(b, 'status', 20), now()));
  });
  app.post('/sim/text', async (c) => {
    const b = await bodyOf(c);
    return c.json(await inboundText(d, need(b, 'from', 20), need(b, 'text', 1000)));
  });
  app.post('/sim/notary', async (c) => c.json(await notaryDone(d, need(await bodyOf(c), 'provider_id', 100))));
  app.post('/sim/job', async (c) => {
    const name = need(await bodyOf(c), 'job', 40);
    const job = Object.hasOwn(JOBS, name) ? JOBS[name] : undefined;
    return job ? c.json(await job(d)) : refuse(404, 'not_found');
  });
}
