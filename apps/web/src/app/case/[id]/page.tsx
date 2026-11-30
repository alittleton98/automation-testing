'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type ChangeEvent } from 'react';
import { call, money, toBase64, useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Err, Form, Loaded } from '@/components/ui';

type Step = { caseId: string; box: Json; reload: () => void };

function Upload({ caseId, box, reload }: Step) {
  const { post } = useSession();
  const [error, setError] = useState<Error | null>(null);
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError(null);
    try {
      await post(`/member/case/${caseId}/document`, {
        name: file.name,
        content_type: file.type,
        data_base64: await toBase64(file),
        box: box.id,
      });
      reload();
    } catch (err) {
      setError(err as Error);
    }
    input.value = '';
  };
  return (
    <label>
      Choose a file
      <input type="file" onChange={(e) => void pick(e)} />
      <Err error={error} />
    </label>
  );
}

function Letter({ caseId, box, reload }: Step) {
  const { post } = useSession();
  const [draft, setDraft] = useState<Json>(null);
  const [ready, setReady] = useState<Json>(null);
  const base = `/member/case/${caseId}`;
  if (!draft)
    return (
      <Form
        fields={[{ name: 'to', label: 'Who it goes to (name and address, or fax number)' }]}
        submit="Draft it"
        onSubmit={async (v) => setDraft({ ...v, ...(await post(`${base}/letters/${box.id}`, v)) })}
      />
    );
  if (!ready)
    return (
      <Form
        fields={[
          { name: 'text', label: 'The letter', type: 'textarea', value: draft.text },
          {
            name: 'channel',
            label: 'How it goes',
            type: 'select',
            options: [
              ['certified', 'Certified mail'],
              ['first_class', 'First class'],
              ['fax', 'Fax'],
            ],
          },
        ]}
        submit="Preview"
        onSubmit={async (v) => {
          const m = { ...v, to: draft.to, kind: box.id };
          const seen = await post(`${base}/mail/preview`, m);
          // One id for this preview, so pressing send twice posts one letter.
          setReady({ ...m, ...seen, request_id: seen.approval.slice(0, 16) + Date.now() });
        }}
      />
    );
  return (
    <>
      <pre className="my-2 whitespace-pre-wrap border border-hair p-3">{ready.text}</pre>
      <Act
        onAct={async () => {
          await post(`${base}/mail`, ready);
          reload();
        }}
      >
        Approve and send ({money(ready.price_cents)}, simulated)
      </Act>
      <Act quiet onAct={async () => setReady(null)}>
        Change it
      </Act>
    </>
  );
}

function Provider({ caseId, reload }: Step) {
  const { post } = useSession();
  const [found, setFound] = useState<Json[]>([]);
  return (
    <>
      <Form
        fields={[{ name: 'q', label: 'Kind of doctor' }]}
        submit="Search"
        onSubmit={async (v) => setFound((await post(`/member/case/${caseId}/providers/search`, v)).providers)}
      />
      {found.map((p) => (
        <Act
          key={p.npi}
          quiet
          onAct={async () => {
            await post(`/member/case/${caseId}/providers/record`, { name: p.name });
            reload();
          }}
        >
          I saw {p.name}
        </Act>
      ))}
    </>
  );
}

function StepBody(s: Step) {
  const { post } = useSession();
  const base = `/member/case/${s.caseId}`;
  const then = async (work: Promise<unknown>) => {
    await work;
    s.reload();
  };
  switch (s.box.kind) {
    case 'paper':
      return <Upload {...s} />;
    case 'letter':
      return <Letter {...s} />;
    case 'contact':
      return <Provider {...s} />;
    case 'sign':
      return (
        <Form
          fields={[
            { name: 'name', label: 'Your full name' },
            { name: 'password', label: 'Password, to sign', type: 'password' },
          ]}
          submit="Sign"
          onSubmit={(v) => then(post(`${base}/sign`, { ...v, document: s.box.id }))}
        />
      );
    default:
      return (
        <Form
          fields={[{ name: 'answer', label: 'Your answer', type: 'textarea' }]}
          submit="Save"
          onSubmit={(v) =>
            then(
              s.box.id === 'what_happened'
                ? post(`${base}/account`, { text: v.answer })
                : post(`${base}/box-event`, { ...v, box: s.box.id }),
            )
          }
        />
      );
  }
}

