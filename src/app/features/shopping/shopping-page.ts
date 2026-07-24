import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { AccountService } from '../../core/account.service';
import { AuthService } from '../../core/auth.service';
import { BungieApiService } from '../../core/bungie-api.service';
import { ManifestService } from '../../core/manifest.service';
import { RollsService } from '../../core/rolls.service';
import { toItemView } from '../../core/inventory';
import { evaluateRoll, normalizeName, shoppingWeapon } from '../../core/rolls';
import { BUNGIE_ROOT, BungieApiError } from '../../core/bungie';
import type { DestinyItemComponent, UserInfoCard } from '../../core/bungie';
import type { ItemView } from '../../core/inventory';
import type { ItemDefLite, ItemDefs, LoadedDefs } from '../../core/manifest.service';
import type { SheetShoppingItem, SheetWeapon } from '../../core/rolls';

interface ShoppingRow {
  readonly item: SheetShoppingItem;
  /** The weapon's own row from the sheet's weapon tabs, when listed there. */
  readonly sheet?: SheetWeapon;
  readonly owned: boolean;
  readonly satisfied: boolean;
  readonly ownedAlternatives: readonly string[];
}

interface ShoppingGroup {
  readonly priority: string;
  readonly rows: readonly ShoppingRow[];
}

const PRIORITY_ORDER = ['high', 'medium', 'low'];

const WEAPON_BUCKETS = new Set([1498876634, 2465295065, 953998645]);

type OwnedIndex = ReadonlyMap<string, readonly ItemView[]>;
type DefIndex = ReadonlyMap<string, ItemDefLite>;

