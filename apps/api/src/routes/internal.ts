import { VendorError } from '@outcome/specialty';
import { bodyOf, need, now, refuse, str, uid, type App, type Deps } from '../deps';
import { syncConnection } from './connections';
import { carrierEvent } from './mail';
import { deadlinesOfMember } from './member';

/** The four scheduled jobs. One thing failing never stops the rest. */
export const JOBS: Record<string, (d: Deps) => Promise<Record<string, number>>> = {
  'mail/refresh': async (d) => {
    let [moved, failed] = [0, 0];
    for (const p of await d.db.list('mail_pieces', { status: 'sent' }))
      await quietly(
        async () => {
          const s = await d.vendors.mail.fetchPieceStatus(p.provider_id);
          await carrierEvent(d, p.provider_id, s.status, now());
          moved++;
        },
        () => failed++,
      );
    return { moved, failed };
  },
  'reminders/tick': async (d) => {
    let [sent, failed] = [0, 0];
    for (const user of await d.identity.list('profiles', { reminders: true }))
      for (const x of await deadlinesOfMember(d, user)) {
        if (![7, 2, 1].includes(x.days_left)) continue;
        const id = `${x.case_id}:${x.id}:${x.day}:${x.days_left}`;
        // Claimed before it is sent, so a job that runs twice sends once; let go again if the send fails.
        if (!(await d.db.insert('sent_reminders', { id, at: now() }))) continue;
        await quietly(
          async () => {
            await d.vendors.email.send({
              to: user.email,
              subject: `${x.days_left} day(s) left: ${x.title}`,
              text: `${x.case_title} (placeholder deadline)`,
            });
            sent++;
          },
          async () => {
            failed++;
            await d.db.remove('sent_reminders', id);
          },
        );
      }
    return { sent, failed };
  },
  'calendar/sync': async (d) => {
    let [synced, failed] = [0, 0];
    for (const conn of await d.db.list('member_connections'))
      if (conn.provider === 'google' || conn.provider === 'microsoft')
        await quietly(
          async () => {
            await syncConnection(d, conn);
            synced++;
          },
          () => failed++,
        );
    return { synced, failed };
  },
  'sources/watch': async (d) => {
    const r = await d.vendors.sources.watch();
    return { checked: r.checked, changed: r.changed.length };
  },
};

async function quietly(work: () => Promise<void>, onFail: () => unknown) {
  try {
    await work();
  } catch (err) {
    if (!(err instanceof VendorError)) throw err;
    await onFail();
  }
}

/** A text coming in. STOP closes every thread with that number, as a carrier would. */
export async function inboundText(d: Deps, from: string, text: string) {
  const threads = await d.db.list('text_threads', { to: from, state: 'active' });
  if (/^\s*(stop|unsubscribe|cancel|quit|end)\s*$/i.test(text)) {
    for (const t of threads) await d.db.update('text_threads', t.id, (x) => void (x.state = 'stopped'));
    return { stopped: threads.length, delivered: 0 };
  }
  for (const t of threads)
    await d.db.put('text_thread_messages', { id: uid(), thread_id: t.id, from, text, at: now() });
  return { stopped: 0, delivered: threads.length };
}
export async function notaryDone(d: Deps, id: string) {
  const s = await d.db.get('notary_sessions', id);
  if (!s) return refuse(404, 'not_found');
  await d.db.update('notary_sessions', id, (x) => void (x.status = 'completed'));
  await d.identity.update('profiles', s.user_id, (p) => {
    const item = p.safety_net[s.item];
    if (item?.notary === id) item.notarized = true;
  });
  return { ok: true };
}

export function internalRoutes(app: App, d: Deps) {
  for (const p of ['/internal/*', '/webhooks/*', '/google/calendar/notify'])
    app.use(p, async (c, next) => {
      if (c.req.header('x-internal-key') !== d.tickKey) refuse(403, 'forbidden');
      await next();
    });
  for (const [name, job] of Object.entries(JOBS)) app.post(`/internal/${name}`, async (c) => c.json(await job(d)));
  app.get('/internal/sources/holds', async (c) => c.json({ holds: await d.db.list('source_holds') }));
  app.get('/sources/print-holds', async (c) => c.json({ holds: await d.db.list('source_holds') }));
  app.get('/internal/metrics/pilot', async (c) =>
    c.json({ cases: (await d.db.list('member_cases')).length, mail: (await d.db.list('mail_pieces')).length }),
  );
  for (const p of ['letterstream', 'sinch-fax'])
    app.post(`/webhooks/${p}`, async (c) => {
      const b = await bodyOf(c);
      return c.json(
        await carrierEvent(d, need(b, 'provider_id', 100), need(b, 'status', 20), str(b, 'at', 40) || now()),
      );
    });
  for (const p of ['sms', 'conversations'])
    app.post(`/webhooks/twilio/${p}`, async (c) => {
      const b = await bodyOf(c);
      return c.json(await inboundText(d, need(b, 'from', 20), need(b, 'text', 1000)));
    });
  app.post('/webhooks/onenotary', async (c) => c.json(await notaryDone(d, need(await bodyOf(c), 'provider_id', 100))));
  app.post('/google/calendar/notify', async (c) => c.json(await JOBS['calendar/sync']!(d)));
}
