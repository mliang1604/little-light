import type {
  DestinyCharacter,
  DestinyFullProfile,
  DestinyItemComponent,
  DestinyItemInstance,
  DestinyItemPerksComponent,
  DestinyItemReusablePlugs,
  DestinyItemSocketsComponent,
  SocketCategoryInfo,
} from './bungie';
import type { ItemDefLite, ItemDefs, StatNames } from './manifest.service';

export interface ItemView {
  readonly itemHash: number;
  readonly instanceId?: string;
  readonly name: string;
  readonly icon?: string;
  readonly watermark?: string;
  readonly tier: number;
  readonly power?: number;
  readonly gearTier?: number;
  readonly quantity: number;
  readonly itemType: string;
  /** The gear bucket this item belongs to per its definition (not where it sits). */
  readonly bucket: number;
  /** DamageType enum value; 0/absent for armor and non-weapons. */
  readonly damageType?: number;
  /** Champion breakers on this roll (1 Shield Piercing, 2 Disruption, 3 Stagger). */
  readonly breakerTypes?: readonly number[];
  /** Option names per socket (plugged + reusable), for roll matching and perk search. */
  readonly socketOptionNames?: readonly (readonly string[])[];
  /** True for crafted weapons (ItemState bit 8). */
  readonly crafted?: boolean;
  /** 0 Titan, 1 Hunter, 2 Warlock; absent when any class can equip it. */
  readonly classType?: number;
  /** True when the in-game lock is set (ItemState bit 1). */
  readonly locked?: boolean;
}

export interface CharacterInfo {
  readonly characterId: string;
  readonly character: DestinyCharacter;
}

export interface CharacterBucketCell {
  readonly equipped?: ItemView;
  readonly stored: readonly ItemView[];
}

/** Per-character postmaster: engram slots plus lost items, in arrival order. */
export interface PostmasterCell {
  readonly engrams: readonly ItemView[];
  readonly lostItems: readonly ItemView[];
}

/** One horizontal band: a gear bucket across every character plus the vault. */
export interface BucketRow {
  readonly hash: number;
  readonly label: string;
  readonly perCharacter: readonly CharacterBucketCell[];
  readonly vault: readonly ItemView[];
}

export interface InventoryView {
  readonly characters: readonly CharacterInfo[];
  readonly postmaster: readonly PostmasterCell[];
  readonly rows: readonly BucketRow[];
  readonly otherVault: readonly ItemView[];
  readonly vaultTotal: number;
}

/** Weapon and armor buckets, in DIM's display order. */
export const GEAR_BUCKETS: readonly { readonly hash: number; readonly label: string }[] = [
  { hash: 1498876634, label: 'Kinetic' },
  { hash: 2465295065, label: 'Energy' },
  { hash: 953998645, label: 'Power' },
  { hash: 3448274439, label: 'Helmet' },
  { hash: 3551918588, label: 'Gauntlets' },
  { hash: 14239492, label: 'Chest' },
  { hash: 20886954, label: 'Legs' },
  { hash: 1585787867, label: 'Class Item' },
];

/** Everything in the vault sits in the General bucket; its definition says where it belongs. */
const VAULT_BUCKET = 138197802;

/**
 * Whether a character can hold an item at all. Armor is class-locked, so a
 * Warlock's legs can never sit on a Titan — Bungie rejects the transfer, so
 * the UI must not offer it. Class-agnostic gear (every weapon) has no
 * classType and fits everyone.
 */
export function fitsCharacter(item: ItemView, classType: number): boolean {
  return item.classType == null || item.classType === classType;
}

const ENGRAM_BUCKET = 375726501;
const POSTMASTER_BUCKET = 215593132;

export const ENGRAM_CAPACITY = 10;
export const POSTMASTER_CAPACITY = 21;
export const VAULT_CAPACITY = 1300;

const FALLBACK_DEF: ItemDefLite = { name: 'Unknown item', tier: 0, bucket: 0, itemType: '' };

type Instances = Readonly<Record<string, DestinyItemInstance>>;

