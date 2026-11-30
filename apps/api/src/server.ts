import { serve } from '@hono/node-server';
import { createApp } from './app';
import { openDeps } from './deps';
import { seed } from './seed';

const d = await openDeps();
await seed(d);
const server = serve(
  {
    fetch: createApp(d, { log: process.env.LOG_REQUESTS === '1' }).fetch,
    port: Number(process.env.PORT ?? 3001),
    hostname: process.env.HOST ?? '0.0.0.0',
  },
  (info) =>
    console.log(
      `keeper-api (skeleton) on ${info.port}, persistence=${process.env.DATABASE_URL ? 'postgres' : 'in-memory'}`,
    ),
);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(0), 5000).unref();
    server.close(() => void Promise.all([d.db.close(), d.identity.close()]).finally(() => process.exit(0)));
  });
