'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PostKind } from '@dwn-news/protocols';
import { useEnbox } from '../lib/enbox-context';

const KINDS: Array<{ id: PostKind; label: string; hint: string }> = [
  { id: 'story', label: 'Story', hint: 'A link worth discussing' },
  { id: 'ask', label: 'Ask', hint: 'A question for the community' },
  { id: 'show', label: 'Show', hint: 'Something you built' },
];

const SUGGESTED_TOPICS = ['bitcoin', 'lightning', 'bitdevs', 'ai', 'agents', 'dwn', 'enbox', 'startups', 'protocol', 'privacy'];

export function SubmitForm() {
  const { client, status, connect } = useEnbox();
  const router = useRouter();
  const [kind, setKind] = useState<PostKind>('story');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [topics, setTopics] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const toggleTopic = (t: string) =>
    setTopics((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : prev.length < 8 ? [...prev, t] : prev));

  const submit = async () => {
    if (!client || !title.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      const { record, status: writeStatus, uri } = await client.submitPost({
        title,
        kind,
        url: kind === 'story' || url ? url || undefined : undefined,
        text: text || undefined,
        topics: topics.length ? topics : undefined,
      });
      if (!record) throw new Error(writeStatus.detail ?? 'write rejected');
      console.log('published to your DWN:', uri);
      router.push(`/post/${encodeURIComponent(record.author)}/${record.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  if (status !== 'connected') {
    return (
      <div className="rounded-lg border border-ink-800 bg-ink-900 px-6 py-10 text-center">
        <p className="mb-4 text-ink-300">Submitting writes a record into <strong className="text-white">your</strong> DWN — sign in first.</p>
        <button
          onClick={() => void connect()}
          disabled={status === 'connecting'}
          className="rounded-md bg-ember-500 px-4 py-2 font-semibold text-white hover:bg-ember-600 disabled:opacity-50"
        >
          {status === 'connecting' ? 'Unlocking vault…' : 'Sign in with your DID'}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-xl font-bold text-white">Submit</h1>

      <div className="flex gap-2">
        {KINDS.map((k) => (
          <button
            key={k.id}
            onClick={() => setKind(k.id)}
            title={k.hint}
            className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
              kind === k.id
                ? 'border-ember-500 bg-ember-500/15 font-semibold text-ember-400'
                : 'border-ink-700 text-ink-300 hover:border-ink-400'
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>

      <label className="block">
        <span className="mb-1 block text-sm text-ink-300">Title</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          placeholder={kind === 'ask' ? 'Ask DWN: …' : kind === 'show' ? 'Show DWN: …' : 'Title'}
          className="w-full rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-white placeholder:text-ink-400 focus:border-ember-500 focus:outline-none"
        />
      </label>

      {kind !== 'ask' && (
        <label className="block">
          <span className="mb-1 block text-sm text-ink-300">URL {kind === 'show' ? '(repo, demo, …)' : ''}</span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
            className="w-full rounded-md border border-ink-700 bg-ink-900 px-3 py-2 font-mono text-sm text-white placeholder:text-ink-400 focus:border-ember-500 focus:outline-none"
          />
        </label>
      )}

      <label className="block">
        <span className="mb-1 block text-sm text-ink-300">Text {kind === 'ask' ? '' : '(optional)'}</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={5}
          placeholder="Markdown supported"
          className="w-full rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-white placeholder:text-ink-400 focus:border-ember-500 focus:outline-none"
        />
      </label>

      <div>
        <span className="mb-1.5 block text-sm text-ink-300">Topics (up to 8 — these power discovery)</span>
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTED_TOPICS.map((t) => (
            <button
              key={t}
              onClick={() => toggleTopic(t)}
              className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                topics.includes(t)
                  ? 'border-ember-500 bg-ember-500/15 text-ember-400'
                  : 'border-ink-700 text-ink-300 hover:border-ink-400'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <button
        onClick={() => void submit()}
        disabled={busy || !title.trim()}
        className="rounded-md bg-ember-500 px-5 py-2 font-semibold text-white hover:bg-ember-600 disabled:opacity-50"
      >
        {busy ? 'Writing to your DWN…' : 'Publish to your DWN'}
      </button>
      <p className="text-xs text-ink-400">
        The record is signed by your DID and stored in your DWN. Voyager agents across the mesh
        will discover it; no central server ever holds it.
      </p>
    </div>
  );
}
