'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useSession } from './Shell';
import type { ApiError, Json } from '@/lib/api';

export function Err({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="my-2 text-danger">
      {error.message}
    </p>
  ) : null;
}

/** Waits for a read. Children get the data only once it is there. */
export function Loaded({
  read,
  children,
}: {
  read: { data: Json; error: ApiError | null };
  children: (data: Json) => ReactNode;
}) {
  if (read.error) return <Err error={read.error} />;
  return read.data ? <>{children(read.data)}</> : <p className="text-mute">Loading…</p>;
}

function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e : new Error('Something went wrong.'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function Act({
  children,
  onAct,
  quiet,
}: {
  children: ReactNode;
  onAct: () => Promise<unknown>;
  quiet?: boolean;
}) {
  const { busy, error, run } = useRun();
  return (
    <span className="mr-2 inline-block">
      <button type="button" className={quiet ? 'btn quiet' : 'btn'} disabled={busy} onClick={() => void run(onAct)}>
        {children}
      </button>
      <Err error={error} />
    </span>
  );
}

export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'password' | 'date' | 'email' | 'textarea' | 'checkbox' | 'select' | 'number';
  options?: [string, string][];
  value?: string;
  optional?: boolean;
}

/** A form whose fields arrive as strings (a checkbox as a boolean). It clears once the send worked. */
export function Form({
  fields,
  submit,
  onSubmit,
}: {
  fields: Field[];
  submit: string;
  onSubmit: (values: Json) => Promise<unknown>;
}) {
  const { busy, error, run } = useRun();
  const go = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries(
      fields.map((f) => [f.name, f.type === 'checkbox' ? data.get(f.name) === 'on' : String(data.get(f.name) ?? '')]),
    );
    if (await run(() => onSubmit(values))) form.reset();
  };
  return (
    <form onSubmit={(e) => void go(e)} className="my-2 space-y-2">
      {fields.map((f) => {
        const common = { name: f.name, required: !f.optional, defaultValue: f.value };
        return (
          <label key={f.name} className={f.type === 'checkbox' ? 'flex items-center gap-2' : 'block'}>
            {f.type === 'checkbox' ? <input type="checkbox" name={f.name} required={!f.optional} /> : null}
            <span>{f.label}</span>
            {f.type === 'textarea' ? (
              <textarea {...common} rows={4} />
            ) : f.type === 'select' ? (
              <select {...common}>
                {f.options?.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            ) : f.type === 'checkbox' ? null : (
              <input {...common} type={f.type ?? 'text'} />
            )}
          </label>
        );
      })}
      <button className="btn" disabled={busy}>
        {submit}
      </button>
      <Err error={error} />
    </form>
  );
}

export function Messages({ messages }: { messages: Json[] }) {
  return messages.length ? (
    <ul className="space-y-1">
      {messages.map((m) => (
        <li key={m.id}>
          <b>{m.author ?? m.from}:</b> {m.text}
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-mute">No messages yet.</p>
  );
}

/** The second step a firm's or lender's desk asks for: the password again. */
export function SecondStep({
  desk,
  read,
  children,
}: {
  desk: 'firm' | 'lending';
  read: { data: Json; error: ApiError | null; reload: () => void };
  children: ReactNode;
}) {
  const { post } = useSession();
  return (
    <Loaded read={read}>
      {(me) =>
        me.second_step ? (
          children
        ) : (
          <div className="card">
            <h2>Second step</h2>
            <p className="text-mute">Keeper asks for an authenticator code here. The skeleton asks for the password.</p>
            <Form
              fields={[{ name: 'code', label: 'Password', type: 'password' }]}
              submit="Open the desk"
              onSubmit={async (v) => {
                await post(`/${desk}/mfa/verify`, v);
                read.reload();
              }}
            />
          </div>
        )
      }
    </Loaded>
  );
}

export function Placeholder({ path }: { path: string }) {
  return (
    <>
      <h1>{path}</h1>
      <div className="card">
        <p>keeper-app has a page here. The skeleton keeps its address and leaves its content out.</p>
      </div>
    </>
  );
}
