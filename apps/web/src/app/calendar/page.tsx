'use client';

import { call, useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded } from '@/components/ui';

export default function Calendar() {
  const { post } = useSession();
  const read = useRead('/member/calendar');
  return (
    <>
      <h1>Calendar</h1>
      <Loaded read={read}>
        {({ deadlines, events }) => (
          <div className="card">
            {deadlines.map((d: Json) => (
              <p key={d.case_id + d.id}>
                <b>{d.day}</b> {d.title}, {d.case_title} (placeholder)
              </p>
            ))}
            {events.map((e: Json) => (
              <div key={e.id}>
                <b>{e.day}</b> {e.title} ({e.source}){' '}
                <Act
                  quiet
                  onAct={async () => {
                    await call('DELETE', `/member/calendar/event/${encodeURIComponent(e.id)}`);
                    read.reload();
                  }}
                >
                  Remove
                </Act>
              </div>
            ))}
          </div>
        )}
      </Loaded>
      <div className="card">
        <Form
          fields={[
            { name: 'day', label: 'Day', type: 'date' },
            { name: 'title', label: 'What' },
          ]}
          submit="Add It"
          onSubmit={async (v) => {
            await post('/member/calendar/event', v);
            read.reload();
          }}
        />
        <a href="/api/member/calendar/ics" download>
          Download as a calendar file
        </a>
      </div>
    </>
  );
}
