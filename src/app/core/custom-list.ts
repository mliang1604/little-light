import type { SheetWeapon } from './rolls';

export const CUSTOM_LIST_SCHEMA = 1;

export type CustomPriority = 'high' | 'medium' | 'low';

export const CUSTOM_PRIORITIES: readonly CustomPriority[] = ['high', 'medium', 'low'];

/** Soft cap so the document stays comfortably inside idb and Drive quotas. */
export const CUSTOM_LIST_MAX_ENTRIES = 500;

export interface CustomListEntry {
  readonly id: string;
  /** Display name from the picked definition (unnormalized). */
  readonly name: string;
  /** Picked definition hash; absent on hand-typed or imported legacy entries. */
  readonly itemHash?: number;
  readonly role?: string;
  readonly source?: string;
  readonly priority: CustomPriority;
  /** Trait columns — SheetShoppingItem parity. */
  readonly col1: readonly string[];
  readonly col2: readonly string[];
  /** Superset beyond the sheet's shopping shape — enables isPerfectRoll. */
  readonly barrels?: readonly string[];
  readonly mags?: readonly string[];
  readonly origins?: readonly string[];
  readonly alternatives?: readonly string[];
  readonly notes?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CustomListDocument {
  readonly schema: number;
  /** Last mutation time — the Drive last-write-wins key. */
  readonly updatedAt: string;
  readonly entries: readonly CustomListEntry[];
}

export const EMPTY_CUSTOM_LIST: CustomListDocument = {
  schema: CUSTOM_LIST_SCHEMA,
  updatedAt: new Date(0).toISOString(),
  entries: [],
};

export type CustomEntryDraft = Omit<CustomListEntry, 'id' | 'createdAt' | 'updatedAt'>;

export function newEntry(draft: CustomEntryDraft, now: string): CustomListEntry {
  return { ...draft, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
}

/** Adapts an entry into the sheet's weapon shape so evaluateRoll scores it. */
export function customEntryWeapon(entry: CustomListEntry): SheetWeapon {
  return {
    name: entry.name,
    type: 'Custom',
    enhanceable: false,
    columns: {
      barrel: entry.barrels ?? [],
      mag: entry.mags ?? [],
      perk1: entry.col1,
      perk2: entry.col2,
      origin: entry.origins ?? [],
    },
  };
}

export interface MigrationResult {
  readonly doc: CustomListDocument;
  /** Set when the raw value could not be fully honored. */
  readonly error?: string;
  /** True when the raw value came from a NEWER schema — do not overwrite it. */
  readonly readOnly?: boolean;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function toPriority(value: unknown): CustomPriority {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'medium';
}

function toEntry(raw: unknown): CustomListEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record['name'] !== 'string' || record['name'].length === 0) return null;
  if (typeof record['id'] !== 'string' || record['id'].length === 0) return null;
  const strings = (key: string): readonly string[] | undefined =>
    isStringArray(record[key]) ? (record[key] as readonly string[]) : undefined;
  const optional = (key: string): string | undefined =>
    typeof record[key] === 'string' ? (record[key] as string) : undefined;
  return {
    id: record['id'],
    name: record['name'],
    itemHash: typeof record['itemHash'] === 'number' ? record['itemHash'] : undefined,
    role: optional('role'),
    source: optional('source'),
    priority: toPriority(record['priority']),
    col1: strings('col1') ?? [],
    col2: strings('col2') ?? [],
    barrels: strings('barrels'),
    mags: strings('mags'),
    origins: strings('origins'),
    alternatives: strings('alternatives'),
    notes: optional('notes'),
    createdAt: optional('createdAt') ?? new Date(0).toISOString(),
    updatedAt: optional('updatedAt') ?? new Date(0).toISOString(),
  };
}

/**
 * Parses a stored or synced document. Malformed entries are dropped
 * individually; a document written by a NEWER schema is returned best-effort
 * and flagged readOnly so callers never overwrite forward data.
 */
export function migrateCustomList(raw: unknown): MigrationResult {
  if (raw === undefined || raw === null) return { doc: EMPTY_CUSTOM_LIST };
  if (typeof raw !== 'object') {
    return { doc: EMPTY_CUSTOM_LIST, error: 'The stored list was unreadable.' };
  }
  const record = raw as Record<string, unknown>;
  const schema = typeof record['schema'] === 'number' ? record['schema'] : 0;
  const rawEntries = Array.isArray(record['entries']) ? record['entries'] : [];
  const entries = rawEntries
    .map(toEntry)
    .filter((entry): entry is CustomListEntry => entry !== null);
  const updatedAt =
    typeof record['updatedAt'] === 'string' ? record['updatedAt'] : new Date(0).toISOString();
  const dropped = rawEntries.length - entries.length;
  if (schema > CUSTOM_LIST_SCHEMA) {
    return {
      doc: { schema, updatedAt, entries },
      error: 'This list was saved by a newer version of the app.',
      readOnly: true,
    };
  }
  return {
    doc: { schema: CUSTOM_LIST_SCHEMA, updatedAt, entries },
    error: dropped > 0 ? `${dropped} unreadable ${dropped === 1 ? 'entry' : 'entries'} skipped.` : undefined,
  };
}
