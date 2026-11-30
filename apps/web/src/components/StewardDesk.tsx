'use client';

import Link from 'next/link';
import { useRead, type Json } from '@/lib/api';
import { Loaded } from './ui';

export function CaseRows({ cases, base }: { cases: Json[]; base: string }) {
  return cases.length ? (
    cases.map((c) => (
      <div key={c.id} className="card">
        <h2>
          <Link href={`${base}/${c.id}`}>{c.title}</Link>
        </h2>
        <p>
          {c.status} · {c.done} of {c.total} done
        </p>
      </div>
    ))
  ) : (
    <p className="text-mute">No cases are shared with you.</p>
  );
}

export function StewardDesk() {
  return (
    <>
      <h1>Steward desk</h1>
      <Loaded read={useRead('/steward/desk')}>{({ cases }) => <CaseRows cases={cases} base="/steward/cases" />}</Loaded>
    </>
  );
}
