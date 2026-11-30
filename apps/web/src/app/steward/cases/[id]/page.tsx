'use client';

import { useParams } from 'next/navigation';
import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Form, Loaded, Messages } from '@/components/ui';

export default function StewardCase() {
  const { id } = useParams<{ id: string }>();
  const { post } = useSession();
  const base = `/steward/cases/${id}`;
  const read = useRead(base);
  const thread = useRead(`${base}/thread`);
  return (
    <Loaded read={read}>
      {(c) => (
        <>
          <h1>{c.title}</h1>
          <div className="card">
            <h2>Papers</h2>
            {c.documents.map((d: Json) => (
              <p key={d.id}>
                <a href={`/api${base}/documents/${d.id}`}>{d.name}</a>
              </p>
            ))}
            <h2>Record</h2>
            {c.events.map((e: Json, i: number) => (
              <p key={i}>{e.text}</p>
            ))}
            <Form
              fields={[{ name: 'text', label: 'Add an entry' }]}
              submit="Add"
              onSubmit={async (v) => {
                await post(`${base}/entries`, v);
                read.reload();
              }}
            />
          </div>
          <div className="card">
            <h2>Messages</h2>
            <Loaded read={thread}>{({ messages }) => <Messages messages={messages} />}</Loaded>
            <Form
              fields={[{ name: 'text', label: 'Message' }]}
              submit="Send"
              onSubmit={async (v) => {
                await post(`${base}/thread/messages`, v);
                thread.reload();
              }}
            />
          </div>
        </>
      )}
    </Loaded>
  );
}
