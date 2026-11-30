'use client';

import { useParams } from 'next/navigation';
import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded } from '@/components/ui';

export default function FirmCase() {
  const { id } = useParams<{ id: string }>();
  const { post } = useSession();
  const base = `/firm/cases/${id}`;
  const read = useRead(base);
  const act = async (path: string, body: object) => {
    await post(`${base}/${path}`, body);
    read.reload();
  };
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
          </div>
          <div className="card">
            <h2>Tasks</h2>
            {c.tasks.map((t: Json) => (
              <div key={t.id}>
                {t.title}{' '}
                <Act quiet onAct={() => act(`tasks/${t.id}`, { done: !t.done })}>
                  {t.done ? 'Done' : 'Mark done'}
                </Act>
              </div>
            ))}
            <Form fields={[{ name: 'title', label: 'New task' }]} submit="Add" onSubmit={(v) => act('tasks', v)} />
            <h2>Notes</h2>
            {c.notes.map((n: Json) => (
              <p key={n.id}>
                {n.by}: {n.text}
              </p>
            ))}
            <Form
              fields={[{ name: 'text', label: 'New note', type: 'textarea' }]}
              submit="Add"
              onSubmit={(v) => act('notes', v)}
            />
          </div>
        </>
      )}
    </Loaded>
  );
}
