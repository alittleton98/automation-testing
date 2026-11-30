/** Stands in for Google Cloud Scheduler: calls the api's job routes on the TZ clock. Times in JOBS below. */
const API = process.env.API_URL ?? 'http://localhost:3001';
const KEY = process.env.INTERNAL_TICK_KEY || 'internal';

/** Minute 0 of each hour listed. */
const JOBS: { path: string; hours: number[] }[] = [
  { path: '/internal/mail/refresh', hours: [6, 12, 18] },
  { path: '/internal/reminders/tick', hours: [8] },
  { path: '/internal/calendar/sync', hours: Array.from({ length: 24 }, (_, h) => h) },
  { path: '/internal/sources/watch', hours: [5] },
];

async function run(path: string) {
  try {
    const res = await fetch(API + path, {
      method: 'POST',
      headers: { 'x-internal-key': KEY },
      signal: AbortSignal.timeout(60_000),
    });
    console.log(`[scheduler] ${path} ${res.status} ${await res.text()}`);
  } catch (err) {
    console.error(`[scheduler] ${path} failed:`, err instanceof Error ? err.message : err);
  }
}

let lastHour = new Date().toDateString() + new Date().getHours();
const timer = setInterval(() => {
  const t = new Date();
  const hour = t.toDateString() + t.getHours();
  if (hour === lastHour) return;
  lastHour = hour;
  for (const j of JOBS) if (j.hours.includes(t.getHours())) void run(j.path);
}, 15_000);

for (const s of ['SIGINT', 'SIGTERM'] as const)
  process.on(s, () => {
    clearInterval(timer);
    process.exit(0);
  });
console.log(`[scheduler] ${JOBS.length} jobs, zone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`);

export {};
