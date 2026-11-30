'use client';

import Link from 'next/link';
import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded, SecondStep } from '@/components/ui';
import { CaseRows } from '@/components/StewardDesk';

function Desk() {
  const { post } = useSession();
  const inbox = useRead('/firm/inbox');
  const board = useRead('/firm/board');
  const act = async (path: string, body: object = {}) => {
    await post(path, body);
    inbox.reload();
    board.reload();
  };
  return (
    <>
      <p className="mb-4">
        <Link href="/firm/calendar">Calendar</Link> · <Link href="/firm/mail">Mail</Link>
      </p>
      <Loaded read={inbox}>
        {({ requests, packets }) => (
          <div className="card">
            <h2>Requests</h2>
            {requests.map((r: Json) => (
              <div key={r.id} className="mb-2">
                {r.case_title} ({r.jurisdiction}): {r.status}{' '}
                {r.status === 'sent' ? (
                  <>
                    {r.conflicts_clear ? (
                      <Act onAct={() => act(`/firm/requests/${r.id}/accept`)}>Accept</Act>
                    ) : (
                      <Act onAct={() => act(`/firm/requests/${r.id}/clear-conflicts`)}>Conflicts are clear</Act>
                    )}
                    <Act quiet onAct={() => act(`/firm/requests/${r.id}/decline`)}>
                      Decline
                    </Act>
                  </>
                ) : null}
              </div>
            ))}
            <h2>Agreements</h2>
            {packets.map((p: Json) => (
              <div key={p.id}>
                {p.status.replaceAll('_', ' ')}
                {p.status === 'member_signed' ? (
                  <Form
                    fields={[{ name: 'password', label: 'Password, to countersign', type: 'password' }]}
                    submit="Countersign"
                    onSubmit={(v) => act(`/firm/packets/${p.id}/countersign`, v)}
                  />
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Loaded>
      <Loaded read={board}>{({ cases }) => <CaseRows cases={cases} base="/firm/cases" />}</Loaded>
    </>
  );
}

export default function Firm() {
  const me = useRead('/firm/me');
  return (
    <>
      <h1>Firm desk</h1>
      <SecondStep desk="firm" read={me}>
        <Desk />
      </SecondStep>
    </>
  );
}
