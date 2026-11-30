import { afterAll, describe, expect, it } from 'vitest';
import {
  APP_TABLES,
  MemStore,
  PgStore,
  addDays,
  draftLetter,
  isDay,
  jurisdictionOf,
  markBox,
  newCase,
  textPdf,
  todayIn,
  workflowOf,
  type AppTable,
  type Store,
} from '../index';

const make = () =>
  newCase({
    id: 'c',
    member_id: 'm',
    matter: 'workers_comp',
    jurisdiction: 'IL',
    incident_day: '2026-01-30',
    what_happened: '',
    now: '2026-01-31T00:00:00Z',
  });

describe('case', () => {
  it('opens with placeholder deadlines marked simulated', () => {
    const c = make();
    expect(c.deadlines[0]).toMatchObject({ day: '2026-02-09', simulated: true });
    expect(c.deadlines.every((d) => d.simulated)).toBe(true);
  });
  it('walks box by box and refuses an unknown box', () => {
    const c = make();
    expect(workflowOf(c).next).toBe('what_happened');
    expect(markBox(c, 'what_happened', 'fell')).toBe(true);
    expect(workflowOf(c)).toMatchObject({ next: 'tell_employer', done: 1 });
    expect(markBox(c, 'constructor', null)).toBe(false);
  });
  it('never falls back to a state', () => {
    expect(jurisdictionOf('ZZ')).toBe('US');
    expect(jurisdictionOf(undefined)).toBe('US');
  });
});

describe('days', () => {
  it('crosses leap days and rejects days that do not exist', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-02-28')).toBe(true);
  });
  it("reads today in the member's zone", () => {
    expect(todayIn('America/Chicago', new Date('2026-03-01T03:00:00Z'))).toBe('2026-02-28');
    expect(todayIn('not/a-zone', new Date('2026-03-01T12:00:00Z'))).toBe('2026-03-01');
  });
});

describe('pdf', () => {
  it('writes correct object offsets whatever the text', () => {
    const letter = draftLetter('notice', make(), 'Zoë \\ 日本', 'x'.repeat(300)).repeat(20);
    const s = Buffer.from(textPdf('T (1)', letter)).toString('latin1');
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...s.slice(xref).matchAll(/(\d{10}) 00000 n/g)];
    expect(offsets.length).toBeGreaterThan(5);
    offsets.forEach((m, i) => expect(s.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});

const stores: [string, () => Promise<Store<AppTable>>][] = [['memory', async () => new MemStore(APP_TABLES)]];
if (process.env.TEST_DATABASE_URL)
  stores.push([
    'postgres',
    async () => {
      const s = new PgStore(process.env.TEST_DATABASE_URL!, APP_TABLES);
      await s.ensureSchema();
      await s.ensureSchema();
      return s;
    },
  ]);

describe.each(stores)('%s store', (_name, open) => {
  const opened = open();
  afterAll(async () => (await opened).close());

  it('inserts once, lists in order and removes', async () => {
    const s = await opened;
    const k = crypto.randomUUID();
    expect(await s.insert('locals', { id: `${k}b`, k })).toBe(true);
    expect(await s.insert('locals', { id: `${k}b`, k })).toBe(false);
    await s.put('locals', { id: `${k}a`, k });
    expect((await s.list('locals', { k })).map((d) => d.id)).toEqual([`${k}b`, `${k}a`]);
    expect(await s.remove('locals', `${k}a`)).toBe(true);
    expect(await s.get('locals', `${k}a`)).toBeNull();
  });
  it('loses no update when twenty arrive at once, and a throw writes nothing', async () => {
    const s = await opened;
    const id = crypto.randomUUID();
    await s.put('locals', { id, n: 0 });
    await Promise.all(Array.from({ length: 20 }, () => s.update('locals', id, (d) => void d.n++)));
    const boom = s.update('locals', id, (d) => {
      d.n = 99;
      throw new Error('no');
    });
    await expect(boom).rejects.toThrow('no');
    expect((await s.get('locals', id))!.n).toBe(20);
  });
  it('refuses a table it does not know', async () => {
    await expect((await opened).get('x; drop' as AppTable, '1')).rejects.toThrow('unknown table');
  });
});
