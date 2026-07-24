import { Injectable, inject, signal } from '@angular/core';
import { BUNGIE_ROOT, BungieApiError } from './bungie';
import { BungieApiService } from './bungie-api.service';
import { idbGet, idbSet } from './idb';

/** Trimmed DestinyInventoryItemLiteDefinition — just what the UI renders. */
export interface ItemDefLite {
  readonly name: string;
  readonly icon?: string;
  readonly tier: number;
  readonly bucket: number;
  readonly itemType: string;
  readonly watermark?: string;
  /** Intrinsic champion breaker enum: 1 Shield Piercing, 2 Disruption, 3 Stagger. */
  readonly breaker?: number;
}

export interface BreakerDef {
  readonly name: string;
  readonly icon?: string;
}

export type ItemDefs = ReadonlyMap<number, ItemDefLite>;
export type StatNames = ReadonlyMap<number, string>;

export interface LoadedDefs {
  readonly items: ItemDefs;
  readonly statNames: StatNames;
  readonly socketCategoryNames: ReadonlyMap<number, string>;
  /** Keyed by breaker enum value (1–3), with official names and icons. */
  readonly breakers: ReadonlyMap<number, BreakerDef>;
  /** Sandbox perk hash → breaker enum, for the frame-granted champion perks. */
  readonly breakerPerks: ReadonlyMap<number, number>;
}

export type ManifestState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'downloading'; readonly receivedMb: number }
  | { readonly kind: 'processing' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'error'; readonly message: string };

interface RawItemDef {
  readonly displayProperties?: { readonly name?: string; readonly icon?: string };
  readonly inventory?: { readonly tierType?: number; readonly bucketTypeHash?: number };
  readonly itemTypeDisplayName?: string;
  readonly iconWatermark?: string;
  readonly breakerType?: number;
}

interface RawNamedDef {
  readonly displayProperties?: { readonly name?: string };
}

interface RawBreakerDef {
  readonly enumValue?: number;
  readonly displayProperties?: { readonly name?: string; readonly icon?: string };
}

const META_KEY = 'manifest-meta';
const ITEM_DEFS_KEY = 'item-defs';
const STAT_DEFS_KEY = 'stat-defs';
const SOCKET_CATEGORY_DEFS_KEY = 'socket-category-defs';
const BREAKER_DEFS_KEY = 'breaker-defs';
const BREAKER_PERKS_KEY = 'breaker-perk-map';
/** Bump when the trimmed shapes change so stale caches re-trim. */
const SCHEMA_VERSION = 3;
const PROGRESS_STEP_BYTES = 2 * 1024 * 1024;

/** "[Shield-Piercing] Barrier" etc. — the bracket token names the breaker verb. */
const BREAKER_PERK_PATTERN = /^\[(Shield-Piercing|Disruption|Stagger)\]/;
const BREAKER_TOKEN_ENUM: Readonly<Record<string, number>> = {
  'Shield-Piercing': 1,
  Disruption: 2,
  Stagger: 3,
};

@Injectable({ providedIn: 'root' })
export class ManifestService {
  private readonly api = inject(BungieApiService);

  readonly state = signal<ManifestState>({ kind: 'idle' });

  private loaded: LoadedDefs | null = null;
  private inflight: Promise<LoadedDefs> | null = null;

  /** Resolves the definition tables, downloading and caching them if needed. */
  load(): Promise<LoadedDefs> {
    if (this.loaded) return Promise.resolve(this.loaded);
    this.inflight ??= this.loadInner()
      .then((defs) => {
        this.loaded = defs;
        this.state.set({ kind: 'ready' });
        return defs;
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Failed to load the item database.';
        this.state.set({ kind: 'error', message });
        this.inflight = null;
        throw err;
      });
    return this.inflight;
  }

