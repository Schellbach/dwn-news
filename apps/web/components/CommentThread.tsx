'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useEnbox } from '../lib/enbox-context';
import { loadThreadAnonymously, type AnonThread, type AnonComment } from '../lib/feed';
import { shortDid, timeAgo } from '../lib/config';

interface CommentNode extends AnonComment {
  children: CommentNode[];
  depth: number;
}

function buildTree(comments: AnonComment[]): CommentNode[] {
  const nodes = new Map<string, CommentNode>();
  const roots: CommentNode[] = [];
  for (const c of comments) nodes.set(c.id, { ...c, children: [], depth: 0 });
  for (const node of nodes.values()) {
    const parent = node.parentCommentId ? nodes.get(node.parentCommentId) : undefined;
    if (parent) {
      node.depth = parent.depth + 1;
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function ReplyBox({ onSubmit, onCancel }: { onSubmit: (text: string) => Promise<void>; onCancel?: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-2 space-y-2">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="Write a comment…"
        className="w-full rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-ember-500 focus:outline-none"
      />
      <div className="flex gap-2">
        <button
          onClick={async () => {
            if (!text.trim()) return;
            setBusy(true);
            await onSubmit(text.trim());
            setText('');
            setBusy(false);
          }}
          disabled={busy || !text.trim()}
          className="rounded-md bg-ember-500 px-3 py-1 text-sm font-semibold text-white hover:bg-ember-600 disabled:opacity-50"
        >
          {busy ? 'Sending…' : 'Reply'}
        </button>
        {onCancel && (
          <button onClick={onCancel} className="rounded-md px-3 py-1 text-sm text-ink-400 hover:text-white">
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

function Comment({
  node,
  onReply,
  canReply,
}: {
  node: CommentNode;
  onReply: (parent: CommentNode, text: string) => Promise<void>;
  canReply: boolean;
}) {
  const [replying, setReplying] = useState(false);
  return (
    <div className={node.depth > 0 ? 'ml-4 border-l border-ink-800 pl-4 sm:ml-6' : ''}>
      <div className="py-2">
        <p className="text-xs text-ink-400">
          <span className="font-mono">{shortDid(node.author)}</span> · {timeAgo(node.createdAt)}
        </p>
        <p className="mt-1 whitespace-pre-wrap text-[14px] leading-relaxed text-ink-300">{node.text}</p>
        {canReply && (
          <button onClick={() => setReplying((v) => !v)} className="mt-1 text-xs text-ink-400 underline hover:text-ember-400">
            reply
          </button>
        )}
        {replying && (
          <ReplyBox
            onCancel={() => setReplying(false)}
            onSubmit={async (text) => {
              await onReply(node, text);
              setReplying(false);
            }}
          />
        )}
      </div>
      {node.children.map((child) => (
        <Comment key={child.id} node={child} onReply={onReply} canReply={canReply} />
      ))}
    </div>
  );
}

export function CommentThread({ authorDid, recordId }: { authorDid: string; recordId: string }) {
  const { client, status, did } = useEnbox();
  const [thread, setThread] = useState<AnonThread | null>();
  const [voted, setVoted] = useState(false);

  const refresh = useCallback(async () => {
    const t = await loadThreadAnonymously(authorDid, recordId).catch(() => null);
    setThread(t);
  }, [authorDid, recordId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (thread && did) setVoted(thread.voters.has(did));
  }, [thread, did]);

  const tree = useMemo(() => (thread ? buildTree(thread.comments) : []), [thread]);

  if (thread === undefined) return <p className="px-2 py-10 text-center text-ink-400">Reading the author&apos;s DWN…</p>;
  if (thread === null) {
    return (
      <p className="px-2 py-10 text-center text-ink-400">
        Post not found — the author&apos;s DWN may be unreachable, or the record was revoked.
        Sovereignty includes the right to delete.
      </p>
    );
  }

  const comment = async (text: string, parent?: CommentNode) => {
    if (!client) return;
    await client.comment({
      postAuthorDid   : thread.author,
      postContextId   : thread.contextId,
      text,
      parentCommentId : parent?.id,
      parentDepth     : parent?.depth,
    });
    await refresh();
  };

  const upvote = async () => {
    if (!client || voted) return;
    setVoted(true);
    await client.upvotePost({ postAuthorDid: thread.author, postContextId: thread.contextId }).catch(() => setVoted(false));
    await refresh();
  };

  return (
    <article className="mx-auto max-w-3xl">
      <div className="flex gap-3">
        <button
          onClick={() => void upvote()}
          disabled={status !== 'connected' || voted}
          title={status === 'connected' ? 'Upvote' : 'Sign in to vote'}
          className={`mt-1 h-7 w-7 shrink-0 rounded text-lg ${voted ? 'text-ember-500' : 'text-ink-400 hover:bg-ink-800 hover:text-ember-400'}`}
        >
          ▲
        </button>
        <div>
          <h1 className="text-lg font-bold leading-snug text-white">
            {thread.url ? (
              <a href={thread.url} target="_blank" rel="noreferrer" className="hover:text-ember-400">
                {thread.title}
              </a>
            ) : (
              thread.title
            )}
            {thread.domain && <span className="ml-2 text-sm font-normal text-ink-400">({thread.domain})</span>}
          </h1>
          <p className="mt-1 text-xs text-ink-400">
            {thread.votes} point{thread.votes === 1 ? '' : 's'} · by{' '}
            <span className="font-mono">{shortDid(thread.author)}</span> · {timeAgo(thread.createdAt)}
            {thread.topics?.map((t) => (
              <span key={t} className="ml-1.5 rounded-full border border-ink-700 px-1.5 py-px text-[10px] text-ink-300">
                {t}
              </span>
            ))}
          </p>
          {thread.text && <p className="mt-3 whitespace-pre-wrap text-[14px] leading-relaxed text-ink-300">{thread.text}</p>}
        </div>
      </div>

      <section className="mt-6 border-t border-ink-800 pt-4">
        {status === 'connected' ? (
          <ReplyBox onSubmit={(text) => comment(text)} />
        ) : (
          <p className="text-sm text-ink-400">Sign in to comment — your comment lives in your DWN and the author&apos;s.</p>
        )}

        <div className="mt-4">
          {tree.length === 0 && <p className="text-sm text-ink-400">No comments yet.</p>}
          {tree.map((node) => (
            <Comment key={node.id} node={node} onReply={(parent, text) => comment(text, parent)} canReply={status === 'connected'} />
          ))}
        </div>
      </section>
    </article>
  );
}
