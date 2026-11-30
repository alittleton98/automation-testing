import { randomInt } from 'node:crypto';
import type { MailChannel } from '@outcome/core';
import { simId, type Simulator } from './simulator';

/** One object per vendor, each method shaped like a call Keeper makes. Every answer is invented. */
export function createProviders(sim: Simulator) {
  return {
    mail: {
      validateAddress: (to: { postal_code: string; state: string }) =>
        sim.call('letterstream', 'validateAddress', { to }, () => {
          const valid = /^\d{5}(-\d{4})?$/.test(to.postal_code) && /^[A-Z]{2}$/.test(to.state);
          return { valid, deliverability: valid ? 'deliverable' : 'undeliverable' };
        }),
      send: (r: { channel: Exclude<MailChannel, 'fax'>; to: object; text: string; reference_id: string }) =>
        sim.call('letterstream', r.channel === 'certified' ? 'sendCertified' : 'sendFirstClass', r, () => ({
          provider_id: simId('ls'),
          tracking_number: r.channel === 'certified' ? `SIM${randomInt(1e9, 1e10)}` : null,
        })),
      /** The simulated carrier says only that it is on its way. Delivery comes by webhook, from the console. */
      fetchPieceStatus: (provider_id: string) =>
        sim.call('letterstream', 'fetchPieceStatus', { provider_id }, () => ({ status: 'in_transit' as const })),
    },
    fax: {
      send: (r: { to: string; text: string; reference_id: string }) =>
        sim.call('sinch_fax', 'send', r, () => ({ provider_id: simId('fax'), tracking_number: null })),
    },
    notary: {
      createSession: (r: { signer: string; document: string }) =>
        sim.call('onenotary', 'createSession', r, () => ({ provider_id: simId('on') })),
    },
    sms: {
      send: (r: { to: string; body: string }) => sim.call('twilio_sms', 'send', r, () => ({ sid: simId('SM') })),
      createThread: (r: { member: string; person: string }) =>
        sim.call('twilio_sms', 'createThread', r, () => ({ sid: simId('CH') })),
    },
    verify: {
      start: (r: { to: string; channel: 'sms' | 'call' }) =>
        sim.call('twilio_verify', 'start', r, () => ({ verification_sid: simId('VE') })),
    },
    email: {
      send: (r: { to: string; subject: string; text: string }) =>
        sim.call('resend', 'send', r, () => ({ id: simId('em') })),
    },
    plaid: {
      link: () => sim.call('plaid', 'linkTokenCreate', {}, () => ({ link_token: simId('link-sandbox') })),
      sync: () =>
        sim.call('plaid', 'transactionsSync', {}, () => ({
          deposits: [
            { day: '2026-01-09', cents: 118_400, from: 'SIM PAYROLL' },
            { day: '2026-01-23', cents: 62_150, from: 'SIM CARRIER' },
          ],
        })),
    },
    truv: {
      link: () => sim.call('truv', 'bridgeToken', {}, () => ({ bridge_token: simId('bridge') })),
      sync: () =>
        sim.call('truv', 'employment', {}, () => ({ employer: 'Sim Steel Co', weekly_cents: 118_400, weeks: 52 })),
    },
    epic: {
      organizations: () =>
        sim.call('epic', 'organizations', {}, () =>
          ['Sim General Hospital', 'Sim Orthopedics'].map((name, i) => ({ id: `org_${i}`, name })),
        ),
      link: () => sim.call('epic', 'authorize', {}, () => ({ state: simId('st') })),
      sync: () =>
        sim.call('epic', 'pull', {}, () => ({
          encounters: [{ day: '2026-01-06', with: 'Dr. Sim', note: 'Simulated visit note' }],
        })),
    },
    google: {
      link: () => sim.call('google', 'authorize', {}, () => ({ state: simId('st') })),
      sync: () =>
        sim.call('google', 'events', {}, () => ({ events: [{ title: 'Simulated appointment', in_days: 3 }] })),
    },
    microsoft: {
      link: () => sim.call('microsoft', 'authorize', {}, () => ({ state: simId('st') })),
      sync: () =>
        sim.call('microsoft', 'events', {}, () => ({ events: [{ title: 'Simulated Outlook meeting', in_days: 4 }] })),
      messages: () =>
        sim.call('microsoft', 'messages', {}, () => ({
          messages: [
            {
              id: 'sim_mail_1',
              from: 'adjuster@sim.test',
              subject: 'Simulated adjuster email',
              text: 'Simulated body.',
            },
          ],
        })),
    },
    places: {
      suggest: (q: string) =>
        sim.call('places', 'autocomplete', { q }, () =>
          q.trim()
            ? [1, 2, 3].map((n) => ({ place_id: `sim_${n}`, text: `${n}00 ${q.trim()}, Chicago, IL 6060${n}` }))
            : [],
        ),
      pick: (place_id: string) =>
        sim.call('places', 'details', { place_id }, () => ({
          line1: '100 Sim St',
          city: 'Chicago',
          state: 'IL',
          postal_code: '60601',
        })),
    },
    npi: {
      search: (q: string) =>
        sim.call('npi', 'search', { q }, () =>
          [1, 2].map((n) => ({ npi: `000000000${n}`, name: `Dr. Sim ${n}`, specialty: q || 'General' })),
        ),
    },
    weather: {
      onDay: (day: string) =>
        sim.call('noaa', 'daily', { day }, () => ({ day, high_f: 41, low_f: 28, rain_in: 0.2, station: 'SIM' })),
    },
    coverage: {
      lookup: (employer: string) =>
        sim.call('coverage', 'lookup', { employer }, () => ({ employer, carrier: 'Sim Mutual', policy: 'SIM-0001' })),
    },
    sources: {
      watch: () => sim.call('sources', 'watch', {}, () => ({ checked: 12, changed: [] as string[] })),
    },
    llm: {
      turn: (r: { text: string; route: string }) =>
        sim.call('anthropic', 'messages', r, () => {
          const places: [RegExp, string, string][] = [
            [/calendar|deadline|date/i, '/calendar', 'Your deadlines are on the calendar.'],
            [/letter|mail|paper/i, '/library', 'Your letters and papers are in the library.'],
            [/lawyer|attorney/i, '/lawyers/il-comp', 'You can look through the lawyer listing.'],
            [
              /will|power of attorney|safety net/i,
              '/safety-net',
              'The Safety Net holds your will and power of attorney.',
            ],
          ];
          const hit = places.find(([re]) => re.test(r.text));
          const text = hit?.[2] ?? 'I am a scripted stand-in. Ask about deadlines, letters or lawyers.';
          return { text: `[simulated] ${text}`, navigate: hit?.[1] ?? null };
        }),
      readDocument: (r: { name: string; content_type: string }) =>
        sim.call('anthropic', 'readDocument', r, () => ({
          kind: /denial|denied/i.test(r.name) ? 'denial' : /pay|stub|wage/i.test(r.name) ? 'wage_proof' : 'other',
          slots: { letter_date: '2026-01-15', claim_number: 'SIM-12345' } as Record<string, string>,
        })),
    },
    voice: {
      transcribe: (bytes: number) =>
        sim.call('cartesia', 'stt', { bytes }, () => ({ text: 'Simulated words from a recording.' })),
    },
  };
}
export type Providers = ReturnType<typeof createProviders>;
