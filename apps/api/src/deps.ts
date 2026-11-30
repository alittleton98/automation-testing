import { randomUUID } from 'node:crypto';
import {
  APP_TABLES,
  IDENTITY_TABLES,
  openStore,
  todayIn,
  type AppTable,
  type Doc,
  type IdentityTable,
  type Store,
} from '@outcome/core';
import { Simulator, createProviders, type Providers } from '@outcome/specialty';
import type { Context, Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

export interface Deps {
  db: Store<AppTable>;
  identity: Store<IdentityTable>;
  sim: Simulator;
  vendors: Providers;
  password: string;
  tickKey: string;
}
export type Env = { Variables: { user: Doc; session: Doc } };
export type Ctx = Context<Env>;
export type App = Hono<Env>;

export async function openDeps(env: Record<string, string | undefined> = process.env): Promise<Deps> {
  const db = await openStore(env.DATABASE_URL, APP_TABLES);
  const identity = await openStore(env.AUTH_DATABASE_URL, IDENTITY_TABLES);
  const sim = new Simulator(db);
  return {
    db,
    identity,
    sim,
    vendors: createProviders(sim),
    password: env.APP_PASSWORD || 'keeper',
    tickKey: env.INTERNAL_TICK_KEY || 'internal',
  };
}

export const uid = () => randomUUID();
export const now = () => new Date().toISOString();
export const today = (user?: Doc) => todayIn(user?.timezone || undefined);

/** Stops the request with a code the web can read. */
export function refuse(status: 400 | 401 | 403 | 404 | 409 | 503, error: string, extra: object = {}): never {
  throw new HTTPException(status, { res: Response.json({ error, ...extra }, { status }) });
}
export async function bodyOf(c: Ctx): Promise<Record<string, unknown>> {
  const b: unknown = await c.req.json().catch(() => null);
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}
/** A trimmed string field, or '' when it is missing or not a string. */
export const str = (b: Record<string, unknown>, key: string, max = 4000): string => {
  const v = b[key];
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
};
export function need(b: Record<string, unknown>, key: string, max = 4000): string {
  return str(b, key, max) || refuse(400, 'invalid_body', { field: key });
}
/** A whole number of cents above zero. */
export function cents(b: Record<string, unknown>, key: string): number {
  const v = b[key];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0 || v > 100_000_000)
    return refuse(400, 'invalid_body', { field: key });
  return v;
}
/** Every second step Keeper asks for (a code, a signature, a notary's check) is the one password here. */
export function needPassword(d: Deps, b: Record<string, unknown>, key = 'password') {
  if (b[key] !== d.password) refuse(403, 'wrong_password');
}
export const param = (c: Ctx, name: string) => c.req.param(name) ?? '';

/** The member's own case. Someone else's is the same 404 as one that is not there. A closed case takes no writes. */
export async function ownCase(d: Deps, c: Ctx): Promise<Doc> {
  const found = await d.db.get('member_cases', param(c, 'id'));
  if (!found || found.member_id !== c.get('user').id) return refuse(404, 'not_found');
  if (found.status === 'closed' && c.req.method !== 'GET' && !c.req.path.endsWith('/archive'))
    refuse(409, 'case_closed');
  return found;
}
/** Whether this person or firm was let into the case and has not been let out since. */
export async function hasAccess(d: Deps, caseId: string, grantee: string): Promise<boolean> {
  return (await d.db.list('case_access', { case_id: caseId, grantee_id: grantee, revoked_at: null })).length > 0;
}
export async function audit(d: Deps, who: string, what: string, case_id: string | null = null) {
  await d.db.put('audit_log', { id: uid(), at: now(), who, what, case_id });
}
export function download(bytes: Uint8Array<ArrayBuffer>, type: string, name: string): Response {
  return new Response(bytes, {
    headers: {
      'content-type': type,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'x-content-type-options': 'nosniff',
    },
  });
}
/** A conversation on a case between the member and one other party: opened once, found after that. */
export async function openThread(d: Deps, kase: Doc, party_kind: 'steward' | 'firm', party_id: string): Promise<Doc> {
  const id = `${kase.id}:${party_kind}:${party_id}`;
  const row = {
    id,
    case_id: kase.id,
    member_id: kase.member_id,
    party_kind,
    party_id,
    state: 'open',
    created_at: now(),
  };
  await d.db.insert('case_threads', row);
  return (await d.db.get('case_threads', id))!;
}
export async function sayIn(d: Deps, thread: Doc, author: Doc, text: string): Promise<Doc> {
  return d.db.put('case_thread_messages', {
    id: uid(),
    thread_id: thread.id,
    author_id: author.id,
    author: author.display_name,
    text,
    at: now(),
  });
}
export const threadView = async (d: Deps, thread: Doc) => ({
  thread,
  messages: await d.db.list('case_thread_messages', { thread_id: thread.id }),
});