type SocketsMap = Readonly<Record<string, DestinyItemSocketsComponent>>;
type ReusableMap = Readonly<Record<string, DestinyItemReusablePlugs>>;
type PerksMap = Readonly<Record<string, DestinyItemPerksComponent>>;

export interface ItemViewContext {
  readonly sockets?: SocketsMap;
  readonly reusable?: ReusableMap;
  readonly perks?: PerksMap;
  /** Sandbox perk hash → breaker enum, from the manifest's sandbox perk table. */
  readonly breakerPerks?: ReadonlyMap<number, number>;
}

export function toItemView(
  item: DestinyItemComponent,
  defs: ItemDefs,
  instances: Instances,
  context: ItemViewContext = {},
): ItemView {
  const def = defs.get(item.itemHash) ?? FALLBACK_DEF;
  const instance = item.itemInstanceId ? instances[item.itemInstanceId] : undefined;
  return {
    itemHash: item.itemHash,
    instanceId: item.itemInstanceId,
    name: def.name,
    icon: def.icon,
    watermark: def.watermark,
    tier: def.tier,
    power: instance?.primaryStat?.value,
    // 0 marks untiered legacy gear — treat it the same as absent.
    gearTier: instance?.gearTier || undefined,
    crafted: ((item.state ?? 0) & 8) !== 0 || undefined,
    locked: ((item.state ?? 0) & 1) !== 0 || undefined,
    quantity: item.quantity,
    itemType: def.itemType,
    bucket: def.bucket,
    classType: def.classType,
    damageType: instance?.damageType || undefined,
    breakerTypes: resolveBreakers(item.itemInstanceId, def, instance, context),
    socketOptionNames: buildSocketOptionNames(
      item.itemInstanceId,
      defs,
      context.sockets,
      context.reusable,
    ),
  };
}

/**
 * Live sandbox perks (component 302) are the authoritative source — every
 * weapon's frame grants a champion perk in the current sandbox. Definition
 * and instance breakers remain as fallbacks for intrinsics.
 */
function resolveBreakers(
  instanceId: string | undefined,
  def: ItemDefLite,
  instance: DestinyItemInstance | undefined,
  context: ItemViewContext,
): readonly number[] | undefined {
  if (instanceId && context.perks && context.breakerPerks) {
    const found = new Set<number>();
    for (const perk of context.perks[instanceId]?.perks ?? []) {
      if (!perk.isActive || perk.visible === false) continue;
      const breaker = context.breakerPerks.get(perk.perkHash);
      if (breaker) found.add(breaker);
    }
    if (found.size > 0) return [...found].sort((a, b) => a - b);
  }
  if (def.breaker) return [def.breaker];
  const fallback = instance?.breakerType;
  return fallback ? [fallback] : undefined;
}

function buildSocketOptionNames(
  instanceId: string | undefined,
  defs: ItemDefs,
  socketsMap?: SocketsMap,
  reusableMap?: ReusableMap,
): readonly (readonly string[])[] | undefined {
  if (!instanceId || (!socketsMap && !reusableMap)) return undefined;
  const sockets = socketsMap?.[instanceId]?.sockets ?? [];
  const reusable = reusableMap?.[instanceId]?.plugs ?? {};
  const socketCount = Math.max(
    sockets.length,
    ...Object.keys(reusable).map((key) => Number(key) + 1),
    0,
  );
  if (socketCount === 0) return undefined;

  const columns: (readonly string[])[] = [];
  for (let index = 0; index < socketCount; index++) {
    const names = new Set<string>();
    const plugged = sockets[index]?.plugHash;
    if (plugged != null) {
      const def = defs.get(plugged);
      if (def) names.add(def.name);
    }
    for (const option of reusable[String(index)] ?? []) {
      const def = defs.get(option.plugItemHash);
      if (def) names.add(def.name);
    }
    columns.push([...names]);
  }
  return columns;
}

function byPowerThenName(a: ItemView, b: ItemView): number {
  return (b.power ?? 0) - (a.power ?? 0) || a.name.localeCompare(b.name);
}

export interface ItemStatView {
  readonly name: string;
  readonly value: number;
  /** Present only for 0–100 gauges; absolute stats (RPM, magazine…) render as numbers. */
  readonly barPercent?: number;
}

