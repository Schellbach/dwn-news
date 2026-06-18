import { connectRuntime } from './runtime';
import { voyagerLoop } from './voyager';
import { hermesLoop } from './hermes';
import { openClawLoop } from './openclaw';

/**
 * Run the full tri-agent swarm in one process, sharing a single identity
 * and a single DWN connection. This is the recommended local mode:
 *
 *   bun run agents:all
 *
 * Voyager discovers & indexes, Hermes learns & orchestrates, OpenClaw
 * executes. All coordination flows through agent-state task records in
 * the user's DWN — kill this process at any moment and restart it
 * anywhere; the swarm resumes from its DWN checkpoints.
 */
const ctx = await connectRuntime({ name: 'swarm' });

const shutdown = async () => {
  console.log('\nshutting down swarm…');
  await ctx.disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await Promise.race([
  voyagerLoop(ctx, Number(process.env.DWN_NEWS_VOYAGER_INTERVAL_MS ?? 60_000)),
  hermesLoop(ctx, Number(process.env.DWN_NEWS_HERMES_INTERVAL_MS ?? 30_000)),
  openClawLoop(ctx, Number(process.env.DWN_NEWS_OPENCLAW_INTERVAL_MS ?? 15_000)),
]);
