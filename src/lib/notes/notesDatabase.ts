export const NOTES_DATABASE_VERSION = 4;
export const NOTES_REVISION_INDEX = 'scopeRevisionStamp';
const OLD_REVISION_INDEX = 'scopeRevision';

/** The index reads a library's revision and write stamp without decoding the library. A record written
 * by anything else has no stamp, so it is not in the index and the next save reads and checks it whole. */
export function upgradeNotesDatabase(database: IDBDatabase, upgrade: IDBTransaction | null): void {
  if (!database.objectStoreNames.contains('libraries')) database.createObjectStore('libraries', { keyPath: 'scope' });
  if (!database.objectStoreNames.contains('assets')) database.createObjectStore('assets', { keyPath: ['scope', 'id'] });
  const libraries = upgrade?.objectStore('libraries');
  if (libraries?.indexNames.contains(OLD_REVISION_INDEX)) libraries.deleteIndex(OLD_REVISION_INDEX);
  if (libraries && !libraries.indexNames.contains(NOTES_REVISION_INDEX)) libraries.createIndex(NOTES_REVISION_INDEX, ['scope', 'library.revision', 'stamp']);
}
