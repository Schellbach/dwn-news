'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useEnbox } from '../lib/enbox-context';
import { shortDid } from '../lib/config';

const TABS = [
  { id: 'top', label: 'Top', href: '/?feed=top' },
  { id: 'new', label: 'New', href: '/?feed=new' },
  { id: 'ask', label: 'Ask', href: '/?feed=ask' },
  { id: 'show', label: 'Show', href: '/?feed=show' },
] as const;

function Tabs() {
  const pathname = usePathname();
  const params = useSearchParams();
  const active = pathname === '/' ? (params.get('feed') ?? 'top') : '';

  return (
    <nav className="flex items-center gap-1 text-sm">
      {TABS.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          className={`rounded-md px-2.5 py-1 transition-colors ${
            active === tab.id
              ? 'bg-ember-500/15 font-semibold text-ember-400'
              : 'text-ink-300 hover:bg-ink-800 hover:text-white'
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export function TopBar() {
  const { status, did, connect, disconnect } = useEnbox();

  return (
    <header className="sticky top-0 z-20 border-b border-ink-800 bg-ink-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-4xl items-center gap-4 px-3 py-2.5 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-bold tracking-tight text-white">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-ember-500 text-sm text-white">▲</span>
          <span>
            DWN<span className="text-ember-500">.NEWS</span>
          </span>
        </Link>

        <Suspense fallback={null}>
          <Tabs />
        </Suspense>

        <div className="ml-auto flex items-center gap-2 text-sm">
          <Link href="/agents" className="rounded-md px-2.5 py-1 text-ink-300 hover:bg-ink-800 hover:text-white">
            Agents
          </Link>
          <Link
            href="/submit"
            className="rounded-md bg-ember-500 px-3 py-1 font-semibold text-white transition-colors hover:bg-ember-600"
          >
            Submit
          </Link>
          {status === 'connected' && did ? (
            <button
              onClick={() => void disconnect()}
              title={`Signed in as ${did} — click to sign out`}
              className="rounded-md border border-ink-700 px-2.5 py-1 font-mono text-xs text-ink-300 hover:border-ember-500 hover:text-white"
            >
              {shortDid(did)}
            </button>
          ) : (
            <button
              onClick={() => void connect()}
              disabled={status === 'connecting'}
              className="rounded-md border border-ink-700 px-2.5 py-1 text-ink-300 hover:border-ember-500 hover:text-white disabled:opacity-50"
            >
              {status === 'connecting' ? 'Unlocking vault…' : 'Sign in'}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
