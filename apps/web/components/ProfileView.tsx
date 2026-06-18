'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getAnonymousDwn } from '../lib/enbox-context';
import { shortDid, timeAgo } from '../lib/config';

interface ProfilePost {
  id: string;
  title: string;
  kind: string;
  url?: string;
  domain?: string;
  topics?: string[];
  createdAt: string;
}

export function ProfileView({ did }: { did: string }) {
  const [profile, setProfile] = useState<{ displayName?: string; bio?: string } | null>();
  const [posts, setPosts] = useState<ProfilePost[]>([]);

  useEffect(() => {
    void (async () => {
      const dwn = await getAnonymousDwn();
      const [profileRes, postsRes] = await Promise.allSettled([
        dwn.records.query({
          from: did,
          filter: { protocol: 'https://identity.foundation/protocols/profile', protocolPath: 'profile' },
        }),
        dwn.records.query({
          from: did,
          filter: { protocol: 'https://dwn.news/protocols/news', protocolPath: 'post' },
        }),
      ]);

      if (profileRes.status === 'fulfilled' && profileRes.value.records?.[0]) {
        setProfile(await profileRes.value.records[0].data.json().catch(() => null));
      } else {
        setProfile(null);
      }

      if (postsRes.status === 'fulfilled') {
        const list: ProfilePost[] = [];
        for (const r of postsRes.value.records ?? []) {
          const data = await r.data.json().catch(() => undefined);
          if (data?.title) {
            list.push({ id: r.id, createdAt: r.dateCreated, ...data });
          }
        }
        list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        setPosts(list);
      }
    })();
  }, [did]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="rounded-lg border border-ink-800 bg-ink-900 p-5">
        <h1 className="text-lg font-bold text-white">{profile?.displayName ?? shortDid(did)}</h1>
        <p className="mt-0.5 break-all font-mono text-xs text-ink-400">{did}</p>
        {profile?.bio && <p className="mt-2 text-sm text-ink-300">{profile.bio}</p>}
        <p className="mt-2 text-xs text-ink-400">
          This profile and all posts below are read live from this DID&apos;s DWN.
        </p>
      </header>

      <section>
        <h2 className="mb-2 font-semibold text-white">Submissions ({posts.length})</h2>
        {posts.length === 0 ? (
          <p className="text-sm text-ink-400">No public posts (or the DWN is unreachable).</p>
        ) : (
          <ul className="space-y-2">
            {posts.map((p) => (
              <li key={p.id} className="rounded-md px-2 py-1.5 hover:bg-ink-900">
                <Link href={`/post/${encodeURIComponent(did)}/${p.id}`} className="font-medium text-white hover:text-ember-400">
                  {p.title}
                </Link>
                <span className="ml-2 text-xs text-ink-400">
                  {p.domain ? `(${p.domain}) · ` : ''}
                  {p.kind} · {timeAgo(p.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
