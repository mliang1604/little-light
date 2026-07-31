import type { ArmorSetDef } from './manifest.service';
import type { SheetSetBonus } from './rolls';

/** Sheet tiers, best first. */
const TIER_ORDER = ['S', 'A', 'B', 'C', 'D', 'E', 'F'];

export interface ArmorSetBonusView {
  readonly pieces: number;
  readonly name: string;
  readonly tier?: string;
  readonly rank?: number;
  readonly tags: readonly string[];
  readonly trigger?: string;
  readonly effect?: string;
  readonly description?: string;
}

export interface ArmorSetAssessment {
  readonly setName: string;
  /** Where the set drops, per the sheet. */
  readonly source?: string;
  /** The 2- and 4-piece bonuses, fewest pieces first. */
  readonly bonuses: readonly ArmorSetBonusView[];
  /** Best tier among the rated bonuses — what the tile badge shows. */
  readonly bestTier?: string;
}

export type SetBonusLookup = (perkName: string) => SheetSetBonus | undefined;

/** The better of two sheet tiers, or whichever one is rated. */
export function betterTier(a: string | undefined, b: string | undefined): string | undefined {
  const rank = (tier: string | undefined) => {
    const index = tier ? TIER_ORDER.indexOf(tier) : -1;
    return index < 0 ? Number.POSITIVE_INFINITY : index;
  };
  const best = rank(a) <= rank(b) ? a : b;
  return rank(best) === Number.POSITIVE_INFINITY ? undefined : best;
}

/**
 * Pairs a manifest armor set with the sheet's ratings for its bonuses. The
 * join is by bonus perk name — set display names drift between the sheet and
 * the manifest, perk names don't. Unrated bonuses still render, without a tier.
 */
export function assessArmorSet(set: ArmorSetDef, lookup: SetBonusLookup): ArmorSetAssessment {
  let bestTier: string | undefined;
  let source: string | undefined;
  const bonuses = set.bonuses.map((bonus) => {
    const sheet = lookup(bonus.perk);
    bestTier = betterTier(bestTier, sheet?.tier);
    source ??= sheet?.source;
    return {
      pieces: bonus.pieces,
      name: bonus.perk,
      tier: sheet?.tier,
      rank: sheet?.rank,
      tags: sheet?.tags ?? [],
      trigger: sheet?.trigger,
      effect: sheet?.effect,
      description: sheet?.description,
    };
  });
  return { setName: set.name, source, bonuses, bestTier };
}
