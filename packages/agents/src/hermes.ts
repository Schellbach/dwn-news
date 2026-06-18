import { SocialGraphProtocol } from '@enbox/protocols';
import {
  emptyAffinity,
  personalScore,
  updateAffinity,
  type InteractionKind,
} from '@dwn-news/core';
import type { AffinityData, CuratedEntryData, PostData } from '@dwn-news/protocols';
import { postUri } from '@dwn-news/protocols';
import {
  claimPendingTasks,
  enqueueTask,
  loadCheckpoint,
  loopForever,
  mirrorToMemoryd,
  type AgentContext,
} from './runtime';

/**
 * Hermes — Self-Improving Memory & Orchestration.
 *
 * Each pass:
 *   1. OBSERVE  — read the user's own interactions (posts, comments, votes)
 *                 since the last cursor and fold them into the affinity
 *                 model (EWMA over topics / domains / authors).
 *   2. REMEMBER — persist the affinity model to the user's DWN (squashed,
 *                 private). With MEMORYD_URL set, events are mirrored to
 *                 memoryd for long-horizon memory.
 *   3. ORCHESTRATE — drain `rerank-feed` tasks from Voyager: rerank the
 *                 global index with personal scores, then delegate
 *                 notification delivery to OpenClaw for genuinely new,
 *                 high-affinity stories.
 *
 * The model self-improves: every interaction reshapes the weights, stale
 * interests decay, and the rerank quality compounds over time.
 */

export async function runHermesOnce(ctx: AgentContext): Promise<void> {
  const checkpoint = await loadCheckpoint(ctx, 'hermes');
  const cp = checkpoint.data;

  const { affinity, save: saveAffinity } = await loadAffinity(ctx);
  const learned = await observeInteractions(ctx, cp.cursors, affinity);
  if (learned > 0) {
    await saveAffinity();
    ctx.log(`learned from ${learned} interaction(s); model now tracks ${Object.keys(affinity.topics).length} topic(s)`);
  }

  const tasks = await claimPendingTasks(ctx, 'hermes');
  for (const task of tasks) {
    try {
      if (task.data.type === 'rerank-feed') {
        const top = await rerank(ctx, affinity);
        await maybeNotify(ctx, cp.cursors, top);
        await task.complete({ top: top.slice(0, 10).map((e) => postUri(e.authorDid, e.recordId)) });
      } else {
        await task.complete();
      }
      await mirrorToMemoryd({ kind: 'hermes-task', task: task.data });
    } catch (err) {
      await task.fail((err as Error).message);
    }
  }

  await checkpoint.save();
}

export async function hermesLoop(ctx: AgentContext, intervalMs = 30_000): Promise<never> {
  return loopForever('hermes', intervalMs, () => runHermesOnce(ctx));
}

// ── Affinity persistence ─────────────────────────────────────────────────────

async function loadAffinity(ctx: AgentContext): Promise<{ affinity: AffinityData; save: () => Promise<void> }> {
  const { records } = await ctx.client.agentState.records.query('affinity', { pagination: { limit: 1 } });
  let record = records[0];
  const affinity: AffinityData = record ? await record.data.json() : emptyAffinity();

  return {
    affinity,
    save: async () => {
      if (record) {
        const { record: updated } = await record.update({ data: affinity });
        if (updated) record = updated;
      } else {
        const { record: created } = await ctx.client.agentState.records.create('affinity', { data: affinity });
        if (created) record = created;
      }
    },
  };
}

// ── Observation: learn from the user's own behavior ─────────────────────────

async function observeInteractions(
  ctx: AgentContext,
  cursors: Record<string, string>,
  affinity: AffinityData,
): Promise<number> {
  const since = cursors['hermes:interactions'] ?? new Date(0).toISOString();
  let latest = since;
  let learned = 0;

  // Map post recordId -> entry, so votes/comments on remote posts can be
  // attributed to topics/domains without a remote read.
  const entryByRecordId = new Map<string, CuratedEntryData>();
  const { records: entryRecords } = await ctx.client.index.records.query('entry', { pagination: { limit: 500 } });
  for (const r of entryRecords) {
    const entry = await r.data.json().catch(() => undefined);
    if (entry) entryByRecordId.set(entry.recordId, entry);
  }

  const observe = (kind: InteractionKind, meta: { topics?: string[]; domain?: string; authorDid?: string }) => {
    updateAffinity(affinity, { kind, ...meta });
    learned += 1;
  };

  // Our own submissions.
  const { records: posts } = await ctx.client.news.records.query('post');
  for (const post of posts) {
    if (post.author !== ctx.did || post.dateCreated <= since) continue;
    const data: PostData | undefined = await post.data.json().catch(() => undefined);
    if (!data) continue;
    observe('submit', { topics: data.topics, domain: data.domain, authorDid: ctx.did });
    if (post.dateCreated > latest) latest = post.dateCreated;
  }

  // Our votes and comments (local copies exist for every cross-DID action).
  for (const path of ['post/vote', 'post/comment'] as const) {
    const { records } = await ctx.client.news.records.query(path);
    for (const r of records) {
      if (r.author !== ctx.did || r.dateCreated <= since) continue;
      const rootRecordId = r.contextId?.split('/')[0];
      const entry = rootRecordId ? entryByRecordId.get(rootRecordId) : undefined;
      observe(path === 'post/vote' ? 'upvote' : 'comment', {
        topics    : entry?.topics,
        domain    : entry?.domain,
        authorDid : entry?.authorDid,
      });
      if (r.dateCreated > latest) latest = r.dateCreated;
    }
  }

  cursors['hermes:interactions'] = latest;
  return learned;
}

// ── Personalized reranking ───────────────────────────────────────────────────

async function rerank(ctx: AgentContext, affinity: AffinityData): Promise<CuratedEntryData[]> {
  const social = ctx.enbox.using(SocialGraphProtocol);
  const followedDids = new Set<string>();
  const { records: friends } = await social.records.query('friend').catch(() => ({ records: [] as any[] }));
  for (const r of friends) {
    const data = await r.data.json().catch(() => undefined);
    if (data?.did) followedDids.add(data.did);
  }

  const { records } = await ctx.client.index.records.query('entry', { pagination: { limit: 500 } });
  const entries: CuratedEntryData[] = [];
  for (const r of records) {
    const entry = await r.data.json().catch(() => undefined);
    if (entry) entries.push(entry);
  }

  const now = Date.now();
  entries.sort((a, b) =>
    personalScore(b, { affinity, followedDids }, now) -
    personalScore(a, { affinity, followedDids }, now));
  return entries;
}

/** Notify (via OpenClaw) about the top personalized story — once per story. */
async function maybeNotify(ctx: AgentContext, cursors: Record<string, string>, top: CuratedEntryData[]): Promise<void> {
  const best = top[0];
  if (!best) return;
  const uri = postUri(best.authorDid, best.recordId);
  if (cursors['hermes:lastNotifiedUri'] === uri) return;
  if (best.signals.weightedUpvotes < 1) return; // not interesting enough yet

  cursors['hermes:lastNotifiedUri'] = uri;
  await enqueueTask(ctx, {
    type: 'notify', assignee: 'openclaw', requestedBy: 'hermes',
    payload: {
      kind  : 'trending',
      title : `Trending for you: ${best.title}`,
      body  : best.topics?.length ? `Topics: ${best.topics.join(', ')}` : undefined,
      href  : `/post/${encodeURIComponent(best.authorDid)}/${best.recordId}`,
    },
  });
}
