import { Enbox } from '@enbox/api';
import { SocialGraphProtocol, ProfileProtocol } from '@enbox/protocols';
import { NewsClient } from '@dwn-news/core';
import { connectRuntime } from './runtime';
import { runVoyagerOnce } from './voyager';

/**
 * Seed script — bootstraps a tiny local DWN News community so you can see
 * the whole discovery pipeline working end-to-end:
 *
 *   1. Creates three member identities (alice / bob / carol), each with
 *      their own sovereign DWN under .data/seed/<name>.
 *   2. Each member publishes a profile + sample posts, then cross-votes
 *      and comments on each other's posts (records flow DWN → DWN).
 *   3. Creates a CURATOR identity, friends the members, and runs one full
 *      Voyager pass so its DWN holds a curated index + front-page snapshots.
 *   4. Prints the DIDs — paste the curator DID into apps/web/.env.local as
 *      NEXT_PUBLIC_DWN_NEWS_BOOTSTRAP to give the app a cold-start feed.
 *
 * Note: did:dht identity creation publishes to the DHT, so this needs
 * network access.
 */

const PASSWORD = process.env.DWN_NEWS_PASSWORD ?? 'dwn-news-dev-password';

interface Member {
  name: string;
  enbox: Enbox;
  did: string;
  client: NewsClient;
}

async function createMember(name: string): Promise<Member> {
  const { enbox, session } = await Enbox.connect({
    password       : PASSWORD,
    dataPath       : `.data/seed/${name}`,
    createIdentity : true,
    sync           : 'off',
    metadata       : { name },
  });
  const client = new NewsClient(enbox, session.did);
  await client.configure();

  const profile = enbox.using(ProfileProtocol);
  await profile.configure();
  const { records: existing } = await profile.records.query('profile');
  if (!existing.length) {
    await profile.records.create('profile', {
      data: { displayName: name, bio: `${name} — DWN News seed member` },
      published: true,
    });
  }
  console.log(`  ${name}: ${session.did}`);
  return { name, enbox, did: session.did, client };
}

const SAMPLE_POSTS: Array<{ by: number; title: string; url?: string; text?: string; kind: 'story' | 'ask' | 'show'; topics: string[] }> = [
  { by: 0, title: 'BIP-374: Discrete Log Equality Proofs merged into Bitcoin Core', url: 'https://github.com/bitcoin/bitcoin/pull/31000', kind: 'story', topics: ['bitcoin', 'protocol'] },
  { by: 0, title: 'Ask DWN: best patterns for offline-first DWN sync?', text: 'Building a mobile client — how are you handling conflict resolution when a node rejoins after days offline?', kind: 'ask', topics: ['dwn', 'sync'] },
  { by: 1, title: 'Lightning routing economics in 2026: a data deep-dive', url: 'https://example.com/lightning-routing-2026', kind: 'story', topics: ['bitcoin', 'lightning'] },
  { by: 1, title: 'Show DWN: meshd-backed community relay in 200 lines', url: 'https://github.com/example/mini-relay', kind: 'show', topics: ['dwn', 'meshd'] },
  { by: 2, title: 'Why agentic memory beats RAG for personal software', url: 'https://example.com/agentic-memory', kind: 'story', topics: ['ai', 'agents'] },
  { by: 2, title: 'Show DWN: I built a sovereign HN on Enbox', text: 'Posts, comments and votes all live in personal DWNs. Discovery via a tri-agent swarm. Feedback welcome!', kind: 'show', topics: ['dwn', 'enbox', 'startups'] },
];

console.log('Creating member identities…');
const members = [await createMember('alice'), await createMember('bob'), await createMember('carol')];

console.log('Publishing posts…');
const posted: Array<{ author: Member; recordId: string; contextId: string; title: string }> = [];
for (const p of SAMPLE_POSTS) {
  const author = members[p.by];
  const { record } = await author.client.submitPost(p);
  if (record) {
    posted.push({ author, recordId: record.id, contextId: record.contextId!, title: p.title });
    console.log(`  [${author.name}] ${p.title}`);
  }
}

console.log('Cross-voting and commenting…');
for (const post of posted) {
  for (const member of members) {
    if (member.did === post.author.did) continue;
    await member.client.upvotePost({ postAuthorDid: post.author.did, postContextId: post.contextId }).catch(() => {});
  }
}
const firstPost = posted[0];
if (firstPost) {
  await members[1].client.comment({
    postAuthorDid : firstPost.author.did,
    postContextId : firstPost.contextId,
    text          : 'Huge for silent payments tooling. The DLEQ proofs make light-client verification practical.',
  }).catch(() => {});
  await members[2].client.comment({
    postAuthorDid : firstPost.author.did,
    postContextId : firstPost.contextId,
    text          : 'Anyone benchmarked verification cost on mobile yet?',
  }).catch(() => {});
}

console.log('Creating curator + running Voyager pass…');
process.env.DWN_NEWS_CRAWL_DIDS = members.map((m) => m.did).join(',');
const curator = await connectRuntime({ name: 'seed-curator', dataPath: '.data/seed/curator' });

const social = curator.enbox.using(SocialGraphProtocol);
await social.configure();
for (const m of members) {
  await social.records.create('friend', {
    data: { did: m.did, alias: m.name },
    tags: { did: m.did },
  }).catch(() => {});
}

await runVoyagerOnce(curator);

console.log('\n──────────────────────────────────────────────');
console.log('Seed complete. DIDs:');
for (const m of members) console.log(`  ${m.name.padEnd(8)} ${m.did}`);
console.log(`  curator  ${curator.did}`);
console.log('\nNext steps:');
console.log(`  echo 'NEXT_PUBLIC_DWN_NEWS_BOOTSTRAP=${curator.did}' >> apps/web/.env.local`);
console.log(`  export DWN_NEWS_BOOTSTRAP=${curator.did}   # for agent processes`);
console.log('──────────────────────────────────────────────');

for (const m of members) await m.enbox.disconnect().catch(() => {});
await curator.disconnect();
process.exit(0);
