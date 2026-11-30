import type { Matter } from '../comp/jurisdictions';

/**
 * PLACEHOLDER CLOCKS. Every number of days here is invented so the screens have something to show. None of them is law,
 * and every deadline built from one says so (simulated: true).
 */
export const PLACEHOLDER_CLOCKS: Record<Matter, { id: string; title: string; days: number }[]> = {
  workers_comp: [
    { id: 'notice', title: 'Tell your employer', days: 10 },
    { id: 'file', title: 'File the claim', days: 60 },
  ],
  erisa_appeal: [{ id: 'appeal', title: 'Appeal the denial', days: 50 }],
  grievance: [{ id: 'step_1', title: 'Step 1 grievance', days: 5 }],
  unemployment: [{ id: 'appeal', title: 'Appeal the determination', days: 12 }],
  fmla: [{ id: 'cert', title: 'Return the certification', days: 14 }],
  safety: [{ id: 'complaint', title: 'Send the complaint', days: 20 }],
  va_benefits: [{ id: 'review', title: 'Ask for a review', days: 90 }],
  other: [],
};

export interface CaseDeadline {
  id: string;
  title: string;
  day: string;
  done: boolean;
  simulated: true;
}

/** True for a real calendar day written YYYY-MM-DD. */
export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
/** Today in a time zone, never the server's. */
export function todayIn(zone = 'America/Chicago', now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
  } catch {
    return todayIn('America/Chicago', now);
  }
}
export const deadlinesFor = (matter: Matter, from: string): CaseDeadline[] =>
  PLACEHOLDER_CLOCKS[matter].map((c) => ({
    id: c.id,
    title: c.title,
    day: addDays(from, c.days),
    done: false,
    simulated: true,
  }));
