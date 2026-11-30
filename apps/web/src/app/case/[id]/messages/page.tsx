'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded, Messages } from '@/components/ui';

export default function CaseMessages() {
  const { id } = useParams<{ id: string }>();
  const { post } = useSession();
  const read = useRead('/member/messages');
  const shares = useRead(`/member/case/${id}/shares`);
  const path = (kind: string) => `/member/case/${id}/${kind === 'firm' ? 'firm-threads' : 'threads'}`;
  return (
    <>
      <h1>Messages</h1>
      <Link href={`/case/${id}`}>Back to the case</Link>
      <Loaded read={read}>
        {({ threads }) => {
          const here = threads.filter((t: Json) => t.case_id === id);
          return (
            <>
              {here.map((t: Json) => (
                <div key={t.id} className="card mt-4">
                  <h2>{t.party_kind === 'firm' ? 'Your lawyer' : 'Your steward'}</h2>
                  <Messages messages={t.messages} />
                  <Form
                    fields={[{ name: 'text', label: 'Message' }]}
                    submit="Send"
                    onSubmit={async (v) => {
                      await post(`${path(t.party_kind)}/${encodeURIComponent(t.id)}/messages`, v);
                      read.reload();
                    }}
                  />
                </div>
              ))}
              <Loaded read={shares}>
                {({ shares: rows }) =>
                  rows
                    .filter((s: Json) => !here.some((t: Json) => t.party_id === s.grantee_id))
                    .map((s: Json) => (
                      <Act
                        key={s.id}
                        quiet
                        onAct={async () => {
                          await post(path(s.grantee_kind), { party_id: s.grantee_id });
                          read.reload();
                        }}
                      >
                        Write to {s.grantee_name}
                      </Act>
                    ))
                }
              </Loaded>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
