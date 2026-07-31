import {
  ARMOR_BUCKET_HASHES,
  DEFAULT_GUARDS,
  bucketsFor,
  guardsFor,
  isProtected,
  planKondoDeal,
  rankJunk,
} from './kondo';
import type { KondoCandidate, KondoRoll } from './kondo';
import { fitsCharacter } from '../../core/inventory';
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

describe('armor mode', () => {
  const HELMET = 3448274439;
  const armor = (name: string, overrides: Partial<ItemView> = {}) =>
    weapon(name, { bucket: HELMET, itemType: 'Helmet', ...overrides });

  it('targets the armor buckets and shows only armor-relevant guards', () => {
    expect(bucketsFor('armor')).toBe(ARMOR_BUCKET_HASHES);
    expect(bucketsFor('armor').has(HELMET)).toBe(true);
    expect(guardsFor('armor').map((g) => g.key)).toEqual(['locked', 'exotic', 'topSet']);
    expect(guardsFor('weapons').map((g) => g.key)).not.toContain('topSet');
  });

  it('shields S- and A-tier sets, and only while the guard is on', () => {
    const sSet = { item: armor('s-set'), set: { bestTier: 'S' } };
    const aSet = { item: armor('a-set'), set: { bestTier: 'A' } };
    const bSet = { item: armor('b-set'), set: { bestTier: 'B' } };
    expect(isProtected(sSet, DEFAULT_GUARDS)).toBe(true);
    expect(isProtected(aSet, DEFAULT_GUARDS)).toBe(true);
    expect(isProtected(bSet, DEFAULT_GUARDS)).toBe(false);
    expect(isProtected(sSet, { ...DEFAULT_GUARDS, topSet: false })).toBe(false);
  });

  it('deals setless armor first, then worst set tier, then lower gear tier', () => {
    const candidates: KondoCandidate[] = [
      { item: armor('c-set-t5', { gearTier: 5 }), set: { bestTier: 'C' } },
      { item: armor('no-set'), set: null },
      { item: armor('f-set'), set: { bestTier: 'F' } },
      { item: armor('c-set-t2', { gearTier: 2 }), set: { bestTier: 'C' } },
    ];
    expect(rankJunk(candidates, DEFAULT_GUARDS).map((c) => c.item.name)).toEqual([
      'no-set',
      'f-set',
      'c-set-t2',
      'c-set-t5',
    ]);
  });

  it('keeps class-locked armor off the wrong character', () => {
    const warlock = 2;
    expect(fitsCharacter(armor('warlock legs', { classType: 2 }), warlock)).toBe(true);
    expect(fitsCharacter(armor('hunter legs', { classType: 1 }), warlock)).toBe(false);
    // Class-agnostic gear (every weapon) has no classType at all.
    expect(fitsCharacter(weapon('any'), warlock)).toBe(true);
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
