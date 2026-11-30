'use client';

import { call, useRead, type Json } from '@/lib/api';
import { useSession } from '@/components/Shell';
import { Act, Form, Loaded } from '@/components/ui';

export default function Admin() {
  const { post } = useSession();
  const users = useRead('/admin/users');
  const roles = useRead('/admin/union-roles');
  const locals = useRead('/admin/locals');
  const feedback = useRead('/admin/feedback');
  return (
    <>
      <h1>Admin</h1>
      <div className="card">
        <h2>Union roles</h2>
        <Loaded read={roles}>
          {({ roles: rows }) =>
            rows.map((r: Json) => (
              <div key={r.id}>
                {users.data?.users.find((u: Json) => u.id === r.user_id)?.email ?? r.user_id}: {r.role} at {r.local_id}{' '}
                <Act
                  quiet
                  onAct={async () => {
                    await call('DELETE', `/admin/union-roles/${r.id}`);
                    roles.reload();
                  }}
                >
                  End
                </Act>
              </div>
            ))
          }
        </Loaded>
        <Loaded read={locals}>
          {({ locals: rows }) => (
            <Form
              fields={[
                { name: 'email', label: 'Email', type: 'email' },
                { name: 'local_id', label: 'Local', type: 'select', options: rows.map((l: Json) => [l.id, l.name]) },
                {
                  name: 'role',
                  label: 'Role',
                  type: 'select',
                  options: ['steward', 'business_agent', 'business_manager'].map((r) => [r, r]),
                },
              ]}
              submit="Give the role"
              onSubmit={async (v) => {
                await post('/admin/union-roles', v);
                roles.reload();
                users.reload();
              }}
            />
          )}
        </Loaded>
      </div>
      <div className="card">
        <h2>Accounts</h2>
        <Loaded read={users}>
          {({ users: rows }) =>
            rows.map((u: Json) => (
              <p key={u.id}>
                {u.display_name} ({u.email}) {u.role}
              </p>
            ))
          }
        </Loaded>
      </div>
      <div className="card">
        <h2>Feedback</h2>
        <Loaded read={feedback}>{({ feedback: rows }) => rows.map((f: Json) => <p key={f.id}>{f.text}</p>)}</Loaded>
      </div>
    </>
  );
}
