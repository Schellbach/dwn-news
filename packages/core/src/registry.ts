/**
 * Bootstrap registry — the cold-start answer to "which DWNs do I even look at?"
 *
 * Discovery sources, in trust order:
 *  1. Your SocialGraph friends (and their friends, via Voyager graph expansion)
 *  2. Curator peers gossiped via curated-index `peer` records
 *  3. This static seed list (community relay curators) — same role as
 *     Bitcoin Core's DNS seeds: only used to find the mesh, never trusted
 *     for ranking by itself.
 */

export interface RegistryEntry {
  did: string;
  label: string;
  role: 'curator' | 'relay' | 'member';
  topics?: string[];
}

export const BOOTSTRAP_REGISTRY: RegistryEntry[] = [
  // Replace with real community curator DIDs once deployed.
  // The seed script (bun run seed) prints the DIDs it creates so you can
  // paste them here and into apps/web/.env.
];

/** Environment override: comma-separated DIDs in DWN_NEWS_BOOTSTRAP. */
export function bootstrapDids(): string[] {
  const env = (globalThis as Record<string, any>).process?.env?.DWN_NEWS_BOOTSTRAP
    ?? (import.meta as any).env?.VITE_DWN_NEWS_BOOTSTRAP;
  const fromEnv: string[] = typeof env === 'string' && env.length > 0 ? env.split(',').map((s: string) => s.trim()) : [];
  return [...new Set([...fromEnv, ...BOOTSTRAP_REGISTRY.map((e) => e.did)])];
}
