'use client';

import { useState } from 'react';
import { call, put, useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded } from '@/components/ui';

const FINISH: Record<string, string> = {
  plaid: 'link',
  truv: 'link',
  epic: 'exchange',
  google: 'exchange',
  microsoft: 'exchange',
};
const NAMES: Record<string, string> = {
  plaid: 'Bank (Plaid)',
  truv: 'Payroll (Truv)',
  epic: 'Medical records (Epic)',
  google: 'Google',
  microsoft: 'Microsoft',
};

export default function Settings() {
  const { user, post, reload } = useSession();
  const connections = useRead('/member/connections');
  const locals = useRead('/member/locals');
  const [places, setPlaces] = useState<Json[]>([]);
  if (!user) return null;
  const then = async (work: Promise<unknown>) => {
    await work;
    reload();
  };
  return (
    <>
      <h1>Settings</h1>
      <div className="card">
        <h2>You</h2>
        <p>{user.email}</p>
        <Form
          fields={[{ name: 'display_name', label: 'Name', value: user.display_name }]}
          submit="Save"
          onSubmit={(v) => then(put('/profile', v))}
        />
        <Form
          fields={[{ name: 'timezone', label: 'Time zone', value: user.timezone }]}
          submit="Save"
          onSubmit={(v) => then(put('/member/timezone', v))}
        />
        <Act quiet onAct={() => then(put('/member/reminders/consent', { on: !user.reminders }))}>
          Reminder emails: {user.reminders ? 'on' : 'off'}
        </Act>
      </div>
      <div className="card">
        <h2>Address</h2>
        {user.address ? (
          <p>
            {user.address.line1}, {user.address.city}, {user.address.state} {user.address.postal_code}
          </p>
        ) : null}
        <Form
          fields={[{ name: 'q', label: 'Search for a street' }]}
          submit="Search"
          onSubmit={async (v) => setPlaces((await post('/member/places/suggest', v)).places)}
        />
        {places.map((p) => (
          <Act
            key={p.place_id}
            quiet
            onAct={() =>
              then(post('/member/places/pick', { place_id: p.place_id }).then((a) => put('/member/address', a)))
            }
          >
            {p.text}
          </Act>
        ))}
        <Form
          fields={[
            { name: 'line1', label: 'Street' },
            { name: 'city', label: 'City' },
            { name: 'state', label: 'State (two letters)' },
            { name: 'postal_code', label: 'ZIP' },
          ]}
          submit="Save the address"
          onSubmit={(v) => then(put('/member/address', v))}
        />
      </div>
      <div className="card">
        <h2>Phone</h2>
        {user.phone ? (
          <>
            <p>
              {user.phone.number}: {user.phone.verified ? 'checked' : 'not checked yet'}
            </p>
            {user.phone.verified ? null : (
              <Form
                fields={[{ name: 'code', label: 'The code (the password)', type: 'password' }]}
                submit="Check it"
                onSubmit={(v) => then(post('/member/phone/check', v))}
              />
            )}
            <Act quiet onAct={() => then(call('DELETE', '/member/phone'))}>
              Remove
            </Act>
          </>
        ) : (
          <Form
            fields={[{ name: 'phone', label: 'Number (+1 and ten digits)' }]}
            submit="Send a code"
            onSubmit={(v) => then(post('/member/phone/start', v))}
          />
        )}
      </div>
      <div className="card">
        <h2>Your local</h2>
        <Loaded read={locals}>
          {({ locals: rows, mine }) => (
            <Form
              fields={[
                {
                  name: 'local_id',
                  label: 'Local',
                  type: 'select',
                  value: mine ?? undefined,
                  options: rows.map((l: Json) => [l.id, l.name]),
                },
              ]}
              submit="Save"
              onSubmit={(v) => then(put('/member/local', v))}
            />
          )}
        </Loaded>
      </div>
      <div className="card">
        <h2>Connections</h2>
        <Loaded read={connections}>
          {({ providers }) =>
            providers.map(({ provider: p, connection: k }: Json) => (
              <div key={p} className="mb-4">
                <b>{NAMES[p]}</b>
                {k ? (
                  <>
                    <p>Connected. {JSON.stringify(k.data)}</p>
                    {['disconnect', 'delete'].map((verb) => (
                      <Act
                        key={verb}
                        quiet
                        onAct={async () => {
                          await post(`/member/connections/${p}/${verb}`);
                          connections.reload();
                        }}
                      >
                        {verb === 'delete' ? 'Disconnect and delete' : 'Disconnect'}
                      </Act>
                    ))}
                  </>
                ) : (
                  <Form
                    fields={[
                      {
                        name: 'password',
                        label: `Password (stands in for ${NAMES[p]}'s own sign-in)`,
                        type: 'password',
                      },
                    ]}
                    submit={`Connect ${p}`}
                    onSubmit={async (v) => {
                      await post(`/member/connections/${p}/${FINISH[p]}`, v);
                      connections.reload();
                    }}
                  />
                )}
              </div>
            ))
          }
        </Loaded>
      </div>
      <div className="card">
        <h2>Feedback</h2>
        <Form
          fields={[{ name: 'text', label: 'Tell us', type: 'textarea' }]}
          submit="Send"
          onSubmit={(v) => post('/feedback/general', v)}
        />
      </div>
    </>
  );
}
