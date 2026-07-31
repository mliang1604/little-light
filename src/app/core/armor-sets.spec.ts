import { assessArmorSet, betterTier } from './armor-sets';
import { buildSetBonusIndex, normalizeName } from './rolls';
import type { SheetSetBonus } from './rolls';
import type { ArmorSetDef } from './manifest.service';

function bonus(overrides: Partial<SheetSetBonus> & Pick<SheetSetBonus, 'bonus'>): SheetSetBonus {
  return { set: 'Exodus Down', tags: [], ...overrides };
}

const SHEET: SheetSetBonus[] = [
  bonus({
    bonus: 'Repurposed Charge',
    pieces: 4,
    tier: 'S',
    rank: 2,
    source: 'Nessus',
    tags: ['survivability'],
    trigger: 'gaining, losing, or spending Armor Charge',
    effect: '13% / 21% / 30% DR',
    description: 'most consistent build-agnostic survivability set bonus',
  }),
  bonus({ bonus: 'Emergency Electromagnet', pieces: 2, tier: 'C', rank: 40, source: 'Nessus' }),
];

const index = buildSetBonusIndex(SHEET);
const lookup = (perk: string) => index.get(normalizeName(perk));

const EXODUS: ArmorSetDef = {
  hash: 1,
  name: 'Exodus Down',
  bonuses: [
    { pieces: 2, perk: 'Emergency Electromagnet' },
    { pieces: 4, perk: 'Repurposed Charge' },
  ],
};

describe('betterTier', () => {
  it('prefers the higher sheet tier and ignores unrated ones', () => {
    expect(betterTier('C', 'S')).toBe('S');
    expect(betterTier('S', 'C')).toBe('S');
    expect(betterTier(undefined, 'B')).toBe('B');
    expect(betterTier('B', undefined)).toBe('B');
    expect(betterTier(undefined, undefined)).toBeUndefined();
    expect(betterTier('???', undefined)).toBeUndefined();
  });
});

describe('assessArmorSet', () => {
  it('joins manifest bonuses to sheet ratings by perk name', () => {
    const set = assessArmorSet(EXODUS, lookup);
    expect(set.setName).toBe('Exodus Down');
    expect(set.source).toBe('Nessus');
    expect(set.bestTier).toBe('S');
    expect(set.bonuses.map((b) => [b.pieces, b.name, b.tier])).toEqual([
      [2, 'Emergency Electromagnet', 'C'],
      [4, 'Repurposed Charge', 'S'],
    ]);
    expect(set.bonuses[1]!.effect).toBe('13% / 21% / 30% DR');
    expect(set.bonuses[1]!.tags).toEqual(['survivability']);
  });

  it('joins by perk name even when the set is named differently on the sheet', () => {
    // The sheet calls Wayward Psyche "Uncaged Deviants"; the perk names match.
    const wayward: ArmorSetDef = {
      hash: 2,
      name: 'Wayward Psyche',
      bonuses: [{ pieces: 4, perk: 'Repurposed Charge' }],
    };
    expect(assessArmorSet(wayward, lookup).bestTier).toBe('S');
  });

  it('keeps unrated bonuses without a tier', () => {
    const unknown: ArmorSetDef = {
      hash: 3,
      name: 'Brand New Set',
      bonuses: [{ pieces: 2, perk: 'Not On The Sheet' }],
    };
    const set = assessArmorSet(unknown, lookup);
    expect(set.bestTier).toBeUndefined();
    expect(set.bonuses).toEqual([
      {
        pieces: 2,
        name: 'Not On The Sheet',
        tier: undefined,
        rank: undefined,
        tags: [],
        trigger: undefined,
        effect: undefined,
        description: undefined,
      },
    ]);
  });
});
