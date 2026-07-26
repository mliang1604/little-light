import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { BungieApiService } from '../../core/bungie-api.service';
import {
  buildRollColumns,
  columnsToEntryFields,
  perkSocketIndexes,
  plugSetHashes,
} from '../../core/plug-sets';
import { normalizeName } from '../../core/rolls';
import { BUNGIE_ROOT } from '../../core/bungie';
import type { EntryColumnFields, PlugSetMember, RollColumn } from '../../core/plug-sets';
import type { LoadedDefs } from '../../core/manifest.service';

const EMPTY_FIELDS: EntryColumnFields = { barrels: [], mags: [], col1: [], col2: [], origins: [] };

/**
 * The possible-roll picker: fetches the weapon's socket layout and plug sets
 * on demand and renders one multi-select chip column per socket.
 */
@Component({
  selector: 'app-roll-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loading()) {
      <p class="builder-hint">
        Loading possible rolls…
        <button type="button" class="link-button" (click)="cancel.emit()">Cancel</button>
      </p>
    } @else if (error(); as message) {
      <p class="builder-hint">
        {{ message }}
        <button type="button" class="link-button" (click)="cancel.emit()">Cancel</button>
      </p>
    } @else {
      @for (column of columns(); track column.socketIndex) {
        <div class="builder-column">
          <em>{{ column.label }}</em>
          @for (option of column.options; track option.hash) {
            <button
              type="button"
              class="shop-perk picker-chip"
              [class.picker-on]="isSelected(column.socketIndex, option.hash)"
              [class.picker-noroll]="!option.canRoll"
              [title]="option.canRoll ? option.name : option.name + ' — cannot currently drop'"
              (click)="toggle(column.socketIndex, option.hash)"
            >
              @if (option.icon; as icon) {
                <img [src]="root + icon" alt="" loading="lazy" />
              }
              {{ option.name }}
            </button>
          }
        </div>
      }
      @if (unmatchedNote(); as note) {
        <p class="builder-hint">{{ note }}</p>
      }
      <div class="builder-actions">
        <button type="button" class="builder-save" (click)="emitSave()">Save roll</button>
        <button type="button" class="link-button" (click)="cancel.emit()">Cancel</button>
      </div>
    }
  `,
})
export class RollPicker {
  /** Definition hashes to try in order — display-only duplicates have no pool. */
  readonly candidates = input.required<readonly number[]>();
  readonly defs = input.required<LoadedDefs>();
  /** Saved names to preselect when editing an existing entry. */
  readonly preselected = input<EntryColumnFields>(EMPTY_FIELDS);

  readonly save = output<EntryColumnFields>();
  readonly cancel = output<void>();
  /** The definition hash whose pool actually loaded. */
  readonly resolved = output<number>();
  /** No candidate had a pool — the page falls back to typed names. */
  readonly failed = output<void>();

  private readonly api = inject(BungieApiService);

  protected readonly root = BUNGIE_ROOT;
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly columns = signal<readonly RollColumn[]>([]);
  protected readonly selected = signal<ReadonlyMap<number, ReadonlySet<number>>>(new Map());
  /** Preselected names that no longer resolve to an option — kept on save. */
  private readonly unmatched = signal<EntryColumnFields>(EMPTY_FIELDS);

  protected readonly unmatchedNote = computed(() => {
    const fields = this.unmatched();
    const count =
      fields.barrels.length +
      fields.mags.length +
      fields.col1.length +
      fields.col2.length +
      fields.origins.length;
    return count > 0
      ? `${count} saved perk ${count === 1 ? 'name' : 'names'} no longer match this weapon's pool — kept as typed.`
      : null;
  });

  constructor() {
    effect(() => {
      const hashes = this.candidates();
      const defs = this.defs();
      untracked(() => void this.load(hashes, defs));
    });
  }

  protected isSelected(socketIndex: number, optionHash: number): boolean {
    return this.selected().get(socketIndex)?.has(optionHash) === true;
  }

  protected toggle(socketIndex: number, optionHash: number): void {
    this.selected.update((current) => {
      const next = new Map(current);
      const set = new Set(next.get(socketIndex) ?? []);
      if (set.has(optionHash)) set.delete(optionHash);
      else set.add(optionHash);
      next.set(socketIndex, set);
      return next;
    });
  }

  protected emitSave(): void {
    const picked = columnsToEntryFields(this.columns(), this.selected());
    const kept = this.unmatched();
    this.save.emit({
      barrels: [...picked.barrels, ...kept.barrels],
      mags: [...picked.mags, ...kept.mags],
      col1: [...picked.col1, ...kept.col1],
      col2: [...picked.col2, ...kept.col2],
      origins: [...picked.origins, ...kept.origins],
    });
  }

  /** Candidate list of the last completed load — reorderings reload for nothing. */
  private loadedKey = '';
  /** Bumped per load; awaited work from an older load abandons its writes. */
  private generation = 0;

  private async load(candidates: readonly number[], defs: LoadedDefs): Promise<void> {
    const key = [...candidates].sort((a, b) => a - b).join(',');
    if (key === this.loadedKey && this.columns().length > 0) return;
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set(null);
    for (const itemHash of candidates) {
      const columns = await this.tryCandidate(itemHash, defs);
      if (generation !== this.generation) return;
      if (columns) {
        this.loadedKey = key;
        this.columns.set(columns);
        this.applyPreselection(columns);
        this.loading.set(false);
        this.resolved.emit(itemHash);
        return;
      }
    }
    this.loadedKey = key;
    this.loading.set(false);
    this.error.set('This weapon has no selectable roll data.');
    this.failed.emit();
  }

  /** One definition's columns, or null when it has no pool or the fetch fails. */
  private async tryCandidate(
    itemHash: number,
    defs: LoadedDefs,
  ): Promise<readonly RollColumn[] | null> {
    try {
      const extras = await this.api.getItemExtras(itemHash);
      const indexes = perkSocketIndexes(extras.socketCategories, defs.socketCategoryNames);
      const hashes = plugSetHashes(extras.socketEntries, indexes);
      const resolved = await Promise.all(
        hashes.map(async (hash) => [hash, await this.api.getPlugSet(hash)] as const),
      );
      const plugSets = new Map<number, readonly PlugSetMember[]>(resolved);
      const columns = buildRollColumns(
        extras.socketCategories,
        defs.socketCategoryNames,
        extras.socketEntries,
        plugSets,
        defs.items,
      );
      return columns.length > 0 ? columns : null;
    } catch {
      return null;
    }
  }

  private applyPreselection(columns: readonly RollColumn[]): void {
    const wanted = this.preselected();
    const pools: readonly (readonly [readonly string[], keyof EntryColumnFields])[] = [
      [wanted.barrels, 'barrels'],
      [wanted.mags, 'mags'],
      [wanted.col1, 'col1'],
      [wanted.col2, 'col2'],
      [wanted.origins, 'origins'],
    ];
    const selection = new Map<number, Set<number>>();
    const leftover: Record<keyof EntryColumnFields, string[]> = {
      barrels: [],
      mags: [],
      col1: [],
      col2: [],
      origins: [],
    };
    for (const [names, field] of pools) {
      for (const name of names) {
        const key = normalizeName(name);
        let found = false;
        for (const column of columns) {
          const option = column.options.find((o) => normalizeName(o.name) === key);
          if (option) {
            const set = selection.get(column.socketIndex) ?? new Set<number>();
            set.add(option.hash);
            selection.set(column.socketIndex, set);
            found = true;
            break;
          }
        }
        if (!found) leftover[field].push(name);
      }
    }
    this.selected.set(selection);
    this.unmatched.set(leftover);
  }
}
