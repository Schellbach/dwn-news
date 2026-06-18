import type { Enbox, TypedEnbox } from '@enbox/api';
import type { DateSort } from '@enbox/dwn-sdk-js';

// String values of the DateSort enum, used as type-safe literals so browser
// bundles don't need the full DWN SDK at module-evaluation time.
const CreatedDescending = 'createdDescending' as DateSort;
const CreatedAscending = 'createdAscending' as DateSort;
import {
  NewsProtocol,
  CuratedIndexProtocol,
  AgentStateProtocol,
  postUri,
  type NewsDefinition,
  type NewsSchemaMap,
  type CuratedIndexDefinition,
  type CuratedIndexSchemaMap,
  type AgentStateDefinition,
  type AgentStateSchemaMap,
  type PostData,
  type PostKind,
  type CommentData,
  type CuratedEntryData,
} from '@dwn-news/protocols';

export type NewsApi = TypedEnbox<typeof NewsDefinition, NewsSchemaMap>;
export type IndexApi = TypedEnbox<typeof CuratedIndexDefinition, CuratedIndexSchemaMap>;
export type AgentStateApi = TypedEnbox<typeof AgentStateDefinition, AgentStateSchemaMap>;

export function extractDomain(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
}

/**
 * NewsClient — the typed data layer used by the web app and all three agents.
 * Wraps protocol-scoped TypedEnbox instances; every method is a thin,
 * intention-revealing operation over DWN records.
 */
export class NewsClient {
  readonly news: NewsApi;
  readonly index: IndexApi;
  readonly agentState: AgentStateApi;

  constructor(readonly enbox: Enbox, readonly did: string) {
    this.news = enbox.using(NewsProtocol);
    this.index = enbox.using(CuratedIndexProtocol);
    this.agentState = enbox.using(AgentStateProtocol);
  }

  /** Install all DWN News protocols on the local DWN (no-op when current). */
  async configure(): Promise<void> {
    await this.news.configure();
    await this.index.configure();
    await this.agentState.configure();
  }

  // ── Posts ────────────────────────────────────────────────────────────────

  async submitPost(input: { title: string; url?: string; text?: string; kind: PostKind; topics?: string[] }) {
    const domain = extractDomain(input.url);
    const data: PostData = {
      title  : input.title.trim(),
      kind   : input.kind,
      ...(input.url ? { url: input.url } : {}),
      ...(input.text ? { text: input.text } : {}),
      ...(input.topics?.length ? { topics: input.topics } : {}),
      ...(domain ? { domain } : {}),
    };
    const tags: Record<string, string | string[]> = { kind: input.kind };
    if (domain) tags.domain = domain;
    if (input.topics?.length) tags.topics = input.topics;

    const { record, status } = await this.news.records.create('post', {
      data,
      tags,
      published: true,
    });
    // Push to our remote DWN immediately so Voyagers can discover it without
    // waiting for the background sync interval.
    await record?.send(this.did).catch(() => {});
    return { record, status, uri: record ? postUri(this.did, record.id) : undefined };
  }

  async myPosts() {
    const { records } = await this.news.records.query('post', {
      dateSort: CreatedDescending,
    });
    return records;
  }

  // ── Comments ─────────────────────────────────────────────────────────────

  /**
   * Comment on a post that lives in `postAuthorDid`'s DWN.
   * The record is authored by US, written into THEIR DWN (the protocol's
   * `anyone can create` rule authorizes it), and kept locally as our copy.
   */
  async comment(input: {
    postAuthorDid: string;
    postContextId: string;
    text: string;
    parentCommentId?: string;
    parentDepth?: number;
  }) {
    const data: CommentData = {
      text: input.text,
      ...(input.parentCommentId ? { parentCommentId: input.parentCommentId } : {}),
    };
    const tags: Record<string, string | number> = {
      depth: (input.parentDepth ?? -1) + 1,
    };
    if (input.parentCommentId) tags.parentCommentId = input.parentCommentId;

    const { record, status } = await this.news.records.create('post/comment', {
      parentContextId: input.postContextId,
      data,
      tags,
      published: true,
    });
    if (record && input.postAuthorDid !== this.did) {
      const { status: sendStatus } = await record.send(input.postAuthorDid);
      return { record, status: sendStatus };
    }
    return { record, status };
  }

