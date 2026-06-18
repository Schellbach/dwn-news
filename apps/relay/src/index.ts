import { connectRuntime, runVoyagerOnce, loopForever } from '@dwn-news/agents';

/**
 * DWN News community relay — the bootstrapping fallback for discovery
 * (meshd pattern: a well-known, always-on curator node).
 *
 * What it is:
 *   - A long-lived DID running Voyager continuously, so its DWN always
 *     holds a fresh curated index + front-page snapshots (anyone can read
 *     them anonymously — that's the app's cold-start feed).
 *   - A gossip target: other Voyagers push `submission` pointers into
 *     this node's inbox; our Voyager verifies each one against the
 *     author's DWN before indexing. Submissions are hints, not authority.
 *
 * What it is NOT:
 *   - A data host. Posts/comments/votes stay in their authors' DWNs;
 *     this node stores only pointers and rankings, and anyone can run
 *     a competing relay — users can merge several.
 *
 * A tiny HTTP endpoint exposes the relay's DID so apps and peers can
 * bootstrap without hardcoding it.
 */

const ctx = await connectRuntime({
  name     : 'relay',
  dataPath : process.env.DWN_NEWS_RELAY_DATA_PATH ?? '.data/relay',
});

const port = Number(process.env.PORT ?? 8787);
Bun.serve({
  port,
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/' || url.pathname === '/info') {
      return Response.json({
        service : 'dwn-news-relay',
        role    : 'curator',
        did     : ctx.did,
        topics  : (process.env.DWN_NEWS_RELAY_TOPICS ?? 'bitcoin,ai,dwn,startups').split(','),
        hint    : 'Query this DID for curated-index snapshots; gossip submissions to it.',
      });
    }
    return new Response('not found', { status: 404 });
  },
});

console.log(`relay info endpoint: http://localhost:${port}/info`);
console.log(`relay curator DID:   ${ctx.did}`);

const shutdown = async () => {
  await ctx.disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await loopForever('relay-voyager', Number(process.env.DWN_NEWS_RELAY_INTERVAL_MS ?? 60_000), () => runVoyagerOnce(ctx));
