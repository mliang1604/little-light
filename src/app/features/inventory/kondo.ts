import { GEAR_BUCKETS } from '../../core/inventory';
import type { ItemView } from '../../core/inventory';

/** Kinetic, Energy, Power — the only buckets Marie Kondo mode touches. */
export const WEAPON_BUCKET_HASHES: ReadonlySet<number> = new Set(
  GEAR_BUCKETS.slice(0, 3).map((b) => b.hash),
);

/** Unequipped slots per weapon bucket on a character. */
export const CHARACTER_BUCKET_SPACE = 9;

/** The slice of a roll assessment the dealer needs (RollAssessment satisfies it). */
export interface KondoRoll {
  readonly isGodRoll: boolean;
  readonly isPerfectRoll: boolean;
  readonly weapon: { readonly tier?: string; readonly rank?: number };
}

export interface KondoCandidate {
  readonly item: ItemView;
  readonly roll: KondoRoll | null;
}

export interface KondoDeal {
  /** Worst-first, capped by per-bucket space. */
  readonly moves: readonly ItemView[];
  /** Filter matches the protections kept out of the shard pile. */
  readonly protectedCount: number;
}

/**
 * The floor under "the filter picks the pile": these are never dealt for
 * dismantling no matter what the filter matches. Locked items are dealt like
 * any other — the player unlocks in game before dismantling anyway.
 */
export function isProtected({ item, roll }: KondoCandidate): boolean {
  return (
    item.tier >= 6 || // exotic
    item.crafted === true || // levels are lost forever
    roll?.isGodRoll === true ||
    roll?.isPerfectRoll === true ||
    roll?.weapon.tier === 'S'
  );
}

/** Sheet tiers from most to least dismantlable; S never reaches this list. */
const WORST_FIRST = ['F', 'E', 'D', 'C', 'B', 'A'];

/**
 * Deal order: weapons the sheet does not rate at all go first (endgame
 * filler), then rated weapons from F upward; within a tier, worse rank first.
 */
export function rankJunk(candidates: readonly KondoCandidate[]): readonly KondoCandidate[] {
  const place = (c: KondoCandidate): number => {
    const tier = c.roll?.weapon.tier;
    if (!tier) return -1;
    const index = WORST_FIRST.indexOf(tier);
    return index === -1 ? WORST_FIRST.length : index;
  };
  return candidates
    .filter((c) => !isProtected(c))
    .sort((a, b) => {
      const byTier = place(a) - place(b);
      if (byTier !== 0) return byTier;
      const byRank = (b.roll?.weapon.rank ?? 0) - (a.roll?.weapon.rank ?? 0);
      if (byRank !== 0) return byRank;
      return a.item.name.localeCompare(b.item.name);
    });
}

/** Picks the worst eligible candidates that fit the free slots per bucket. */
export function planKondoDeal(
  candidates: readonly KondoCandidate[],
  spaceByBucket: ReadonlyMap<number, number>,
): KondoDeal {
  const ranked = rankJunk(candidates);
  const space = new Map(spaceByBucket);
  const moves: ItemView[] = [];
  for (const { item } of ranked) {
    const left = space.get(item.bucket) ?? 0;
    if (left <= 0) continue;
    space.set(item.bucket, left - 1);
    moves.push(item);
  }
  return { moves, protectedCount: candidates.length - ranked.length };
}