  // ── Votes ────────────────────────────────────────────────────────────────

  /** Upvote a post (idempotent per DID at the aggregation layer). */
  async upvotePost(input: { postAuthorDid: string; postContextId: string }) {
    const { record, status } = await this.news.records.create('post/vote', {
      parentContextId: input.postContextId,
      data: { direction: 'up' as const },
      published: true,
    });
    if (record && input.postAuthorDid !== this.did) {
      await record.send(input.postAuthorDid).catch(() => {});
    }
    return { record, status };
  }

  /** Remove our upvote from a post in `postAuthorDid`'s DWN. */
  async unvotePost(input: { postAuthorDid: string; postContextId: string }) {
    const { records } = await this.news.records.query('post/vote', {
      from: input.postAuthorDid,
      filter: { parentContextId: input.postContextId },
    });
    for (const r of records) {
      if (r.author === this.did) {
        await this.news.records.delete('post/vote', { recordId: r.id }).catch(() => {});
        await this.news.records.delete('post/vote', { from: input.postAuthorDid, recordId: r.id }).catch(() => {});
      }
    }
  }

  // ── Reading remote posts ─────────────────────────────────────────────────

  /** Full thread for a post in any DWN: post + comments + votes. */
  async readThread(authorDid: string, recordId: string) {
    const { record: post } = await this.news.records.read('post', {
      from: authorDid,
      filter: { recordId },
    });
    if (!post) return null;

    const [{ records: comments }, { records: votes }] = await Promise.all([
      this.news.records.query('post/comment', {
        from: authorDid,
        filter: { parentContextId: post.contextId },
        dateSort: CreatedAscending,
      }),
      this.news.records.query('post/vote', {
        from: authorDid,
        filter: { parentContextId: post.contextId },
      }),
    ]);
    return { post, comments, votes };
  }
}

// ── Anonymous reads (no identity required) ─────────────────────────────────

export interface FeedEntry extends CuratedEntryData {
  /** Which curator(s) listed this entry. */
  curators: string[];
  /** Hermes' personalized score, when an affinity model is loaded. */
  personal?: number;
}

interface AnonymousDwn {
  records: {
    query: (req: {
      from: string;
      filter: Record<string, unknown>;
    }) => Promise<{ records?: Array<{ data: { json: () => Promise<any> } }> }>;
  };
}

/**
 * Read curators' front-page snapshots anonymously and merge them.
 * This is the cold-start path: works before login, with zero local state.
 */
export async function fetchMergedFrontPage(
  anonymousDwn: AnonymousDwn,
  curatorDids: string[],
  feed: 'top' | 'new' | 'ask' | 'show',
): Promise<FeedEntry[]> {
  const byUri = new Map<string, FeedEntry>();

  await Promise.allSettled(curatorDids.map(async (curator) => {
    const { records } = await anonymousDwn.records.query({
      from: curator,
      filter: {
        protocol     : 'https://dwn.news/protocols/curated-index',
        protocolPath : 'snapshot',
        tags         : { feed },
      },
    });
    for (const record of records ?? []) {
      const snapshot = await record.data.json();
      for (const entry of snapshot.entries as CuratedEntryData[]) {
        const uri = `${entry.authorDid}/${entry.recordId}`;
        const existing = byUri.get(uri);
        if (existing) {
          existing.curators.push(curator);
          // Keep the freshest signals.
          if (entry.signals.upvotes > existing.signals.upvotes) {
            Object.assign(existing, entry, { curators: existing.curators });
          }
        } else {
          byUri.set(uri, { ...entry, curators: [curator] });
        }
      }
    }
  }));

  const entries = [...byUri.values()];
  entries.sort((a, b) =>
    feed === 'new'
      ? Date.parse(b.postedAt) - Date.parse(a.postedAt)
      : b.score - a.score);
  return entries;
}
