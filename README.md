# DWN News

Simulated Demo: https://courageous-pastelito-d3243c.netlify.app

A decentralized, **user-owned Hacker News** built on the [Enbox](https://github.com/enboxorg) stack.
Every post, comment, vote, and profile lives in its author's personal **Decentralized Web Node (DWN)** —
no central database, no platform lock-in. The hard problem of a sovereign HN is *global discovery*
("what's hot right now?"), and DWN News solves it with a **tri-agent swarm**.

```text
                              ┌─────────────────────────────────────────────┐
                              │                YOUR  DWN                    │
                              │                                             │
   the mesh                   │  news/post  news/comment  news/vote         │
                              │  curated-index (entries, snapshots, peers)  │
 ┌──────────┐  crawl          │  agent-state (checkpoints, tasks, affinity) │
 │ friends' │◄────────┐       └───────▲──────────▲──────────────▲───────────┘
 │   DWNs   │         │               │          │              │
 └──────────┘     ┌───┴────┐      ┌───┴────┐ ┌───┴─────┐  ┌─────┴─────┐
 ┌──────────┐     │ 🛰     │ rank │ 🧠     │ │ 🦾      │  │  Next.js  │
 │ curator  │◄────│VOYAGER │─────►│ HERMES │►│ OPENCLAW│  │  web app  │
 │  relays  │     │discover│ task │ learn  │ │ execute │  │ (PWA)     │
 └──────────┘     │ index  │ graph│ rerank │ │ notify  │  └───────────┘
      ▲           │ gossip │      │orchestr│ │ enrich  │
      │  gossip   └────────┘      └────────┘ └─────────┘
      └─────────────── submissions (verified pointers, never copies) ──────┘
```

## The 3-Agent Architecture

### 🛰 Voyager — Discovery, Indexing & Propagation

The answer to "what's hot?" without a central server. Each pass it:

1. **Discovers** sources: your SocialGraph friends, curator peers gossiped via `peer`
   records, bootstrap seeds, verified `submission` pointers, and every author it has
   ever observed (graph expansion).
2. **Crawls** public `news/post` records (plus their votes/comments) from each source DWN,
   resuming from DWN-persisted cursors.
3. **Scores** with Sybil-resistant hotness: votes are weighted by voter *reputation*
   (social-graph hop distance + karma + account age), so a thousand fresh Sybil DIDs
   contribute ~nothing while one well-connected DID counts fully. Time-decay gravity
   (HN-style, `(age+2)^1.8`) keeps the front page fresh.
4. **Indexes**: upserts lightweight `entry` pointers and squashed per-feed `snapshot`
   records (top/new/ask/show) into its own DWN — published, so *anyone* can read them
   anonymously. Entries point at posts; they never copy them. The author's DWN stays
   the single source of truth and can revoke at any time.
5. **Propagates**: gossips its best finds to community relays as `submission` records
   (executed by OpenClaw) and records newly met curators as `peer` records — forming
   the discovery mesh.

### 🧠 Hermes — Self-Improving Memory & Orchestration

The swarm's brain and long-term memory:

- **Observes** every interaction you make (submit = 1.0, comment = 0.8, upvote = 0.5,
  click = 0.15) and folds it into an EWMA **affinity model** over topics, domains, and
  authors. Stale interests decay; the model self-improves with every pass.
- **Persists** the model as a private, squashed `affinity` record in *your* DWN.
  With `MEMORYD_URL` set, every event is also mirrored to Enbox **memoryd** for
  long-horizon memory and richer task graphs.
- **Orchestrates**: drains `rerank-feed` tasks from Voyager, reranks the global index
  with `personalScore = hotness × (1 + topicAffinity + domainAffinity + authorAffinity
  + followedBoost)`, and delegates notification delivery to OpenClaw for genuinely
  new high-affinity stories.

### 🦾 OpenClaw — Execution & Automation

The swarm's hands. It never decides — it executes tasks the others enqueue:

- `enrich-link` — fetch external pages, scrape `<title>`/OpenGraph metadata
- `notify` — materialize user-facing notification records
- `gossip-entry` — push curated pointers into community relay inboxes
- `import-hn` — optional classic-HN front-page import (gated behind `DWN_NEWS_ENABLE_HN_IMPORT=1`)
- `crosspost` — send a post into another DID's DWN (private groups via SocialGraph)

It also holds the real-time reflex arc: a **LiveQuery** on `news/comment` turns
incoming replies to your posts into instant notifications.

### How they coordinate

All coordination state lives in **your DWN** via the private `agent-state` protocol:

- `checkpoint` — per-agent cursors (squashed; kill an agent anywhere, restart it anywhere)
- `task` — the shared work queue (memoryd task-graph compatible: `dependsOn`, status, results)
- `notification` — user-facing alerts
- `affinity` — Hermes' interest model

Voyager finds & ranks → Hermes personalizes & plans → OpenClaw executes. The agents are
stateless processes over sovereign state.

## How Discovery Works

1. **Cold start**: the app reads published `snapshot` records from bootstrap curator DIDs
   (`NEXT_PUBLIC_DWN_NEWS_BOOTSTRAP`) — anonymously, no identity needed. Community relays
   play the same role as Bitcoin's DNS seeds: they help you *find* the mesh, but never
   control your ranking.
2. **Sign in**: your own Voyager starts crawling your friends + the mesh, building a
   *local* index. The app merges curator snapshots with your index — offline-first, since
   your index lives in your local DWN.
3. **Personalization**: Hermes reranks "Top" using your affinity model. Two users see
   different front pages, computed from their own data, on their own node.
4. **Propagation**: when your Voyager finds something good, OpenClaw gossips a pointer to
   relays you trust. The relay's Voyager *re-verifies against the author's DWN* before
   indexing — submissions are hints, never authority.
5. **Spam/Sybil resistance**: reputation = graph distance + karma + age. Unknown DIDs get
   a tiny floor (visible, but cheap to discount in aggregate); votes from your social
   neighborhood dominate your view of "hot".

## Protocols (`packages/protocols`)

| Protocol | Types | Notes |
|---|---|---|
| `https://dwn.news/protocols/news` | `post`, `post/comment`, `post/vote` | Published. Anyone can comment/vote on your posts (records flow into your DWN, with the author keeping a sovereign copy). Post owner can co-delete comments (moderation). Tags (`kind`, `domain`, `topics`) power indexed queries. |
| `https://dwn.news/protocols/curated-index` | `entry`, `snapshot`, `peer`, `submission` | Published. Voyager's output: pointer entries, squashed front-page snapshots, curator gossip, and a verified-pointer inbox. |
| `https://dwn.news/protocols/agent-state` | `checkpoint`, `task`, `notification`, `affinity` | **Private.** The swarm's portable state. |
| Reused from `@enbox/protocols` | `Profile`, `SocialGraph`, `Lists` | Profiles render user pages; SocialGraph drives reputation, follows, and private groups. |

All data shapes are typed end-to-end (`defineProtocol` + schema maps; JSON Schemas in
`packages/protocols/schemas/` for `@enbox/protocol-codegen` interop).

## Repo structure

```text
packages/
  protocols/   # Protocol definitions + JSON schemas + TS data shapes
  core/        # NewsClient (typed data layer), scoring (hotness/reputation/affinity), registry
  agents/      # The swarm: runtime (checkpoints/tasks), voyager, hermes, openclaw, seed
apps/
  web/         # Next.js 15 + Tailwind PWA: PostList, Submit, CommentThread, AgentDashboard
  relay/       # Community curator node (always-on Voyager + bootstrap HTTP endpoint)
```

## Setup

Prereqs: [Bun](https://bun.sh) ≥ 1.1. (`did:dht` creation publishes to the DHT, so first
runs need network access.)

```bash
bun install

# 1. Seed a local community (3 members + 1 curator, posts, votes, comments,
#    and a full Voyager pass). Prints the DIDs when done.
bun run seed

# 2. Give the web app a cold-start feed:
echo 'NEXT_PUBLIC_DWN_NEWS_BOOTSTRAP=<curator-did-from-seed>' >> apps/web/.env.local

# 3. Run the app:
bun run dev:web          # http://localhost:3000

# 4. Run your agent swarm (separate terminal). Shares one identity + one
#    DWN connection; resumes from DWN checkpoints after restarts:
bun run agents:all

# Optional: a community relay node (always-on curator + /info endpoint):
bun run relay:up
```

Individual agent runners (each gets its own data path; export the same
`DWN_NEWS_RECOVERY_PHRASE` to share one identity across processes):

```bash
bun run agent:voyager
bun run agent:hermes
bun run agent:openclaw
```

### Environment

| Variable | Used by | Purpose |
|---|---|---|
| `DWN_NEWS_PASSWORD` | agents/relay | vault password (dev default provided) |
| `DWN_NEWS_RECOVERY_PHRASE` | agents | share one identity across agent processes |
| `DWN_NEWS_DWN_ENDPOINTS` | agents | remote DWN endpoints for your identity |
| `DWN_NEWS_BOOTSTRAP` | agents | comma-separated curator DIDs to crawl |
| `DWN_NEWS_RELAY_DIDS` | Voyager | relays to gossip your best finds to |
| `DWN_NEWS_CRAWL_DIDS` | Voyager | extra DIDs to crawl (testing) |
| `DWN_NEWS_ENABLE_HN_IMPORT` | OpenClaw | set `1` to allow classic-HN imports |
| `MEMORYD_URL` | Hermes/OpenClaw | mirror task-graph events to Enbox memoryd |
| `NEXT_PUBLIC_DWN_NEWS_BOOTSTRAP` | web | cold-start curator DIDs |

## Design principles

- **Sovereignty** — posts/comments/votes are records in their authors' DWNs. Curated
  indexes hold pointers, never copies. Deleting your record deletes it everywhere that
  respects the protocol; moderation is per-DWN (`co-delete`), not global.
- **Interoperability** — all protocols are `published` with stable URIs and JSON Schemas;
  any other client or agent can read, write, and extend them. Profiles and social graphs
  reuse the standard Enbox protocols.
- **Agentic resilience** — agents are stateless workers over DWN-persisted state. Kill
  them, move them between machines, run them on a server or a laptop: checkpoints, the
  task queue, and the affinity model travel with your DWN.
- **Community fit** — first-class topic tags (`bitcoin`, `lightning`, `bitdevs`,
  `protocol`, …), topic-focused curators, and SocialGraph groups for private BitDevs-style
  discussion.
