import { normalizeName } from '../../core/rolls';
import type { ItemDefLite, ItemDefs } from '../../core/manifest.service';

export const WEAPON_BUCKETS = new Set([1498876634, 2465295065, 953998645]);

export type DefIndex = ReadonlyMap<string, ItemDefLite>;

/** Weapon defs by normalized name, for thumbnails (icon + rarity + watermark). */
export function buildWeaponIndex(items: ItemDefs | undefined): DefIndex {
  const index = new Map<string, ItemDefLite>();
  if (!items) return index;
  for (const def of items.values()) {
    if (!def.icon || !WEAPON_BUCKETS.has(def.bucket)) continue;
    const key = normalizeName(def.name);
    if (!index.has(key)) index.set(key, def);
  }
  return index;
}

/** Plug defs by normalized name, preferring traits/mods over other same-named items. */
export function buildPlugIndex(items: ItemDefs | undefined): DefIndex {
  const scored = new Map<string, { def: ItemDefLite; score: number }>();
  if (!items) return new Map();
  for (const def of items.values()) {
    if (!def.icon || WEAPON_BUCKETS.has(def.bucket)) continue;
    const score = /trait|frame|mod|intrinsic/i.test(def.itemType) ? 2 : 1;
    const key = normalizeName(def.name);
    const existing = scored.get(key);
    if (!existing || score > existing.score) scored.set(key, { def, score });
  }
  return new Map([...scored].map(([key, value]) => [key, value.def]));
}

export interface WeaponMatch {
  readonly hash: number;
  readonly def: ItemDefLite;
}

/**
 * Every definition hash sharing a weapon's name, preferred hash first.
 * Destiny ships display-only duplicates (collections, vendor screens) with no
 * socket data — callers try candidates in order until one has a roll pool.
 */
export function weaponHashCandidates(
  items: ItemDefs | undefined,
  name: string,
  preferred?: number,
): readonly number[] {
  if (!items) return preferred ? [preferred] : [];
  const key = normalizeName(name);
  const candidates: number[] = [];
  for (const [hash, def] of items) {
    if (!WEAPON_BUCKETS.has(def.bucket) || hash === preferred) continue;
    if (normalizeName(def.name) === key) candidates.push(hash);
  }
  return preferred ? [preferred, ...candidates] : candidates;
}

/**
 * Weapons whose normalized name matches the query, prefix matches first,
 * one result per name (same first-wins tie-break as buildWeaponIndex).
 */
export function searchWeapons(
  items: ItemDefs | undefined,
  query: string,
  limit = 12,
): readonly WeaponMatch[] {
  const needle = normalizeName(query.trim());
  if (!items || needle.length === 0) return [];
  const starts: WeaponMatch[] = [];
  const contains: WeaponMatch[] = [];
  const seen = new Set<string>();
  for (const [hash, def] of items) {
    if (!def.icon || !WEAPON_BUCKETS.has(def.bucket)) continue;
    const key = normalizeName(def.name);
    if (seen.has(key)) continue;
    if (key.startsWith(needle)) {
      seen.add(key);
      starts.push({ hash, def });
    } else if (key.includes(needle)) {
      seen.add(key);
      contains.push({ hash, def });
    }
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit);
}
