import { Injectable, signal } from '@angular/core';
import { idbGet, idbSet } from './idb';
import {
  CUSTOM_LIST_MAX_ENTRIES,
  CUSTOM_LIST_SCHEMA,
  migrateCustomList,
  newEntry,
} from './custom-list';
import type { CustomEntryDraft, CustomListDocument, CustomListEntry } from './custom-list';

const IDB_KEY = 'custom-list';

/** Signal store for the user's custom shopping list, persisted in IndexedDB. */
@Injectable({ providedIn: 'root' })
export class CustomListService {
  readonly state = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  readonly error = signal<string | null>(null);
  readonly entries = signal<readonly CustomListEntry[]>([]);
  /** Set when the stored document came from a newer app version — no writes. */
  readonly readOnly = signal(false);

  private updatedAt = new Date(0).toISOString();
  private inflight: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();

  load(): Promise<void> {
    this.inflight ??= this.loadInner();
    return this.inflight;
  }

  add(draft: CustomEntryDraft): boolean {
    if (!this.canWrite()) return false;
    if (this.entries().length >= CUSTOM_LIST_MAX_ENTRIES) {
      this.error.set(`The list is full (${CUSTOM_LIST_MAX_ENTRIES} entries) — remove some first.`);
      return false;
    }
    this.mutate([...this.entries(), newEntry(draft, new Date().toISOString())]);
    return true;
  }

  update(id: string, patch: Partial<CustomEntryDraft>): void {
    if (!this.canWrite()) return;
    const now = new Date().toISOString();
    this.mutate(
      this.entries().map((entry) =>
        entry.id === id ? { ...entry, ...patch, updatedAt: now } : entry,
      ),
    );
  }

  remove(id: string): void {
    if (!this.canWrite()) return;
    this.mutate(this.entries().filter((entry) => entry.id !== id));
  }

  /** Snapshot for sync and export. */
  document(): CustomListDocument {
    return { schema: CUSTOM_LIST_SCHEMA, updatedAt: this.updatedAt, entries: this.entries() };
  }

  /** Applies a full document (Drive pull, file import) and persists it. */
  replaceAll(doc: CustomListDocument): void {
    const { doc: migrated, error, readOnly } = migrateCustomList(doc);
    this.entries.set(migrated.entries);
    this.updatedAt = migrated.updatedAt;
    this.readOnly.set(readOnly === true);
    this.error.set(error ?? null);
    if (!readOnly) this.persist();
  }

  private canWrite(): boolean {
    if (this.readOnly()) {
      this.error.set('This list was saved by a newer version of the app — editing is disabled.');
      return false;
    }
    return true;
  }

  private async loadInner(): Promise<void> {
    this.state.set('loading');
    try {
      const raw = await idbGet<unknown>(IDB_KEY);
      const { doc, error, readOnly } = migrateCustomList(raw);
      this.entries.set(doc.entries);
      this.updatedAt = doc.updatedAt;
      this.readOnly.set(readOnly === true);
      this.error.set(error ?? null);
      this.state.set('ready');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not load your list.');
      this.state.set('error');
    }
  }

  private mutate(entries: readonly CustomListEntry[]): void {
    this.updatedAt = new Date().toISOString();
    this.entries.set(entries);
    this.persist();
  }

  /** Writes are chained so they never interleave; failures keep memory usable. */
  private persist(): void {
    const doc = this.document();
    this.saving = this.saving
      .then(() => idbSet(IDB_KEY, doc))
      .catch((err) => {
        this.error.set(
          err instanceof Error
            ? `Saving failed: ${err.message}`
            : 'Saving failed — the list lives in memory only for now.',
        );
      });
  }
}
