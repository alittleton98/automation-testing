'use client';

import { useRouter } from 'next/navigation';
import { useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Form, Loaded } from '@/components/ui';

const STATES = ['IL', 'IN', 'MI', 'OH', 'PA', 'TX', 'CA', 'NY', 'FL', 'US'];

export default function NewCase() {
  const router = useRouter();
  const { post } = useSession();
  return (
    <div className="card">
      <h1>Start a new case</h1>
      <Loaded read={useRead('/member/home')}>
        {(h: Json) => (
          <Form
            fields={[
              {
                name: 'matter',
                label: 'What it is about',
                type: 'select',
                options: Object.entries(h.matters) as [string, string][],
              },
              {
                name: 'jurisdiction',
                label: 'State (US for federal)',
                type: 'select',
                options: STATES.map((s) => [s, s]),
              },
              { name: 'incident_day', label: 'The day it happened', type: 'date', value: h.today },
              { name: 'what_happened', label: 'What happened', type: 'textarea', optional: true },
            ]}
            submit="Start"
            onSubmit={async (v) => router.push(`/case/${(await post('/member/case', v)).id}`)}
          />
        )}
      </Loaded>
    </div>
  );
}
