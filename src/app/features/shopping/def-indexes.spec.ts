import {
  buildPlugIndex,
  buildWeaponIndex,
  searchWeapons,
  weaponHashCandidates,
} from './def-indexes';
import type { ItemDefLite } from '../../core/manifest.service';

const KINETIC = 1498876634;
const PLUG_BUCKET = 1469714392;

function def(name: string, overrides: Partial<ItemDefLite> = {}): ItemDefLite {
  return { name, icon: '/icon.png', tier: 5, bucket: KINETIC, itemType: 'Hand Cannon', ...overrides };
}

function defs(entries: readonly (readonly [number, ItemDefLite])[]): Map<number, ItemDefLite> {
  return new Map(entries);
}

describe('buildWeaponIndex', () => {
  it('keeps iconed weapons only, first definition wins per name', () => {
    const index = buildWeaponIndex(
      defs([
        [1, def('Fatebringer')],
        [2, def('Fatebringer', { tier: 4 })],
        [3, def('Iconless', { icon: undefined })],
        [4, def('Not A Weapon', { bucket: PLUG_BUCKET })],
      ]),
    );
    expect(index.size).toBe(1);
    expect(index.get('fatebringer')!.tier).toBe(5);
  });
});

describe('buildPlugIndex', () => {
  it('prefers trait-typed defs over same-named non-traits', () => {
    const index = buildPlugIndex(
      defs([
        [1, def('Frenzy', { bucket: PLUG_BUCKET, itemType: 'Consumable' })],
        [2, def('Frenzy', { bucket: PLUG_BUCKET, itemType: 'Trait' })],
      ]),
    );
    expect(index.get('frenzy')!.itemType).toBe('Trait');
  });
});

describe('weaponHashCandidates', () => {
  it('lists same-named weapon hashes with the preferred hash first', () => {
    const items = defs([
      [1, def('Fatebringer')],
      [2, def('Fatebringer', { tier: 4 })],
      [3, def('Fatebringer', { icon: undefined })],
      [4, def('Midnight Coup')],
    ]);
    expect(weaponHashCandidates(items, 'Fatebringer', 2)).toEqual([2, 1, 3]);
    expect(weaponHashCandidates(items, 'Fatebringer')).toEqual([1, 2, 3]);
  });
});

describe('searchWeapons', () => {
  const items = defs([
    [1, def('Fatebringer')],
    [2, def('Fate Cries Foul')],
    [3, def('The Fatebringer Replica')],
    [4, def('Midnight Coup')],
  ]);

  it('ranks prefix matches before contains matches and dedupes by name', () => {
    const results = searchWeapons(items, 'fate');
    expect(results.map((r) => r.def.name)).toEqual([
      'Fatebringer',
      'Fate Cries Foul',
      'The Fatebringer Replica',
    ]);
  });

  it('respects the limit and returns hashes', () => {
    const results = searchWeapons(items, 'fate', 1);
    expect(results.length).toBe(1);
    expect(results[0]!.hash).toBe(1);
  });

  it('returns nothing for a blank query', () => {
    expect(searchWeapons(items, '  ')).toEqual([]);
  });
});
