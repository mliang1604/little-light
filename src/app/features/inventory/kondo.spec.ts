import { DEFAULT_GUARDS, isProtected, planKondoDeal, rankJunk } from './kondo';
import type { KondoCandidate, KondoRoll } from './kondo';
import type { ItemView } from '../../core/inventory';

const KINETIC = 1498876634;
const ENERGY = 2465295065;

function weapon(name: string, overrides: Partial<ItemView> = {}): ItemView {
  return {
    itemHash: 1,
    instanceId: name,
    name,
    tier: 5,
    quantity: 1,
    itemType: 'Auto Rifle',
    bucket: KINETIC,
    ...overrides,
  };
}

function roll(tier: string | undefined, rank?: number, flags: Partial<KondoRoll> = {}): KondoRoll {
  return {
    isGodRoll: false,
    isPerfectRoll: false,
    weapon: { tier, rank },
    ...flags,
  };
}

describe('isProtected', () => {
  const guard = (c: KondoCandidate) => isProtected(c, DEFAULT_GUARDS);

  it('shields locked, exotic, crafted, god and perfect rolls, and S tiers by default', () => {
    expect(guard({ item: weapon('locked', { locked: true }), roll: null })).toBe(true);
    expect(guard({ item: weapon('exotic', { tier: 6 }), roll: null })).toBe(true);
    expect(guard({ item: weapon('crafted', { crafted: true }), roll: null })).toBe(true);
    expect(guard({ item: weapon('god'), roll: roll('B', 1, { isGodRoll: true }) })).toBe(true);
    expect(guard({ item: weapon('perfect'), roll: roll('B', 1, { isPerfectRoll: true }) })).toBe(
      true,
    );
    expect(guard({ item: weapon('s-tier'), roll: roll('S', 4) })).toBe(true);
  });

  it('leaves ordinary and unrated legendaries eligible', () => {
    expect(guard({ item: weapon('plain'), roll: roll('F') })).toBe(false);
    expect(guard({ item: weapon('unrated'), roll: null })).toBe(false);
  });

  it('stops shielding a class when its guard is switched off', () => {
    const noLocked = { ...DEFAULT_GUARDS, locked: false };
    expect(isProtected({ item: weapon('locked', { locked: true }), roll: null }, noLocked)).toBe(
      false,
    );
    const noExotic = { ...DEFAULT_GUARDS, exotic: false };
    expect(isProtected({ item: weapon('exotic', { tier: 6 }), roll: null }, noExotic)).toBe(false);
  });
});

describe('rankJunk', () => {
  it('deals unrated first, then rated from F upward, worse rank first within a tier', () => {
    const candidates: KondoCandidate[] = [
      { item: weapon('a-tier'), roll: roll('A', 2) },
      { item: weapon('f-tier'), roll: roll('F', 1) },
      { item: weapon('unrated'), roll: null },
      { item: weapon('d-rank3'), roll: roll('D', 3) },
      { item: weapon('d-rank9'), roll: roll('D', 9) },
      { item: weapon('s-tier'), roll: roll('S', 1) },
    ];
    expect(rankJunk(candidates, DEFAULT_GUARDS).map((c) => c.item.name)).toEqual([
      'unrated',
      'f-tier',
      'd-rank9',
      'd-rank3',
      'a-tier',
    ]);
  });
});

describe('planKondoDeal', () => {
  it('fills only the free slots of each bucket and reports protected matches', () => {
    const candidates: KondoCandidate[] = [
      { item: weapon('k1'), roll: roll('F') },
      { item: weapon('k2'), roll: roll('E') },
      { item: weapon('k3'), roll: roll('D') },
      { item: weapon('e1', { bucket: ENERGY }), roll: roll('F') },
      { item: weapon('e-god', { bucket: ENERGY }), roll: roll('F', 1, { isGodRoll: true }) },
    ];
    const space = new Map([
      [KINETIC, 2],
      [ENERGY, 9],
    ]);
    const deal = planKondoDeal(candidates, space, DEFAULT_GUARDS);
    // e1 and k1 tie at tier F with no rank, so the name tie-break puts e1 first;
    // k3 stays behind because kinetic only has two free slots.
    expect(deal.moves.map((m) => m.instanceId)).toEqual(['e1', 'k1', 'k2']);
    expect(deal.protectedCount).toBe(1);
  });

  it('deals nothing into buckets with no recorded space', () => {
    const deal = planKondoDeal([{ item: weapon('k1'), roll: roll('F') }], new Map(), DEFAULT_GUARDS);
    expect(deal.moves).toEqual([]);
  });
});
