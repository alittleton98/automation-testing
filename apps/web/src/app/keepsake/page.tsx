'use client';

import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Form, Loaded } from '@/components/ui';

export default function Keepsake() {
  const { post } = useSession();
  const read = useRead('/member/keepsake');
  return (
    <>
      <h1>Keepsake</h1>
      <div className="card">
        <Form
          fields={[{ name: 'text', label: 'Write something to keep', type: 'textarea' }]}
          submit="Keep it"
          onSubmit={async (v) => {
            await post('/member/keepsake/entry', v);
            read.reload();
          }}
        />
      </div>
      <Loaded read={read}>
        {({ entries }) =>
          entries.map((e: Json) => (
            <div key={e.id} className="card">
              <p className="text-mute">{e.at.slice(0, 10)}</p>
              <p className="whitespace-pre-wrap">{e.text}</p>
            </div>
          ))
        }
      </Loaded>
    </>
  );
}
