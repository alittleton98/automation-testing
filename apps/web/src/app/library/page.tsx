'use client';

import { useRead, type Json } from '@/lib/api';
import { Loaded } from '@/components/ui';

export default function Library() {
  return (
    <>
      <h1>Library</h1>
      <Loaded read={useRead('/member/mail')}>
        {({ pieces }) =>
          pieces.length ? (
            pieces.map((p: Json) => (
              <div key={p.id} className="card">
                <h2>{p.kind.replaceAll('_', ' ')}</h2>
                <p>
                  To {p.to} by {p.channel}: {p.status}
                </p>
                <a href={`/api/member/case/${p.case_id}/mail/${encodeURIComponent(p.id)}/verify`}>Download</a>
              </div>
            ))
          ) : (
            <p className="text-mute">No letters yet.</p>
          )
        }
      </Loaded>
    </>
  );
}
