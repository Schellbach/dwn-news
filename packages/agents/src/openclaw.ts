import type { LiveQuery } from '@enbox/api';
import type { NotificationData, SubmissionData } from '@dwn-news/protocols';
import {
  claimPendingTasks,
  loopForever,
  mirrorToMemoryd,
  type AgentContext,
  type ClaimedTask,
} from './runtime';

/**
 * OpenClaw — Execution & Automation.
 *
 * The hands of the swarm. It never decides what to do — Voyager and Hermes
 * enqueue tasks; OpenClaw executes them and writes results back:
 *
 *   - enrich-link   : fetch external pages, scrape <title>/OG metadata
 *   - notify        : materialize user-facing notification records
 *   - gossip-entry  : push curated pointers into community relay inboxes
 *   - import-hn     : optional classic-HN front page import (env-gated)
 *   - crosspost     : send one of our records into another DID's DWN
 *
 * It also holds the real-time reflex arc: a LiveQuery over the news
 * protocol that turns incoming comments on our posts into instant
 * reply notifications.
 */

export async function runOpenClawOnce(ctx: AgentContext): Promise<void> {
  const tasks = await claimPendingTasks(ctx, 'openclaw');
  for (const task of tasks) {
    try {
      const result = await execute(ctx, task);
      await task.complete(result);
      await mirrorToMemoryd({ kind: 'openclaw-task', task: task.data });
    } catch (err) {
      await task.fail((err as Error).message);
      ctx.log(`task ${task.data.type} failed`, (err as Error).message);
    }
  }
  if (tasks.length > 0) ctx.log(`executed ${tasks.length} task(s)`);
}

export async function openClawLoop(ctx: AgentContext, intervalMs = 15_000): Promise<never> {
  await watchForReplies(ctx);
  return loopForever('openclaw', intervalMs, () => runOpenClawOnce(ctx));
}

// ── Task execution ───────────────────────────────────────────────────────────

async function execute(ctx: AgentContext, task: ClaimedTask): Promise<Record<string, unknown> | undefined> {
  const payload = task.data.payload;
  switch (task.data.type) {
    case 'enrich-link'  : return enrichLink(String(payload.url));
    case 'notify'       : return notify(ctx, payload as Partial<NotificationData>);
    case 'gossip-entry' : return gossipEntry(ctx, String(payload.postUri), payload.relayDids as string[]);
    case 'import-hn'    : return importHackerNews(ctx, Number(payload.count ?? 10));
    case 'crosspost'    : return crosspost(ctx, String(payload.recordId), String(payload.targetDid));
    default             : return undefined;
  }
}

/** Scrape title + description from an external link (best-effort, 8s cap). */
async function enrichLink(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    redirect : 'follow',
    signal   : AbortSignal.timeout(8000),
    headers  : { 'user-agent': 'dwn-news-openclaw/0.1 (+https://dwn.news)' },
  });
  const html = (await res.text()).slice(0, 200_000);
  const pick = (re: RegExp) => re.exec(html)?.[1]?.trim();
  return {
    url,
    title       : pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
               ?? pick(/<title[^>]*>([^<]+)<\/title>/i),
    description : pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)
               ?? pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i),
    fetchedAt   : new Date().toISOString(),
  };
}

async function notify(ctx: AgentContext, input: Partial<NotificationData>): Promise<Record<string, unknown>> {
  const data: NotificationData = {
    kind      : (input.kind ?? 'agent') as NotificationData['kind'],
    title     : input.title ?? 'DWN News',
    createdAt : new Date().toISOString(),
    ...(input.body ? { body: input.body } : {}),
    ...(input.href ? { href: input.href } : {}),
  };
  const { record } = await ctx.client.agentState.records.create('notification', {
    data,
    tags: { read: false, kind: data.kind },
  });
  return { notificationId: record?.id };
}

/**
 * Gossip: drop a verified pointer into each relay's `submission` inbox.
 * The relay's own Voyager re-verifies against the author's DWN before
 * indexing — we are a hint, never an authority.
 */
async function gossipEntry(ctx: AgentContext, uri: string, relayDids: string[]): Promise<Record<string, unknown>> {
  const data: SubmissionData = {
    postUri     : uri,
    submittedBy : ctx.did,
    submittedAt : new Date().toISOString(),
  };
  const delivered: string[] = [];
  for (const relay of relayDids ?? []) {
    const { record } = await ctx.client.index.records.create('submission', {
      data,
      tags: { postUri: uri },
      published: true,
    });
    if (record) {
      const { status } = await record.send(relay);
      if (status.code < 300) delivered.push(relay);
    }
  }
  return { delivered };
}

/** Optional classic-HN import — gated so it never runs by surprise. */
async function importHackerNews(ctx: AgentContext, count: number): Promise<Record<string, unknown>> {
  if (process.env.DWN_NEWS_ENABLE_HN_IMPORT !== '1') {
    return { skipped: 'set DWN_NEWS_ENABLE_HN_IMPORT=1 to allow imports' };
  }
  const ids: number[] = await (await fetch('https://hacker-news.firebaseio.com/v0/topstories.json', {
    signal: AbortSignal.timeout(8000),
  })).json();

  const imported: string[] = [];
  for (const id of ids.slice(0, Math.min(count, 25))) {
    const item = await (await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
      signal: AbortSignal.timeout(8000),
    })).json();
    if (!item?.title || item.type !== 'story') continue;
    const { uri } = await ctx.client.submitPost({
      title  : item.title,
      url    : item.url,
      kind   : 'story',
      topics : ['hn-import'],
    });
    if (uri) imported.push(uri);
  }
  return { imported };
}

/** Send one of our posts into another DID's DWN (private-group sharing). */
async function crosspost(ctx: AgentContext, recordId: string, targetDid: string): Promise<Record<string, unknown>> {
  const { record } = await ctx.client.news.records.read('post', { filter: { recordId } });
  if (!record) throw new Error(`post ${recordId} not found`);
  const { status } = await record.send(targetDid);
  return { targetDid, statusCode: status.code };
}

// ── Real-time reflexes ───────────────────────────────────────────────────────

let replyWatcher: LiveQuery | undefined;

/** LiveQuery: new comments on OUR posts → instant reply notification. */
async function watchForReplies(ctx: AgentContext): Promise<void> {
  if (replyWatcher) return;
  const { liveQuery } = await ctx.client.news.records.subscribe('post/comment');
  if (!liveQuery) return;

  liveQuery.on('create', async (record) => {
    if (record.author === ctx.did) return;
    const data = await record.data.json().catch(() => undefined);
    const rootRecordId = record.contextId?.split('/')[0];
    await notify(ctx, {
      kind  : 'reply',
      title : 'New reply on your post',
      body  : data?.text?.slice(0, 140),
      href  : rootRecordId ? `/post/${encodeURIComponent(ctx.did)}/${rootRecordId}` : undefined,
    });
    ctx.log(`reply notification created for comment by ${record.author.slice(0, 24)}…`);
  });
  replyWatcher = liveQuery as unknown as LiveQuery;
  ctx.log('watching for replies (LiveQuery active)');
}

export function stopWatchers(): void {
  replyWatcher?.close();
  replyWatcher = undefined;
}
