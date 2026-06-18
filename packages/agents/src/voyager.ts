import { SocialGraphProtocol } from '@enbox/protocols';
import {
  hotness,
  reputation,
  scoreBucket,
  bootstrapDids,
} from '@dwn-news/core';
import {
  postUri,
  parsePostUri,
  type CuratedEntryData,
  type EntrySignals,
  type PostData,
  type SnapshotData,
} from '@dwn-news/protocols';
import {
  enqueueTask,
  loadCheckpoint,
  loopForever,
  mirrorToMemoryd,
  type AgentContext,
} from './runtime';

/**
 * Voyager — Discovery, Indexing & Propagation.
 *
 * Each pass:
 *   1. DISCOVER  — assemble the source set: self, SocialGraph friends,
 *                  curator peers, bootstrap seeds, gossiped submissions,
 *                  and every author seen on previous passes.
 *   2. CRAWL     — pull public `post` records (plus votes/comments) from
 *                  each source DWN since the per-source cursor.
 *   3. SCORE     — Sybil-weighted hotness: votes are weighted by voter
 *                  reputation (graph distance + karma + account age).
 *   4. INDEX     — upsert pointer `entry` records and squash per-feed
 *                  `snapshot` records into our own DWN (published).
 *   5. PROPAGATE — enqueue gossip tasks so OpenClaw pushes our best finds
 *                  to community relays; record curator `peer`s we learned of.
 */

const MAX_POSTS_PER_SOURCE = 50;
const SNAPSHOT_SIZE = 30;
const FEEDS = ['top', 'new', 'ask', 'show'] as const;

export async function runVoyagerOnce(ctx: AgentContext): Promise<void> {
  const checkpoint = await loadCheckpoint(ctx, 'voyager');
  const cp = checkpoint.data;
  cp.karma ??= {};
  cp.firstSeen ??= {};
  cp.stats ??= {};

  const friends = await friendDids(ctx);
  const sources = await discoverSources(ctx, friends, cp.firstSeen);
  ctx.log(`crawling ${sources.size} source DWN(s)`);

  const entries = new Map<string, CuratedEntryData>();
  let crawled = 0;

  for (const source of sources) {
    try {
      crawled += await crawlSource(ctx, source, friends, cp, entries);
    } catch (err) {
      ctx.log(`crawl failed for ${source.slice(0, 32)}…`, (err as Error).message);
    }
  }

  const upserted = await upsertEntries(ctx, entries);
  await writeSnapshots(ctx);
  await propagate(ctx, entries);

  cp.stats.lastCrawledPosts = crawled;
  cp.stats.indexedEntries = (cp.stats.indexedEntries ?? 0) + upserted;
  await checkpoint.save();

  if (crawled > 0) {
    await enqueueTask(ctx, {
      type: 'rerank-feed', assignee: 'hermes', requestedBy: 'voyager',
      payload: { reason: 'index-updated', crawled },
    });
  }
  await mirrorToMemoryd({ kind: 'voyager-pass', note: `${crawled} posts, ${upserted} entries` });
  ctx.log(`pass done: ${crawled} posts crawled, ${upserted} entries upserted`);
}

export async function voyagerLoop(ctx: AgentContext, intervalMs = 60_000): Promise<never> {
  return loopForever('voyager', intervalMs, () => runVoyagerOnce(ctx));
}

// ── Discovery ────────────────────────────────────────────────────────────────

async function friendDids(ctx: AgentContext): Promise<Set<string>> {
  const social = ctx.enbox.using(SocialGraphProtocol);
  const { records } = await social.records.query('friend').catch(() => ({ records: [] as any[] }));
  const dids = new Set<string>();
  for (const r of records) {
    const data = await r.data.json().catch(() => undefined);
    if (data?.did) dids.add(data.did);
  }
  return dids;
}

