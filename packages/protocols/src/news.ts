import { defineProtocol } from './define';
import type { ProtocolDefinition } from '@enbox/dwn-sdk-js';

/**
 * DWN News — core news protocol.
 *
 * Sovereignty model:
 *  - `post` records live in the AUTHOR's DWN (only the tenant creates posts).
 *  - `post/comment` and `post/vote` are created by anyone: a commenter writes
 *    the record locally against their own identity, then `record.send(postAuthorDid)`
 *    delivers it into the post owner's DWN. The interaction therefore exists in
 *    BOTH parties' DWNs — the commenter keeps a sovereign copy.
 *  - Votes are upvote-only (HN-style). Unvoting = deleting your vote record.
 *    One-vote-per-DID is enforced at the aggregation layer (Voyager counts
 *    distinct authors, not records).
 *
 * Tags duplicate the filterable subset of the data payload so DWN-engine
 * indexes can serve queries (e.g. "all `show` posts tagged `bitcoin`")
 * without reading record data.
 */
export const NewsDefinition = {
  protocol  : 'https://dwn.news/protocols/news',
  published : true,
  uses      : {
    social: 'https://identity.foundation/protocols/social-graph',
  },
  types: {
    post: {
      schema      : 'https://dwn.news/schemas/news/post',
      dataFormats : ['application/json'],
    },
    comment: {
      schema      : 'https://dwn.news/schemas/news/comment',
      dataFormats : ['application/json'],
    },
    vote: {
      schema      : 'https://dwn.news/schemas/news/vote',
      dataFormats : ['application/json'],
    },
  },
  structure: {
    post: {
      $size    : { max: 65536 },
      $actions : [
        { who: 'anyone', can: ['read'] },
      ],
      $tags: {
        $requiredTags       : ['kind'],
        $allowUndefinedTags : false,
        kind                : { type: 'string', enum: ['story', 'ask', 'show'] },
        domain              : { type: 'string', maxLength: 253 },
        topics              : { type: 'array', items: { type: 'string' }, maxItems: 8 },
      },
      comment: {
        $size    : { max: 32768 },
        $actions : [
          // Anyone may comment on a post and manage (edit/delete) their own comments.
          { who: 'anyone', can: ['create', 'read', 'update', 'delete'] },
          // The post owner may moderate comments in their own DWN.
          { who: 'author', of: 'post', can: ['co-delete'] },
        ],
        $tags: {
          $allowUndefinedTags : false,
          // Flat path, threaded via parentCommentId — DWN protocols don't allow
          // unbounded recursion, and HN threads run deep.
          parentCommentId     : { type: 'string' },
          depth               : { type: 'integer', minimum: 0, maximum: 64 },
        },
        vote: {
          $size    : { max: 512 },
          $actions : [
            { who: 'anyone', can: ['create', 'read', 'delete'] },
          ],
        },
      },
      vote: {
        $size    : { max: 512 },
        $actions : [
          { who: 'anyone', can: ['create', 'read', 'delete'] },
        ],
      },
    },
  },
} as const satisfies ProtocolDefinition;

export type PostKind = 'story' | 'ask' | 'show';

export interface PostData {
  title: string;
  /** External link — omitted for Ask/text posts. */
  url?: string;
  /** Self-text (Ask HN / Show HN body). Markdown allowed. */
  text?: string;
  kind: PostKind;
  /** Lowercase topic slugs, e.g. ['bitcoin', 'lightning', 'bitdevs']. */
  topics?: string[];
  /** Denormalized from `url` for display + filtering. */
  domain?: string;
}

export interface CommentData {
  text: string;
  /** Record ID of the parent comment; omitted for top-level comments. */
  parentCommentId?: string;
}

export interface VoteData {
  direction: 'up';
}

export interface NewsSchemaMap {
  post: PostData;
  comment: CommentData;
  vote: VoteData;
  [key: string]: unknown;
}

export const NewsProtocol = defineProtocol(NewsDefinition, {} as NewsSchemaMap);
