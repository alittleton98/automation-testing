'use client';

import { useRead, type Json } from '@/lib/api';
import { Loaded } from './ui';

export function Listings({ kind }: { kind: 'il-comp' | 'feca' }) {
  return (
    <>
      <h1>Lawyers</h1>
      <Loaded read={useRead(`/member/lawyers/${kind}`)}>
        {({ listings }) =>
          listings.length ? (
            listings.map((l: Json) => (
              <div key={l.id} className="card">
                <h2>{l.name}</h2>
                <p className="text-mute">Ask them from a case, under People.</p>
              </div>
            ))
          ) : (
            <p className="text-mute">No one is listed.</p>
          )
        }
      </Loaded>
    </>
  );
}
