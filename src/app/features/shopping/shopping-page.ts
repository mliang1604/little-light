import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { ManifestService } from '../../core/manifest.service';
import { OwnershipService } from '../../core/ownership.service';
import { RollsService } from '../../core/rolls.service';
import { evaluateRoll, normalizeName, shoppingWeapon } from '../../core/rolls';
import type { OwnedIndex } from '../../core/ownership.service';
import type { LoadedDefs } from '../../core/manifest.service';
import type { SheetShoppingItem, SheetWeapon } from '../../core/rolls';
import { buildPlugIndex, buildWeaponIndex } from './def-indexes';
import { ShopCard } from './shop-card';
import type { ShopCardView } from './shop-card';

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

type ShopStatus = 'unowned' | 'owned' | 'satisfied';

interface ShopFilterState {
  readonly text: string;
  readonly tiers: readonly string[];
  readonly types: readonly string[];
  readonly sources: readonly string[];
  readonly statuses: readonly ShopStatus[];
}

const EMPTY_SHOP_FILTERS: ShopFilterState = {
  text: '',
  tiers: [],
  types: [],
  sources: [],
  statuses: [],
};

const STATUS_OPTIONS: readonly { readonly value: ShopStatus; readonly label: string }[] = [
  { value: 'unowned', label: 'Not owned' },
  { value: 'owned', label: 'Owned ✔' },
  { value: 'satisfied', label: 'Roll satisfied ★' },
];

const PRIORITY_ORDER = ['high', 'medium', 'low'];

const SHOP_TIER_ORDER = ['S', 'A', 'B', 'C', 'D', 'E', 'F'];

function rowStatus(row: ShoppingRow): ShopStatus {
  return row.satisfied ? 'satisfied' : row.owned ? 'owned' : 'unowned';
}

function rowMatches(row: ShoppingRow, state: ShopFilterState): boolean {
  const text = state.text.trim();
  if (text) {
    const query = normalizeName(text);
    const haystack = [
      row.item.name,
      row.item.role,
      row.item.source,
      ...row.item.col1,
      ...row.item.col2,
      ...row.item.alternatives,
    ];
    if (!haystack.some((entry) => normalizeName(entry).includes(query))) return false;
  }
  if (state.tiers.length > 0) {
    if (!row.sheet?.tier || !state.tiers.includes(row.sheet.tier)) return false;
  }
  if (state.types.length > 0) {
    if (!row.sheet?.type || !state.types.includes(row.sheet.type)) return false;
  }
  if (state.sources.length > 0 && !state.sources.includes(row.item.source)) return false;
  if (state.statuses.length > 0) {
    const status = rowStatus(row);
    // "Owned" includes satisfied rolls — those are owned too.
    const matched = state.statuses.some(
      (wanted) => wanted === status || (wanted === 'owned' && status === 'satisfied'),
    );
    if (!matched) return false;
  }
  return true;
}

