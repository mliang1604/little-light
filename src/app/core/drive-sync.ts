import { migrateCustomList } from './custom-list';
import type { CustomListDocument } from './custom-list';

export type SyncAction = 'push' | 'pull' | 'none' | 'error';

export interface SyncDecision {
  readonly action: SyncAction;
  readonly doc?: CustomListDocument;
  readonly message?: string;
}

/**
 * Document-level last-write-wins between the local list and the Drive copy.
 * ISO timestamps compare lexically. A remote written by a newer app version
 * or that fails to parse is never overwritten — the caller surfaces the
 * message and keeps everything as it was.
 */
export function decideSync(local: CustomListDocument, remoteRaw: unknown): SyncDecision {
  if (remoteRaw === undefined || remoteRaw === null) {
    return local.entries.length > 0 ? { action: 'push' } : { action: 'none' };
  }
  const { doc, error, readOnly } = migrateCustomList(remoteRaw);
  if (readOnly) {
    return {
      action: 'error',
      message: 'The Drive copy was saved by a newer version of the app — update this device first.',
    };
  }
  if (error) {
    return { action: 'error', message: `The Drive copy could not be read (${error})` };
  }
  if (doc.updatedAt > local.updatedAt) return { action: 'pull', doc };
  if (doc.updatedAt < local.updatedAt) return { action: 'push' };
  return { action: 'none' };
}
