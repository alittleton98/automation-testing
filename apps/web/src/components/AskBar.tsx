'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { post, type Json } from '@/lib/api';
import { Form } from './ui';

export function AskBar() {
  const route = usePathname();
  const [answer, setAnswer] = useState<Json>(null);
  return (
    <footer className="mx-auto max-w-4xl px-4 pb-8">
      <div className="card">
        <h2>Ask the assistant</h2>
        <Form
          fields={[{ name: 'text', label: 'Your question' }]}
          submit="Ask"
          onSubmit={async (v) => setAnswer(await post('/member/assistant/turn', { ...v, route }))}
        />
        {answer ? (
          <p role="status">
            {answer.text} {answer.navigate ? <Link href={answer.navigate}>Open it</Link> : null}
          </p>
        ) : null}
      </div>
    </footer>
  );
}
