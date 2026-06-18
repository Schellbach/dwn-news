import type { CuratedEntryData, EntrySignals, AffinityData } from '@dwn-news/protocols';

/**
 * Hotness scoring — HN-style gravity with Sybil-resistant vote weighting.
 *
 *            (weightedUpvotes)^0.8  +  0.5 * commenters
 *  hotness = ─────────────────────────────────────────── * qualityFactor
 *                    (ageHours + 2)^1.8
 *
 *  - `weightedUpvotes` = Σ reputation(voterDid) — a thousand zero-reputation
 *    Sybil DIDs contribute ~0; one well-connected DID contributes ~1.
 *  - `commenters` (distinct DIDs) counts more than raw comment volume:
 *    discussion breadth is harder to fake than depth.
 *  - Gravity 1.8 ≈ HN's decay: a story needs ~3x the votes to stay ranked
 *    after 12h.
 */

export const GRAVITY = 1.8;
export const VOTE_EXPONENT = 0.8;
export const COMMENTER_WEIGHT = 0.5;

export function hotness(signals: EntrySignals, postedAt: string, now = Date.now()): number {
  const ageHours = Math.max(0, (now - Date.parse(postedAt)) / 3_600_000);
  const votes = Math.max(0, signals.weightedUpvotes);
  const numerator = Math.pow(votes, VOTE_EXPONENT) + COMMENTER_WEIGHT * signals.commenters;
  return numerator / Math.pow(ageHours + 2, GRAVITY);
}

/**
 * Reputation of a DID as seen from the local node. Inputs:
 *  - graph: 1.0 for direct friends, decays by hop distance (max 3 hops)
 *  - karma: log-scaled accumulated weighted upvotes received
 *  - age:   ramps 0 → 1 over the first 30 days a DID has been observed
 *
 * Result ∈ [0.01, ~2]. Unknown DIDs get a small floor so that genuinely new
 * users are visible but cheap to discount in aggregate.
 */
export interface ReputationInputs {
  /** Social-graph hop distance: 0 = self, 1 = friend, Infinity = unknown. */
  hopDistance: number;
  /** Total weighted upvotes this DID's content has received. */
  karma: number;
  /** When this DID was first observed by Voyager (ISO). */
  firstSeenAt?: string;
}

export const REPUTATION_FLOOR = 0.01;

export function reputation(inputs: ReputationInputs, now = Date.now()): number {
  const graphScore =
    inputs.hopDistance === 0 ? 1 :
    inputs.hopDistance === 1 ? 1 :
    inputs.hopDistance === 2 ? 0.5 :
    inputs.hopDistance === 3 ? 0.25 : 0;

  const karmaScore = Math.min(1, Math.log10(1 + Math.max(0, inputs.karma)) / 2); // 100 karma → 1.0

  let ageScore = 0;
  if (inputs.firstSeenAt) {
    const days = (now - Date.parse(inputs.firstSeenAt)) / 86_400_000;
    ageScore = Math.min(1, Math.max(0, days / 30));
  }

  return Math.max(REPUTATION_FLOOR, graphScore + karmaScore * 0.7 + ageScore * 0.3);
}

/**
 * Hermes' personalization layer: rerank a globally-hot feed for one user.
 *
 *  personalScore = hotness * (1 + topicAffinity + domainAffinity + authorAffinity)
 *
 * Affinities are EWMA weights in [0,1] learned from the user's votes,
 * comments, submissions, and reading behavior. A followedBoost is applied
 * for authors in the user's SocialGraph.
 */
export interface RerankOptions {
  affinity: AffinityData | null;
  followedDids?: Set<string>;
  followedBoost?: number;
}

export function personalScore(entry: CuratedEntryData, opts: RerankOptions, now = Date.now()): number {
  const base = hotness(entry.signals, entry.postedAt, now);
  if (!opts.affinity && !opts.followedDids) return base;

  let boost = 0;
  const a = opts.affinity;
  if (a) {
    for (const t of entry.topics ?? []) boost += a.topics[t] ?? 0;
    if (entry.domain) boost += (a.domains[entry.domain] ?? 0) * 0.5;
    boost += (a.authors[entry.authorDid] ?? 0) * 0.5;
  }
  if (opts.followedDids?.has(entry.authorDid)) {
    boost += opts.followedBoost ?? 0.75;
  }
  return base * (1 + Math.min(3, boost));
}

/**
 * EWMA affinity update — called by Hermes for every observed interaction.
 * Interaction strengths: submit=1.0, comment=0.8, upvote=0.5, click=0.15.
 */
export const INTERACTION_STRENGTH = {
  submit  : 1.0,
  comment : 0.8,
  upvote  : 0.5,
  click   : 0.15,
} as const;

export type InteractionKind = keyof typeof INTERACTION_STRENGTH;

const EWMA_ALPHA = 0.1;

export function updateAffinity(
  affinity: AffinityData,
  interaction: { kind: InteractionKind; topics?: string[]; domain?: string; authorDid?: string },
): AffinityData {
  const strength = INTERACTION_STRENGTH[interaction.kind];
  const bump = (map: Record<string, number>, key: string) => {
    map[key] = Math.min(1, (map[key] ?? 0) * (1 - EWMA_ALPHA) + strength * EWMA_ALPHA * 2);
  };
  // Gentle global decay so stale interests fade.
  const decay = (map: Record<string, number>) => {
    for (const k of Object.keys(map)) {
      map[k] *= 0.999;
      if (map[k] < 0.005) delete map[k];
    }
  };

  decay(affinity.topics);
  decay(affinity.domains);
  decay(affinity.authors);

  for (const t of interaction.topics ?? []) bump(affinity.topics, t);
  if (interaction.domain) bump(affinity.domains, interaction.domain);
  if (interaction.authorDid) bump(affinity.authors, interaction.authorDid);

  affinity.sampleCount += 1;
  affinity.updatedAt = new Date().toISOString();
  return affinity;
}

export function emptyAffinity(): AffinityData {
  return { topics: {}, domains: {}, authors: {}, updatedAt: new Date().toISOString(), sampleCount: 0 };
}

/** Bucket a hotness score 0..100 for tag-indexed filtering on curated entries. */
export function scoreBucket(score: number): number {
  return Math.max(0, Math.min(100, Math.round(Math.log10(1 + score * 100) * 33)));
}
