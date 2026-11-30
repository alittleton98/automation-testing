import { newCase } from '@outcome/core';
import { ensureProfile } from './auth';
import { now, today, type Deps } from './deps';

/** The people the sign-in page offers. Everyone has the same password. */
export const PERSONAS = [
  { email: 'member@sim.test', name: 'Mia Member' },
  { email: 'steward@sim.test', name: 'Sam Steward' },
  { email: 'manager@sim.test', name: 'Max Manager' },
  { email: 'lawyer@sim.test', name: 'Lee Lawyer' },
  { email: 'lender@sim.test', name: 'Lou Lender' },
  { email: 'admin@sim.test', name: 'Ada Admin' },
] as const;

/** Adds what is missing. Runs at every start and never changes a row that is already there. */
export async function seed(d: Deps) {
  const ids: Record<string, string> = {};
  for (const p of PERSONAS) {
    const before = await ensureProfile(d, p.email, p.name);
    ids[p.email.split('@')[0]!] = before.id;
  }
  const at = now();
  // Set once: a role an admin later takes away does not come back at the next start.
  const first = await d.db.insert('audit_log', { id: 'seed', at, who: 'seed', what: 'seeded', case_id: null });
  if (!first) return;

  await d.identity.update('profiles', ids.admin!, (p) => void (p.role = 'admin'));
  for (const p of ['member', 'steward', 'manager'])
    await d.identity.update('profiles', ids[p]!, (x) => void (x.local_id = 'local_1'));
  await d.identity.update('profiles', ids.member!, (p) => {
    p.terms_at = at;
    p.reminders = true;
  });

  await d.db.insert('locals', { id: 'local_1', name: 'Sim Local 1', international: 'Simulated Workers', state: 'IL' });
  await d.db.insert('locals', { id: 'local_2', name: 'Sim Local 2', international: 'Simulated Workers', state: 'IN' });
  for (const [who, role] of [
    ['steward', 'steward'],
    ['manager', 'business_manager'],
  ] as const)
    await d.db.insert('union_roles', {
      id: `role_${who}`,
      user_id: ids[who],
      local_id: 'local_1',
      role,
      granted_at: at,
      revoked_at: null,
    });
  await d.db.insert('union_clocks', {
    id: 'uc_1',
    local_id: 'local_1',
    title: 'Step 1 grievance (placeholder)',
    days: 5,
    signed_by: null,
  });

  await d.db.insert('firms', { id: 'firm_1', kind: 'law_firm', name: 'Example Law (simulated)', status: 'listed' });
  await d.db.insert('firm_users', {
    id: 'fu_1',
    firm_id: 'firm_1',
    user_id: ids.lawyer,
    email: 'lawyer@sim.test',
    role: 'lawyer',
    ended_at: null,
  });
  await d.db.insert('firm_listings', {
    id: 'listing_1',
    firm_id: 'firm_1',
    name: 'Example Law (simulated)',
    practice: 'il-comp',
    published: true,
  });
  await d.db.insert('firms', {
    id: 'firm_2',
    kind: 'feca_representative',
    name: 'Example Federal Reps (simulated)',
    status: 'listed',
  });
  await d.db.insert('firm_listings', {
    id: 'listing_2',
    firm_id: 'firm_2',
    name: 'Example Federal Reps (simulated)',
    practice: 'feca',
    published: true,
  });

  await d.db.insert('lenders', {
    id: 'lender_1',
    name: 'Sim Credit (demo, not a real lender)',
    status: 'active',
    policy: { apr_bps: 1200, max_cents: 300_000 },
  });
  await d.db.insert('lender_users', {
    id: 'lu_1',
    lender_id: 'lender_1',
    user_id: ids.lender,
    email: 'lender@sim.test',
    role: 'underwriter',
    ended_at: null,
  });

  await d.db.insert(
    'member_cases',
    newCase({
      id: 'case_demo',
      member_id: ids.member!,
      matter: 'workers_comp',
      jurisdiction: 'IL',
      incident_day: today(),
      what_happened: 'Simulated: hurt a shoulder lifting a beam.',
      now: at,
    }),
  );
}