export interface ItemPlugView {
  readonly hash: number;
  readonly name: string;
  readonly icon?: string;
}

export interface PerkOptionView extends ItemPlugView {
  /** Whether this option is the one currently plugged. */
  readonly active: boolean;
}

export interface ItemDetailView {
  readonly item: ItemView;
  readonly stats: readonly ItemStatView[];
  /** One column per perk socket, DIM-style; each column lists that socket's options. */
  readonly perkColumns: readonly (readonly PerkOptionView[])[];
  readonly mods: readonly ItemPlugView[];
}

/** DIM's display order: weapon archetype stats first, then armor stats. */
const STAT_ORDER: readonly number[] = [
  4284893193, // Rounds Per Minute
  2961396640, // Charge Time
  447667954, // Draw Time
  3614673599, // Blast Radius
  2523465841, // Velocity
  4043523819, // Impact
  1240592695, // Range
  155624089, // Stability
  943549884, // Handling
  4188031367, // Reload Speed
  1345609583, // Aim Assistance
  2714457168, // Airborne Effectiveness
  3555269338, // Zoom
  2715839340, // Recoil Direction
  3871231066, // Magazine
  392767087, // Health
  4244567218, // Melee
  1735777505, // Grenade
  144602215, // Super
  1943323491, // Class
  2996146975, // Weapons
];

const STAT_ORDER_INDEX = new Map(STAT_ORDER.map((hash, index) => [hash, index]));

/** Absolute values that read as numbers, not 0–100 gauges. */
const NO_BAR_STATS = new Set([4284893193, 3871231066, 2715839340]);

/** Socket categories whose sockets render as perk columns rather than mods. */
export const PERK_CATEGORY_PATTERN = /perk|trait|intrinsic/i;

export function buildItemDetail(
  item: ItemView,
  profile: DestinyFullProfile,
  defs: ItemDefs,
  statNames: StatNames,
  socketCategories: readonly SocketCategoryInfo[],
  socketCategoryNames: ReadonlyMap<number, string>,
): ItemDetailView {
  const instanceStats = item.instanceId
    ? (profile.itemComponents.stats?.data?.[item.instanceId]?.stats ?? {})
    : {};
  const stats = Object.values(instanceStats)
    .map(({ statHash, value }) => ({
      order: STAT_ORDER_INDEX.get(statHash) ?? STAT_ORDER.length,
      stat: {
        name: statNames.get(statHash) ?? `Stat ${statHash}`,
        value,
        barPercent:
          NO_BAR_STATS.has(statHash) || value > 100
            ? undefined
            : Math.max(0, Math.min(value, 100)),
      },
    }))
    .sort((a, b) => a.order - b.order || a.stat.name.localeCompare(b.stat.name))
    .map(({ stat }) => stat);

  const sockets = item.instanceId
    ? (profile.itemComponents.sockets?.data?.[item.instanceId]?.sockets ?? [])
    : [];
  const reusable = item.instanceId
    ? (profile.itemComponents.reusablePlugs?.data?.[item.instanceId]?.plugs ?? {})
    : {};

  const perkIndexes: number[] = [];
  for (const category of socketCategories) {
    const name = socketCategoryNames.get(category.socketCategoryHash) ?? '';
    if (PERK_CATEGORY_PATTERN.test(name)) perkIndexes.push(...category.socketIndexes);
  }
  const perkIndexSet = new Set(perkIndexes);

  const perkColumns: (readonly PerkOptionView[])[] = [];
  for (const index of perkIndexes) {
    const socket = sockets[index];
    if (!socket || socket.isVisible === false) continue;
    const column: PerkOptionView[] = (reusable[String(index)] ?? [])
      .filter((option) => !isTrackerPlug(defs.get(option.plugItemHash)))
      .map((option) => ({
        ...plugView(defs, option.plugItemHash),
        active: option.plugItemHash === socket.plugHash,
      }));
    if (
      column.length === 0 &&
      socket.isEnabled &&
      socket.plugHash != null &&
      !isTrackerPlug(defs.get(socket.plugHash))
    ) {
      column.push({ ...plugView(defs, socket.plugHash), active: true });
    }
    if (column.length > 0) perkColumns.push(column);
  }

  const mods: ItemPlugView[] = [];
  sockets.forEach((socket, index) => {
    if (perkIndexSet.has(index)) return;
    if (!socket.isEnabled || socket.isVisible === false || socket.plugHash == null) return;
    if (isTrackerPlug(defs.get(socket.plugHash))) return;
    mods.push(plugView(defs, socket.plugHash));
  });

  return { item, stats, perkColumns, mods };
}