/** Weapon defs by normalized name, for thumbnails (icon + rarity + watermark). */
function buildWeaponIndex(items: ItemDefs | undefined): DefIndex {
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
function buildPlugIndex(items: ItemDefs | undefined): DefIndex {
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

@Component({
  selector: 'app-shopping-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="shop-title">Shopping List</h2>
    <p class="lede">
      The farm list from
      <a href="https://linktr.ee/TheAegisRelic" target="_blank" rel="noopener">TheAegisRelic</a>'s
      Endgame Analysis.
      @if (!auth.isSignedIn()) {
        Sign in to see what you already own.
      } @else {
        ✔ owned · ★ a roll with the wanted perks is already in your inventory.
      }
    </p>

    @if (manifest.state().kind === 'downloading') {
      <p class="lede">Downloading the item database — one-time per game update…</p>
    }
    @if (error(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    }

    @for (group of groups(); track group.priority) {
      <section class="shop-group">
        <h3 class="inv-label">
          {{ group.priority }} priority <span class="inv-count">{{ group.rows.length }}</span>
        </h3>
        <div class="shop-rows">
          @for (row of group.rows; track row.item.name + row.item.role) {
            <div class="shop-row" [class.shop-row-owned]="row.owned">
              <span [class]="'tile shop-thumb tier-' + (weaponDef(row.item.name)?.tier ?? 0)">
                @if (weaponDef(row.item.name); as def) {
                  @if (def.icon; as icon) {
                    <img class="tile-icon" [src]="root + icon" [alt]="row.item.name" loading="lazy" />
                  }
                  @if (def.watermark; as watermark) {
                    <img class="tile-watermark" [src]="root + watermark" alt="" loading="lazy" />
                  }
                }
              </span>
              <div class="shop-body">
                <div class="shop-main">
                  <span class="shop-name">
                    {{ row.item.name }}
                    @if (row.satisfied) {
                      <span class="shop-star" title="You already own a roll with the wanted perks"
                        >★</span
                      >
                    } @else if (row.owned) {
                      <span class="shop-check" title="Owned">✔</span>
                    }
                  </span>
                  <span class="shop-role">{{ row.item.role }}</span>
                </div>
                <div class="shop-source">{{ row.item.source }}</div>
                @if (row.sheet; as sheet) {
                  <div class="shop-analysis">
                    @if (sheet.tier; as tier) {
                      <strong [class]="'sheet-tier-' + tier">{{ tier }}-tier</strong>
                    }
                    @if (sheet.rank) {
                      <span class="shop-rank">#{{ sheet.rank }}</span>
                    }
                    @if (sheet.notes; as notes) {
                      <span class="shop-notes">{{ notes }}</span>
                    }
                  </div>
                }
                @if (row.item.col1.length > 0) {
                  <div class="shop-col">
                    <em>Col 1</em>
                    @for (perk of row.item.col1; track perk) {
                      <span class="shop-perk" [title]="perk">
                        @if (plugDef(perk)?.icon; as icon) {
                          <img [src]="root + icon" alt="" loading="lazy" />
                        }
                        {{ perk }}
                      </span>
                    }
                  </div>
                }
                @if (row.item.col2.length > 0) {
                  <div class="shop-col">
                    <em>Col 2</em>
                    @for (perk of row.item.col2; track perk) {
                      <span class="shop-perk" [title]="perk">
                        @if (plugDef(perk)?.icon; as icon) {
                          <img [src]="root + icon" alt="" loading="lazy" />
                        }
                        {{ perk }}
                      </span>
                    }
                  </div>
                }
                @if (row.item.alternatives.length > 0) {
                  <div class="shop-alts">
                    <em>Alternatives</em>
                    @for (alt of row.item.alternatives; track alt) {
                      <span
                        class="shop-alt"
                        [class.shop-alt-owned]="row.ownedAlternatives.includes(alt)"
                        [title]="alt"
                      >
                        @if (weaponDef(alt)?.icon; as icon) {
                          <img class="shop-alt-icon" [src]="root + icon" alt="" loading="lazy" />
                        }
                        {{ alt }}@if (row.ownedAlternatives.includes(alt)) {
                          <span> ✔</span>
                        }
                      </span>
                    }
                  </div>
                }
              </div>
            </div>
          }
        </div>
      </section>
    } @empty {
      @if (rolls.state() === 'error') {
        <p class="error">The Endgame Analysis data could not be loaded.</p>
      } @else {
        <p class="lede">Loading the list…</p>
      }
    }
  `,
})
export class ShoppingPage {
  protected readonly auth = inject(AuthService);
  protected readonly account = inject(AccountService);
  protected readonly manifest = inject(ManifestService);
  protected readonly rolls = inject(RollsService);
  private readonly api = inject(BungieApiService);

  protected readonly root = BUNGIE_ROOT;
  protected readonly error = signal<string | null>(null);
  private readonly defs = signal<LoadedDefs | null>(null);
  private readonly ownedIndex = signal<OwnedIndex | null>(null);
  private loadedId: string | null = null;

  private readonly weaponIndex = computed(() => buildWeaponIndex(this.defs()?.items));
  private readonly plugIndex = computed(() => buildPlugIndex(this.defs()?.items));

  protected readonly groups = computed<readonly ShoppingGroup[]>(() => {
    this.rolls.state();
    const list = this.rolls.analysis?.shoppingList ?? [];
    if (list.length === 0) return [];
    const owned = this.ownedIndex();
    const rows = list.map((item) => this.toRow(item, owned));
    const byPriority = new Map<string, ShoppingRow[]>();
    for (const row of rows) {
      const key = row.item.priority;
      const group = byPriority.get(key) ?? [];
      group.push(row);
      byPriority.set(key, group);
    }
    const priorities = [
      ...PRIORITY_ORDER.filter((p) => byPriority.has(p)),
      ...[...byPriority.keys()].filter((p) => !PRIORITY_ORDER.includes(p)),
    ];
    return priorities.map((priority) => ({
      priority,
      rows: byPriority.get(priority) ?? [],
    }));
  });

  constructor() {
    void this.rolls.load().catch(() => {
      // groups() surfaces the error state.
    });
    // Thumbnails and perk icons want the manifest even when signed out.
    void this.manifest
      .load()
      .then((defs) => this.defs.set(defs))
      .catch(() => {
        // The list still renders as text without definitions.
      });
    effect(() => {
      if (!this.auth.isSignedIn()) {
        this.ownedIndex.set(null);
        this.loadedId = null;
        return;
      }
      const membership = this.account.selected();
      if (!membership) return;
      if (membership.membershipId === this.loadedId) return;
      this.loadedId = membership.membershipId;
      untracked(() => void this.loadOwnership(membership));
    });
  }

  protected weaponDef(name: string): ItemDefLite | undefined {
    return this.weaponIndex().get(normalizeName(name));
  }

  protected plugDef(name: string): ItemDefLite | undefined {
    return this.plugIndex().get(normalizeName(name));
  }

  private toRow(item: SheetShoppingItem, owned: OwnedIndex | null): ShoppingRow {
    const sheet = this.rolls.lookup(item.name);
    if (!owned) return { item, sheet, owned: false, satisfied: false, ownedAlternatives: [] };
    const copies = owned.get(normalizeName(item.name)) ?? [];
    const wanted = shoppingWeapon(item);
    const wantsPerks = item.col1.length > 0 || item.col2.length > 0;
    return {
      item,
      sheet,
      owned: copies.length > 0,
      satisfied:
        wantsPerks && copies.some((copy) => evaluateRoll(copy.socketOptionNames, wanted).isGodRoll),
      ownedAlternatives: item.alternatives.filter((alt) => owned.has(normalizeName(alt))),
    };
  }

  private async loadOwnership(membership: UserInfoCard): Promise<void> {
    this.error.set(null);
    try {
      const [defs, profile] = await Promise.all([
        this.manifest.load(),
        this.api.getFullProfile(membership.membershipType, membership.membershipId),
      ]);
      this.defs.set(defs);
      const context = {
        sockets: profile.itemComponents.sockets?.data,
        reusable: profile.itemComponents.reusablePlugs?.data,
      };
      const instances = profile.itemComponents.instances.data ?? {};
      const index = new Map<string, ItemView[]>();
      const add = (item: DestinyItemComponent) => {
        const view = toItemView(item, defs.items, instances, context);
        const key = normalizeName(view.name);
        const list = index.get(key) ?? [];
        list.push(view);
        index.set(key, list);
      };
      for (const item of profile.profileInventory.data?.items ?? []) add(item);
      for (const list of Object.values(profile.characterInventories.data ?? {})) {
        for (const item of list.items) add(item);
      }
      for (const list of Object.values(profile.characterEquipment.data ?? {})) {
        for (const item of list.items) add(item);
      }
      this.ownedIndex.set(index);
    } catch (err) {
      if (err instanceof BungieApiError && err.status === 401) {
        this.auth.signOut();
        this.error.set('Your Bungie.net session expired — please sign in again.');
      } else {
        this.error.set(err instanceof Error ? err.message : 'Failed to check your inventory.');
      }
    }
  }
}