async function discoverSources(
  ctx: AgentContext,
  friends: Set<string>,
  firstSeen: Record<string, string>,
): Promise<Set<string>> {
  const sources = new Set<string>([ctx.did, ...friends, ...bootstrapDids()]);

  // Curator peers we've recorded (gossip mesh, one hop per pass).
  const { records: peers } = await ctx.client.index.records.query('peer').catch(() => ({ records: [] as any[] }));
  for (const r of peers) {
    const data = await r.data.json().catch(() => undefined);
    if (data?.did) sources.add(data.did);
  }

  // Gossiped submissions: other nodes suggesting posts to us. The author DID
  // becomes a crawl source — we verify the post in THEIR DWN, never trust
  // the submission payload itself.
  const { records: submissions } = await ctx.client.index.records.query('submission').catch(() => ({ records: [] as any[] }));
  for (const r of submissions) {
    const data = await r.data.json().catch(() => undefined);
    if (data?.postUri) sources.add(parsePostUri(data.postUri).authorDid);
  }

  // Graph expansion: every author observed on previous passes.
  for (const did of Object.keys(firstSeen)) sources.add(did);

  // Env override for quick testing: comma-separated DIDs.
  for (const did of (process.env.DWN_NEWS_CRAWL_DIDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    sources.add(did);
  }
  return sources;
}

// ── Crawl + score ────────────────────────────────────────────────────────────

async function crawlSource(
  ctx: AgentContext,
  source: string,
  friends: Set<string>,
  cp: { karma?: Record<string, number>; firstSeen?: Record<string, string> },
  entries: Map<string, CuratedEntryData>,
): Promise<number> {
  const isSelf = source === ctx.did;
  const { records: posts } = await ctx.client.news.records.query('post', {
    ...(isSelf ? {} : { from: source }),
    pagination: { limit: MAX_POSTS_PER_SOURCE },
  });

  const now = Date.now();
  const karma = cp.karma!;
  const firstSeen = cp.firstSeen!;

  for (const post of posts) {
    const data: PostData | undefined = await post.data.json().catch(() => undefined);
    if (!data?.title || !data.kind) continue;

    const author = post.author;
    firstSeen[author] ??= new Date().toISOString();

    const [{ records: votes }, { records: comments }] = await Promise.all([
      ctx.client.news.records.query('post/vote', {
        ...(isSelf ? {} : { from: source }),
        filter: { parentContextId: post.contextId },
      }).catch(() => ({ records: [] as any[] })),
      ctx.client.news.records.query('post/comment', {
        ...(isSelf ? {} : { from: source }),
        filter: { parentContextId: post.contextId },
      }).catch(() => ({ records: [] as any[] })),
    ]);

    // One vote per DID: distinct authors only, each weighted by reputation.
    const voters = new Set<string>();
    let weightedUpvotes = 0;
    for (const vote of votes) {
      if (voters.has(vote.author)) continue;
      voters.add(vote.author);
      firstSeen[vote.author] ??= new Date().toISOString();
      weightedUpvotes += reputation({
        hopDistance : vote.author === ctx.did ? 0 : friends.has(vote.author) ? 1 : 2,
        karma       : karma[vote.author] ?? 0,
        firstSeenAt : firstSeen[vote.author],
      }, now);
    }

    const commenters = new Set<string>();
    for (const c of comments) {
      commenters.add(c.author);
      firstSeen[c.author] ??= new Date().toISOString();
    }

    const signals: EntrySignals = {
      upvotes         : voters.size,
      commenters      : commenters.size,
      comments        : comments.length,
      weightedUpvotes : Math.round(weightedUpvotes * 100) / 100,
      firstSeenAt     : firstSeen[author],
    };

    const uri = postUri(author, post.id);
    const existing = entries.get(uri);
    const entry: CuratedEntryData = {
      authorDid : author,
      recordId  : post.id,
      title     : data.title,
      kind      : data.kind,
      postedAt  : post.dateCreated,
      score     : hotness(signals, post.dateCreated, now),
      signals,
      ...(data.url ? { url: data.url } : {}),
      ...(data.domain ? { domain: data.domain } : {}),
      ...(data.topics?.length ? { topics: data.topics } : {}),
    };
    // Same post may be reachable through several sources — keep best signals.
    if (!existing || entry.signals.upvotes >= existing.signals.upvotes) {
      entries.set(uri, entry);
    }

    // Karma: authors accumulate the weighted upvotes their posts earn.
    karma[author] = Math.max(karma[author] ?? 0, weightedUpvotes);
  }

  return posts.length;
}

// ── Index ────────────────────────────────────────────────────────────────────

async function upsertEntries(ctx: AgentContext, entries: Map<string, CuratedEntryData>): Promise<number> {
  let upserted = 0;
  for (const [uri, entry] of entries) {
    const tags = {
      postUri     : uri,
      kind        : entry.kind,
      scoreBucket : scoreBucket(entry.score),
      ...(entry.domain ? { domain: entry.domain } : {}),
      ...(entry.topics?.length ? { topics: entry.topics } : {}),
    };
    const { records: existing } = await ctx.client.index.records.query('entry', {
      filter: { tags: { postUri: uri } },
      pagination: { limit: 1 },
    });
    if (existing[0]) {
      await existing[0].update({ data: entry, tags });
    } else {
      await ctx.client.index.records.create('entry', { data: entry, tags, published: true });
      upserted += 1;
    }
  }
  return upserted;
}

async function writeSnapshots(ctx: AgentContext): Promise<void> {
  const { records } = await ctx.client.index.records.query('entry', {
    pagination: { limit: 500 },
  });
  const all: CuratedEntryData[] = [];
  const now = Date.now();
  for (const r of records) {
    const entry = await r.data.json().catch(() => undefined);
    if (!entry) continue;
    // Re-score at snapshot time so gravity keeps pulling old stories down
    // even between crawls.
    entry.score = hotness(entry.signals, entry.postedAt, now);
    all.push(entry);
  }

  for (const feed of FEEDS) {
    const filtered =
      feed === 'ask'  ? all.filter((e) => e.kind === 'ask') :
      feed === 'show' ? all.filter((e) => e.kind === 'show') :
      all;
    const sorted = [...filtered].sort((a, b) =>
      feed === 'new'
        ? Date.parse(b.postedAt) - Date.parse(a.postedAt)
        : b.score - a.score);

    const snapshot: SnapshotData = {
      feed,
      generatedAt : new Date().toISOString(),
      curator     : ctx.did,
      entries     : sorted.slice(0, SNAPSHOT_SIZE),
    };

    const { records: existing } = await ctx.client.index.records.query('snapshot', {
      filter: { tags: { feed } },
      pagination: { limit: 1 },
    });
    if (existing[0]) {
      await existing[0].update({ data: snapshot, tags: { feed } });
    } else {
      await ctx.client.index.records.create('snapshot', {
        data: snapshot,
        tags: { feed },
        published: true,
      });
    }
  }
}

// ── Propagation ──────────────────────────────────────────────────────────────

async function propagate(ctx: AgentContext, entries: Map<string, CuratedEntryData>): Promise<void> {
  const relayDids = (process.env.DWN_NEWS_RELAY_DIDS ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean)
    .filter((did) => did !== ctx.did);
  if (relayDids.length === 0) return;

  // Gossip only our strongest finds — quality-weighted propagation keeps
  // relay inboxes useful and makes spam economically pointless.
  const best = [...entries.values()]
    .filter((e) => e.signals.weightedUpvotes >= 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  for (const entry of best) {
    await enqueueTask(ctx, {
      type: 'gossip-entry', assignee: 'openclaw', requestedBy: 'voyager',
      payload: { postUri: postUri(entry.authorDid, entry.recordId), relayDids },
    });
  }

  // Link-enrichment for fresh URL posts (OpenClaw fetches OG metadata).
  for (const entry of entries.values()) {
    if (entry.url && Date.now() - Date.parse(entry.postedAt) < 3_600_000) {
      await enqueueTask(ctx, {
        type: 'enrich-link', assignee: 'openclaw', requestedBy: 'voyager',
        payload: { url: entry.url, postUri: postUri(entry.authorDid, entry.recordId) },
      });
    }
  }
}
