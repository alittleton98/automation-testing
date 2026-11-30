'use client';

import Link from 'next/link';
import { useRead, type Json } from '@/lib/api';
import { Loaded } from '@/components/ui';

export default function Union() {
  return (
    <>
      <h1>Your locals</h1>
      <Loaded read={useRead('/union/locals/mine')}>
        {({ locals }) =>
          locals.map((l: Json) => (
            <div key={l.id} className="card">
              <Link href={`/union/${l.id}`}>{l.name}</Link>
            </div>
          ))
        }
      </Loaded>
    </>
  );
}
