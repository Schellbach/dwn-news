'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AffinityData, CheckpointData, NotificationData, TaskData } from '@dwn-news/protocols';
import { useEnbox } from '../lib/enbox-context';
import { loadAffinity } from '../lib/feed';
import { timeAgo } from '../lib/config';

/**
 * Agent Dashboard — a window into the swarm's DWN-persisted state:
 * checkpoints (is each agent alive and current?), the shared task queue,
 * notifications, and Hermes' learned interest model.
 */

const AGENT_META = {
  voyager  : { icon: '🛰', blurb: 'Discovery · indexing · propagation' },
  hermes   : { icon: '🧠', blurb: 'Memory · personalization · orchestration' },
  openclaw : { icon: '🦾', blurb: 'Execution · automation · notifications' },
} as const;

const STATUS_STYLE: Record<TaskData['status'], string> = {
  pending : 'bg-yellow-500/15 text-yellow-400',
  running : 'bg-blue-500/15 text-blue-400',
  done    : 'bg-green-500/15 text-green-400',
  failed  : 'bg-red-500/15 text-red-400',
};

export function AgentDashboard() {
  const { client, status, connect } = useEnbox();
  const [checkpoints, setCheckpoints] = useState<CheckpointData[]>([]);
  const [tasks, setTasks] = useState<Array<TaskData & { id: string }>>([]);
  const [notifications, setNotifications] = useState<Array<NotificationData & { id: string; read: boolean }>>([]);
  const [affinity, setAffinity] = useState<AffinityData>();

  const refresh = useCallback(async () => {
    if (!client) return;
    const [cps, ts, ns, aff] = await Promise.all([
      client.agentState.records.query('checkpoint').catch(() => ({ records: [] as any[] })),
      client.agentState.records.query('task', { pagination: { limit: 30 } }).catch(() => ({ records: [] as any[] })),
      client.agentState.records.query('notification', { pagination: { limit: 20 } }).catch(() => ({ records: [] as any[] })),
      loadAffinity(client),
    ]);

    setCheckpoints(await Promise.all(cps.records.map((r: any) => r.data.json())));

    const taskList: Array<TaskData & { id: string }> = [];
    for (const r of ts.records) {
      const data = await r.data.json().catch(() => undefined);
      if (data) taskList.push({ ...data, id: r.id });
    }
    taskList.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    setTasks(taskList);

    const notifList: Array<NotificationData & { id: string; read: boolean }> = [];
    for (const r of ns.records) {
      const data = await r.data.json().catch(() => undefined);
      if (data) notifList.push({ ...data, id: r.id, read: Boolean((r.tags as any)?.read) });
    }
    notifList.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    setNotifications(notifList);

    setAffinity(aff);
  }, [client]);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(interval);
  }, [refresh]);

  if (status !== 'connected') {
    return (
      <div className="rounded-lg border border-ink-800 bg-ink-900 px-6 py-10 text-center">
        <p className="mb-4 text-ink-300">Agent state lives in your DWN — sign in to inspect your swarm.</p>
        <button
          onClick={() => void connect()}
          className="rounded-md bg-ember-500 px-4 py-2 font-semibold text-white hover:bg-ember-600"
        >
          Sign in
        </button>
      </div>
    );
  }

  const topTopics = Object.entries(affinity?.topics ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 10);

  return (
    <div className="space-y-8">
      <h1 className="text-xl font-bold text-white">Agent Swarm</h1>

      {/* Checkpoints */}
      <section className="grid gap-3 sm:grid-cols-3">
        {(['voyager', 'hermes', 'openclaw'] as const).map((name) => {
          const cp = checkpoints.find((c) => c.agent === name);
          const fresh = cp && Date.now() - Date.parse(cp.lastRunAt) < 5 * 60_000;
          return (
            <div key={name} className="rounded-lg border border-ink-800 bg-ink-900 p-4">
              <div className="flex items-center gap-2">
                <span className="text-xl">{AGENT_META[name].icon}</span>
                <span className="font-semibold capitalize text-white">{name}</span>
                <span className={`ml-auto h-2 w-2 rounded-full ${fresh ? 'bg-green-400' : 'bg-ink-700'}`} title={fresh ? 'active' : 'idle / not running'} />
              </div>
              <p className="mt-1 text-xs text-ink-400">{AGENT_META[name].blurb}</p>
              <p className="mt-2 text-xs text-ink-300">
                {cp ? `last run ${timeAgo(cp.lastRunAt)}` : 'never run — start with bun run agents:all'}
              </p>
              {cp?.stats && Object.keys(cp.stats).length > 0 && (
                <dl className="mt-2 space-y-0.5 text-[11px] text-ink-400">
                  {Object.entries(cp.stats).slice(0, 4).map(([k, v]) => (
                    <div key={k} className="flex justify-between">
                      <dt>{k}</dt>
                      <dd className="font-mono text-ink-300">{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          );
        })}
      </section>

      {/* Hermes' interest model */}
      <section>
        <h2 className="mb-2 font-semibold text-white">🧠 Hermes — learned interests</h2>
        {topTopics.length === 0 ? (
          <p className="text-sm text-ink-400">
            No affinity model yet. Vote, comment, and submit — Hermes learns from every interaction
            ({affinity?.sampleCount ?? 0} observed so far).
          </p>
        ) : (
          <div className="space-y-1.5">
            {topTopics.map(([topic, weight]) => (
              <div key={topic} className="flex items-center gap-3 text-sm">
                <span className="w-28 truncate text-ink-300">{topic}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-800">
                  <div className="h-full rounded-full bg-ember-500" style={{ width: `${Math.round(weight * 100)}%` }} />
                </div>
                <span className="w-10 text-right font-mono text-xs text-ink-400">{weight.toFixed(2)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Notifications */}
      <section>
        <h2 className="mb-2 font-semibold text-white">🦾 OpenClaw — notifications</h2>
        {notifications.length === 0 ? (
          <p className="text-sm text-ink-400">No notifications yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {notifications.map((n) => (
              <li key={n.id} className={`rounded-md border border-ink-800 px-3 py-2 text-sm ${n.read ? 'opacity-60' : ''}`}>
                <span className="mr-2 rounded bg-ink-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-ember-400">{n.kind}</span>
                {n.href ? (
                  <a href={n.href} className="text-white hover:text-ember-400">{n.title}</a>
                ) : (
                  <span className="text-white">{n.title}</span>
                )}
                {n.body && <p className="mt-0.5 text-xs text-ink-400">{n.body}</p>}
                <p className="mt-0.5 text-[11px] text-ink-400">{timeAgo(n.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Task queue */}
      <section>
        <h2 className="mb-2 font-semibold text-white">Task graph (DWN-persisted)</h2>
        {tasks.length === 0 ? (
          <p className="text-sm text-ink-400">Queue is empty — Voyager enqueues work as it crawls.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-ink-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-ink-900 text-xs uppercase tracking-wide text-ink-400">
                <tr>
                  <th className="px-3 py-2">Task</th>
                  <th className="px-3 py-2">Assignee</th>
                  <th className="px-3 py-2">Requested by</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Created</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr key={t.id} className="border-t border-ink-800">
                    <td className="px-3 py-2 font-mono text-xs text-white">{t.type}</td>
                    <td className="px-3 py-2 capitalize text-ink-300">{t.assignee}</td>
                    <td className="px-3 py-2 capitalize text-ink-300">{t.requestedBy}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[t.status]}`}>{t.status}</span>
                    </td>
                    <td className="px-3 py-2 text-xs text-ink-400">{timeAgo(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
