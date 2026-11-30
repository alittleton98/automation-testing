'use client';

import { useRouter } from 'next/navigation';
import { useSession } from '@/components/Shell';
import { Form } from '@/components/ui';

const PEOPLE = ['member', 'steward', 'manager', 'lawyer', 'lender', 'admin'];

export default function SignIn() {
  const router = useRouter();
  const { post, reload } = useSession();
  const signIn = async (v: object) => {
    await post('/auth/login', v);
    reload();
    router.push('/');
  };
  return (
    <div className="card">
      <h1>Sign in</h1>
      <p className="text-mute">Simulated: any email works with the one password. A new email makes a new member.</p>
      <Form
        fields={[
          { name: 'email', label: 'Email', type: 'email', value: 'member@sim.test' },
          { name: 'password', label: 'Password', type: 'password' },
        ]}
        submit="Sign in"
        onSubmit={signIn}
      />
      <p className="text-mute">Ready-made people: {PEOPLE.map((p) => `${p}@sim.test`).join(', ')}</p>
    </div>
  );
}