function plugView(defs: ItemDefs, hash: number): ItemPlugView {
  const def = defs.get(hash);
  return { hash, name: def?.name ?? `#${hash}`, icon: def?.icon };
}

/** Kill/Crucible trackers are cosmetic counters, not gear choices — hide them everywhere. */
export function isTrackerPlug(def: ItemDefLite | undefined): boolean {
  return !!def && /tracker/i.test(`${def.name} ${def.itemType}`);
}

/**
 * Sandbox perks carry the real effect text (catalysts' item description is a
 * generic masterwork blurb); fall back to the item description without them.
 */
export function composePlugDescription(
  itemDescription: string,
  sandboxDescriptions: readonly string[],
): string {
  const unique = [...new Set(sandboxDescriptions.filter((text) => text.trim().length > 0))];
  return unique.length > 0 ? unique.join('\n\n') : itemDescription;
}

export function buildInventoryView(
  profile: DestinyFullProfile,
  defs: ItemDefs,
  breakerPerks?: ReadonlyMap<number, number>,
): InventoryView {
  const instances = profile.itemComponents.instances.data ?? {};
  const equipment = profile.characterEquipment.data ?? {};
  const inventories = profile.characterInventories.data ?? {};
  const context: ItemViewContext = {
    sockets: profile.itemComponents.sockets?.data,
    reusable: profile.itemComponents.reusablePlugs?.data,
    perks: profile.itemComponents.perks?.data,
    breakerPerks,
  };
  const view = (item: DestinyItemComponent) => toItemView(item, defs, instances, context);

  const characters: CharacterInfo[] = Object.entries(profile.characters.data ?? {})
    .sort(([, a], [, b]) => Date.parse(b.dateLastPlayed) - Date.parse(a.dateLastPlayed))
    .map(([characterId, character]) => ({ characterId, character }));

  const vaultItems = (profile.profileInventory.data?.items ?? []).filter(
    (i) => i.bucketHash === VAULT_BUCKET,
  );
  const vaultByBucket = new Map<number, ItemView[]>(GEAR_BUCKETS.map(({ hash }) => [hash, []]));
  const otherVault: ItemView[] = [];
  for (const item of vaultItems) {
    (vaultByBucket.get(defs.get(item.itemHash)?.bucket ?? 0) ?? otherVault).push(view(item));
  }

  const rows: BucketRow[] = GEAR_BUCKETS.map(({ hash, label }) => ({
    hash,
    label,
    perCharacter: characters.map(({ characterId }) => {
      const equippedItem = (equipment[characterId]?.items ?? []).find(
        (i) => i.bucketHash === hash,
      );
      const stored = (inventories[characterId]?.items ?? [])
        .filter((i) => i.bucketHash === hash)
        .map(view)
        .sort(byPowerThenName);
      return {
        equipped: equippedItem ? view(equippedItem) : undefined,
        stored,
      };
    }),
    vault: (vaultByBucket.get(hash) ?? []).sort(byPowerThenName),
  }));

  const postmaster: PostmasterCell[] = characters.map(({ characterId }) => {
    const items = inventories[characterId]?.items ?? [];
    return {
      engrams: items.filter((i) => i.bucketHash === ENGRAM_BUCKET).map(view),
      lostItems: items.filter((i) => i.bucketHash === POSTMASTER_BUCKET).map(view),
    };
  });

  return {
    characters,
    postmaster,
    rows,
    otherVault: otherVault.sort(byPowerThenName),
    vaultTotal: vaultItems.length,
  };
}

export type MoveTarget = { kind: 'vault' } | { kind: 'character'; characterId: string };

