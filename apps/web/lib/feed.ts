'use client';

import {
  fetchMergedFrontPage,
  hotness,
  personalScore,
  type FeedEntry,
  type NewsClient,
} from '@dwn-news/core';
import type { AffinityData, CuratedEntryData } from '@dwn-news/protocols';
import { bootstrapCurators, type Feed } from './config';
import { getAnonymousDwn } from './enbox-context';

/**
 * Front-page assembly — the read side of the discovery pipeline.
 *
 *  1. GLOBAL: merge published snapshots from bootstrap curators (anonymous,
 *     works logged-out) with the user's own Voyager index when connected.
 *  2. PERSONAL: when Hermes has an affinity model, rerank with
 *     personalScore (topic/domain/author affinity + followed boost).
 */
export async function loadFrontPage(feed: Feed, client?: NewsClient): Promise<{ entries: FeedEntry[]; personalized: boolean }> {
  const byUri = new Map<string, FeedEntry>();

  // Curator snapshots (the global mesh view).
  const curators = bootstrapCurators();
  if (curators.length > 0) {
    try {
      const dwn = await getAnonymousDwn();
      for (const entry of await fetchMergedFrontPage(dwn, curators, feed)) {
        byUri.set(`${entry.authorDid}/${entry.recordId}`, entry);
      }
    } catch {
      // offline / unreachable curators — fall through to local index
    }
  }

  // The user's own Voyager index (offline-first: works with zero curators).
  if (client) {
    try {
      const { records } = await client.index.records.query('entry', { pagination: { limit: 500 } });
      const now = Date.now();
      for (const r of records) {
        const entry: CuratedEntryData | undefined = await r.data.json().catch(() => undefined);
        if (!entry) continue;
        if (feed === 'ask' && entry.kind !== 'ask') continue;
        if (feed === 'show' && entry.kind !== 'show') continue;
        entry.score = hotness(entry.signals, entry.postedAt, now);
        const uri = `${entry.authorDid}/${entry.recordId}`;
        const existing = byUri.get(uri);
        if (!existing || entry.signals.upvotes >= existing.signals.upvotes) {
          byUri.set(uri, { ...entry, curators: existing?.curators ?? ['local'] });
        }
      }
    } catch {
      // local index empty until Voyager's first pass
    }
  }

  const entries = [...byUri.values()];

  // Hermes personalization.
  let personalized = false;
  if (client && feed === 'top') {
    const affinity = await loadAffinity(client);
    if (affinity && Object.keys(affinity.topics).length > 0) {
      const now = Date.now();
      for (const e of entries) e.personal = personalScore(e, { affinity }, now);
      personalized = true;
    }
  }

  entries.sort((a, b) => {
    if (feed === 'new') return Date.parse(b.postedAt) - Date.parse(a.postedAt);
    if (personalized) return (b.personal ?? 0) - (a.personal ?? 0);
    return b.score - a.score;
  });

  return { entries, personalized };
}

export async function loadAffinity(client: NewsClient): Promise<AffinityData | undefined> {
  try {
    const { records } = await client.agentState.records.query('affinity', { pagination: { limit: 1 } });
    return records[0] ? await records[0].data.json() : undefined;
  } catch {
    return undefined;
  }
}

// ── Anonymous thread reads (logged-out post pages) ───────────────────────────

export interface AnonComment {
  id: string;
  author: string;
  text: string;
  parentCommentId?: string;
  createdAt: string;
}

export interface AnonThread {
  title: string;
  url?: string;
  text?: string;
  kind: string;
  topics?: string[];
  domain?: string;
  author: string;
  contextId: string;
  createdAt: string;
  votes: number;
  voters: Set<string>;
  comments: AnonComment[];
}

const NEWS_PROTOCOL = 'https://dwn.news/protocols/news';

export async function loadThreadAnonymously(authorDid: string, recordId: string): Promise<AnonThread | null> {
  const dwn = await getAnonymousDwn();

  const { records: posts } = await dwn.records.query({
    from: authorDid,
    filter: { protocol: NEWS_PROTOCOL, protocolPath: 'post', recordId },
  });
  const post = posts?.[0];
  if (!post) return null;
  const data = await post.data.json();

  const [{ records: comments }, { records: votes }] = await Promise.all([
    dwn.records.query({
      from: authorDid,
      filter: { protocol: NEWS_PROTOCOL, protocolPath: 'post/comment', contextId: post.contextId },
    }),
    dwn.records.query({
      from: authorDid,
      filter: { protocol: NEWS_PROTOCOL, protocolPath: 'post/vote', contextId: post.contextId },
    }),
  ]);

  const voters = new Set<string>((votes ?? []).map((v: any) => v.author));
  const parsedComments: AnonComment[] = [];
  for (const c of comments ?? []) {
    const cd = await c.data.json().catch(() => undefined);
    if (!cd) continue;
    parsedComments.push({
      id: c.id,
      author: c.author,
      text: cd.text,
      parentCommentId: cd.parentCommentId,
      createdAt: c.dateCreated,
    });
  }
  parsedComments.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  return {
    title     : data.title,
    url       : data.url,
    text      : data.text,
    kind      : data.kind,
    topics    : data.topics,
    domain    : data.domain,
    author    : post.author,
    contextId : post.contextId,
    createdAt : post.dateCreated,
    votes     : voters.size,
    voters,
    comments  : parsedComments,
  };
}
