import { remapStickyOwners } from './stickyNotes';
import type { NoteFolder, NotePage, Notebook, NotesLibrary } from './types';
import { newId } from './types';
import { copyHighlights } from './highlights';

export type LibraryItemRef = { kind: 'notebook' | 'folder'; id: string };
export interface LibraryDestination { folderId: string | null; dividerId: string }

/** Index one immutable snapshot instead of filtering all notebooks per card. */
export function indexNotesLibrary(library: Pick<NotesLibrary, 'folders' | 'notebooks'>) {
  const folders = new Map(library.folders.map(folder => [folder.id,folder]));
  const sections = new Map<string,string>(), children = new Map<string | null,NoteFolder[]>();
  const notebooks = new Map<string | null,Notebook[]>();
  for (const folder of library.folders) {
    const siblings = children.get(folder.parentId) ?? []; siblings.push(folder); children.set(folder.parentId,siblings);
    let root = folder; const seen = new Set<string>();
    while (root.parentId && !seen.has(root.id)) { seen.add(root.id); const parent = folders.get(root.parentId); if (!parent) break; root = parent; }
    sections.set(folder.id,root.dividerId ?? (root.courseId ? 'courses' : 'personal'));
  }
  for (const note of library.notebooks) { const siblings = notebooks.get(note.folderId) ?? []; siblings.push(note); notebooks.set(note.folderId,siblings); }
  return { folders, sections, children, notebooks };
}

/** Descendants inherit the section of their root; a moved course keeps its link. */
export function folderSection(folder: NoteFolder, folders: readonly NoteFolder[]): string {
  let root = folder;
  const seen = new Set<string>();
  while (root.parentId && !seen.has(root.id)) {
    seen.add(root.id);
    const parent = folders.find(item => item.id === root.parentId);
    if (!parent) break;
    root = parent;
  }
  return root.dividerId ?? (root.courseId ? 'courses' : 'personal');
}

export function notebookSection(note: Notebook, folders: readonly NoteFolder[]): string {
  const folder = folders.find(item => item.id === note.folderId);
  return folder ? folderSection(folder, folders) : note.dividerId ?? 'personal';
}

export function canMoveLibraryItem(library: NotesLibrary, item: LibraryItemRef, destination: LibraryDestination): boolean {
  if (!['courses', 'personal', ...(library.dividers ?? []).map(section => section.id)].includes(destination.dividerId)) return false;
  if (destination.folderId && !library.folders.some(folder => folder.id === destination.folderId)) return false;
  if (item.kind === 'notebook') return library.notebooks.some(note => note.id === item.id && !note.deletedAt);
  if (!library.folders.some(folder => folder.id === item.id)) return false;
  let parent = destination.folderId;
  const seen = new Set<string>();
  while (parent) {
    if (parent === item.id || seen.has(parent)) return false;
    seen.add(parent);
    parent = library.folders.find(folder => folder.id === parent)?.parentId ?? null;
  }
  return true;
}

/** A single immutable update moves a folder's whole subtree without copying assets. */
export function moveLibraryItem(library: NotesLibrary, item: LibraryItemRef, destination: LibraryDestination): NotesLibrary {
  if (!canMoveLibraryItem(library, item, destination)) return library;
  const dividerId = destination.folderId ? undefined : destination.dividerId;
  return item.kind === 'notebook'
    ? { ...library, notebooks: library.notebooks.map(note => note.id === item.id ? { ...note, folderId: destination.folderId, dividerId, updatedAt: Date.now() } : note) }
    : { ...library, folders: library.folders.map(folder => folder.id === item.id ? { ...folder, parentId: destination.folderId, dividerId } : folder) };
}

