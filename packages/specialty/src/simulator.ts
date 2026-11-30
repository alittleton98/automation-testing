import { randomUUID } from 'node:crypto';
import type { AppTable, Doc, Store } from '@outcome/core';

/** Every outside service keeper-app talks to. Nothing in this package opens a connection (specialty.test.ts holds it). */
export const VENDORS = {
  letterstream: 'Certified and first-class mail (LetterStream, Lob)',
  sinch_fax: 'Fax (Sinch)',
  onenotary: 'Online notary (OneNotary)',
  twilio_sms: 'Texts and group texts (Twilio)',
  twilio_verify: 'Phone check (Twilio Verify)',
  resend: 'Email (Resend)',
  plaid: 'Bank feed (Plaid)',
  truv: 'Payroll feed (Truv)',
  epic: 'Medical records (Epic FHIR)',
  google: 'Google Calendar and Gmail',
  microsoft: 'Outlook calendar and mail (Microsoft Graph)',
  places: 'Address suggestions (Google Places)',
  npi: 'Provider registry (NPI)',
  noaa: 'Weather history (NOAA)',
  coverage: 'Insurance coverage lookup',
  sources: 'Law source watch (government sites)',
  anthropic: 'Assistant and document reading (Anthropic)',
  cartesia: 'Voice (Cartesia)',
} as const;
export type Vendor = keyof typeof VENDORS;
export const isVendor = (v: unknown): v is Vendor => typeof v === 'string' && Object.hasOwn(VENDORS, v);

export class VendorError extends Error {
  constructor(
    public vendor: Vendor,
    op: string,
  ) {
    super(`${vendor}.${op} failed (simulated)`);
  }
}

/** Logs every call to sim_calls, and fails on demand (sim_controls), so error paths can be walked too. */
export class Simulator {
  constructor(private store: Store<AppTable>) {}

  async call<R>(vendor: Vendor, op: string, request: Record<string, unknown>, answer: () => R): Promise<R> {
    let fail = false;
    let delay = 0;
    await this.store.update('sim_controls', vendor, (c) => {
      delay = Number(c.latency_ms) || 0;
      if (Number(c.fail_next) > 0) {
        fail = true;
        c.fail_next -= 1;
      }
    });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const response = fail ? null : answer();
    const at = new Date().toISOString();
    await this.store.put('sim_calls', { id: randomUUID(), vendor, op, request, response, ok: !fail, at });
    if (fail) throw new VendorError(vendor, op);
    return response as R;
  }

  async setControl(vendor: Vendor, failNext: number, latencyMs: number): Promise<Doc> {
    const n = (v: number, max: number) => Math.min(max, Math.max(0, Math.trunc(v) || 0));
    return this.store.put('sim_controls', {
      id: vendor,
      fail_next: n(failNext, 100),
      latency_ms: n(latencyMs, 10_000),
    });
  }
}

export const simId = (prefix: string) => `${prefix}_${randomUUID().slice(0, 12)}`;
