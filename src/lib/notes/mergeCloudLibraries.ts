import { mergeFountainInk } from './fountainInk';
import { mergeHighlightCollections, mergeTimestamped } from './studyOrganisation';
import { alignNotePageLayout } from './pageActions';
import { mergeToolPreferences } from './toolPreferences';
import type { NoteElement, NoteFolder, NoteFolderDeletion, NotePage, Notebook, NotesLibrary } from "./types";
import { purgedNotebook } from './types';
import { mergeStickerLibraries } from './stickers';
import { copyNotebook } from './libraryActions';

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Devices independently create course folders; the account's course ID is their identity. */
export function coalesceCourseFolders(library: NotesLibrary, other?: NotesLibrary): NotesLibrary {
  const sources = [...library.folders, ...(other?.folders ?? [])];
  const courseIds = new Map<string, string>();
  const identities = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const folder of sources) {
    if (!folder.courseId) continue;
    const prior = identities.get(folder.id);
    if (prior && prior !== folder.courseId) { ambiguous.add(prior); ambiguous.add(folder.courseId); }
    identities.set(folder.id, folder.courseId);
    const id = courseIds.get(folder.courseId);
    if (!id || folder.id < id) courseIds.set(folder.courseId, folder.id);
  }
  const aliases = new Map<string, string>();
  const covers = new Map<string, Notebook['coverImage']>();
  const schedules = new Map<string, NonNullable<NoteFolder['appointments']>>();
  for (const folder of sources) {
    if (!folder.courseId || ambiguous.has(folder.courseId)) continue;
    const id = courseIds.get(folder.courseId)!;
    aliases.set(folder.id, id);
    if (folder.coverImage) covers.set(id, mergeCoverImage(covers.get(id), folder.coverImage));
    if (folder.appointments) schedules.set(id, mergeTimestamped(schedules.get(id), folder.appointments));
  }
  let changed = false;
  const folders: NoteFolder[] = [];
  const seen = new Set<string>();
  for (const folder of library.folders) {
    const id = aliases.get(folder.id) ?? folder.id;
    let parentId = folder.parentId ? aliases.get(folder.parentId) ?? folder.parentId : null;
    if (parentId === id && folder.parentId !== folder.id) parentId = null;
    if (seen.has(id)) { changed = true; continue; }
    seen.add(id);
    const coverImage = covers.get(id) ?? folder.coverImage;
    const appointments = schedules.get(id) ?? folder.appointments;
    if (id !== folder.id || parentId !== folder.parentId || coverImage !== folder.coverImage || !same(appointments, folder.appointments)) {
      changed = true; folders.push({ ...folder, id, parentId, ...(coverImage ? { coverImage } : {}), ...(appointments ? { appointments } : {}) });
    } else folders.push(folder);
  }
  const notebooks = library.notebooks.map(note => {
    const folderId = note.folderId ? aliases.get(note.folderId) ?? note.folderId : null;
    if (folderId === note.folderId) return note;
    changed = true; return { ...note, folderId };
  });
  return changed ? { ...library, folders, notebooks } : library;
}

/**
 * One value from three versions: the side that changed since the copy both devices last
 * agreed on wins; when both changed it, the newer side wins.
 */
function pick<T>(base: T | undefined, local: T, remote: T, localNewer: boolean): T {
  if (same(local, remote)) return local;
  if (base !== undefined) {
    if (same(local, base)) return remote;
    if (same(remote, base)) return local;
  }
  return localNewer ? local : remote;
}

/**
 * Items are matched by ID and never copied. An item one side removed stays removed unless the
 * other side changed it since; without an agreed copy nothing is removed.
 */
