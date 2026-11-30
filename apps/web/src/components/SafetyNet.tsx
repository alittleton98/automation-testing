'use client';

import { useRead } from '@/lib/api';
import { useSession } from './Shell';
import { Form, Loaded } from './ui';

const NAMES: Record<string, string> = {
  will: 'Will',
  'poa-property': 'Power of attorney for property',
  'health-care-poa': 'Health care power of attorney',
};

export function SafetyNet({ items }: { items: string[] }) {
  const { post } = useSession();
  const read = useRead('/member/safety-net');
  return (
    <>
      <h1>Safety Net</h1>
      <Loaded read={read}>
        {(data) =>
          items.map((item) => {
            const held = data.items[item];
            return (
              <div key={item} className="card">
                <h2>{NAMES[item]}</h2>
                {held ? (
                  <p>
                    Signed {held.signed_at.slice(0, 10)}.{' '}
                    {held.notarized
                      ? 'Notarized.'
                      : held.notary
                        ? 'Waiting for the notary (finish it in the Simulator).'
                        : ''}
                  </p>
                ) : null}
                <Form
                  fields={[
                    { name: 'text', label: 'Your wishes (placeholder document)', type: 'textarea', value: held?.text },
                    { name: 'notarize', label: 'Ask the notary too', type: 'checkbox', optional: true },
                    { name: 'password', label: 'Password, to sign', type: 'password' },
                  ]}
                  submit="Sign and save"
                  onSubmit={async (v) => {
                    await post(`/member/safety-net/${item}`, v);
                    read.reload();
                  }}
                />
              </div>
            );
          })
        }
      </Loaded>
    </>
  );
}
