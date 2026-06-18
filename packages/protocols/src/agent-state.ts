import { defineProtocol } from './define';
import type { ProtocolDefinition } from '@enbox/dwn-sdk-js';

/**
 * DWN News — agent coordination protocol.
 *
 * All tri-agent state lives in the USER's DWN (not on any server), so the
 * agent system is portable: kill the processes, restart them anywhere with
 * the same identity, and they resume from DWN-persisted state.
 *
 *  - `checkpoint` — per-agent cursor state (one per agent, squashed).
 *  - `task`      — the shared work queue: Hermes plans → enqueues tasks →
 *                  OpenClaw executes → writes back results. Mirrors memoryd's
 *                  task-graph semantics for richer planning when memoryd runs.
 *  - `notification` — user-facing alerts produced by OpenClaw.
 *  - `affinity`  — Hermes' learned interest model (private, encrypted at rest).
 *
 * Not published: agent state is private to the user.
 */
export const AgentStateDefinition = {
  protocol  : 'https://dwn.news/protocols/agent-state',
  published : false,
  types: {
    checkpoint: {
      schema      : 'https://dwn.news/schemas/agent-state/checkpoint',
      dataFormats : ['application/json'],
    },
    task: {
      schema      : 'https://dwn.news/schemas/agent-state/task',
      dataFormats : ['application/json'],
    },
    notification: {
      schema      : 'https://dwn.news/schemas/agent-state/notification',
      dataFormats : ['application/json'],
    },
    affinity: {
      schema             : 'https://dwn.news/schemas/agent-state/affinity',
      dataFormats        : ['application/json'],
    },
  },
  structure: {
    checkpoint: {
      $squash : true,
      $size   : { max: 32768 },
      $tags   : {
        $allowUndefinedTags : false,
        $requiredTags       : ['agent'],
        agent               : { type: 'string', enum: ['voyager', 'hermes', 'openclaw'] },
      },
    },
    task: {
      $size : { max: 16384 },
      $tags : {
        $allowUndefinedTags : false,
        $requiredTags       : ['status', 'assignee'],
        status              : { type: 'string', enum: ['pending', 'running', 'done', 'failed'] },
        assignee            : { type: 'string', enum: ['voyager', 'hermes', 'openclaw'] },
        taskType            : { type: 'string' },
      },
    },
    notification: {
      $size : { max: 8192 },
      $tags : {
        $allowUndefinedTags : false,
        read                : { type: 'boolean' },
        kind                : { type: 'string' },
      },
    },
    affinity: {
      $squash : true,
      $size   : { max: 65536 },
    },
  },
} as const satisfies ProtocolDefinition;

export type AgentName = 'voyager' | 'hermes' | 'openclaw';

export interface CheckpointData {
  agent: AgentName;
  /** Per-source crawl cursors: did -> ISO timestamp of last seen record. */
  cursors: Record<string, string>;
  lastRunAt: string;
  stats?: Record<string, number>;
  /** Voyager: accumulated weighted upvotes received, per author DID. */
  karma?: Record<string, number>;
  /** Voyager: when each DID was first observed (Sybil age-ramp input). */
  firstSeen?: Record<string, string>;
}

export type TaskType =
  | 'crawl-did'           // Voyager: index a newly-discovered DID
  | 'enrich-link'         // OpenClaw: fetch OG metadata for a post URL
  | 'notify'              // OpenClaw: surface a notification to the user
  | 'gossip-entry'        // OpenClaw: push a curated entry to relay/followers
  | 'import-hn'           // OpenClaw: import classic HN front page
  | 'rerank-feed'         // Hermes: recompute personalized front page
  | 'crosspost';          // OpenClaw: share a post to a SocialGraph group

export interface TaskData {
  type: TaskType;
  /** Which agent should pick this up. */
  assignee: AgentName;
  /** Who enqueued it. */
  requestedBy: AgentName | 'user';
  payload: Record<string, unknown>;
  status: 'pending' | 'running' | 'done' | 'failed';
  result?: Record<string, unknown>;
  error?: string;
  createdAt: string;
  completedAt?: string;
  /** Task IDs that must complete first (memoryd task-graph compatible). */
  dependsOn?: string[];
}

export interface NotificationData {
  kind: 'reply' | 'trending' | 'mention' | 'digest' | 'agent';
  title: string;
  body?: string;
  /** Deep link, e.g. /post/<did>/<recordId>. */
  href?: string;
  createdAt: string;
}

export interface AffinityData {
  /** topic slug -> EWMA interest weight 0..1 */
  topics: Record<string, number>;
  /** domain -> EWMA interest weight 0..1 */
  domains: Record<string, number>;
  /** author DID -> EWMA interest weight 0..1 */
  authors: Record<string, number>;
  updatedAt: string;
  /** Number of interactions the model has learned from. */
  sampleCount: number;
}

export interface AgentStateSchemaMap {
  checkpoint: CheckpointData;
  task: TaskData;
  notification: NotificationData;
  affinity: AffinityData;
  [key: string]: unknown;
}

export const AgentStateProtocol = defineProtocol(AgentStateDefinition, {} as AgentStateSchemaMap);
