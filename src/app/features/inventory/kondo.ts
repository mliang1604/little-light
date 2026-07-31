import { GEAR_BUCKETS } from '../../core/inventory';
import type { ItemView } from '../../core/inventory';

export type KondoMode = 'weapons' | 'armor';

/** Kinetic, Energy, Power. */
export const WEAPON_BUCKET_HASHES: ReadonlySet<number> = new Set(
  GEAR_BUCKETS.slice(0, 3).map((b) => b.hash),
);

/** Helmet, Gauntlets, Chest, Legs, Class Item. */
export const ARMOR_BUCKET_HASHES: ReadonlySet<number> = new Set(
  GEAR_BUCKETS.slice(3).map((b) => b.hash),
);

export function bucketsFor(mode: KondoMode): ReadonlySet<number> {
  return mode === 'armor' ? ARMOR_BUCKET_HASHES : WEAPON_BUCKET_HASHES;
}

/** Unequipped slots per gear bucket on a character. */
export const CHARACTER_BUCKET_SPACE = 9;

/** The slice of a roll assessment the dealer needs (RollAssessment satisfies it). */
export interface KondoRoll {
  readonly isGodRoll: boolean;
  readonly isPerfectRoll: boolean;
  readonly weapon: { readonly tier?: string; readonly rank?: number };
}

/** The slice of an armor set assessment the dealer needs. */
export interface KondoSet {
  readonly bestTier?: string;
}

export interface KondoCandidate {
  readonly item: ItemView;
  /** Weapons carry a roll; armor carries a set. Neither means unrated. */
  readonly roll?: KondoRoll | null;
  readonly set?: KondoSet | null;
}

/**
 * Armor is class-locked, so a Warlock's vault legs can never be dealt to a
 * Titan — the transfer would just fail. Weapons pass this freely.
 */
export function fitsCharacter(item: ItemView, classType: number): boolean {
  return item.classType == null || item.classType === classType;
}

export interface KondoDeal {
  /** Worst-first, capped by per-bucket space. */
  readonly moves: readonly ItemView[];
  /** Filter matches the protections kept out of the shard pile. */
  readonly protectedCount: number;
}

/** Which classes of gear the shard pile must never include. All on by default. */
export interface KondoGuards {
  readonly locked: boolean;
  readonly exotic: boolean;
  readonly crafted: boolean;
  readonly godRoll: boolean;
  readonly perfectRoll: boolean;
  readonly sTier: boolean;
  readonly topSet: boolean;
}

export const DEFAULT_GUARDS: KondoGuards = {
  locked: true,
  exotic: true,
  crafted: true,
  godRoll: true,
  perfectRoll: true,
  sTier: true,
  topSet: true,
};

/** Set tiers the topSet guard shields. */
const TOP_SET_TIERS = ['S', 'A'];

export const GUARD_DEFS: readonly {
  readonly key: keyof KondoGuards;
  readonly label: string;
  readonly description: string;
  /** Which modes this guard applies to — the others never see it. */
  readonly modes: readonly KondoMode[];
}[] = [
  {
    key: 'locked',
    label: 'Locked',
    description:
      'Locked gear is never dealt to the shard pile; clearing still sends it home to the vault.',
    modes: ['weapons', 'armor'],
  },
  {
    key: 'exotic',
    label: 'Exotic',
    description: 'Exotics stay out of the shard pile.',
    modes: ['weapons', 'armor'],
  },
  {
    key: 'crafted',
    label: 'Crafted',
    description: 'Weapon levels are lost forever on dismantle.',
    modes: ['weapons'],
  },
  {
    key: 'godRoll',
    label: 'God roll',
    description: 'Rolls the sheet calls god rolls.',
    modes: ['weapons'],
  },
  {
    key: 'perfectRoll',
    label: 'Perfect roll',
    description: 'God rolls with the recommended barrel and mag.',
    modes: ['weapons'],
  },
  {
    key: 'sTier',
    label: 'S-tier',
    description: 'Any roll of a weapon the sheet rates S.',
    modes: ['weapons'],
  },
  {
    key: 'topSet',
    label: 'Top-tier set',
    description: 'Armor whose set bonus the sheet rates S or A.',
    modes: ['armor'],
  },
];

export function guardsFor(mode: KondoMode): typeof GUARD_DEFS {
  return GUARD_DEFS.filter((guard) => guard.modes.includes(mode));
}

/**
 * The floor under "the filter picks the pile": guarded classes are never
 * dealt for dismantling no matter what the filter matches. Every guard can
 * be switched off on the panel's safeguards page — deliberately, one by one.
 * Weapon-only guards no-op on armor and vice versa, since a candidate only
 * ever carries one of the two ratings.
 */
export function isProtected({ item, roll, set }: KondoCandidate, guards: KondoGuards): boolean {
  return (
    (guards.locked && item.locked === true) ||
    (guards.exotic && item.tier >= 6) ||
    (guards.crafted && item.crafted === true) ||
    (guards.godRoll && roll?.isGodRoll === true) ||
    (guards.perfectRoll && roll?.isPerfectRoll === true) ||
    (guards.sTier && roll?.weapon.tier === 'S') ||
    (guards.topSet && set?.bestTier != null && TOP_SET_TIERS.includes(set.bestTier))
  );
}

/** Sheet tiers from most to least dismantlable; S never reaches this list. */
const WORST_FIRST = ['F', 'E', 'D', 'C', 'B', 'A'];

/** The sheet rating that drives ranking — a weapon's roll or an armor set. */
function ratingOf(candidate: KondoCandidate): { tier?: string; rank?: number } {
  return candidate.roll
    ? { tier: candidate.roll.weapon.tier, rank: candidate.roll.weapon.rank }
    : { tier: candidate.set?.bestTier };
}

/**
 * Deal order: gear the sheet does not rate at all goes first (endgame filler,
 * and for armor that means pieces with no set bonus), then rated gear from F
 * upward; within a tier, worse rank first, then the lower gear tier.
 */
export function rankJunk(
  candidates: readonly KondoCandidate[],
  guards: KondoGuards,
): readonly KondoCandidate[] {
  const place = (c: KondoCandidate): number => {
    const tier = ratingOf(c).tier;
    if (!tier) return -1;
    const index = WORST_FIRST.indexOf(tier);
    return index === -1 ? WORST_FIRST.length : index;
  };
  return candidates
    .filter((c) => !isProtected(c, guards))
    .sort((a, b) => {
      const byTier = place(a) - place(b);
      if (byTier !== 0) return byTier;
      const byRank = (ratingOf(b).rank ?? 0) - (ratingOf(a).rank ?? 0);
      if (byRank !== 0) return byRank;
      const byGearTier = (a.item.gearTier ?? 0) - (b.item.gearTier ?? 0);
      if (byGearTier !== 0) return byGearTier;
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