/** While another device's copy is arriving, only what is saved here can be selected and changed. */
export function savedLibraryItems(items: readonly LibraryItemRef[], saved: Pick<NotesLibrary, 'folders' | 'notebooks'> | null | undefined): LibraryItemRef[] {
  if (!saved) return [];
  const folders = new Set(saved.folders.map(folder => folder.id)), notebooks = new Set(saved.notebooks.map(note => note.id));
  return items.filter(item => item.kind === 'folder' ? folders.has(item.id) : notebooks.has(item.id));
}

export const moveLibraryItems = (library: NotesLibrary, items: readonly LibraryItemRef[], destination: LibraryDestination): NotesLibrary =>
  items.reduce((current, item) => moveLibraryItem(current, item, destination), library);

/** Removing a folder releases its contents to the level above; nothing inside it is lost. */
export function removeLibraryFolder(library: NotesLibrary, id: string, now = Date.now()): NotesLibrary {
  const folder = library.folders.find(item => item.id === id);
  if (!folder || folder.courseId) return library;
  const dividerId = folder.parentId ? undefined : folderSection(folder, library.folders);
  return { ...library,
    folderDeletions: [...(library.folderDeletions ?? []).filter(item => item.id !== id), {
      id, deletedAt: now, parentId: folder.parentId, ...(dividerId ? { dividerId } : {}),
    }],
    folders: library.folders.filter(item => item.id !== id).map(item => item.parentId === id ? { ...item, parentId: folder.parentId, dividerId } : item),
    notebooks: library.notebooks.map(note => note.folderId === id ? { ...note, folderId: folder.parentId, dividerId } : note) };
}

/** Notebooks go to the trash. Course folders stay: the app recreates them while the course exists. */
export function trashLibraryItems(library: NotesLibrary, items: readonly LibraryItemRef[], now = Date.now()): NotesLibrary {
  const notes = new Set(items.filter(item => item.kind === 'notebook').map(item => item.id));
  const trashed = notes.size ? { ...library, notebooks: library.notebooks.map(note => notes.has(note.id) && !note.deletedAt ? { ...note, deletedAt: now } : note) } : library;
  return items.reduce((current, item) => {
    return item.kind === 'folder' ? removeLibraryFolder(current, item.id, now) : current;
  }, trashed);
}

export const restoreNotebooks = (library: NotesLibrary, ids: readonly string[]): NotesLibrary => {
  const wanted = new Set(ids);
  return { ...library, notebooks: library.notebooks.map(note => wanted.has(note.id) && !note.purgedAt ? { ...note, deletedAt: null } : note) };
};

/** Every page, element and highlight of a duplicate has a fresh ID, in its page trash too. Assets stay shared. */
export function copyNotebook(original: Notebook, changes: Partial<Notebook>, order = { next: Date.now() }, now = Date.now()): Notebook {
  const pageIds = new Map([...original.pages, ...(original.pageTrash ?? []).map(entry => entry.page)].map(page => [page.id, newId()]));
  const copyPage = (page: NotePage): NotePage => {
    const groups = new Map<string, string>();
    const group = (id: string) => { if (!groups.has(id)) groups.set(id, newId()); return groups.get(id)!; };
    return { ...page, id: pageIds.get(page.id)!, elements: remapStickyOwners(page.elements, page.elements.map(element => ({ ...element, id: newId(),
      ...(element.groupId ? { groupId: group(element.groupId) } : {}),
      ...(element.kind === 'text' && element.sourceInk ? { sourceInk: element.sourceInk.map(stroke => ({ ...stroke, id: newId() })) } : {}) }))),
    highlights: copyHighlights(page.highlights)?.map(item => ({ ...item, collectionOrder: order.next++ })) };
  };
  const { pageTrash, ...rest } = original;
  const trash = pageTrash?.filter(entry => entry.purgedAt === undefined).map(entry => ({ ...entry, page: copyPage(entry.page) }));
  return { ...rest, ...(original.studyCoverage ? { studyCoverage: original.studyCoverage.map(item => ({ ...item, pageIds: item.pageIds.flatMap(id => pageIds.has(id) ? [pageIds.get(id)!] : []), excludedPageIds: item.excludedPageIds.flatMap(id => pageIds.has(id) ? [pageIds.get(id)!] : []) })) } : {}), id: newId(), createdAt: now, updatedAt: now, ...changes, pages: original.pages.map(copyPage), ...(trash?.length ? { pageTrash: trash } : {}) };
}