function toggleValue<T>(values: readonly T[], value: T): readonly T[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

interface ChipView {
  readonly key: string;
  readonly label: string;
  readonly selectedCount: number;
  readonly options: readonly {
    readonly key: string;
    readonly label: string;
    readonly selected: boolean;
  }[];
  readonly toggle: (key: string) => void;
}

@Component({
  selector: 'app-shopping-page',
  imports: [ShopCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:click)': 'openChip.set(null)' },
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
    @if (ownership.error(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    }

    @if (groups().length > 0) {
      <div class="filter-bar shop-filter-bar" (click)="$event.stopPropagation()">
        <input
          class="filter-text"
          type="search"
          placeholder="Search weapons, perks & sources…"
          [value]="filters().text"
          (input)="onText($event)"
        />
        @for (chip of chips(); track chip.key) {
          <div class="chip">
            <button
              type="button"
              class="chip-button"
              [class.chip-on]="chip.selectedCount > 0"
              (click)="toggleChip(chip.key)"
            >
              {{ chip.label }}@if (chip.selectedCount > 0) {<span> · {{ chip.selectedCount }}</span>}
            </button>
            @if (openChip() === chip.key) {
              <div class="chip-panel">
                @for (option of chip.options; track option.key) {
                  <label class="chip-option">
                    <input
                      type="checkbox"
                      [checked]="option.selected"
                      (change)="chip.toggle(option.key)"
                    />
                    <span>{{ option.label }}</span>
                  </label>
                }
              </div>
            }
          </div>
        }
        @if (!isEmptyFilters()) {
          <button type="button" class="link-button" (click)="clearAll()">Clear</button>
        }
        <span class="filter-count">{{ shownCount() }} / {{ totalCount() }}</span>
      </div>
    }

    @for (group of filteredGroups(); track group.priority) {
      <section class="shop-group">
        <h3 class="inv-label">
          {{ group.priority }} priority <span class="inv-count">{{ group.rows.length }}</span>
        </h3>
        <div class="shop-grid">
          @for (row of group.rows; track row.item.name + row.item.role) {
            <app-shop-card
              [view]="toCardView(row)"
              [weaponIndex]="weaponIndex()"
              [plugIndex]="plugIndex()"
            />
          }
        </div>
      </section>
    } @empty {
      @if (rolls.state() === 'error') {
        <p class="error">The Endgame Analysis data could not be loaded.</p>
      } @else if (groups().length > 0) {
        <p class="lede">Nothing matches these filters.</p>
      } @else {
        <p class="lede">Loading the list…</p>
      }
    }
  `,
})
export class ShoppingPage {
  protected readonly auth = inject(AuthService);
  protected readonly manifest = inject(ManifestService);
  protected readonly rolls = inject(RollsService);
  protected readonly ownership = inject(OwnershipService);

  protected readonly filters = signal<ShopFilterState>(EMPTY_SHOP_FILTERS);
  protected readonly openChip = signal<string | null>(null);
  private readonly defs = signal<LoadedDefs | null>(null);

  protected readonly weaponIndex = computed(() => buildWeaponIndex(this.defs()?.items));
  protected readonly plugIndex = computed(() => buildPlugIndex(this.defs()?.items));

  protected readonly groups = computed<readonly ShoppingGroup[]>(() => {
    this.rolls.state();
    const list = this.rolls.analysis?.shoppingList ?? [];
    if (list.length === 0) return [];
    const owned = this.ownership.ownedIndex();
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

  protected readonly filteredGroups = computed<readonly ShoppingGroup[]>(() => {
    const state = this.filters();
    return this.groups()
      .map((group) => ({ ...group, rows: group.rows.filter((row) => rowMatches(row, state)) }))
      .filter((group) => group.rows.length > 0);
  });

  protected readonly totalCount = computed(() =>
    this.groups().reduce((count, group) => count + group.rows.length, 0),
  );

  protected readonly shownCount = computed(() =>
    this.filteredGroups().reduce((count, group) => count + group.rows.length, 0),
  );

  private readonly facets = computed(() => {
    const rows = this.groups().flatMap((group) => group.rows);
    const tiers = SHOP_TIER_ORDER.filter((tier) => rows.some((row) => row.sheet?.tier === tier));
    const types = [
      ...new Set(rows.map((row) => row.sheet?.type).filter((type): type is string => !!type)),
    ].sort((a, b) => a.localeCompare(b));
    const sources = [
      ...new Set(rows.map((row) => row.item.source).filter((source) => source.length > 0)),
    ].sort((a, b) => a.localeCompare(b));
    return { tiers, types, sources };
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
  }

  protected toCardView(row: ShoppingRow): ShopCardView {
    return {
      name: row.item.name,
      subtitle: row.item.role,
      source: row.item.source,
      owned: row.owned,
      satisfied: row.satisfied,
      tier: row.sheet?.tier,
      rank: row.sheet?.rank,
      notes: row.sheet?.notes,
      columns: [
        { label: 'Col 1', perks: row.item.col1 },
        { label: 'Col 2', perks: row.item.col2 },
      ],
      alternatives: row.item.alternatives,
      ownedAlternatives: row.ownedAlternatives,
    };
  }

  protected chips(): readonly ChipView[] {
    const state = this.filters();
    const facets = this.facets();
    const facetChip = (
      key: string,
      label: string,
      values: readonly string[],
      selected: readonly string[],
      toggle: (value: string) => void,
    ): ChipView => ({
      key,
      label,
      selectedCount: selected.length,
      options: values.map((value) => ({
        key: value,
        label: value,
        selected: selected.includes(value),
      })),
      toggle,
    });
    return [
      facetChip('tier', 'Tier', facets.tiers, state.tiers, (v) =>
        this.patch({ tiers: toggleValue(state.tiers, v) }),
      ),
      facetChip('type', 'Type', facets.types, state.types, (v) =>
        this.patch({ types: toggleValue(state.types, v) }),
      ),
      facetChip('source', 'Source', facets.sources, state.sources, (v) =>
        this.patch({ sources: toggleValue(state.sources, v) }),
      ),
      {
        key: 'status',
        label: 'Status',
        selectedCount: state.statuses.length,
        options: STATUS_OPTIONS.map((o) => ({
          key: o.value,
          label: o.label,
          selected: state.statuses.includes(o.value),
        })),
        toggle: (key) => this.patch({ statuses: toggleValue(state.statuses, key as ShopStatus) }),
      },
    ];
  }

  protected toggleChip(key: string): void {
    this.openChip.update((open) => (open === key ? null : key));
  }

  protected onText(event: Event): void {
    this.patch({ text: (event.target as HTMLInputElement).value });
  }

  protected isEmptyFilters(): boolean {
    const state = this.filters();
    return (
      state.text.trim() === '' &&
      state.tiers.length === 0 &&
      state.types.length === 0 &&
      state.sources.length === 0 &&
      state.statuses.length === 0
    );
  }

  protected clearAll(): void {
    this.filters.set(EMPTY_SHOP_FILTERS);
  }

  private patch(partial: Partial<ShopFilterState>): void {
    this.filters.set({ ...this.filters(), ...partial });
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

}
