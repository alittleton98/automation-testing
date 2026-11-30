'use client';

import { useParams } from 'next/navigation';
import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Loaded } from '@/components/ui';

export default function Local() {
  const { localId } = useParams<{ localId: string }>();
  const { post, desks, user } = useSession();
  const base = `/union/locals/${localId}`;
  const read = useRead(base);
  const act = async (path: string) => {
    await post(`${base}/${path}`);
    read.reload();
  };
  return (
    <Loaded read={read}>
      {({ local, members, roster, clocks }) => (
        <>
          <h1>{local.name}</h1>
          <p className="mb-4">
            {local.international} · {local.state} · {members} members here
          </p>
          <div className="card">
            <h2>Roster</h2>
            {roster.map((r: Json) => (
              <div key={r.id}>
                {r.name}: {r.role.replaceAll('_', ' ')}{' '}
                {desks.manager && r.user_id !== user?.id ? (
                  <Act quiet onAct={() => act(`roster/${r.id}/end`)}>
                    End
                  </Act>
                ) : null}
              </div>
            ))}
          </div>
          <div className="card">
            <h2>Contract clocks</h2>
            {clocks.map((k: Json) => (
              <div key={k.id}>
                {k.title}: {k.days} days.{' '}
                {k.signed_by ? (
                  `Signed by ${k.signed_by}`
                ) : desks.manager ? (
                  <Act onAct={() => act(`clocks/${k.id}/sign`)}>Sign</Act>
                ) : (
                  'Not signed'
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </Loaded>
  );
}
