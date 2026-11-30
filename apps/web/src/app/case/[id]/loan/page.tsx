'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { money, toCents, useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Form, Loaded } from '@/components/ui';

export default function Loan() {
  const { id } = useParams<{ id: string }>();
  const { post } = useSession();
  const read = useRead(`/member/case/${id}/loan`);
  const base = `/member/case/${id}/loan`;
  const then = async (work: Promise<unknown>) => {
    await work;
    read.reload();
  };
  return (
    <>
      <h1>Loan</h1>
      <Link href={`/case/${id}`}>Back to the case</Link>
      <Loaded read={read}>
        {({ lender, applications, loan }) => {
          const last = applications.at(-1);
          const open = last && ['received', 'approved'].includes(last.status);
          return (
            <div className="card mt-4">
              <h2>{lender?.name ?? 'No lender'}</h2>
              {loan ? (
                <>
                  <p>
                    {money(loan.approved_cents)} approved, {money(loan.drawn_cents)} drawn, {money(loan.paid_cents)}{' '}
                    paid, {loan.apr_bps / 100}% ({loan.status}
                    {loan.paused ? ', draws paused' : ''})
                  </p>
                  <Form
                    fields={[{ name: 'amount', label: 'Draw (dollars)' }]}
                    submit="Draw"
                    onSubmit={(v) => then(post(`${base}/draw`, { cents: toCents(v.amount) }))}
                  />
                  <Form
                    fields={[{ name: 'text', label: 'Trouble paying? Say why' }]}
                    submit="Ask for help"
                    onSubmit={(v) => then(post(`${base}/hardship`, v))}
                  />
                </>
              ) : last ? (
                <p>
                  Application for {money(last.asked_cents)}: {last.status} {last.reason ?? ''}
                </p>
              ) : null}
              {!loan && last?.status === 'approved' ? (
                <Form
                  fields={[
                    {
                      name: 'password',
                      label: `Password, to accept ${money(last.offer.approved_cents)} at ${last.offer.apr_bps / 100}%`,
                      type: 'password',
                    },
                  ]}
                  submit="Accept the offer"
                  onSubmit={(v) => then(post(`${base}/offer/accept`, v))}
                />
              ) : null}
              {!loan && !open && lender ? (
                <Form
                  fields={[
                    { name: 'amount', label: `How much (dollars, up to ${money(lender.policy.max_cents)})` },
                    {
                      name: 'need',
                      label: 'Why',
                      type: 'select',
                      options: [
                        ['wage_gap', 'Wage gap'],
                        ['decision_window', 'Waiting on a decision'],
                        ['stopped', 'Payments stopped'],
                        ['denied', 'Denied'],
                      ],
                    },
                    {
                      name: 'consent',
                      label: 'The lender may see this application (placeholder consent)',
                      type: 'checkbox',
                    },
                  ]}
                  submit="Apply"
                  onSubmit={(v: Json) =>
                    then(post(`${base}/apply`, { need: v.need, consent: v.consent, asked_cents: toCents(v.amount) }))
                  }
                />
              ) : null}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}
