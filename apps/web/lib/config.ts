/** Bootstrap curator DIDs — the cold-start discovery seeds for the app. */
export function bootstrapCurators(): string[] {
  return (process.env.NEXT_PUBLIC_DWN_NEWS_BOOTSTRAP ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const FEEDS = ['top', 'new', 'ask', 'show'] as const;
export type Feed = (typeof FEEDS)[number];

export function shortDid(did: string): string {
  if (did.length <= 24) return did;
  return `${did.slice(0, 16)}…${did.slice(-6)}`;
}

export function timeAgo(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? '1 day ago' : `${d} days ago`;
}
