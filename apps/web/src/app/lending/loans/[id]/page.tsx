'use client';

import { useParams } from 'next/navigation';
import { money, toCents, useRead } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded } from '@/components/ui';

export default function LenderLoan() {
  const { id } = useParams<{ id: string }>();
  const { post } = useSession();
  const base = `/lending/loans/${id}`;
  const read = useRead(base);
  const act = async (path: string, body: object = {}) => {
    await post(`${base}/${path}`, body);
    read.reload();
  };
  return (
    <Loaded read={read}>
      {(l) => (
        <>
          <h1>Loan</h1>
          <div className="card">
            <p>
              {money(l.approved_cents)} approved, {money(l.drawn_cents)} drawn, {money(l.paid_cents)} paid ({l.status})
            </p>
            <Form
              fields={[{ name: 'amount', label: 'Payment (dollars)' }]}
              submit="Record"
              onSubmit={(v) => act('payments', { cents: toCents(v.amount) })}
            />
            <Act quiet onAct={() => act(`draws/${l.paused ? 'resume' : 'pause'}`)}>
              {l.paused ? 'Resume draws' : 'Pause draws'}
            </Act>
            <Act quiet onAct={() => act('close-paid')}>
              Close as paid
            </Act>
          </div>
        </>
      )}
    </Loaded>
  );
}
