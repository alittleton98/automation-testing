'use client';

import Link from 'next/link';
import { useRead, type Json } from '@/lib/api';
import { Loaded } from '@/components/ui';

export default function Home() {
  return (
    <Loaded read={useRead('/member/home')}>
      {(h) => (
        <>
          <h1>Hello, {h.first_name}</h1>
          <div className="card">
            <h2>Coming up</h2>
            {h.deadlines.length ? (
              <ul>
                {h.deadlines.slice(0, 5).map((d: Json) => (
                  <li key={d.case_id + d.id} className={d.days_left <= 2 ? 'text-danger' : ''}>
                    {d.day}: {d.title} ({d.days_left < 0 ? 'passed' : `${d.days_left} days`}, placeholder)
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-mute">Nothing.</p>
            )}
          </div>
          {h.cases.map((c: Json) => (
            <div key={c.id} className="card">
              <h2>
                <Link href={`/case/${c.id}`}>{c.title}</Link>
              </h2>
              <p>
                {c.jurisdiction} · {c.status} · {c.done} of {c.total} done{c.next ? ` · next: ${c.next}` : ''}
              </p>
            </div>
          ))}
          <Link className="btn" href="/case/new">
            Start a new case
          </Link>
        </>
      )}
    </Loaded>
  );
}
