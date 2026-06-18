import { connectRuntime } from './runtime';
import { voyagerLoop } from './voyager';
import { hermesLoop } from './hermes';
import { openClawLoop } from './openclaw';

/**
 * Run a single agent standalone:
 *
 *   bun run agent:voyager | agent:hermes | agent:openclaw
 *
 * Each standalone agent gets its own data path (.data/<agent>). To make
 * separate processes share ONE identity (the normal setup), export the
 * same DWN_NEWS_RECOVERY_PHRASE to all of them. Without it, each process
 * creates its own DID — useful for running a dedicated curator Voyager.
 */
const agent = process.argv[2];
if (agent !== 'voyager' && agent !== 'hermes' && agent !== 'openclaw') {
  console.error('usage: bun run src/run.ts <voyager|hermes|openclaw>');
  process.exit(1);
}

const ctx = await connectRuntime({ name: agent, dataPath: process.env.DWN_NEWS_DATA_PATH ?? `.data/${agent}` });

const shutdown = async () => {
  await ctx.disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (agent === 'voyager') await voyagerLoop(ctx);
else if (agent === 'hermes') await hermesLoop(ctx);
else await openClawLoop(ctx);