export default function CasePage() {
  const { id } = useParams<{ id: string }>();
  const { post } = useSession();
  const read = useRead(`/member/case/${id}/workflow`);
  const base = `/member/case/${id}`;
  const then = async (work: Promise<unknown>) => {
    await work;
    read.reload();
  };
  return (
    <Loaded read={read}>
      {({ case: c, workflow: w, documents, mail }) => (
        <>
          <h1>{c.title}</h1>
          <p className="mb-4">
            {c.jurisdiction} · {c.incident_day} · {c.status} · {w.done} of {w.total} done ·{' '}
            <Link href={`/case/${id}/people`}>People</Link> · <Link href={`/case/${id}/messages`}>Messages</Link> ·{' '}
            <Link href={`/case/${id}/loan`}>Loan</Link> · <a href={`/api${base}/bridge-package`}>Download the record</a>
          </p>
          {w.boxes.map((b: Json) => (
            <details key={b.id} className="card" open={b.id === w.next}>
              <summary>
                {b.done ? '✓ ' : ''}
                {b.title}
              </summary>
              <p className="my-2 text-mute">{b.help}</p>
              {b.answer ? <p className="my-2">{b.answer}</p> : null}
              {c.status === 'closed' ? null : (
                <StepBody
                  key={String(b.done) + (c.boxes[b.id]?.done_at ?? '')}
                  caseId={id}
                  box={b}
                  reload={read.reload}
                />
              )}
            </details>
          ))}
          {Object.keys(c.slots).length ? (
            <div className="card">
              <h2>Read from your papers</h2>
              {Object.entries(c.slots).map(([slot, s]: [string, Json]) => (
                <div key={slot} className="mb-2">
                  {slot.replaceAll('_', ' ')}: <b>{s.value}</b> ({s.state}){' '}
                  {s.state === 'read' ? (
                    <>
                      <Act onAct={() => then(post(`${base}/slot/${slot}/confirm`))}>Right</Act>
                      <Act quiet onAct={() => then(post(`${base}/slot/${slot}/reject`))}>
                        Wrong
                      </Act>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          <div className="card">
            <h2>Papers</h2>
            {documents.map((d: Json) => (
              <div key={d.id}>
                <a href={`/api${base}/document/${d.id}`}>{d.name}</a> ({d.kind}){' '}
                <Act quiet onAct={() => then(call('DELETE', `${base}/document/${d.id}`))}>
                  Remove
                </Act>
              </div>
            ))}
            <h2 className="mt-4">Mail</h2>
            {mail.map((m: Json) => (
              <p key={m.id}>
                {m.kind} by {m.channel}: <b>{m.status}</b> {m.tracking_number}
              </p>
            ))}
          </div>
          <div className="card">
            <h2>Record</h2>
            <Form
              fields={[{ name: 'text', label: 'Add a note', type: 'textarea' }]}
              submit="Add"
              onSubmit={(v) => then(post(`${base}/journal`, v))}
            />
            <ul>
              {[...c.events].reverse().map((e: Json, i: number) => (
                <li key={i}>
                  {e.at.slice(0, 16).replace('T', ' ')} · {e.text}
                </li>
              ))}
            </ul>
          </div>
          <Act quiet onAct={() => then(post(`${base}/archive`, { open: c.status === 'closed' }))}>
            {c.status === 'closed' ? 'Reopen the case' : 'Close the case'}
          </Act>
        </>
      )}
    </Loaded>
  );
}
