import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_TABLES, MemStore } from '@outcome/core';
import { Simulator, VENDORS, VendorError, createProviders } from '../index';

const setup = () => {
  const store = new MemStore(APP_TABLES);
  const sim = new Simulator(store);
  return { store, sim, p: createProviders(sim) };
};

describe('simulators', () => {
  it('logs every call with what was asked and answered', async () => {
    const { store, p } = setup();
    await p.sms.send({ to: '+13125550100', body: 'hi' });
    const calls = await store.list('sim_calls');
    expect(calls).toMatchObject([{ vendor: 'twilio_sms', op: 'send', ok: true, request: { body: 'hi' } }]);
  });
  it('fails exactly as many times as told, and logs the failures', async () => {
    const { store, sim, p } = setup();
    await sim.setControl('resend', 2, 0);
    const send = () => p.email.send({ to: 'a@b.c', subject: 's', text: 't' });
    await expect(send()).rejects.toThrow(VendorError);
    await expect(send()).rejects.toThrow(VendorError);
    await expect(send()).resolves.toHaveProperty('id');
    expect((await store.list('sim_calls')).map((c) => c.ok)).toEqual([false, false, true]);
  });
});

describe('no network', () => {
  const dir = new URL('../', import.meta.url);
  const files = readdirSync(dir).filter((x) => x.endsWith('.ts'));
  it.each(files)('%s names no network client and no outside address', (f) => {
    const text = readFileSync(new URL(f, dir), 'utf8');
    expect(text).not.toMatch(/\bfetch\(|node:(http|https|net|tls|dgram)|https?:\/\//);
  });
  it('every vendor named has a provider', () => {
    const text = readFileSync(new URL('providers.ts', dir), 'utf8');
    for (const v of Object.keys(VENDORS)) expect(text).toContain(`'${v}'`);
  });
});