export type ItemLocation =
  | { kind: 'vault' }
  | { kind: 'character'; characterId: string; equipped: boolean };

/** Where an instanced gear item currently sits in the view, if anywhere. */
export function locateItem(view: InventoryView, instanceId: string): ItemLocation | null {
  for (const row of view.rows) {
    if (row.vault.some((i) => i.instanceId === instanceId)) return { kind: 'vault' };
    for (let index = 0; index < row.perCharacter.length; index++) {
      const cell = row.perCharacter[index];
      const characterId = view.characters[index]?.characterId;
      if (!cell || !characterId) continue;
      if (cell.equipped?.instanceId === instanceId) {
        return { kind: 'character', characterId, equipped: true };
      }
      if (cell.stored.some((i) => i.instanceId === instanceId)) {
        return { kind: 'character', characterId, equipped: false };
      }
    }
  }
  return null;
}

/**
 * Returns a new view with an unequipped item moved to the vault or a
 * character's stored grid. The move stays within the item's bucket row.
 */
export function applyMove(
  view: InventoryView,
  instanceId: string,
  target: MoveTarget,
): InventoryView {
  const source = locateItem(view, instanceId);
  if (!source || (source.kind === 'character' && source.equipped)) return view;

  let moved: ItemView | undefined;
  const stripped = view.rows.map((row) => {
    const vault = row.vault.filter((i) => {
      if (i.instanceId !== instanceId) return true;
      moved = i;
      return false;
    });
    const perCharacter = row.perCharacter.map((cell) => ({
      equipped: cell.equipped,
      stored: cell.stored.filter((i) => {
        if (i.instanceId !== instanceId) return true;
        moved = i;
        return false;
      }),
    }));
    return { ...row, vault, perCharacter };
  });
  const item = moved;
  if (!item) return view;

  const rows = stripped.map((row) => {
    if (row.hash !== item.bucket) return row;
    if (target.kind === 'vault') {
      return { ...row, vault: [...row.vault, item].sort(byPowerThenName) };
    }
    const characterIndex = view.characters.findIndex(
      (c) => c.characterId === target.characterId,
    );
    return {
      ...row,
      perCharacter: row.perCharacter.map((cell, index) =>
        index === characterIndex
          ? { ...cell, stored: [...cell.stored, item].sort(byPowerThenName) }
          : cell,
      ),
    };
  });

  const vaultDelta =
    (target.kind === 'vault' ? 1 : 0) - (source.kind === 'vault' ? 1 : 0);
  return { ...view, rows, vaultTotal: view.vaultTotal + vaultDelta };
}

/** Returns the view with one instanced item's lock flag replaced, wherever it sits. */
export function applyLockState(
  view: InventoryView,
  instanceId: string,
  locked: boolean,
): InventoryView {
  const patch = (item: ItemView): ItemView =>
    item.instanceId === instanceId ? { ...item, locked: locked || undefined } : item;
  const rows = view.rows.map((row) => ({
    ...row,
    perCharacter: row.perCharacter.map((cell) => ({
      equipped: cell.equipped && patch(cell.equipped),
      stored: cell.stored.map(patch),
    })),
    vault: row.vault.map(patch),
  }));
  return { ...view, rows, otherVault: view.otherVault.map(patch) };
}

/** Equips a stored item on its character, swapping the previous equip into storage. */
export function applyEquip(
  view: InventoryView,
  instanceId: string,
  characterId: string,
): InventoryView {
  const characterIndex = view.characters.findIndex((c) => c.characterId === characterId);
  if (characterIndex < 0) return view;

  const rows = view.rows.map((row) => {
    const cell = row.perCharacter[characterIndex];
    const item = cell?.stored.find((i) => i.instanceId === instanceId);
    if (!cell || !item) return row;
    const stored = cell.stored.filter((i) => i.instanceId !== instanceId);
    if (cell.equipped) stored.push(cell.equipped);
    return {
      ...row,
      perCharacter: row.perCharacter.map((other, index) =>
        index === characterIndex
          ? { equipped: item, stored: stored.sort(byPowerThenName) }
          : other,
      ),
    };
  });
  return { ...view, rows };
}
