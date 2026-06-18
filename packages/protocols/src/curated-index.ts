import { defineProtocol } from './define';
import type { ProtocolDefinition } from '@enbox/dwn-sdk-js';

/**
 * DWN News — curated index protocol (Voyager's output).
 *
 * A "curator" is any DID running a Voyager agent — a personal node, a
 * community relay, or a topic-focused curator (e.g. a BitDevs index).
 *
 * - `entry` records are lightweight POINTERS to posts living in their authors'
 *   DWNs (never copies — sovereignty is preserved; the source DWN remains the
 *   single source of truth and can revoke at any time).
 * - `snapshot` is a periodically squashed "front page" materialization so
 *   light clients can render a feed with ONE read instead of N queries.
 * - `peer` records let curators gossip about each other → forms the
 *   discovery mesh that Voyager crawls.
 *
 * Everything is published: anyone can read a curator's index anonymously,
 * which is how the app bootstraps a global front page before the user
 * follows anyone.
 */
export const CuratedIndexDefinition = {
  protocol  : 'https://dwn.news/protocols/curated-index',
  published : true,
  types: {
    entry: {
      schema      : 'https://dwn.news/schemas/curated-index/entry',
      dataFormats : ['application/json'],
    },
    snapshot: {
      schema      : 'https://dwn.news/schemas/curated-index/snapshot',
      dataFormats : ['application/json'],
    },
    peer: {
      schema      : 'https://dwn.news/schemas/curated-index/peer',
      dataFormats : ['application/json'],
    },
    submission: {
      schema      : 'https://dwn.news/schemas/curated-index/submission',
      dataFormats : ['application/json'],
    },
  },
  structure: {
    entry: {
      $size    : { max: 8192 },
      $actions : [
        { who: 'anyone', can: ['read'] },
      ],
      $tags: {
        $allowUndefinedTags : false,
        $requiredTags       : ['postUri'],
        // Canonical pointer: "<authorDid>/<recordId>" — used for dedupe.
        postUri             : { type: 'string', maxLength: 512 },
        kind                : { type: 'string', enum: ['story', 'ask', 'show'] },
        domain              : { type: 'string', maxLength: 253 },
        topics              : { type: 'array', items: { type: 'string' }, maxItems: 8 },
        scoreBucket         : { type: 'integer', minimum: 0, maximum: 100 },
      },
    },
    snapshot: {
      $size    : { max: 262144 },
      // Squash-on-write: each new snapshot atomically replaces older siblings,
      // so a curator's DWN holds exactly one current front page per feed tag.
      $squash  : true,
      $actions : [
        { who: 'anyone', can: ['read'] },
      ],
      $tags: {
        $allowUndefinedTags : false,
        $requiredTags       : ['feed'],
        feed                : { type: 'string', enum: ['top', 'new', 'ask', 'show'] },
      },
    },
    peer: {
      $size    : { max: 2048 },
      $actions : [
        { who: 'anyone', can: ['read'] },
      ],
    },
    // Gossip inbox: anyone may SUGGEST a post pointer to this curator.
    // The curator's Voyager verifies the source record actually exists in the
    // claimed author's DWN before promoting it to an `entry` — submissions
    // carry zero ranking weight by themselves, so spamming them is useless.
    submission: {
      $size    : { max: 1024 },
      $actions : [
        { who: 'anyone', can: ['create', 'read'] },
      ],
      $tags: {
        $allowUndefinedTags : false,
        $requiredTags       : ['postUri'],
        postUri             : { type: 'string', maxLength: 512 },
      },
    },
  },
} as const satisfies ProtocolDefinition;

/** Signals Voyager observed when scoring an entry. */
export interface EntrySignals {
  upvotes: number;
  /** Distinct commenting DIDs. */
  commenters: number;
  comments: number;
  /** Sum of voter reputation weights (Sybil-resistance input). */
  weightedUpvotes: number;
  firstSeenAt: string;
}

export interface CuratedEntryData {
  /** DID of the post author — where the canonical record lives. */
  authorDid: string;
  /** Record ID of the post in the author's DWN. */
  recordId: string;
  /** Denormalized for list rendering without a remote read. */
  title: string;
  url?: string;
  domain?: string;
  kind: 'story' | 'ask' | 'show';
  topics?: string[];
  postedAt: string;
  /** Voyager hotness score at index time. */
  score: number;
  signals: EntrySignals;
}

export interface SnapshotData {
  feed: 'top' | 'new' | 'ask' | 'show';
  generatedAt: string;
  curator: string;
  entries: CuratedEntryData[];
}

export interface PeerData {
  did: string;
  label?: string;
  /** What this curator focuses on, e.g. ['bitcoin', 'ai']. */
  topics?: string[];
  /** 0..1 trust assigned by the local Voyager. */
  trust?: number;
}

export interface SubmissionData {
  /** Canonical "<authorDid>/<recordId>" pointer being suggested. */
  postUri: string;
  /** DID of the Voyager that gossiped this pointer. */
  submittedBy: string;
  submittedAt: string;
}

export interface CuratedIndexSchemaMap {
  entry: CuratedEntryData;
  snapshot: SnapshotData;
  peer: PeerData;
  submission: SubmissionData;
  [key: string]: unknown;
}

export const CuratedIndexProtocol = defineProtocol(CuratedIndexDefinition, {} as CuratedIndexSchemaMap);
