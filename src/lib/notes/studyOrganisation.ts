import { newId, type CourseHighlightCollection, type DocumentStudyCoverage, type HighlightGroup, type HighlightCollectionItem, type Notebook, type NoteFolder, type NotesLibrary } from './types';
import { highlightEntries } from './highlights';
import { toEnglishDigits } from '../dates';

export function notebookCourseId(note: Pick<Notebook, 'folderId'>, folders: readonly NoteFolder[]): string | null {
  let id = note.folderId;
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const folder = folders.find(item => item.id === id);
    if (!folder) return null;
    if (folder.courseId) return folder.courseId;
    id = folder.parentId;
  }
  return null;
}

export const courseCollectionId = (courseId: string) => `course-highlights:${courseId}`;
export function courseCollection(library: NotesLibrary, courseId: string | null) {
  return courseId ? library.highlightCollections?.find(item => item.courseId === courseId && !item.deletedAt) : undefined;
}
export function createCourseCollection(library: NotesLibrary, courseId: string, title: string, now = Date.now()): NotesLibrary {
  if (courseCollection(library, courseId)) return library;
  const id = courseCollectionId(courseId), prior = library.highlightCollections?.find(item => item.id === id);
  const categories = new Map<string, HighlightGroup>();
  for (const entry of highlightEntries(library.notebooks.filter(note => notebookCourseId(note, library.folders) === courseId))) {
    if (entry.highlight.collectionId !== undefined || categories.has(entry.highlight.category)) continue;
    const category = entry.highlight.category;
    categories.set(category, { id: `${id}:legacy:${encodeURIComponent(category)}`, title: category, color: entry.highlight.color, updatedAt: now, deletedAt: null });
  }
  const groups = mergeTimestamped(prior?.groups, [...categories.values()]);
  const items = [...(prior?.items ?? [])];
  for (const entry of highlightEntries(library.notebooks.filter(note => notebookCourseId(note, library.folders) === courseId))) {
    const group = categories.get(entry.highlight.category); if (!group) continue;
    const id = JSON.stringify([entry.notebook.id, entry.page.id, entry.highlight.id]);
    if (!items.some(item => item.id === id)) items.push({ id, notebookId: entry.notebook.id, pageId: entry.page.id, highlightId: entry.highlight.id, groupId: group.id, updatedAt: now, deletedAt: null });
  }
  const item: CourseHighlightCollection = { id, courseId, title: title.trim().slice(0, 100), groups, items, activeGroupId: groups.find(group => !group.deletedAt)?.id ?? null, updatedAt: now, deletedAt: null };
  return { ...library, highlightCollections: [...(library.highlightCollections ?? []).filter(item => item.id !== id), item] };
}
export function saveHighlightGroup(library: NotesLibrary, collectionId: string, title: string, color: string, groupId?: string, now = Date.now()): NotesLibrary {
  if (!title.trim()) return library;
  const group: HighlightGroup = { id: groupId ?? newId(), title: title.trim().slice(0, 80), color, updatedAt: now, deletedAt: null };
  return { ...library, highlightCollections: library.highlightCollections?.map(item => item.id === collectionId && !item.deletedAt ? {
    ...item, groups: [...item.groups.filter(g => g.id !== group.id), group], activeGroupId: group.id, updatedAt: now,
  } : item) };
}
export function activateHighlightGroup(library: NotesLibrary, collectionId: string, groupId: string, now = Date.now()): NotesLibrary {
  return { ...library, highlightCollections: library.highlightCollections?.map(item => item.id === collectionId && item.groups.some(g => g.id === groupId && !g.deletedAt) ? { ...item, activeGroupId: groupId, updatedAt: now } : item) };
}
export function linkReviewHighlight(library: NotesLibrary, collectionId: string, groupId: string, notebookId: string, pageId: string, highlightId: string, now = Date.now()): NotesLibrary {
  const id = JSON.stringify([notebookId, pageId, highlightId]);
  const link: HighlightCollectionItem = { id, notebookId, pageId, highlightId, groupId, updatedAt: now, deletedAt: null };
  return { ...library, highlightCollections: library.highlightCollections?.map(collection => collection.id === collectionId && !collection.deletedAt && collection.groups.some(group => group.id === groupId && !group.deletedAt) ? {
    ...collection, items: [...(collection.items ?? []).filter(item => item.id !== id), link], updatedAt: now,
  } : collection) };
}
export function collectionEntries(library: NotesLibrary, collection: CourseHighlightCollection, groupId?: string) {
  const groups = new Map(collection.groups.filter(group => !group.deletedAt).map(group => [group.id, group]));
  const links = new Map((collection.items ?? []).filter(item => !item.deletedAt && (!groupId || item.groupId === groupId)).map(item => [item.id, item]));
  return highlightEntries(library.notebooks).flatMap(entry => {
    const link = links.get(JSON.stringify([entry.notebook.id, entry.page.id, entry.highlight.id]));
    if (!link) return [];
    const group = groups.get(link.groupId);
    return [{ ...entry, highlight: { ...entry.highlight, ...(group ? { category: group.title, color: group.color } : {}), collectionId: collection.id, groupId: link.groupId } }];
  }).sort((a, b) => a.highlight.collectionOrder - b.highlight.collectionOrder);
}

