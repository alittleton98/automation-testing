'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { call, useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded, Messages } from '@/components/ui';

export default function People() {
  const { id } = useParams<{ id: string }>();
  const { post } = useSession();
  const base = `/member/case/${id}`;
  const shares = useRead(`${base}/shares`);
  const stewards = useRead('/member/local/stewards');
  const listings = useRead('/member/lawyers');
  const law = useRead(`${base}/lawyers`);
  const texts = useRead(`${base}/text-threads`);
  return (
    <>
      <h1>People on this case</h1>
      <Link href={`/case/${id}`}>Back to the case</Link>
      <div className="card mt-4">
        <h2>Who can see it</h2>
        <Loaded read={shares}>
          {({ shares: rows }) =>
            rows.length ? (
              rows.map((s: Json) => (
                <div key={s.id}>
                  {s.grantee_name} ({s.grantee_kind}){' '}
                  <Act
                    quiet
                    onAct={async () => {
                      await call('DELETE', `${base}/share/${s.grantee_id}`);
                      shares.reload();
                    }}
                  >
                    Stop sharing
                  </Act>
                </div>
              ))
            ) : (
              <p className="text-mute">Only you.</p>
            )
          }
        </Loaded>
        <Loaded read={stewards}>
          {({ stewards: rows }) =>
            rows.length ? (
              <Form
                fields={[
                  {
                    name: 'steward_user_id',
                    label: 'Share with a steward',
                    type: 'select',
                    options: rows.map((s: Json) => [s.id, s.name]),
                  },
                  { name: 'consent', label: 'They may see my case and papers (placeholder consent)', type: 'checkbox' },
                ]}
                submit="Share"
                onSubmit={async (v) => {
                  await post(`${base}/share`, v);
                  shares.reload();
                }}
              />
            ) : (
              <p className="text-mute">Choose your local in Settings to share with a steward.</p>
            )
          }
        </Loaded>
      </div>
      <div className="card">
        <h2>Lawyers</h2>
        <Loaded read={law}>
          {({ requests, packets }) => (
            <>
              {requests.map((r: Json) => (
                <p key={r.id}>
                  {r.firm_name}: asked, {r.status}
                </p>
              ))}
              {packets.map((p: Json) => (
                <div key={p.id}>
                  <p>
                    {p.firm_name} agreement: {p.status.replaceAll('_', ' ')}. {p.text}
                  </p>
                  {p.status === 'offered' ? (
                    <Form
                      fields={[
                        { name: 'name', label: 'Your full name' },
                        { name: 'password', label: 'Password, to sign', type: 'password' },
                      ]}
                      submit="Sign the agreement"
                      onSubmit={async (v) => {
                        await post(`${base}/engagement/${p.id}/sign`, v);
                        law.reload();
                      }}
                    />
                  ) : null}
                </div>
              ))}
            </>
          )}
        </Loaded>
        <Loaded read={listings}>
          {({ listings: rows }) =>
            rows.length ? (
              <Form
                fields={[
                  {
                    name: 'listing_id',
                    label: 'Ask a firm to look',
                    type: 'select',
                    options: rows.map((l: Json) => [l.id, l.name]),
                  },
                  {
                    name: 'consent',
                    label: 'They may see what kind of case it is (placeholder consent)',
                    type: 'checkbox',
                  },
                ]}
                submit="Ask"
                onSubmit={async (v) => {
                  await post(`${base}/review-requests`, v);
                  law.reload();
                }}
              />
            ) : null
          }
        </Loaded>
      </div>
      <div className="card">
        <h2>Group texts</h2>
        <Loaded read={texts}>
          {({ threads }) =>
            threads.map((t: Json) => (
              <div key={t.id} className="mb-3">
                <b>
                  {t.to} ({t.state})
                </b>
                <Messages messages={t.messages} />
              </div>
            ))
          }
        </Loaded>
        <Form
          fields={[
            { name: 'to', label: 'Their number (+1 and ten digits)' },
            { name: 'text', label: 'First text' },
          ]}
          submit="Start a text"
          onSubmit={async (v) => {
            await post(`${base}/text-threads`, v);
            texts.reload();
          }}
        />
      </div>
    </>
  );
}
