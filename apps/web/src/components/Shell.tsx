'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { post, useRead, type Json } from '@/lib/api';
import { Act, Err } from './ui';
import { AskBar } from './AskBar';

interface Session {
  user: Json;
  desks: Record<string, boolean>;
  reload: () => void;
  post: typeof post;
}
const Ctx = createContext<Session>({ user: null, desks: {}, reload: () => {}, post });
export const useSession = () => useContext(Ctx);

/** Pages that open without signing in, as in keeper-app. */
const PUBLIC = ['/signin', '/terms', '/privacy', '/sms-terms', '/reset-password', '/text-consent'];

export function Shell({ children }: { children: ReactNode }) {
  const { data, error, reload } = useRead('/profile');
  const path = usePathname();
  const router = useRouter();
  const desks: Record<string, boolean> = useMemo(() => data?.desks ?? {}, [data]);
  const session = useMemo(() => ({ user: data?.user ?? null, desks, reload, post }), [data, desks, reload]);

  const links: [string, string][] = data
    ? [
        ['/', 'Home'],
        ['/calendar', 'Calendar'],
        ['/library', 'Library'],
        ['/keepsake', 'Keepsake'],
        ['/safety-net', 'Safety Net'],
        ...(desks.steward
          ? ([
              ['/steward', 'Steward'],
              ['/union', 'Union'],
            ] as [string, string][])
          : []),
        ...(desks.firm ? ([['/firm', 'Firm']] as [string, string][]) : []),
        ...(desks.lender ? ([['/lending', 'Lending']] as [string, string][]) : []),
        ...(desks.admin ? ([['/admin', 'Admin']] as [string, string][]) : []),
        ['/settings', 'Settings'],
        ['/sim', 'Simulator'],
      ]
    : [];

  const signedOut = error?.status === 401;
  let body: ReactNode = children;
  if (!PUBLIC.includes(path)) {
    if (signedOut)
      body = (
        <div className="card">
          <h1>Keeper</h1>
          <p className="mb-4">A simulated skeleton. Sign in to look around.</p>
          <Link className="btn" href="/signin">
            Sign in
          </Link>
        </div>
      );
    else if (error) body = <Err error={error} />;
    else if (!data) body = <p className="text-mute">Loading…</p>;
    else if (!data.user.terms_at)
      body = (
        <div className="card">
          <h1>Terms</h1>
          <p className="mb-4">Placeholder terms. Nothing here is real, and nothing is sent anywhere.</p>
          <Act
            onAct={async () => {
              await post('/member/terms/accept');
              reload();
            }}
          >
            I accept
          </Act>
        </div>
      );
  }

  return (
    <Ctx.Provider value={session}>
      <p className="bg-ink px-4 py-1 text-center text-white">Simulated skeleton. No real law, vendors or sends.</p>
      <header className="border-b border-hair bg-surface">
        <nav className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <b>Keeper</b>
          {links.map(([href, label]) => (
            <Link key={href} href={href} className={path === href ? 'font-bold' : ''}>
              {label}
            </Link>
          ))}
          {data ? (
            <button
              className="ml-auto underline"
              onClick={() =>
                void post('/auth/logout').then(() => {
                  router.push('/signin');
                  reload();
                })
              }
            >
              Sign out {data.user.display_name}
            </button>
          ) : null}
        </nav>
      </header>
      <main key={data?.user?.id ?? 'out'} className="mx-auto max-w-4xl px-4 py-6">
        {body}
      </main>
      {data?.user?.terms_at ? <AskBar /> : null}
    </Ctx.Provider>
  );
}