function mergeById<T extends { id: string }>(base: readonly T[] | undefined, local: readonly T[], remote: readonly T[], both: (base: T | undefined, local: T, remote: T) => T, keepMissing = false): T[] {
  const baseById = new Map((base ?? []).map(item => [item.id, item]));
  const localById = new Map(local.map(item => [item.id, item])), remoteById = new Map(remote.map(item => [item.id, item]));
  const resolve = (id: string): T | null => {
    const was = baseById.get(id), mine = localById.get(id), theirs = remoteById.get(id);
    if (mine && theirs) return same(mine, theirs) ? mine : both(was, mine, theirs);
    const only = (mine ?? theirs)!;
    if (!was || keepMissing) return only;
    return same(only, was) ? null : only;
  };
  // Keep this device's order unless only the other side reordered.
  const ids = (items: readonly T[]) => items.map(item => item.id);
  const remoteReordered = !!base && same(ids(local), ids(base)) && !same(ids(remote), ids(base));
  const [first, second] = remoteReordered ? [remote, local] : [local, remote];
  const result: T[] = [], seen = new Set<string>(), secondIds = new Set(ids(second));
  for (const item of first) {
    seen.add(item.id);
    const kept = resolve(item.id);
    if (kept) result.push(kept);
  }
  // An item only the other side has goes right after its neighbour there.
  second.forEach((item, index) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    const kept = resolve(item.id);
    if (!kept) return;
    let after = index > 0 ? result.findIndex(entry => entry.id === second[index - 1].id) : -1;
    // ...and after anything this side added there, so both sides' new strokes keep their order.
    while (after + 1 < result.length && !secondIds.has(result[after + 1].id)) after++;
    result.splice(after + 1, 0, kept);
  });
  return result;
}

