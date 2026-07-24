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

/** Which classes of weapon the shard pile must never include. All on by default. */
export interface KondoGuards {
  readonly locked: boolean;
  readonly exotic: boolean;
  readonly crafted: boolean;
  readonly godRoll: boolean;
  readonly perfectRoll: boolean;
  readonly sTier: boolean;
}

export const DEFAULT_GUARDS: KondoGuards = {
  locked: true,
  exotic: true,
  crafted: true,
  godRoll: true,
  perfectRoll: true,
  sTier: true,
};

export const GUARD_DEFS: readonly {
  readonly key: keyof KondoGuards;
  readonly label: string;
  readonly description: string;
}[] = [
  { key: 'locked', label: 'Locked', description: 'Locked weapons are never dealt to the shard pile; clearing still sends them home to the vault.' },
  { key: 'exotic', label: 'Exotic', description: 'Exotics stay out of the shard pile.' },
  { key: 'crafted', label: 'Crafted', description: 'Weapon levels are lost forever on dismantle.' },
  { key: 'godRoll', label: 'God roll', description: 'Rolls the sheet calls god rolls.' },
  { key: 'perfectRoll', label: 'Perfect roll', description: 'God rolls with the recommended barrel and mag.' },
  { key: 'sTier', label: 'S-tier', description: 'Any roll of a weapon the sheet rates S.' },
];

/**
 * The floor under "the filter picks the pile": guarded classes are never
 * dealt for dismantling no matter what the filter matches. Every guard can
 * be switched off on the panel's safeguards page — deliberately, one by one.
 */
export function isProtected({ item, roll }: KondoCandidate, guards: KondoGuards): boolean {
  return (
    (guards.locked && item.locked === true) ||
    (guards.exotic && item.tier >= 6) ||
    (guards.crafted && item.crafted === true) ||
    (guards.godRoll && roll?.isGodRoll === true) ||
    (guards.perfectRoll && roll?.isPerfectRoll === true) ||
    (guards.sTier && roll?.weapon.tier === 'S')
  );
}

/** Sheet tiers from most to least dismantlable; S never reaches this list. */
const WORST_FIRST = ['F', 'E', 'D', 'C', 'B', 'A'];

/**
 * Deal order: weapons the sheet does not rate at all go first (endgame
 * filler), then rated weapons from F upward; within a tier, worse rank first.
 */
export function rankJunk(
  candidates: readonly KondoCandidate[],
  guards: KondoGuards,
): readonly KondoCandidate[] {
  const place = (c: KondoCandidate): number => {
    const tier = c.roll?.weapon.tier;
    if (!tier) return -1;
    const index = WORST_FIRST.indexOf(tier);
    return index === -1 ? WORST_FIRST.length : index;
  };
  return candidates
    .filter((c) => !isProtected(c, guards))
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
  guards: KondoGuards,
): KondoDeal {
  const ranked = rankJunk(candidates, guards);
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
