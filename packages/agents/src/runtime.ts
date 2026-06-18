import { Enbox, type TypedRecord } from '@enbox/api';
import { NewsClient } from '@dwn-news/core';
import type { AgentName, CheckpointData, TaskData, TaskType } from '@dwn-news/protocols';

/**
 * Shared agent runtime — connection, DWN-persisted checkpoints, and the
 * task queue that the three agents coordinate through.
 *
 * Everything an agent knows lives in the user's DWN (agent-state protocol),
 * so agents are stateless processes: kill them, restart them anywhere with
 * the same identity, and they resume exactly where they left off.
 */

export interface AgentContext {
  enbox: Enbox;
  did: string;
  client: NewsClient;
  log: (msg: string, extra?: unknown) => void;
}

export interface ConnectOptions {
  /** Used for the log prefix and default data path. */
  name: string;
  /** LevelDB/vault location. Default: .data/<name> (env DWN_NEWS_DATA_PATH). */
  dataPath?: string;
  /** Vault password. Default: env DWN_NEWS_PASSWORD (dev fallback). */
  password?: string;
}

export async function connectRuntime(opts: ConnectOptions): Promise<AgentContext & { disconnect: () => Promise<void> }> {
  const env = process.env;
  const recoveryPhrase = env.DWN_NEWS_RECOVERY_PHRASE;
  const dwnEndpoints = env.DWN_NEWS_DWN_ENDPOINTS?.split(',').map((s) => s.trim()).filter(Boolean);

  const { enbox, session, auth } = await Enbox.connect({
    password       : opts.password ?? env.DWN_NEWS_PASSWORD ?? 'dwn-news-dev-password',
    dataPath       : opts.dataPath ?? env.DWN_NEWS_DATA_PATH ?? `.data/${opts.name}`,
    createIdentity : true,
    sync           : '30s',
    metadata       : { name: `DWN News (${opts.name})` },
    ...(recoveryPhrase ? { recoveryPhrase } : {}),
    ...(dwnEndpoints?.length ? { dwnEndpoints } : {}),
  });

  const did = session.did;
  const client = new NewsClient(enbox, did);
  await client.configure();

  const log = (msg: string, extra?: unknown) => {
    const ts = new Date().toISOString().slice(11, 19);
    if (extra !== undefined) console.log(`[${ts}] [${opts.name}] ${msg}`, extra);
    else console.log(`[${ts}] [${opts.name}] ${msg}`);
  };

  log(`connected as ${did}`);

  return {
    enbox,
    did,
    client,
    log,
    disconnect: async () => {
      await enbox.disconnect().catch(() => {});
      await auth.shutdown().catch(() => {});
    },
  };
}

// ── Checkpoints (squashed, one per agent) ────────────────────────────────────

export interface CheckpointHandle {
  data: CheckpointData;
  save: () => Promise<void>;
}

export async function loadCheckpoint(ctx: AgentContext, agent: AgentName): Promise<CheckpointHandle> {
  const { records } = await ctx.client.agentState.records.query('checkpoint', {
    filter: { tags: { agent } },
  });

  let record: TypedRecord<CheckpointData> | undefined = records[0];
  const data: CheckpointData = record
    ? await record.data.json()
    : { agent, cursors: {}, lastRunAt: new Date(0).toISOString(), stats: {}, karma: {}, firstSeen: {} };

  return {
    data,
    save: async () => {
      data.lastRunAt = new Date().toISOString();
      if (record) {
        const { record: updated } = await record.update({ data });
        if (updated) record = updated;
      } else {
        const { record: created } = await ctx.client.agentState.records.create('checkpoint', {
          data,
          tags: { agent },
        });
        record = created;
      }
    },
  };
}

// ── Task queue (Hermes plans → agents execute) ───────────────────────────────

export async function enqueueTask(
  ctx: AgentContext,
  task: {
    type: TaskType;
    assignee: AgentName;
    requestedBy: AgentName | 'user';
    payload: Record<string, unknown>;
    dependsOn?: string[];
  },
): Promise<string | undefined> {
  const data: TaskData = {
    ...task,
    status    : 'pending',
    createdAt : new Date().toISOString(),
  };
  const { record } = await ctx.client.agentState.records.create('task', {
    data,
    tags: { status: 'pending', assignee: task.assignee, taskType: task.type },
  });
  return record?.id;
}

export interface ClaimedTask {
  id: string;
  data: TaskData;
  complete: (result?: Record<string, unknown>) => Promise<void>;
  fail: (error: string) => Promise<void>;
}

/** Pop pending tasks for an agent, marking each `running` as it's claimed. */
export async function claimPendingTasks(ctx: AgentContext, assignee: AgentName, limit = 10): Promise<ClaimedTask[]> {
  const { records } = await ctx.client.agentState.records.query('task', {
    filter: { tags: { status: 'pending', assignee } },
    pagination: { limit },
  });

  const claimed: ClaimedTask[] = [];
  for (const record of records) {
    const data = await record.data.json();
    const taskTags = { assignee, taskType: data.type };
    const { record: running } = await record.update({
      data: { ...data, status: 'running' as const },
      tags: { ...taskTags, status: 'running' },
    });
    const live = running ?? record;
    claimed.push({
      id: record.id,
      data,
      complete: async (result) => {
        await live.update({
          data: { ...data, status: 'done' as const, result, completedAt: new Date().toISOString() },
          tags: { ...taskTags, status: 'done' },
        });
      },
      fail: async (error) => {
        await live.update({
          data: { ...data, status: 'failed' as const, error, completedAt: new Date().toISOString() },
          tags: { ...taskTags, status: 'failed' },
        });
      },
    });
  }
  return claimed;
}

// ── memoryd bridge (optional) ────────────────────────────────────────────────

/**
 * Mirror a task-graph event to a running memoryd instance, when one is
 * configured (MEMORYD_URL). The DWN task records remain the source of
 * truth; memoryd adds richer long-horizon planning when available.
 */
export async function mirrorToMemoryd(event: { kind: string; task?: TaskData; note?: string }): Promise<void> {
  const url = process.env.MEMORYD_URL;
  if (!url) return;
  try {
    await fetch(`${url.replace(/\/$/, '')}/v1/events`, {
      method  : 'POST',
      headers : { 'content-type': 'application/json' },
      body    : JSON.stringify({ source: 'dwn-news', at: new Date().toISOString(), ...event }),
      signal  : AbortSignal.timeout(3000),
    });
  } catch {
    // memoryd is best-effort; never block agent loops on it.
  }
}

// ── Loop helper ──────────────────────────────────────────────────────────────

export async function loopForever(name: string, intervalMs: number, tick: () => Promise<void>): Promise<never> {
  for (;;) {
    const started = Date.now();
    try {
      await tick();
    } catch (err) {
      console.error(`[${name}] tick failed:`, err);
    }
    const elapsed = Date.now() - started;
    await new Promise((r) => setTimeout(r, Math.max(1000, intervalMs - elapsed)));
  }
}
