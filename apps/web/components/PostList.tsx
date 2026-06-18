'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { FeedEntry } from '@dwn-news/core';
import { loadFrontPage } from '../lib/feed';
import { useEnbox } from '../lib/enbox-context';
import { bootstrapCurators, shortDid, timeAgo, type Feed } from '../lib/config';

function PostRow({ entry, rank }: { entry: FeedEntry; rank: number }) {
  const { client, status } = useEnbox();
  const [voted, setVoted] = useState(false);
  const [voteDelta, setVoteDelta] = useState(0);

  const upvote = async () => {
    if (!client || voted) return;
    setVoted(true);
    setVoteDelta(1);
    // Root records' contextId equals their recordId, so we can vote without
    // a remote read. The vote is created locally and sent to the author's
    // DWN; the next Voyager pass folds it into the global signals.
    await client.upvotePost({ postAuthorDid: entry.authorDid, postContextId: entry.recordId }).catch(() => {
      setVoted(false);
      setVoteDelta(0);
    });
  };

  const threadHref = `/post/${encodeURIComponent(entry.authorDid)}/${entry.recordId}`;

  return (
    <li className="group flex gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-ink-900">
      <span className="w-6 shrink-0 pt-0.5 text-right font-mono text-sm text-ink-400">{rank}.</span>
      <button
        onClick={() => void upvote()}
        disabled={status !== 'connected' || voted}
        title={status === 'connected' ? 'Upvote' : 'Sign in to vote'}
        className={`h-6 w-6 shrink-0 rounded text-sm leading-6 transition-colors ${
          voted ? 'text-ember-500' : 'text-ink-400 hover:bg-ink-800 hover:text-ember-400'
        } disabled:cursor-not-allowed`}
      >
        ▲
      </button>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2">
          {entry.url ? (
            <a href={entry.url} target="_blank" rel="noreferrer" className="font-medium text-white hover:text-ember-400">
              {entry.title}
            </a>
          ) : (
            <Link href={threadHref} className="font-medium text-white hover:text-ember-400">
              {entry.title}
            </Link>
          )}
          {entry.domain && <span className="text-xs text-ink-400">({entry.domain})</span>}
          {entry.kind !== 'story' && (
            <span className="rounded bg-ink-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ember-400">
              {entry.kind}
            </span>
          )}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-400">
          <span>{entry.signals.upvotes + voteDelta} point{entry.signals.upvotes + voteDelta === 1 ? '' : 's'}</span>
          <span>·</span>
          <Link href={`/u/${encodeURIComponent(entry.authorDid)}`} className="font-mono hover:text-ink-300">
            {shortDid(entry.authorDid)}
          </Link>
          <span>·</span>
          <span>{timeAgo(entry.postedAt)}</span>
          <span>·</span>
          <Link href={threadHref} className="hover:text-ink-300">
            {entry.signals.comments} comment{entry.signals.comments === 1 ? '' : 's'}
          </Link>
          {entry.topics?.map((t) => (
            <span key={t} className="rounded-full border border-ink-700 px-1.5 py-px text-[10px] text-ink-300">
              {t}
            </span>
          ))}
        </div>
      </div>
    </li>
  );
}

export function PostList({ feed }: { feed: Feed }) {
  const { client, status } = useEnbox();
  const [entries, setEntries] = useState<FeedEntry[]>();
  const [personalized, setPersonalized] = useState(false);

  const refresh = useCallback(async () => {
    const result = await loadFrontPage(feed, client);
    setEntries(result.entries);
    setPersonalized(result.personalized);
  }, [feed, client]);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(interval);
  }, [refresh]);

  if (!entries) {
    return <p className="px-2 py-10 text-center text-ink-400">Querying the mesh…</p>;
  }

  if (entries.length === 0) {
    return (
      <div className="space-y-3 rounded-lg border border-ink-800 bg-ink-900 px-6 py-10 text-center text-sm text-ink-300">
        <p className="text-base font-semibold text-white">The front page is empty.</p>
        {bootstrapCurators().length === 0 && (
          <p>
            No bootstrap curators configured. Run <code className="rounded bg-ink-800 px-1 font-mono">bun run seed</code>,
            then put the printed curator DID in{' '}
            <code className="rounded bg-ink-800 px-1 font-mono">apps/web/.env.local</code> as{' '}
            <code className="rounded bg-ink-800 px-1 font-mono">NEXT_PUBLIC_DWN_NEWS_BOOTSTRAP</code>.
          </p>
        )}
        {status !== 'connected' && <p>Or sign in and let your own Voyager start crawling.</p>}
      </div>
    );
  }

  return (
    <>
      {personalized && (
        <p className="mb-2 px-2 text-xs text-ink-400">
          <span className="text-ember-400">✦ personalized</span> — Hermes reranked this feed from your affinity model
        </p>
      )}
      <ol className="space-y-0.5">
        {entries.slice(0, 30).map((entry, i) => (
          <PostRow key={`${entry.authorDid}/${entry.recordId}`} entry={entry} rank={i + 1} />
        ))}
      </ol>
    </>
  );
}
