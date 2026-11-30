'use client';

import { useCallback, useEffect, useState } from 'react';

// The api's answers are documents; the screens read the fields they know.
export type Json = any;

const WORDS: Record<string, string> = {
  wrong_password: 'That password is not right.',
  unauthorized: 'Sign in first.',
  api_down: 'The api is not answering.',
  vendor_unavailable: 'The outside service failed (simulated). Try again.',
  not_in_skeleton: 'This part of Keeper is not in the skeleton.',
  case_closed: 'This case is closed. Reopen it first.',
  address_needed: 'Add your address in Settings first.',
  phone_not_verified: 'Check your phone in Settings first.',
  preview_changed: 'It changed since you looked. Preview it again.',
  second_step_required: 'Enter the password again to open this desk.',
  date_in_future: 'That day has not come yet.',
  consent_required: 'Tick the box to agree first.',
  undeliverable: 'Mail cannot be delivered to that address.',
};
export const wordsFor = (body: Json, status: number): string => {
  const code = String(body?.error ?? `error ${status}`);
  return (WORDS[code] ?? code.replaceAll('_', ' ')) + (body?.field ? ` (${body.field})` : '');
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: Json,
  ) {
    super(wordsFor(body, status));
  }
}

export async function call(method: string, path: string, body?: unknown): Promise<Json> {
  const res = await fetch(`/api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }).catch(
    () => null,
  );
  if (!res) throw new ApiError(0, { error: 'api_down' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}
export const post = (path: string, body: unknown = {}) => call('POST', path, body);
export const put = (path: string, body: unknown) => call('PUT', path, body);

/** Reads a path, and again on reload(). An answer that comes after a newer ask is dropped. */
export function useRead(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data: Json; error: ApiError | null }>({
    path: null,
    data: null,
    error: null,
  });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    call('GET', path).then(
      (data) => live && setState({ path, data, error: null }),
      (error) => live && setState({ path, data: null, error }),
    );
    return () => {
      live = false;
    };
  }, [path, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  const current = state.path === path;
  return { data: current ? state.data : null, error: current ? state.error : null, reload };
}

export const money = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** Dollars as typed, to whole cents; null when it is not an amount. */
export function toCents(typed: string): number | null {
  const m = /^\$?(\d{1,7})(?:\.(\d{1,2}))?$/.exec(typed.replaceAll(',', '').trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

export async function toBase64(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('The file could not be read.'));
    r.readAsDataURL(file);
  });
  return url.slice(url.indexOf(',') + 1);
}