/** A copied folder is an ordinary folder with its own IDs; only the original stays linked to a course. */
export function duplicateLibraryItems(library: NotesLibrary, items: readonly LibraryItemRef[], suffix: string, now = Date.now()): NotesLibrary {
  const folders: NoteFolder[] = [], notebooks: Notebook[] = [], order = { next: now }, seen = new Set<string>();
  const copyFolder = (source: NoteFolder, parentId: string | null, title: string) => {
    if (seen.has(source.id)) return;
    seen.add(source.id);
    const { promptAtClass: _promptAtClass, ...rest } = source;
    const copy: NoteFolder = { ...rest, id: newId(), parentId, title, courseId: null, dividerId: parentId ? undefined : folderSection(source, library.folders) };
    folders.push(copy);
    for (const note of library.notebooks) if (note.folderId === source.id && !note.deletedAt) notebooks.push(copyNotebook(note, { folderId: copy.id, dividerId: undefined }, order, now));
    for (const child of library.folders) if (child.parentId === source.id) copyFolder(child, copy.id, child.title);
  };
  for (const item of items) {
    if (item.kind === 'folder') {
      const source = library.folders.find(folder => folder.id === item.id);
      if (source) copyFolder(source, source.parentId, `${source.title} · ${suffix}`);
    } else {
      const note = library.notebooks.find(entry => entry.id === item.id && !entry.deletedAt);
      if (note) notebooks.push(copyNotebook(note, { title: `${note.title} · ${suffix}` }, order, now));
    }
  }
  return { ...library, folders: [...library.folders, ...folders], notebooks: [...library.notebooks, ...notebooks] };
}

/** The notebooks an export contains, with the folder path each one keeps inside the archive. */
export function libraryExportEntries(library: NotesLibrary, items: readonly LibraryItemRef[]): { notebook: Notebook; path: string[] }[] {
  const entries: { notebook: Notebook; path: string[] }[] = [], seen = new Set<string>();
  const addFolder = (folder: NoteFolder, path: string[]) => {
    if (seen.has(folder.id)) return;
    seen.add(folder.id);
    const inside = [...path, folder.title];
    for (const note of library.notebooks) if (note.folderId === folder.id && !note.deletedAt) entries.push({ notebook: note, path: inside });
    for (const child of library.folders) if (child.parentId === folder.id) addFolder(child, inside);
  };
  for (const item of items) {
    if (item.kind === 'folder') { const folder = library.folders.find(entry => entry.id === item.id); if (folder) addFolder(folder, []); }
    else { const note = library.notebooks.find(entry => entry.id === item.id && !entry.deletedAt); if (note) entries.push({ notebook: note, path: [] }); }
  }
  return entries;
}

/** The server ends the trash period with its own clock; a device never decides permanent deletion. */
export const TRASH_DAYS = 30;

/** The folders an export creates even with nothing inside, each as its path in the archive. */
export function libraryExportFolders(library: NotesLibrary, items: readonly LibraryItemRef[]): string[][] {
  const paths: string[][] = [], seen = new Set<string>();
  const addFolder = (folder: NoteFolder, path: string[]) => {
    if (seen.has(folder.id)) return;
    seen.add(folder.id);
    const inside = [...path, folder.title];
    paths.push(inside);
    for (const child of library.folders) if (child.parentId === folder.id) addFolder(child, inside);
  };
  for (const item of items) if (item.kind === 'folder') { const folder = library.folders.find(entry => entry.id === item.id); if (folder) addFolder(folder, []); }
  return paths;
}
