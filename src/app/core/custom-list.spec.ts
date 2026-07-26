import {
  CUSTOM_LIST_SCHEMA,
  customEntryWeapon,
  migrateCustomList,
  newEntry,
} from './custom-list';
import type { CustomEntryDraft, CustomListEntry } from './custom-list';
import { evaluateRoll } from './rolls';

const NOW = '2026-07-26T12:00:00.000Z';

function draft(overrides: Partial<CustomEntryDraft> = {}): CustomEntryDraft {
  return {
    name: 'Fatebringer',
    priority: 'high',
    col1: ['Explosive Payload'],
    col2: ['Frenzy'],
    ...overrides,
  };
}

describe('newEntry', () => {
  it('stamps id and timestamps', () => {
    const entry = newEntry(draft(), NOW);
    expect(entry.id.length).toBeGreaterThan(0);
    expect(entry.createdAt).toBe(NOW);
    expect(entry.updatedAt).toBe(NOW);
    expect(entry.name).toBe('Fatebringer');
  });
});

describe('customEntryWeapon + evaluateRoll', () => {
  it('scores an owned copy: god roll on distinct trait sockets, perfect with barrel and mag', () => {
    const entry = newEntry(
      draft({ barrels: ['Arrowhead Brake'], mags: ['Appended Mag'] }),
      NOW,
    );
    const weapon = customEntryWeapon(entry);
    const godOnly = evaluateRoll(
      [['Hammer-Forged Rifling'], ['Alloy Magazine'], ['Explosive Payload'], ['Frenzy']],
      weapon,
    );
    expect(godOnly.isGodRoll).toBe(true);
    expect(godOnly.isPerfectRoll).toBe(false);

    const perfect = evaluateRoll(
      [['Arrowhead Brake'], ['Appended Mag'], ['Explosive Payload'], ['Frenzy']],
      weapon,
    );
    expect(perfect.isPerfectRoll).toBe(true);
  });

  it('matches adept-suffixed owned copies through name normalization', () => {
    const entry = newEntry(draft({ name: 'Fatebringer (Timelost)' }), NOW);
    const weapon = customEntryWeapon(entry);
    const result = evaluateRoll([['Explosive Payload'], ['Frenzy']], weapon);
    expect(result.isGodRoll).toBe(true);
  });
});

describe('migrateCustomList', () => {
  it('returns an empty document for missing data', () => {
    const { doc, error } = migrateCustomList(undefined);
    expect(doc.entries).toEqual([]);
    expect(doc.schema).toBe(CUSTOM_LIST_SCHEMA);
    expect(error).toBeUndefined();
  });

  it('round-trips a valid schema-1 document', () => {
    const entry = newEntry(draft(), NOW);
    const { doc, error } = migrateCustomList({
      schema: 1,
      updatedAt: NOW,
      entries: [entry],
    });
    expect(error).toBeUndefined();
    expect(doc.updatedAt).toBe(NOW);
    expect(doc.entries).toEqual([entry]);
  });

  it('drops malformed entries individually and reports the count', () => {
    const good = newEntry(draft(), NOW);
    const { doc, error } = migrateCustomList({
      schema: 1,
      updatedAt: NOW,
      entries: [good, { name: 42 }, 'garbage', { id: 'x', name: 'No Cols' }],
    });
    expect(doc.entries.map((e: CustomListEntry) => e.name)).toEqual(['Fatebringer', 'No Cols']);
    expect(doc.entries[1]!.col1).toEqual([]);
    expect(doc.entries[1]!.priority).toBe('medium');
    expect(error).toContain('2 unreadable');
  });

  it('flags newer-schema documents read-only and keeps their schema number', () => {
    const { doc, error, readOnly } = migrateCustomList({
      schema: CUSTOM_LIST_SCHEMA + 1,
      updatedAt: NOW,
      entries: [newEntry(draft(), NOW)],
    });
    expect(readOnly).toBe(true);
    expect(error).toBeTruthy();
    expect(doc.schema).toBe(CUSTOM_LIST_SCHEMA + 1);
    expect(doc.entries.length).toBe(1);
  });
});