/** Stable page IDs survive insertions/reordering; explicit selection excludes new pages. */
export function coveredPageIds(note: Pick<Notebook, 'pages'>, coverage: DocumentStudyCoverage): string[] {
  if (coverage.deletedAt) return [];
  const included = new Set(coverage.pageIds), excluded = new Set(coverage.excludedPageIds);
  return note.pages.filter(page => !excluded.has(page.id) && (coverage.mode === 'all' || included.has(page.id))).map(page => page.id);
}
export function parsePageSelection(raw: string, note: Pick<Notebook, 'pages'>): string[] | null {
  const value = toEnglishDigits(raw).trim();
  if (!value) return [];
  const selected = new Set<number>();
  for (const part of value.split(/[,،]/)) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) return null;
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > note.pages.length) return null;
    for (let n = start; n <= end; n++) selected.add(n - 1);
  }
  return [...selected].sort((a, b) => a - b).map(i => note.pages[i].id);
}
export function pageSelectionLabel(ids: readonly string[], note: Pick<Notebook, 'pages'>): string {
  const wanted = new Set(ids), indices = note.pages.flatMap((page, i) => wanted.has(page.id) ? [i + 1] : []);
  const ranges: string[] = [];
  for (let i = 0; i < indices.length; i++) {
    const start = indices[i]; let end = start;
    while (indices[i + 1] === end + 1) end = indices[++i];
    ranges.push(start === end ? String(start) : `${start}–${end}`);
  }
  return ranges.join(', ');
}

export function mergeTimestamped<T extends { id: string; updatedAt: number; deletedAt?: number | null }>(a: readonly T[] | undefined, b: readonly T[] | undefined): T[] {
  const result = new Map<string, T>();
  for (const item of [...(a ?? []), ...(b ?? [])]) {
    const prior = result.get(item.id);
    if (!prior || item.updatedAt > prior.updatedAt || (item.updatedAt === prior.updatedAt && !!item.deletedAt && !prior.deletedAt)) result.set(item.id, item);
  }
  return [...result.values()];
}
export function mergeHighlightCollections(a: CourseHighlightCollection[] | undefined, b: CourseHighlightCollection[] | undefined): CourseHighlightCollection[] {
  const result = new Map<string, CourseHighlightCollection>();
  for (const item of [...(a ?? []), ...(b ?? [])]) {
    const prior = result.get(item.id);
    if (!prior) result.set(item.id, item);
    else {
      const winner = mergeTimestamped([prior], [item])[0];
      result.set(item.id, { ...winner, groups: mergeTimestamped(prior.groups, item.groups), items: mergeTimestamped(prior.items, item.items) });
    }
  }
  return [...result.values()];
}

/** A pre-feature client can omit metadata; force a merge instead of a raw download. */
export function remoteLosesStudyData(local: NotesLibrary, remote: NotesLibrary): boolean {
  const remoteCollections = new Map((remote.highlightCollections ?? []).map(item => [item.id, item]));
  for (const collection of local.highlightCollections ?? []) {
    const other = remoteCollections.get(collection.id);
    if (!other || collection.updatedAt > other.updatedAt) return true;
    const remoteLinks = new Map((other.items ?? []).map(item => [item.id, item]));
    if (collection.items?.some(item => !remoteLinks.has(item.id) || item.updatedAt > remoteLinks.get(item.id)!.updatedAt)) return true;
    const groups = new Map(other.groups.map(item => [item.id, item]));
    if (collection.groups.some(group => !groups.has(group.id) || group.updatedAt > groups.get(group.id)!.updatedAt)) return true;
  }
  const notes = new Map(remote.notebooks.map(note => [note.id, note]));
  for (const note of local.notebooks) {
    const other = notes.get(note.id);
    if (!other) continue;
    const coverage = new Map((other.studyCoverage ?? []).map(item => [item.id, item]));
    if (note.studyCoverage?.some(item => !coverage.has(item.id) || item.updatedAt > coverage.get(item.id)!.updatedAt)) return true;
    const pages = new Map(other.pages.map(page => [page.id, page]));
    for (const page of note.pages) {
      const otherPage = pages.get(page.id); if (!otherPage) continue;
      const elements = new Map(otherPage.elements.map(item => [item.id, item]));
      for (const item of page.elements) {
        const candidate = elements.get(item.id); if (!candidate) continue;
        if (item.stickyNoteId !== undefined && candidate.stickyNoteId === undefined) return true;
        if (item.kind === 'image' && item.stickyNote !== undefined && candidate.kind === 'image' && candidate.stickyNote === undefined) return true;
      }
    }
  }
  return false;
}
