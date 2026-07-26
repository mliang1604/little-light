import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { CustomListService } from '../../core/custom-list.service';
import { GoogleDriveService } from '../../core/google-drive.service';
import { ManifestService } from '../../core/manifest.service';
import { OwnershipService } from '../../core/ownership.service';
import { customEntryWeapon, migrateCustomList, CUSTOM_PRIORITIES } from '../../core/custom-list';
import { evaluateRoll, normalizeName } from '../../core/rolls';
import { BUNGIE_ROOT } from '../../core/bungie';
import type { CustomEntryDraft, CustomListEntry, CustomPriority } from '../../core/custom-list';
import type { LoadedDefs } from '../../core/manifest.service';
import {
  buildPlugIndex,
  buildWeaponIndex,
  searchWeapons,
  weaponHashCandidates,
} from '../shopping/def-indexes';
import { ShopCard } from '../shopping/shop-card';
import type { ShopCardView } from '../shopping/shop-card';
import { RollPicker } from './roll-picker';
import type { EntryColumnFields } from '../../core/plug-sets';

interface MyListRow {
  readonly entry: CustomListEntry;
  readonly view: ShopCardView;
}

interface MyListGroup {
  readonly priority: CustomPriority;
  readonly rows: readonly MyListRow[];
}

/** Mutable working copy of an entry being created or edited. */
interface BuilderDraft {
  editingId: string | null;
  itemHash?: number;
  name: string;
  role: string;
  source: string;
  notes: string;
  priority: CustomPriority;
  barrels: string[];
  mags: string[];
  col1: string[];
  col2: string[];
  origins: string[];
}

type DraftColumn = 'barrels' | 'mags' | 'col1' | 'col2' | 'origins';

const DRAFT_COLUMNS: readonly { readonly key: DraftColumn; readonly label: string }[] = [
  { key: 'barrels', label: 'Barrels' },
  { key: 'mags', label: 'Magazines' },
  { key: 'col1', label: 'Perks 1' },
  { key: 'col2', label: 'Perks 2' },
  { key: 'origins', label: 'Origin' },
];