type Mergers<T> = { [K in keyof T]?: (base: T[K] | undefined, local: NonNullable<T[K]>, remote: NonNullable<T[K]>) => T[K] };
function mergeFields<T extends object>(base: T | undefined, local: T, remote: T, localNewer: boolean, nested: Mergers<T> = {}): T {
  const merged = {} as T;
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)]) as Set<keyof T>) {
    const merge = nested[key], mine = local[key], theirs = remote[key];
    const value = merge && mine != null && theirs != null ? merge(base?.[key], mine, theirs) : pick(base?.[key], mine, theirs, localNewer);
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

type TrashEntry = NonNullable<Notebook['pageTrash']>[number];
const trashKey = (entry: TrashEntry) => ({ ...entry, id: `${entry.page.id}:${entry.deletedAt}` });
// An entry whose period ended stays ended, whichever copy arrives later.
const endedTrash = <T extends TrashEntry>(a: T, b: T): T => {
  if (a.purgedAt === undefined) return b.purgedAt === undefined ? a : b;
  return b.purgedAt !== undefined && b.purgedAt < a.purgedAt ? b : a;
};
const mergeTrash = (base: TrashEntry[] | undefined, local: TrashEntry[], remote: TrashEntry[]) =>
  mergeById(base?.map(trashKey), local.map(trashKey), remote.map(trashKey), (_base, mine, theirs) => endedTrash(mine, theirs)).map(({ id: _id, ...entry }) => entry);

// The same stroke edited on two devices at once keeps this device's version, never both.
const mergeElements = (base: NoteElement[] | undefined, local: NoteElement[], remote: NoteElement[]) =>
  mergeById(base, local, remote, (was, mine, theirs) => {
    const creator = was?.createdBy ?? mine.createdBy ?? theirs.createdBy;
    if (creator && mine.createdBy !== creator) mine = { ...mine, createdBy: creator };
    const attachment = [mine, theirs, was].filter((item): item is NoteElement => !!item && item.stickyNoteId !== undefined).sort((a, b) => (b.attachmentUpdatedAt ?? 0) - (a.attachmentUpdatedAt ?? 0))[0];
    if (attachment) mine = { ...mine, stickyNoteId: attachment.stickyNoteId, attachmentUpdatedAt: attachment.attachmentUpdatedAt };
    if (mine.kind === 'image' && mine.stickyNote === undefined && theirs.kind === 'image' && theirs.stickyNote !== undefined) mine = { ...mine, stickyNote: theirs.stickyNote };
    // Older clients can omit new input metadata. Absence is not a request to
    // change an existing stroke's geometry back to the legacy input model.
    if (mine.kind === 'stroke') {
      const model = mine.inputModel ?? (theirs.kind === 'stroke' ? theirs.inputModel : undefined) ?? (was?.kind === 'stroke' ? was.inputModel : undefined);
      const revision = mine.inputRevision ?? (theirs.kind === 'stroke' ? theirs.inputRevision : undefined) ?? (was?.kind === 'stroke' ? was.inputRevision : undefined);
      const fountainInk = mergeFountainInk(mine.fountainInk, theirs.kind === 'stroke' ? theirs.fountainInk : undefined, was?.kind === 'stroke' ? was.fountainInk : undefined);
      const nativeInk = mine.tool === 'highlighter' ? mergeFountainInk(mine.nativeInk, theirs.kind === 'stroke' ? theirs.nativeInk : undefined, was?.kind === 'stroke' ? was.nativeInk : undefined) : undefined;
      const pencilOutline = mine.tool === 'pencil' ? mergeFountainInk(mine.pencilOutline, theirs.kind === 'stroke' ? theirs.pencilOutline : undefined, was?.kind === 'stroke' ? was.pencilOutline : undefined) : undefined;
      if (model !== mine.inputModel || revision !== mine.inputRevision || fountainInk !== mine.fountainInk || nativeInk !== mine.nativeInk || pencilOutline !== mine.pencilOutline) return {
        ...mine, ...(model ? { inputModel: model } : {}), ...(revision ? { inputRevision: revision } : {}), ...(fountainInk ? { fountainInk } : {}), ...(nativeInk ? { nativeInk } : {}), ...(pencilOutline ? { pencilOutline } : {}),
      };
    }
    return mine;
  });
// Highlights are only ever removed by their deletion mark (deletedAt). A device whose copy of
// the app predates highlights saves pages without them; that absence must never erase them.
type Highlight = NonNullable<NotePage['highlights']>[number];
const newerHighlight = (a: Highlight, b: Highlight) => {
  const [newer, older] = a.updatedAt >= b.updatedAt ? [a, b] : [b, a];
  // Older clients omit texture metadata. Absence cannot clear a saved choice.
  return newer.style === undefined && older.style !== undefined ? { ...newer, style: older.style } : newer;
};
const mergeHighlights = (_base: Highlight[] | undefined, local: Highlight[], remote: Highlight[]) =>
  mergeById(undefined, local, remote, (_was, a, b) => newerHighlight(a, b));
const mergePage = (base: NotePage | undefined, local: NotePage, remote: NotePage): NotePage => {
  // A pre-expansion client cannot erase layout or shift newly merged ink.
  if (local.layout || remote.layout) {
    const target = !remote.layout ? local : !local.layout ? remote : local.layout.updatedAt >= remote.layout.updatedAt ? local : remote;
    local = alignNotePageLayout(local, target); remote = alignNotePageLayout(remote, target);
    if (base) base = alignNotePageLayout(base, target);
  }
  if (local.highlights === undefined && remote.highlights !== undefined) local = { ...local, highlights: remote.highlights };
  if (remote.highlights === undefined && local.highlights !== undefined) remote = { ...remote, highlights: local.highlights };
  return mergeFields(base, local, remote, true, { elements: mergeElements, highlights: mergeHighlights });
};

// The order ignores updatedAt, which merging raises, so any merge order keeps the same mark.
const markOrder = ({ pages: _pages, pageTrash: _pageTrash, updatedAt: _updatedAt, ...rest }: Notebook) =>
  JSON.stringify(Object.entries(rest).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
const earlierMark = (a: Notebook, b: Notebook) => a.purgedAt! !== b.purgedAt! ? a.purgedAt! < b.purgedAt! : markOrder(a) <= markOrder(b);

function mergeCoverImage(...records: (Notebook['coverImage'])[]): Notebook['coverImage'] {
  return records.reduce<Notebook['coverImage']>((latest, record) => {
    if (!record || (latest && latest.updatedAt > record.updatedAt)) return latest;
    if (latest?.updatedAt === record.updatedAt) {
      if (latest.src === record.src) {
        if (latest.assetId && (!record.assetId || latest.assetId <= record.assetId)) return latest;
      } else if ((latest.src ?? '') <= (record.src ?? '')) return latest;
    }
    return record;
  }, undefined);
}

function mergeNotebook(base: Notebook | undefined, local: Notebook, remote: Notebook): Notebook {
  // Permanent deletion is explicit and final: no other copy can bring the content back.
  if (local.purgedAt !== undefined || remote.purgedAt !== undefined) {
    const marks = [local, remote].filter(note => note.purgedAt !== undefined);
    const first = marks.reduce((a, b) => earlierMark(a, b) ? a : b);
    return purgedNotebook({ ...first, updatedAt: Math.max(local.updatedAt, remote.updatedAt) }, first.purgedAt!);
  }
  const merged = mergeFields(base, local, remote, local.updatedAt >= remote.updatedAt, {
    pages: (was, mine, theirs) => mergeById(was, mine, theirs, mergePage),
    pageTrash: mergeTrash,
    documentSettings: (was, mine, theirs) => {
      if (mine.fullscreenFitWidth === undefined && theirs.fullscreenFitWidth !== undefined) mine = { ...mine, fullscreenFitWidth: theirs.fullscreenFitWidth };
      if (theirs.fullscreenFitWidth === undefined && mine.fullscreenFitWidth !== undefined) theirs = { ...theirs, fullscreenFitWidth: mine.fullscreenFitWidth };
      return mergeFields(was, mine, theirs, local.updatedAt >= remote.updatedAt);
    },
  });
  const coverImage = mergeCoverImage(base?.coverImage, local.coverImage, remote.coverImage);
  if (coverImage) merged.coverImage = coverImage;
  const fullscreenFitWidth = local.documentSettings?.fullscreenFitWidth ?? remote.documentSettings?.fullscreenFitWidth;
  if (fullscreenFitWidth !== undefined && merged.documentSettings?.fullscreenFitWidth === undefined) merged.documentSettings = { ...(local.documentSettings ?? remote.documentSettings)!, ...merged.documentSettings, fullscreenFitWidth };
  return { ...merged, ...(local.studyCoverage || remote.studyCoverage ? { studyCoverage: mergeTimestamped(local.studyCoverage, remote.studyCoverage) } : {}), updatedAt: Math.max(local.updatedAt, remote.updatedAt) };
}

function mergeFolderDeletions(...lists: (NoteFolderDeletion[] | undefined)[]): NoteFolderDeletion[] {
  const marks = new Map<string, NoteFolderDeletion>();
  for (const list of lists) {
    for (const mark of list ?? []) {
      const prior = marks.get(mark.id);
      if (!prior || mark.deletedAt > prior.deletedAt) marks.set(mark.id, mark);
    }
  }
  return [...marks.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** A direct download is safe only if it preserves explicit deletions and live personal folders. */
export function remoteNeedsFolderMerge(local: NotesLibrary, remote: NotesLibrary): boolean {
  const remoteMarks = new Map(remote.folderDeletions?.map(mark => [mark.id, mark.deletedAt]));
  if (local.folderDeletions?.some(mark => (remoteMarks.get(mark.id) ?? -1) < mark.deletedAt)) return true;
  const remoteIds = new Set(remote.folders.map(folder => folder.id));
  const remoteKeys = new Set(remote.folders.map(folderKey));
  if (local.folders.some(folder => !folder.courseId && !remoteIds.has(folder.id) && !remoteMarks.has(folder.id) && !remoteKeys.has(folderKey(folder)))) return true;
  const deleted = new Set(mergeFolderDeletions(local.folderDeletions, remote.folderDeletions).map(mark => mark.id));
  if (!deleted.size) return false;
  return remote.folders.some(folder => deleted.has(folder.id) || (folder.parentId !== null && deleted.has(folder.parentId)))
    || remote.notebooks.some(note => note.folderId !== null && deleted.has(note.folderId));
}

function withoutDeletedFolders(library: NotesLibrary): NotesLibrary {
  if (!library.folderDeletions?.length) return library;
  const deleted = new Map(library.folderDeletions.map(mark => [mark.id, mark]));
  const folders = library.folders.filter(folder => !deleted.has(folder.id));
  const active = new Set(folders.map(folder => folder.id));
  let changed = folders.length !== library.folders.length;
  function destination(folderId: string) {
    let mark = deleted.get(folderId)!;
    const seen = new Set([folderId]);
    while (mark.parentId && deleted.has(mark.parentId) && !seen.has(mark.parentId)) {
      seen.add(mark.parentId);
      mark = deleted.get(mark.parentId)!;
    }
    return mark.parentId && active.has(mark.parentId)
      ? { folderId: mark.parentId, dividerId: undefined }
      : { folderId: null, dividerId: mark.dividerId };
  }
  const children = folders.map(folder => {
    if (!folder.parentId || !deleted.has(folder.parentId)) return folder;
    changed = true;
    const { folderId: parentId, dividerId } = destination(folder.parentId);
    return { ...folder, parentId: parentId === folder.id ? null : parentId, dividerId };
  });
  const notebooks = library.notebooks.map(note => {
    if (!note.folderId || !deleted.has(note.folderId)) return note;
    changed = true;
    return { ...note, ...destination(note.folderId) };
  });
  return changed ? { ...library, folders: children, notebooks } : library;
}

/**
 * Merges this device's library with the cloud copy. `base` is the copy both last agreed on, so
 * a change made on one device simply arrives on the other, deletions included. Nothing is ever
 * duplicated: matching IDs merge field by field, page by page and stroke by stroke.
 */
export function mergeLibraries(base: NotesLibrary | null, local: NotesLibrary, remote: NotesLibrary): NotesLibrary {
  const rescued = base ? [...rescuedNotebooks(base, local, remote), ...rescuedNotebooks(base, remote, local)] : [];
  local = coalesceCourseFolders(local, remote);
  remote = coalesceCourseFolders(remote, local);
  const was = base ? coalesceCourseFolders(base, local) : null;
  const sameShape = <T extends object>(b: T | undefined, mine: T, theirs: T) => mergeFields(b, mine, theirs, true);
  const toolPreferences = mergeToolPreferences(mergeToolPreferences(was?.toolPreferences, local.toolPreferences), remote.toolPreferences);
  const folderDeletions = mergeFolderDeletions(was?.folderDeletions, local.folderDeletions, remote.folderDeletions);
  const merged = foldDuplicates({ schema: 1, revision: local.revision,
    ...(folderDeletions.length ? { folderDeletions } : {}),
    ...(local.highlightCollections || remote.highlightCollections || was?.highlightCollections ? { highlightCollections: mergeHighlightCollections(mergeHighlightCollections(was?.highlightCollections, local.highlightCollections), remote.highlightCollections) } : {}),
    ...(toolPreferences === undefined ? {} : { toolPreferences }),
    ...(local.stickers !== undefined || remote.stickers !== undefined || was?.stickers !== undefined ? { stickers: mergeStickerLibraries(was?.stickers, local.stickers, remote.stickers) } : {}),
    dividers: mergeById(was?.dividers, local.dividers ?? [], remote.dividers ?? [], sameShape),
    folders: mergeById(was?.folders, local.folders, remote.folders, (previous, mine, theirs) => {
      const folder = sameShape(previous, mine, theirs);
      const coverImage = mergeCoverImage(previous?.coverImage, mine.coverImage, theirs.coverImage);
      const appointments = mine.appointments || theirs.appointments || previous?.appointments
        ? mergeTimestamped(mergeTimestamped(previous?.appointments, mine.appointments), theirs.appointments)
        : undefined;
      return { ...folder, ...(coverImage ? { coverImage } : {}), ...(appointments ? { appointments } : {}) };
    }, true),
    notebooks: mergeById(was?.notebooks, local.notebooks, remote.notebooks, mergeNotebook) });
  // A folder removed on one device releases what the other device still kept in it.
  const folderIds = new Set(merged.folders.map(folder => folder.id));
  return { ...merged,
    folders: merged.folders.map(folder => folder.parentId && !folderIds.has(folder.parentId) ? { ...folder, parentId: null } : folder),
    notebooks: [...merged.notebooks, ...rescued].map(note => note.folderId && !folderIds.has(note.folderId) ? { ...note, folderId: null } : note) };
}

/**
 * A device that restored or changed a notebook while it could not sync, and came back after the
 * trash period ended, keeps that work as a new notebook with its own IDs. The deletion mark stays.
 * A device that did nothing to it accepts the deletion.
 */
function rescuedNotebooks(base: NotesLibrary, side: NotesLibrary, other: NotesLibrary): Notebook[] {
  const marks = new Set(other.notebooks.filter(note => note.purgedAt !== undefined).map(note => note.id));
  if (!marks.size) return [];
  const agreed = new Map(base.notebooks.map(note => [note.id, note]));
  return side.notebooks.flatMap(note => {
    const was = agreed.get(note.id);
    if (!marks.has(note.id) || note.purgedAt !== undefined || note.deletedAt || !was || was.purgedAt !== undefined) return [];
    return !!was.deletedAt || note.updatedAt > was.updatedAt ? [copyNotebook(note, {})] : [];
  });
}

/** What ended for good stays ended in an older version too, and its files are not requested. */
export function withoutEndedContent<T extends NotesLibrary>(version: T, current: NotesLibrary): T {
  const notes = new Map(current.notebooks.map(note => [note.id, note]));
  return { ...version, notebooks: version.notebooks.map(note => {
    const now = notes.get(note.id);
    if (now?.purgedAt !== undefined) return now;
    const ended = new Map((now?.pageTrash ?? []).filter(entry => entry.purgedAt !== undefined).map(entry => [`${entry.page.id}:${entry.deletedAt}`, entry]));
    return ended.size && note.pageTrash ? { ...note, pageTrash: note.pageTrash.map(entry => ended.get(`${entry.page.id}:${entry.deletedAt}`) ?? entry) } : note;
  }) };
}

/**
 * What the library shows while a cloud copy is still arriving: this device's saved folders and
 * notebooks over the incoming ones, with each course's folders joined into one (two devices may
 * each have made its folder before they synced).
 */
export function withCloudPreview(durable: NotesLibrary | null, preview: NotesLibrary | null): NotesLibrary | null {
  if (!preview) return durable;
  const folders = new Map(preview.folders.map(folder => [folder.id, folder]));
  const notebooks = new Map(preview.notebooks.map(note => [note.id, note]));
  for (const folder of durable?.folders ?? []) {
    const incoming = folders.get(folder.id)?.appointments;
    folders.set(folder.id, incoming
      ? { ...folder, appointments: mergeTimestamped(incoming, folder.appointments) }
      : folder);
  }
  for (const note of durable?.notebooks ?? []) notebooks.set(note.id, note);
  const folderDeletions = mergeFolderDeletions(durable?.folderDeletions, preview.folderDeletions);
  return coalesceCourseFolders(withoutDeletedFolders({
    ...preview,
    ...(folderDeletions.length ? { folderDeletions } : {}),
    ...(durable?.highlightCollections || preview.highlightCollections ? { highlightCollections: mergeHighlightCollections(durable?.highlightCollections, preview.highlightCollections) } : {}),
    folders: [...folders.values()],
    notebooks: [...notebooks.values()],
    ...(durable?.stickers !== undefined || preview.stickers !== undefined ? { stickers: mergeStickerLibraries(preview.stickers, durable?.stickers) } : {}),
  }));
}

/** Merge without an agreed copy (a device joining the account): nothing is removed or copied. */
export function mergeCloudLibraries(local: NotesLibrary, remote: NotesLibrary): NotesLibrary {
  return mergeLibraries(null, local, remote);
}

const folderKey = (folder: NoteFolder) => folder.courseId ? null : `${folder.parentId ?? ''}|${folder.dividerId ?? ''}|${folder.title.trim().toLocaleLowerCase()}`;

/**
 * Earlier merges kept both sides of a conflict as separate items. Those copies fold back into
 * one: folders with the same name in the same place, dividers with the same name and creation
 * time, and notebooks that share their creation time and a page (a user's own Duplicate gets
 * new ones). Folded notebooks merge page by page, so no writing is lost.
 */
export function foldDuplicates(library: NotesLibrary): NotesLibrary {
  library = withoutDeletedFolders(library);
  let changed = false;
  const dividerAlias = new Map<string, string>(), dividers: NonNullable<NotesLibrary['dividers']> = [];
  for (const divider of library.dividers ?? []) {
    const kept = dividers.find(other => other.createdAt === divider.createdAt && other.title.trim() === divider.title.trim());
    if (kept) { dividerAlias.set(divider.id, kept.id); changed = true; } else dividers.push(divider);
  }
  const folderAlias = new Map<string, string>();
  const resolveDivider = <T extends string | null | undefined>(id: T) => id ? dividerAlias.get(id) ?? id : id;
  const resolveFolder = (id: string | null) => { let current = id; for (let step = 0; current && folderAlias.has(current) && step < 32; step++) current = folderAlias.get(current)!; return current; };
  let folders = library.folders;
  // Folding parents can make their children match, so repeat until nothing folds.
  for (let round = 0; round < 8; round++) {
    const keys = new Map<string, number>(), next: NoteFolder[] = [];
    let folded = false;
    for (const folder of folders) {
      const parentId = resolveFolder(folder.parentId), dividerId = resolveDivider(folder.dividerId);
      const item = parentId === folder.parentId && dividerId === folder.dividerId ? folder : { ...folder, parentId, dividerId };
      const key = folderKey(item), kept = key ? keys.get(key) : undefined;
      if (kept !== undefined) {
        const retained = next[kept];
        folderAlias.set(folder.id, retained.id);
        if (retained.appointments || item.appointments) {
          next[kept] = { ...retained, appointments: mergeTimestamped(retained.appointments, item.appointments) };
        }
        folded = true;
        continue;
      }
      if (key) keys.set(key, next.length);
      next.push(item);
    }
    const moved = next.some((folder, index) => folder !== folders[index]) || next.length !== folders.length;
    if (!moved) break;
    changed = true; folders = next;
    if (!folded) break;
  }
  const notebooks: Notebook[] = [];
  for (const original of library.notebooks) {
    const folderId = resolveFolder(original.folderId), dividerId = resolveDivider(original.dividerId);
    const note = folderId === original.folderId && dividerId === original.dividerId ? original : { ...original, folderId, dividerId };
    if (note !== original) changed = true;
    const pageIds = new Set(note.pages.map(page => page.id));
    const index = notebooks.findIndex(other => other.createdAt === note.createdAt && other.pages.some(page => pageIds.has(page.id)));
    if (index < 0) { notebooks.push(note); continue; }
    const kept = notebooks[index];
    // The live copy, then the newer one, leads; the other merges into it under the first ID.
    const keptLeads = !!kept.deletedAt !== !!note.deletedAt ? !kept.deletedAt : kept.updatedAt >= note.updatedAt;
    notebooks[index] = { ...mergeNotebook(undefined, keptLeads ? kept : note, keptLeads ? note : kept), id: kept.id };
    changed = true;
  }
  return changed ? { ...library, ...(library.dividers ? { dividers } : {}), folders, notebooks } : library;
}
