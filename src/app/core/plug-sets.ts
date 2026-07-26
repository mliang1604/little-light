import { PERK_CATEGORY_PATTERN, isTrackerPlug } from './inventory';
import { normalizeName } from './rolls';
import type { SocketCategoryInfo } from './bungie';
import type { ItemDefs } from './manifest.service';

/** The socket-entry fields that name an unowned weapon's possible plugs. */
export interface SocketEntryLite {
  readonly singleInitialItemHash?: number;
  readonly reusablePlugSetHash?: number;
  readonly randomizedPlugSetHash?: number;
}

export interface PlugSetMember {
  readonly plugItemHash: number;
  readonly canRoll: boolean;
}

export type RollColumnKind = 'barrel' | 'mag' | 'trait' | 'origin' | 'other';

export interface RollPerkOption {
  readonly hash: number;
  readonly name: string;
  readonly icon?: string;
  /** False for retired options that can no longer drop. */
  readonly canRoll: boolean;
}

export interface RollColumn {
  readonly socketIndex: number;
  readonly kind: RollColumnKind;
  readonly label: string;
  readonly options: readonly RollPerkOption[];
}

/** Socket indexes belonging to perk-flavored categories, in socket order. */
export function perkSocketIndexes(
  socketCategories: readonly SocketCategoryInfo[],
  socketCategoryNames: ReadonlyMap<number, string>,
): readonly number[] {
  const indexes: number[] = [];
  for (const category of socketCategories) {
    const name = socketCategoryNames.get(category.socketCategoryHash) ?? '';
    if (PERK_CATEGORY_PATTERN.test(name)) indexes.push(...category.socketIndexes);
  }
  return indexes.sort((a, b) => a - b);
}

/**
 * The plug-set hashes the given sockets reference, deduplicated. Pass the
 * perk socket indexes so mod/cosmetic sockets don't cost fetches.
 */
export function plugSetHashes(
  entries: readonly SocketEntryLite[],
  socketIndexes: readonly number[],
): readonly number[] {
  const hashes = new Set<number>();
  for (const index of socketIndexes) {
    const entry = entries[index];
    if (!entry) continue;
    if (entry.randomizedPlugSetHash) hashes.add(entry.randomizedPlugSetHash);
    if (entry.reusablePlugSetHash) hashes.add(entry.reusablePlugSetHash);
  }
  return [...hashes];
}

function optionsFor(
  entry: SocketEntryLite,
  plugSets: ReadonlyMap<number, readonly PlugSetMember[]>,
  defs: ItemDefs,
): RollPerkOption[] {
  const members = new Map<number, boolean>();
  const addSet = (hash: number | undefined) => {
    if (!hash) return;
    for (const member of plugSets.get(hash) ?? []) {
      members.set(member.plugItemHash, (members.get(member.plugItemHash) ?? false) || member.canRoll);
    }
  };
  addSet(entry.randomizedPlugSetHash);
  addSet(entry.reusablePlugSetHash);
  if (entry.singleInitialItemHash && !members.has(entry.singleInitialItemHash)) {
    members.set(entry.singleInitialItemHash, true);
  }

  const options: RollPerkOption[] = [];
  const seen = new Set<string>();
  for (const [hash, canRoll] of members) {
    const def = defs.get(hash);
    if (!def || !def.name || isTrackerPlug(def)) continue;
    const key = normalizeName(def.name);
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({ hash, name: def.name, icon: def.icon, canRoll });
  }
  return options;
}

function columnKind(options: readonly RollPerkOption[], defs: ItemDefs): RollColumnKind | 'skip' {
  const types = options.map((option) => defs.get(option.hash)?.itemType ?? '');
  if (types.length === 0) return 'skip';
  if (types.every((type) => /intrinsic|frame/i.test(type))) return 'skip';
  if (types.some((type) => /origin/i.test(type))) return 'origin';
  if (types.some((type) => /trait|enhanced/i.test(type))) return 'trait';
  return 'other';
}

/**
 * Turns a weapon definition's socket layout plus its resolved plug sets into
 * pickable columns. Only sockets in perk-flavored categories are considered;
 * intrinsic/frame sockets are skipped; the first two non-trait, non-origin
 * columns are labeled Barrels and Magazines in socket order. Kind
 * misclassification is cosmetic — roll evaluation matches names across all
 * sockets regardless of which column stored them.
 */
export function buildRollColumns(
  socketCategories: readonly SocketCategoryInfo[],
  socketCategoryNames: ReadonlyMap<number, string>,
  socketEntries: readonly SocketEntryLite[],
  plugSets: ReadonlyMap<number, readonly PlugSetMember[]>,
  defs: ItemDefs,
): readonly RollColumn[] {
  const perkIndexes = perkSocketIndexes(socketCategories, socketCategoryNames);

  const columns: RollColumn[] = [];
  let traits = 0;
  let hardware = 0;
  for (const socketIndex of perkIndexes) {
    const entry = socketEntries[socketIndex];
    if (!entry) continue;
    const options = optionsFor(entry, plugSets, defs);
    const kind = columnKind(options, defs);
    if (kind === 'skip') continue;
    let resolvedKind: RollColumnKind = kind;
    let label: string;
    if (kind === 'origin') {
      label = 'Origin';
    } else if (kind === 'trait') {
      traits++;
      label = `Perks ${traits}`;
    } else {
      hardware++;
      resolvedKind = hardware === 1 ? 'barrel' : hardware === 2 ? 'mag' : 'other';
      label = hardware === 1 ? 'Barrels' : hardware === 2 ? 'Magazines' : 'Options';
    }
    columns.push({ socketIndex, kind: resolvedKind, label, options });
  }
  return columns;
}

export interface EntryColumnFields {
  readonly barrels: readonly string[];
  readonly mags: readonly string[];
  readonly col1: readonly string[];
  readonly col2: readonly string[];
  readonly origins: readonly string[];
}

/** Maps per-column selections (by option hash) back to entry name arrays. */
export function columnsToEntryFields(
  columns: readonly RollColumn[],
  selected: ReadonlyMap<number, ReadonlySet<number>>,
): EntryColumnFields {
  const barrels: string[] = [];
  const mags: string[] = [];
  const col1: string[] = [];
  const col2: string[] = [];
  const origins: string[] = [];
  let traitColumn = 0;
  for (const column of columns) {
    const picked = selected.get(column.socketIndex);
    const names = column.options
      .filter((option) => picked?.has(option.hash) === true)
      .map((option) => option.name);
    if (column.kind === 'trait') traitColumn++;
    if (names.length === 0) continue;
    switch (column.kind) {
      case 'origin':
        origins.push(...names);
        break;
      case 'mag':
        mags.push(...names);
        break;
      case 'trait':
        if (traitColumn <= 1) col1.push(...names);
        else col2.push(...names);
        break;
      default:
        barrels.push(...names);
    }
  }
  return { barrels, mags, col1, col2, origins };
}
