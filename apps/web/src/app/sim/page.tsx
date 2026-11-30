'use client';

import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded } from '@/components/ui';

export default function Sim() {
  const { post } = useSession();
  const read = useRead('/sim/state');
  const act = async (path: string, body: object) => {
    await post(`/sim/${path}`, body);
    read.reload();
  };
  return (
    <>
      <h1>Simulator</h1>
      <p className="mb-4">
        Everything that would have left for an outside service, and the outside world&apos;s side of it.
      </p>
      <Loaded read={read}>
        {(s) => (
          <>
            <div className="card">
              <h2>Mail and fax on the way</h2>
              {s.mail.map((m: Json) => (
                <div key={m.id}>
                  {m.kind} to {m.to}: {m.status}{' '}
                  {['delivered', 'returned', 'failed'].map((status) => (
                    <Act key={status} quiet onAct={() => act('mail', { provider_id: m.provider_id, status })}>
                      {status}
                    </Act>
                  ))}
                </div>
              ))}
            </div>
            <div className="card">
              <h2>A text coming in</h2>
              <p className="text-mute">Open threads: {s.texts.map((t: Json) => t.to).join(', ') || 'none'}</p>
              <Form
                fields={[
                  { name: 'from', label: 'From' },
                  { name: 'text', label: 'Text (STOP stops the thread)' },
                ]}
                submit="Receive"
                onSubmit={(v) => act('text', v)}
              />
            </div>
            <div className="card">
              <h2>Notary</h2>
              {s.notary.map((n: Json) => (
                <Act key={n.id} quiet onAct={() => act('notary', { provider_id: n.id })}>
                  Notarize the {n.item}
                </Act>
              ))}
            </div>
            <div className="card">
              <h2>Scheduled jobs</h2>
              {s.jobs.map((job: string) => (
                <Act key={job} quiet onAct={() => act('job', { job })}>
                  Run {job}
                </Act>
              ))}
            </div>
            <div className="card">
              <h2>Make a service fail or slow down</h2>
              <Form
                fields={[
                  {
                    name: 'vendor',
                    label: 'Service',
                    type: 'select',
                    options: s.vendors.map((v: Json) => [v.id, v.name]),
                  },
                  { name: 'fail_next', label: 'Fail the next … calls', type: 'number', value: '1' },
                  { name: 'latency_ms', label: 'Wait before answering (ms)', type: 'number', value: '0' },
                ]}
                submit="Set"
                onSubmit={(v) => act('control', v)}
              />
              {s.vendors
                .filter((v: Json) => v.fail_next || v.latency_ms)
                .map((v: Json) => (
                  <p key={v.id} className="text-danger">
                    {v.name}: fails next {v.fail_next}, waits {v.latency_ms} ms
                  </p>
                ))}
            </div>
            <div className="card">
              <h2>Calls (the last 100)</h2>
              {s.calls.map((k: Json) => (
                <details key={k.id}>
                  <summary className={k.ok ? '' : 'text-danger'}>
                    {k.at.slice(11, 19)} {k.vendor}.{k.op} {k.ok ? '' : 'failed'}
                  </summary>
                  <pre className="whitespace-pre-wrap">
                    {JSON.stringify({ asked: k.request, answered: k.response }, null, 2)}
                  </pre>
                </details>
              ))}
            </div>
            <details className="card">
              <summary>
                keeper-app routes: {s.coverage.built.length} built, {s.coverage.not_built.length} answer 501
              </summary>
              <pre className="whitespace-pre-wrap">{s.coverage.not_built.join('\n')}</pre>
            </details>
          </>
        )}
      </Loaded>
    </>
  );
}