@Component({
  selector: 'app-my-list-page',
  imports: [ShopCard, RollPicker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="shop-title">My List</h2>
    <p class="lede">
      Your own farm list — search any weapon, owned or not, and save the roll you want.
      @if (!auth.isSignedIn()) {
        Sign in to see which rolls you already have.
      } @else {
        ✔ owned · ★ a roll with your wanted perks is in your inventory · ★★ perfect (barrel and
        mag too).
      }
    </p>

    @if (drive.isConfigured) {
      <div class="drive-panel">
        @switch (drive.status()) {
          @case ('on') {
            <span class="drive-status">Drive sync on{{ lastSynced() }}</span>
            <button type="button" class="link-button" (click)="drive.syncNow()">Sync now</button>
            <button type="button" class="link-button" (click)="drive.disconnect()">
              Disconnect
            </button>
          }
          @case ('connecting') {
            <span class="drive-status">Connecting to Google Drive…</span>
          }
          @default {
            <span class="drive-status">
              {{
                drive.wasConnected()
                  ? 'Drive sync is set up — reconnect to resume.'
                  : 'Optional: back this list up to your Google Drive.'
              }}
            </span>
            <button type="button" class="link-button" (click)="drive.connect()">
              {{ drive.wasConnected() ? 'Reconnect' : 'Connect Google Drive' }}
            </button>
            @if (drive.status() === 'error') {
              <button type="button" class="link-button" (click)="drive.syncNow()">Sync now</button>
            }
          }
        }
        @if (drive.error(); as message) {
          <span class="drive-error">{{ message }}</span>
        }
      </div>
    }

    @if (custom.error(); as message) {
      <p class="error" role="alert">
        {{ message }}
        <button type="button" class="link-button" (click)="custom.error.set(null)">✕</button>
      </p>
    }
    @if (ownership.error(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    }

    <div class="shop-builder">
      @if (builder(); as draft) {
        <h3 class="kondo-title">{{ draft.editingId ? 'Edit entry' : 'Add a weapon' }}</h3>
        @if (!draft.name) {
          <input
            class="filter-text builder-search"
            type="search"
            placeholder="Search any weapon…"
            [value]="searchText()"
            (input)="onSearch($event)"
          />
          @if (matches().length > 0) {
            <div class="builder-matches">
              @for (match of matches(); track match.hash) {
                <button type="button" class="builder-match" (click)="pickWeapon(match.hash)">
                  <span [class]="'tile shop-thumb tier-' + match.def.tier">
                    @if (match.def.icon; as icon) {
                      <img class="tile-icon" [src]="root + icon" [alt]="match.def.name" />
                    }
                    @if (match.def.watermark; as watermark) {
                      <img class="tile-watermark" [src]="root + watermark" alt="" />
                    }
                  </span>
                  <span class="builder-match-name">{{ match.def.name }}</span>
                  <span class="builder-match-type">{{ match.def.itemType }}</span>
                </button>
              }
            </div>
          } @else if (searchText().trim().length > 1) {
            <p class="builder-hint">No weapons match — check the spelling.</p>
          }
        } @else {
          <div class="builder-weapon">
            <span [class]="'tile shop-thumb tier-' + (pickedDef()?.tier ?? 0)">
              @if (pickedDef()?.icon; as icon) {
                <img class="tile-icon" [src]="root + icon" [alt]="draft.name" />
              }
              @if (pickedDef()?.watermark; as watermark) {
                <img class="tile-watermark" [src]="root + watermark" alt="" />
              }
            </span>
            <strong>{{ draft.name }}</strong>
            @if (!draft.editingId) {
              <button type="button" class="link-button" (click)="clearWeapon()">change</button>
            }
          </div>

          <div class="builder-fields">
            <label>
              Priority
              <select [value]="draft.priority" (change)="setDraftPriority($event)">
                @for (priority of priorities; track priority) {
                  <option [value]="priority">{{ priority }}</option>
                }
              </select>
            </label>
            <label>
              Role
              <input
                type="text"
                placeholder="e.g. DPS sniper"
                [value]="draft.role"
                (input)="setDraftField('role', $event)"
              />
            </label>
            <label>
              Source
              <input
                type="text"
                placeholder="e.g. Vow of the Disciple"
                [value]="draft.source"
                (input)="setDraftField('source', $event)"
              />
            </label>
            <label>
              Notes
              <input
                type="text"
                placeholder="optional"
                [value]="draft.notes"
                (input)="setDraftField('notes', $event)"
              />
            </label>
          </div>

          @if (!pickerFailed() && pickerCandidates().length > 0 && defs(); as loadedDefs) {
            <app-roll-picker
              [candidates]="pickerCandidates()"
              [defs]="loadedDefs"
              [preselected]="draftFields(draft)"
              (save)="onPickerSave($event)"
              (cancel)="builder.set(null)"
              (resolved)="onPickerResolved($event)"
              (failed)="pickerFailed.set(true)"
            />
          } @else {
            @if (pickerFailed()) {
              <p class="builder-hint">
                No selectable roll pool exists for this weapon — add perk names by hand.
              </p>
            }
            @for (column of draftColumns; track column.key) {
              <div class="builder-column">
                <em>{{ column.label }}</em>
                @for (perk of draft[column.key]; track perk) {
                  <span class="shop-perk builder-chip">
                    {{ perk }}
                    <button
                      type="button"
                      class="builder-chip-remove"
                      [attr.aria-label]="'Remove ' + perk"
                      (click)="removePerk(column.key, perk)"
                    >
                      ×
                    </button>
                  </span>
                }
                <input
                  type="text"
                  class="builder-perk-input"
                  list="perk-name-options"
                  placeholder="add perk, press Enter"
                  (keydown.enter)="addPerk(column.key, $event)"
                />
              </div>
            }
            <datalist id="perk-name-options">
              @for (name of perkNameOptions(); track name) {
                <option [value]="name"></option>
              }
            </datalist>

            <div class="builder-actions">
              <button type="button" class="builder-save" (click)="saveDraft()">
                {{ draft.editingId ? 'Save changes' : 'Add to list' }}
              </button>
              <button type="button" class="link-button" (click)="builder.set(null)">Cancel</button>
            </div>
          }
        }
      } @else {
        <div class="builder-actions">
          <button type="button" class="builder-save" (click)="openBuilder()">＋ Add a weapon</button>
          <button type="button" class="link-button" (click)="exportList()">Export</button>
          <button type="button" class="link-button" (click)="importInput.click()">
            Import (replaces list)
          </button>
          <input
            #importInput
            type="file"
            accept="application/json"
            class="builder-import-input"
            (change)="importList($event)"
          />
        </div>
      }
    </div>

    @if (rows().length > 0) {
      <div class="filter-bar shop-filter-bar">
        <input
          class="filter-text"
          type="search"
          placeholder="Filter your list…"
          [value]="filterText()"
          (input)="onFilter($event)"
        />
        <span class="filter-count">{{ shownCount() }} / {{ rows().length }}</span>
      </div>
    }

    @for (group of filteredGroups(); track group.priority) {
      <section class="shop-group">
        <h3 class="inv-label">
          {{ group.priority }} priority <span class="inv-count">{{ group.rows.length }}</span>
        </h3>
        <div class="shop-grid">
          @for (row of group.rows; track row.entry.id) {
            <app-shop-card
              [view]="row.view"
              [weaponIndex]="weaponIndex()"
              [plugIndex]="plugIndex()"
            >
              <span card-actions>
                <button type="button" class="link-button" (click)="editEntry(row.entry)">
                  Edit
                </button>
                <button
                  type="button"
                  class="link-button"
                  (click)="confirmDelete() === row.entry.id ? deleteEntry(row.entry.id) : confirmDelete.set(row.entry.id)"
                >
                  {{ confirmDelete() === row.entry.id ? 'Really delete?' : 'Delete' }}
                </button>
              </span>
            </app-shop-card>
          }
        </div>
      </section>
    } @empty {
      @if (custom.state() === 'ready' && rows().length === 0) {
        <p class="lede">
          Nothing here yet — search any weapon, owned or not, and save the roll you want to farm.
        </p>
      } @else if (rows().length > 0) {
        <p class="lede">Nothing matches this filter.</p>
      }
    }
  `,
})
export class MyListPage {
  protected readonly auth = inject(AuthService);
  protected readonly manifest = inject(ManifestService);
  protected readonly custom = inject(CustomListService);
  protected readonly ownership = inject(OwnershipService);
  protected readonly drive = inject(GoogleDriveService);

  protected readonly root = BUNGIE_ROOT;
  protected readonly priorities = CUSTOM_PRIORITIES;
  protected readonly draftColumns = DRAFT_COLUMNS;

  protected readonly searchText = signal('');
  protected readonly filterText = signal('');
  protected readonly builder = signal<BuilderDraft | null>(null);
  protected readonly confirmDelete = signal<string | null>(null);
  protected readonly pickerFailed = signal(false);
  protected readonly defs = signal<LoadedDefs | null>(null);

  protected readonly weaponIndex = computed(() => buildWeaponIndex(this.defs()?.items));
  protected readonly plugIndex = computed(() => buildPlugIndex(this.defs()?.items));

  protected readonly matches = computed(() =>
    searchWeapons(this.defs()?.items, this.searchText()),
  );

  protected readonly pickedDef = computed(() => {
    const name = this.builder()?.name;
    return name ? this.weaponIndex().get(normalizeName(name)) : undefined;
  });

  /** All same-named definition hashes, preferred pick first, for the picker. */
  protected readonly pickerCandidates = computed<readonly number[]>(() => {
    const draft = this.builder();
    if (!draft?.name) return [];
    return weaponHashCandidates(this.defs()?.items, draft.name, draft.itemHash);
  });

  /** Trait and origin names for the datalist autocomplete. */
  protected readonly perkNameOptions = computed(() => {
    const names: string[] = [];
    for (const def of this.plugIndex().values()) {
      if (/trait|origin/i.test(def.itemType)) names.push(def.name);
    }
    return names.sort((a, b) => a.localeCompare(b));
  });

  protected readonly rows = computed<readonly MyListRow[]>(() => {
    const owned = this.ownership.ownedIndex();
    return this.custom.entries().map((entry) => {
      const copies = owned?.get(normalizeName(entry.name)) ?? [];
      const weapon = customEntryWeapon(entry);
      const wantsPerks =
        entry.col1.length > 0 ||
        entry.col2.length > 0 ||
        (entry.barrels?.length ?? 0) > 0 ||
        (entry.mags?.length ?? 0) > 0;
      let satisfied = false;
      let perfect = false;
      for (const copy of copies) {
        const result = evaluateRoll(copy.socketOptionNames, weapon);
        satisfied ||= result.isGodRoll;
        perfect ||= result.isPerfectRoll;
        if (perfect) break;
      }
      const alternatives = entry.alternatives ?? [];
      return {
        entry,
        view: {
          name: entry.name,
          subtitle: entry.role ?? '',
          source: entry.source ?? '',
          owned: copies.length > 0,
          satisfied: wantsPerks && satisfied,
          perfect: wantsPerks && perfect,
          notes: entry.notes,
          columns: DRAFT_COLUMNS.map(({ key, label }) => ({
            label,
            perks: (key === 'col1' ? entry.col1 : key === 'col2' ? entry.col2 : (entry[key] ?? [])),
          })),
          alternatives,
          ownedAlternatives: alternatives.filter((alt) => owned?.has(normalizeName(alt)) === true),
        },
      };
    });
  });

  protected readonly filteredGroups = computed<readonly MyListGroup[]>(() => {
    const query = normalizeName(this.filterText().trim());
    const rows = this.rows().filter((row) => {
      if (query.length === 0) return true;
      const haystack = [
        row.entry.name,
        row.entry.role ?? '',
        row.entry.source ?? '',
        ...row.entry.col1,
        ...row.entry.col2,
        ...(row.entry.barrels ?? []),
        ...(row.entry.mags ?? []),
        ...(row.entry.origins ?? []),
      ];
      return haystack.some((text) => normalizeName(text).includes(query));
    });
    return CUSTOM_PRIORITIES.map((priority) => ({
      priority,
      rows: rows.filter((row) => row.entry.priority === priority),
    })).filter((group) => group.rows.length > 0);
  });

  protected readonly shownCount = computed(() =>
    this.filteredGroups().reduce((count, group) => count + group.rows.length, 0),
  );

  protected readonly lastSynced = computed(() => {
    const at = this.drive.lastSyncedAt();
    return at
      ? ` · last synced ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : '';
  });

  constructor() {
    void this.custom.load();
    // Push list mutations to Drive (debounced) while connected.
    effect(() => {
      this.custom.entries();
      this.drive.scheduleSync();
    });
    void this.manifest
      .load()
      .then((defs) => this.defs.set(defs))
      .catch(() => {
        // The list still renders as text without definitions.
      });
  }

  protected onSearch(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
  }

  protected onFilter(event: Event): void {
    this.filterText.set((event.target as HTMLInputElement).value);
  }

  /** The draft's perk names in the picker's field shape (for preselection). */
  protected draftFields(draft: BuilderDraft): EntryColumnFields {
    return {
      barrels: draft.barrels,
      mags: draft.mags,
      col1: draft.col1,
      col2: draft.col2,
      origins: draft.origins,
    };
  }

  /** Remember which same-named definition actually carried the roll pool.
   *  Returns the same draft when nothing changes — a fresh object here would
   *  re-trigger the picker's candidates input and loop it forever. */
  protected onPickerResolved(hash: number): void {
    this.builder.update((draft) =>
      draft && draft.itemHash !== hash ? { ...draft, itemHash: hash } : draft,
    );
  }

  protected onPickerSave(fields: EntryColumnFields): void {
    this.builder.update((draft) =>
      draft
        ? {
            ...draft,
            barrels: [...fields.barrels],
            mags: [...fields.mags],
            col1: [...fields.col1],
            col2: [...fields.col2],
            origins: [...fields.origins],
          }
        : draft,
    );
    this.saveDraft();
  }

  protected openBuilder(): void {
    this.searchText.set('');
    this.pickerFailed.set(false);
    this.builder.set({
      editingId: null,
      name: '',
      role: '',
      source: '',
      notes: '',
      priority: 'medium',
      barrels: [],
      mags: [],
      col1: [],
      col2: [],
      origins: [],
    });
  }

  protected pickWeapon(hash: number): void {
    const def = this.defs()?.items.get(hash);
    if (!def) return;
    this.builder.update((draft) => (draft ? { ...draft, itemHash: hash, name: def.name } : draft));
  }

  protected clearWeapon(): void {
    this.searchText.set('');
    this.builder.update((draft) =>
      draft ? { ...draft, itemHash: undefined, name: '' } : draft,
    );
  }

  protected setDraftPriority(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as CustomPriority;
    this.builder.update((draft) => (draft ? { ...draft, priority: value } : draft));
  }

  protected setDraftField(field: 'role' | 'source' | 'notes', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.builder.update((draft) => (draft ? { ...draft, [field]: value } : draft));
  }

  protected addPerk(column: DraftColumn, event: Event): void {
    event.preventDefault();
    const inputEl = event.target as HTMLInputElement;
    const name = inputEl.value.trim();
    if (!name) return;
    this.builder.update((draft) => {
      if (!draft) return draft;
      const existing = draft[column];
      if (existing.some((perk) => normalizeName(perk) === normalizeName(name))) return draft;
      return { ...draft, [column]: [...existing, name] };
    });
    inputEl.value = '';
  }

  protected removePerk(column: DraftColumn, perk: string): void {
    this.builder.update((draft) =>
      draft ? { ...draft, [column]: draft[column].filter((name) => name !== perk) } : draft,
    );
  }

  protected saveDraft(): void {
    const draft = this.builder();
    if (!draft || !draft.name) return;
    const fields: CustomEntryDraft = {
      name: draft.name,
      itemHash: draft.itemHash,
      role: draft.role.trim() || undefined,
      source: draft.source.trim() || undefined,
      notes: draft.notes.trim() || undefined,
      priority: draft.priority,
      col1: draft.col1,
      col2: draft.col2,
      barrels: draft.barrels.length > 0 ? draft.barrels : undefined,
      mags: draft.mags.length > 0 ? draft.mags : undefined,
      origins: draft.origins.length > 0 ? draft.origins : undefined,
    };
    if (draft.editingId) {
      this.custom.update(draft.editingId, fields);
      this.builder.set(null);
    } else if (this.custom.add(fields)) {
      this.builder.set(null);
    }
  }

  protected editEntry(entry: CustomListEntry): void {
    this.confirmDelete.set(null);
    this.pickerFailed.set(false);
    this.builder.set({
      editingId: entry.id,
      itemHash: entry.itemHash,
      name: entry.name,
      role: entry.role ?? '',
      source: entry.source ?? '',
      notes: entry.notes ?? '',
      priority: entry.priority,
      barrels: [...(entry.barrels ?? [])],
      mags: [...(entry.mags ?? [])],
      col1: [...entry.col1],
      col2: [...entry.col2],
      origins: [...(entry.origins ?? [])],
    });
  }

  protected deleteEntry(id: string): void {
    this.confirmDelete.set(null);
    this.custom.remove(id);
  }

  protected exportList(): void {
    const blob = new Blob([JSON.stringify(this.custom.document(), null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'little-light-custom-list.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  protected async importList(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const { doc, error, readOnly } = migrateCustomList(parsed);
      if (readOnly) {
        this.custom.error.set('That file was exported by a newer version of the app.');
        return;
      }
      this.custom.replaceAll(doc);
      if (error) this.custom.error.set(error);
    } catch {
      this.custom.error.set('That file is not a Little Light list export.');
    }
  }
}
