import { decideSync } from './drive-sync';
import { CUSTOM_LIST_SCHEMA, newEntry } from './custom-list';
import type { CustomListDocument } from './custom-list';

const OLD = '2026-07-01T00:00:00.000Z';
const NEW = '2026-07-26T00:00:00.000Z';

function doc(updatedAt: string, entryCount = 1): CustomListDocument {
  return {
    schema: CUSTOM_LIST_SCHEMA,
    updatedAt,
    entries: Array.from({ length: entryCount }, (_, i) =>
      newEntry({ name: `Weapon ${i}`, priority: 'medium', col1: [], col2: [] }, updatedAt),
    ),
  };
}

describe('decideSync', () => {
  it('pushes when there is no remote and the local list has entries', () => {
    expect(decideSync(doc(NEW), null).action).toBe('push');
    expect(decideSync(doc(NEW), undefined).action).toBe('push');
  });

  it('does nothing when there is no remote and nothing local either', () => {
    expect(decideSync(doc(OLD, 0), null).action).toBe('none');
  });

  it('pulls a newer remote, migrated', () => {
    const decision = decideSync(doc(OLD), doc(NEW));
    expect(decision.action).toBe('pull');
    expect(decision.doc!.updatedAt).toBe(NEW);
    expect(decision.doc!.entries.length).toBe(1);
  });

  it('pushes over an older remote', () => {
    expect(decideSync(doc(NEW), doc(OLD)).action).toBe('push');
  });

  it('does nothing when timestamps match', () => {
    expect(decideSync(doc(NEW), doc(NEW)).action).toBe('none');
  });

  it('errors without touching anything on an unreadable remote', () => {
    const decision = decideSync(doc(OLD), 'garbage');
    expect(decision.action).toBe('error');
    expect(decision.doc).toBeUndefined();
  });

  it('never pushes over a newer-schema remote', () => {
    const remote = { ...doc(NEW), schema: CUSTOM_LIST_SCHEMA + 1 };
    const decision = decideSync(doc(NEW), remote);
    expect(decision.action).toBe('error');
    expect(decision.message).toContain('newer version');
  });
});
