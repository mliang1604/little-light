import {
  buildRollColumns,
  columnsToEntryFields,
  perkSocketIndexes,
  plugSetHashes,
} from './plug-sets';
import type { PlugSetMember, SocketEntryLite } from './plug-sets';
import type { ItemDefLite } from './manifest.service';
import type { SocketCategoryInfo } from './bungie';

const PERKS_CATEGORY = 4241085061;
const INTRINSIC_CATEGORY = 3956125808;
const MODS_CATEGORY = 2685412949;

const CATEGORY_NAMES = new Map<number, string>([
  [PERKS_CATEGORY, 'WEAPON PERKS'],
  [INTRINSIC_CATEGORY, 'INTRINSIC TRAITS'],
  [MODS_CATEGORY, 'WEAPON MODS'],
]);

function plug(name: string, itemType: string): ItemDefLite {
  return { name, icon: '/i.png', tier: 3, bucket: 1469714392, itemType };
}

function defs(entries: readonly (readonly [number, ItemDefLite])[]): Map<number, ItemDefLite> {
  return new Map(entries);
}

function members(...hashes: number[]): PlugSetMember[] {
  return hashes.map((plugItemHash) => ({ plugItemHash, canRoll: true }));
}

const DEFS = defs([
  [1, plug('Precision Frame', 'Intrinsic')],
  [10, plug('Arrowhead Brake', 'Barrel')],
  [11, plug('Fluted Barrel', 'Barrel')],
  [20, plug('Appended Mag', 'Magazine')],
  [30, plug('Threat Detector', 'Trait')],
  [31, plug('Threat Detector', 'Enhanced Trait')],
  [32, plug('Grave Robber', 'Trait')],
  [40, plug('One-Two Punch', 'Trait')],
  [50, plug('Veist Stinger', 'Origin Trait')],
  [60, plug('Kill Tracker', 'Weapon Tracker')],
]);

const SOCKETS: SocketCategoryInfo[] = [
  { socketCategoryHash: INTRINSIC_CATEGORY, socketIndexes: [0] },
  { socketCategoryHash: PERKS_CATEGORY, socketIndexes: [1, 2, 3, 4, 5] },
  { socketCategoryHash: MODS_CATEGORY, socketIndexes: [6] },
];

const ENTRIES: SocketEntryLite[] = [
  { singleInitialItemHash: 1 },
  { randomizedPlugSetHash: 100 },
  { randomizedPlugSetHash: 200 },
  { randomizedPlugSetHash: 300 },
  { randomizedPlugSetHash: 400 },
  { reusablePlugSetHash: 500 },
  { reusablePlugSetHash: 600 },
];

const PLUG_SETS = new Map<number, readonly PlugSetMember[]>([
  [100, members(10, 11)],
  [200, members(20)],
  [300, [...members(30, 32), { plugItemHash: 31, canRoll: false }]],
  [400, [...members(40), { plugItemHash: 60, canRoll: true }]],
  [500, members(50)],
  [600, members(60)],
]);

describe('plugSetHashes', () => {
  it('collects hashes from perk sockets only — mod sockets cost no fetches', () => {
    const indexes = perkSocketIndexes(SOCKETS, CATEGORY_NAMES);
    expect(indexes).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...plugSetHashes(ENTRIES, indexes)].sort((a, b) => a - b)).toEqual([
      100, 200, 300, 400, 500,
    ]);
  });
});

describe('buildRollColumns', () => {
  const columns = buildRollColumns(SOCKETS, CATEGORY_NAMES, ENTRIES, PLUG_SETS, DEFS);

  it('keeps perk-category sockets only, skipping intrinsic and mods', () => {
    expect(columns.map((c) => c.socketIndex)).toEqual([1, 2, 3, 4, 5]);
  });

  it('classifies and labels columns in socket order', () => {
    expect(columns.map((c) => [c.kind, c.label])).toEqual([
      ['barrel', 'Barrels'],
      ['mag', 'Magazines'],
      ['trait', 'Perks 1'],
      ['trait', 'Perks 2'],
      ['origin', 'Origin'],
    ]);
  });

  it('dedupes enhanced duplicates by name, keeps canRoll flags, drops trackers', () => {
    const perks1 = columns[2]!;
    expect(perks1.options.map((o) => o.name)).toEqual(['Threat Detector', 'Grave Robber']);
    const perks2 = columns[3]!;
    expect(perks2.options.map((o) => o.name)).toEqual(['One-Two Punch']);
    const barrels = columns[0]!;
    expect(barrels.options.every((o) => o.canRoll)).toBe(true);
  });
});

describe('columnsToEntryFields', () => {
  it('maps selections to the entry field shape by column kind and order', () => {
    const columns = buildRollColumns(SOCKETS, CATEGORY_NAMES, ENTRIES, PLUG_SETS, DEFS);
    const selected = new Map<number, ReadonlySet<number>>([
      [1, new Set([10])],
      [3, new Set([30])],
      [4, new Set([40])],
      [5, new Set([50])],
    ]);
    expect(columnsToEntryFields(columns, selected)).toEqual({
      barrels: ['Arrowhead Brake'],
      mags: [],
      col1: ['Threat Detector'],
      col2: ['One-Two Punch'],
      origins: ['Veist Stinger'],
    });
  });
});
