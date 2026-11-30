'use client';

import Link from 'next/link';
import { money, toCents, useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Form, Loaded, SecondStep } from '@/components/ui';

function Desk() {
  const { post } = useSession();
  const apps = useRead('/lending/applications');
  const loans = useRead('/lending/loans');
  const act = async (path: string, body: object) => {
    await post(path, body);
    apps.reload();
  };
  return (
    <>
      <Loaded read={apps}>
        {({ applications }) =>
          applications.map((a: Json) => (
            <div key={a.id} className="card">
              <h2>
                {money(a.asked_cents)}, {a.need.replaceAll('_', ' ')}: {a.status}
              </h2>
              {a.status === 'received' ? (
                <>
                  <Form
                    fields={[{ name: 'amount', label: 'Approve (dollars)', value: String(a.asked_cents / 100) }]}
                    submit="Approve"
                    onSubmit={(v) =>
                      act(`/lending/applications/${a.id}/approve`, { approved_cents: toCents(v.amount) })
                    }
                  />
                  <Form
                    fields={[{ name: 'reason', label: 'Deny, with the reason' }]}
                    submit="Deny"
                    onSubmit={(v) => act(`/lending/applications/${a.id}/deny`, v)}
                  />
                </>
              ) : null}
            </div>
          ))
        }
      </Loaded>
      <Loaded read={loans}>
        {({ loans: rows }) =>
          rows.map((l: Json) => (
            <div key={l.id} className="card">
              <Link href={`/lending/loans/${l.id}`}>
                Loan of {money(l.approved_cents)} ({l.status})
              </Link>
            </div>
          ))
        }
      </Loaded>
    </>
  );
}

export default function Lending() {
  const me = useRead('/lending/me');
  return (
    <>
      <h1>Lending desk</h1>
      <SecondStep desk="lending" read={me}>
        <Desk />
      </SecondStep>
    </>
  );
}
