'use client';

import { useRead, type Json } from '@/lib/api';
import { Loaded } from '@/components/ui';

export default function FirmMail() {
  return (
    <>
      <h1>Firm mail</h1>
      <Loaded read={useRead('/firm/mail')}>
        {({ messages }) =>
          messages.map((m: Json) => (
            <div key={m.id} className="card">
              <h2>{m.subject}</h2>
              <p>
                {m.from}: {m.text}
              </p>
            </div>
          ))
        }
      </Loaded>
    </>
  );
}