  private async loadInner(): Promise<LoadedDefs> {
    this.state.set({ kind: 'checking' });
    const info = await this.api.getManifestInfo();

    const cachedMeta = await idbGet<{ version: string; schema?: number }>(META_KEY);
    if (cachedMeta?.version === info.version && cachedMeta.schema === SCHEMA_VERSION) {
      const [items, statNames, socketCategoryNames, breakers, breakerPerks] = await Promise.all([
        idbGet<Map<number, ItemDefLite>>(ITEM_DEFS_KEY),
        idbGet<Map<number, string>>(STAT_DEFS_KEY),
        idbGet<Map<number, string>>(SOCKET_CATEGORY_DEFS_KEY),
        idbGet<Map<number, BreakerDef>>(BREAKER_DEFS_KEY),
        idbGet<Map<number, number>>(BREAKER_PERKS_KEY),
      ]);
      if (
        items?.size &&
        statNames?.size &&
        socketCategoryNames?.size &&
        breakers?.size &&
        breakerPerks?.size
      ) {
        return { items, statNames, socketCategoryNames, breakers, breakerPerks };
      }
    }

    const statNames = trimNames(
      await fetchJson<Record<string, RawNamedDef>>(BUNGIE_ROOT + info.statDefPath),
    );
    const socketCategoryNames = trimNames(
      await fetchJson<Record<string, RawNamedDef>>(BUNGIE_ROOT + info.socketCategoryDefPath),
    );
    const breakers = trimBreakerDefs(
      await fetchJson<Record<string, RawBreakerDef>>(BUNGIE_ROOT + info.breakerDefPath),
    );
    const breakerPerks = trimBreakerPerkMap(
      await fetchJson<Record<string, RawNamedDef>>(BUNGIE_ROOT + info.sandboxPerkDefPath),
    );
    const rawItems = await this.download(BUNGIE_ROOT + info.itemLitePath);
    this.state.set({ kind: 'processing' });
    const items = trimDefs(rawItems);
    await idbSet(ITEM_DEFS_KEY, items);
    await idbSet(STAT_DEFS_KEY, statNames);
    await idbSet(SOCKET_CATEGORY_DEFS_KEY, socketCategoryNames);
    await idbSet(BREAKER_DEFS_KEY, breakers);
    await idbSet(BREAKER_PERKS_KEY, breakerPerks);
    await idbSet(META_KEY, { version: info.version, schema: SCHEMA_VERSION });
    return { items, statNames, socketCategoryNames, breakers, breakerPerks };
  }

  private async download(url: string): Promise<Record<string, RawItemDef>> {
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      throw new BungieApiError(`Item database download failed (${response.status})`);
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastReported = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (received - lastReported >= PROGRESS_STEP_BYTES) {
        lastReported = received;
        this.state.set({ kind: 'downloading', receivedMb: received / 1048576 });
      }
    }
    const buffer = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(buffer)) as Record<string, RawItemDef>;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new BungieApiError(`Definition download failed (${response.status})`);
  }
  return (await response.json()) as T;
}

function trimDefs(raw: Readonly<Record<string, RawItemDef>>): ItemDefs {
  const map = new Map<number, ItemDefLite>();
  for (const [hash, def] of Object.entries(raw)) {
    map.set(Number(hash), {
      name: def.displayProperties?.name || `#${hash}`,
      icon: def.displayProperties?.icon,
      tier: def.inventory?.tierType ?? 0,
      bucket: def.inventory?.bucketTypeHash ?? 0,
      itemType: def.itemTypeDisplayName ?? '',
      watermark: def.iconWatermark,
      breaker: def.breakerType || undefined,
    });
  }
  return map;
}

function trimBreakerDefs(raw: Readonly<Record<string, RawBreakerDef>>): Map<number, BreakerDef> {
  const map = new Map<number, BreakerDef>();
  for (const def of Object.values(raw)) {
    const name = def.displayProperties?.name;
    if (def.enumValue != null && name) {
      map.set(def.enumValue, { name, icon: def.displayProperties?.icon });
    }
  }
  return map;
}

function trimBreakerPerkMap(raw: Readonly<Record<string, RawNamedDef>>): Map<number, number> {
  const map = new Map<number, number>();
  for (const [hash, def] of Object.entries(raw)) {
    const token = BREAKER_PERK_PATTERN.exec(def.displayProperties?.name ?? '')?.[1];
    const enumValue = token ? BREAKER_TOKEN_ENUM[token] : undefined;
    if (enumValue) map.set(Number(hash), enumValue);
  }
  return map;
}

function trimNames(raw: Readonly<Record<string, RawNamedDef>>): Map<number, string> {
  const map = new Map<number, string>();
  for (const [hash, def] of Object.entries(raw)) {
    const name = def.displayProperties?.name;
    if (name) map.set(Number(hash), name);
  }
  return map;
}
