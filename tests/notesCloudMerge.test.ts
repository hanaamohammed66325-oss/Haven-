import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coalesceCourseFolders, foldDuplicates, mergeCloudLibraries, mergeLibraries, withCloudPreview, withoutEndedContent } from '../src/lib/notes/mergeCloudLibraries';
import type { NotesLibrary } from '../src/lib/notes/types';
import { upcomingFolderAppointments } from '../src/lib/notes/schedule';
import { removeLibraryFolder, trashLibraryItems } from '../src/lib/notes/libraryActions';
import { validateNotesLibrary } from '../src/lib/notes/storage';

test('personal folder deletion survives stale renames, missing merge bases and incoming previews', () => {
  const parent = { id: 'parent', parentId: null, title: 'Parent', color: '#550000', courseId: null, dividerId: 'custom' };
  const removed = { ...parent, id: 'removed', parentId: parent.id, title: 'Remove me', dividerId: undefined };
  const before: NotesLibrary = { schema: 1, revision: 1, folders: [parent, removed], notebooks: [] };
  const deleted = removeLibraryFolder(before, removed.id, 2);
  const stale: NotesLibrary = {
    ...before, folders: [parent, { ...removed, title: 'Renamed offline' }, { ...removed, id: 'subfolder', parentId: removed.id, title: 'Added offline' }],
    notebooks: [courseNote('offline-note', removed.id)],
  };
  validateNotesLibrary(deleted);
  assert.deepEqual(deleted.folderDeletions, [{ id: 'removed', parentId: 'parent', deletedAt: 2 }]);
  assert.equal(removeLibraryFolder(deleted, removed.id, 3), deleted);
  assert.equal(foldDuplicates(deleted), deleted, 'reloading a clean library must not schedule a save');
  for (const result of [
    mergeLibraries(before, deleted, stale),
    mergeCloudLibraries(stale, deleted),
    mergeCloudLibraries(deleted, stale),
    withCloudPreview(deleted, stale),
    withCloudPreview(stale, deleted),
  ]) {
    assert.deepEqual(result?.folders.map(folder => [folder.id, folder.parentId]), [['parent', null], ['subfolder', 'parent']]);
    assert.equal(result?.notebooks[0].folderId, parent.id);
    assert.deepEqual(result?.folderDeletions, deleted.folderDeletions);
  }
  const legacy = { ...before, folders: [parent] };
  assert.ok(mergeLibraries(before, legacy, before).folders.some(folder => folder.id === removed.id));
});

test('bulk deletion releases an offline notebook through multiple deleted ancestors to the original section', () => {
  const root = { id: 'root', parentId: null, title: 'Root', color: '#550000', courseId: null, dividerId: 'custom' };
  const child = { ...root, id: 'child', parentId: root.id, title: 'Child', dividerId: undefined };
  const initial: NotesLibrary = { schema: 1, revision: 1, folders: [root, child, courseFolder('kept')], notebooks: [] };
  const removed = trashLibraryItems(initial, [child, root, initial.folders[2]].map(folder => ({ id: folder.id, kind: 'folder' as const })), 5);
  const stale = { ...initial, notebooks: [courseNote('offline-note', child.id)] };
  const result = mergeCloudLibraries(removed, stale);
  assert.deepEqual(result.folders.map(folder => folder.id), ['kept']);
  assert.equal(result.notebooks[0].folderId, null);
  assert.equal(result.notebooks[0].dividerId, 'custom');
  assert.deepEqual(result.folderDeletions?.map(mark => [mark.id, mark.deletedAt]), [['child', 5], ['root', 5]]);
});

test('a cover survives pre-cover devices and an explicit removal survives a stale copy', () => {
  const old: NotesLibrary = { schema: 1, revision: 1, folders: [courseFolder('folder-a')], notebooks: [courseNote('cover-note', 'folder-a')] };
  const coverImage = { src: 'data:image/jpeg;base64,YQ==', updatedAt: 12 };
  const local = structuredClone(old);
  local.folders[0].coverImage = coverImage;
  local.notebooks[0].coverImage = coverImage;
  for (const [a, b] of [[old, local], [local, old]]) {
    const merged = mergeCloudLibraries(a, b);
    assert.deepEqual(merged.folders[0].coverImage, coverImage);
    assert.deepEqual(merged.notebooks[0].coverImage, coverImage);
  }
  const removed = structuredClone(local), clear = { src: null, updatedAt: 13 };
  removed.folders[0].coverImage = clear;
  removed.notebooks[0].coverImage = clear;
  const merged = mergeCloudLibraries(local, removed);
  assert.deepEqual(merged.folders[0].coverImage, clear);
  assert.deepEqual(merged.notebooks[0].coverImage, clear);
});

test('an older preview-only device preserves the matching cover attachment but newer cover changes win', () => {
  const preview = { src: 'data:image/jpeg;base64,YQ==', updatedAt: 10 };
  const detailed = { ...preview, assetId: 'ba812627-cc76-45a1-82c5-db53c491328d' };
  const document = (coverImage: typeof preview | typeof detailed | { src: null; updatedAt: number }): NotesLibrary => ({
    schema: 1, revision: 1, folders: [], notebooks: [{ ...courseNote('note-a', 'folder-a'), coverImage }],
  });
  const legacy = document(preview), current = document(detailed);
  assert.deepEqual(mergeCloudLibraries(legacy, current).notebooks[0].coverImage, detailed);
  assert.deepEqual(mergeCloudLibraries(current, legacy).notebooks[0].coverImage, detailed);
  const removed = { src: null, updatedAt: 11 };
  assert.deepEqual(mergeCloudLibraries(current, document(removed)).notebooks[0].coverImage, removed);
  const replaced = { src: 'data:image/jpeg;base64,Yg==', updatedAt: 12 };
  assert.deepEqual(mergeCloudLibraries(current, document(replaced)).notebooks[0].coverImage, replaced);
});

test('folder dates merge across devices, keep removals and fold along with their folder', () => {
  const folder = { id: 'personal', parentId: null, courseId: null, title: 'Notes', color: '#51008f' };
  const before: NotesLibrary = { schema: 1, revision: 1, folders: [folder], notebooks: [] };
  const a = { id: 'once', title: 'First appointment', date: '2026-11-22', time: '11:00', updatedAt: 2 };
  const b = { id: 'weekly', title: 'Weekly', day: 0, time: '09:00', updatedAt: 2 };
  const local: NotesLibrary = { ...before, folders: [{ ...folder, appointments: [a] }] };
  const remote: NotesLibrary = { ...before, folders: [{ ...folder, appointments: [b] }] };
  assert.deepEqual(mergeCloudLibraries(before, local).folders[0].appointments, [a]);
  const merged = mergeLibraries(before, local, remote);
  const upcoming = upcomingFolderAppointments(merged.folders[0].appointments ?? [], new Date(2026, 10, 22, 10));
  assert.deepEqual(upcoming.map(entry => [entry.item.id, entry.date.getDate()]), [['once', 22], ['weekly', 29]]);
  const removed = { ...a, updatedAt: 3, deletedAt: 3 };
  const stale = withCloudPreview({ ...before, folders: [{ ...folder, appointments: [removed] }] }, local);
  assert.deepEqual(stale?.folders[0].appointments, [removed]);
  const fold = foldDuplicates({ ...before, folders: [{ ...folder, appointments: [a] }, { ...folder, id: 'other', appointments: [b] }] });
  assert.equal(fold.folders.length, 1);
  assert.deepEqual(fold.folders[0].appointments, [a, b]);
});

test('a conflict without an agreed copy merges into one notebook and one folder, never copies', () => {
  const folderId = 'a7f02a0e-8105-4d7a-94ee-e55cf3749133';
  const noteId = '28f00b45-d7f3-4e84-b167-52612fae329d';
  const folder = { id: folderId, parentId: null, title: 'Course', color: '#fff', courseId: null };
  const notebook = { id: noteId, folderId, title: 'Lecture', color: '#fff', cover: 'linen' as const,
    pages: [], createdAt: 1, updatedAt: 1, deletedAt: null, starred: false };
  const local: NotesLibrary = { schema: 1, revision: 3, folders: [folder], notebooks: [notebook] };
  const remote: NotesLibrary = { schema: 1, revision: 4,
    folders: [{ ...folder, title: 'Renamed course' }], notebooks: [{ ...notebook, title: 'Edited lecture', updatedAt: 2 }] };
  const merged = mergeCloudLibraries(local, remote);
  assert.equal(merged.folders.length, 1);
  assert.equal(merged.notebooks.length, 1);
  assert.equal(merged.notebooks[0].title, 'Edited lecture', 'the newer notebook edit wins');
  assert.equal(merged.notebooks[0].folderId, folderId);
  const retry = mergeCloudLibraries(merged, remote);
  assert.equal(retry.notebooks.length, 1, 'retrying a completed merge must not create copies');
  assert.equal(retry.folders.length, 1);
});

const courseFolder = (id: string, courseId = 'account-course-353') => ({ id, courseId, parentId: null, title: 'Entrepreneurship', color: '#fff' });
const courseNote = (id: string, folderId: string) => ({ id, folderId, title: id, color: '#fff', cover: 'linen' as const,
  pages: [], createdAt: 1, updatedAt: 1, deletedAt: null, starred: false });

test('independent devices merge four course files each into one folder with all eight files', () => {
  const local: NotesLibrary = { schema: 1, revision: 3, folders: [courseFolder('folder-z')],
    notebooks: Array.from({length:4}, (_,i) => ({...courseNote(`local-${i}`, 'folder-z'),title:`Lecture ${i}`})) };
  const remote: NotesLibrary = { schema: 1, revision: 5, folders: [{...courseFolder('folder-a'), color:'#abc'}],
    notebooks: Array.from({length:4}, (_,i) => ({...courseNote(`remote-${i}`, 'folder-a'),title:`Lecture ${i}`})) };
  const before = structuredClone([local,remote]);
  const merged = mergeCloudLibraries(local,remote);
  assert.equal(merged.folders.length,1);
  assert.equal(merged.folders[0].id,'folder-a');
  assert.equal(merged.notebooks.length,8);
  assert.ok(merged.notebooks.every(note=>note.folderId==='folder-a'));
  assert.deepEqual(new Set(merged.notebooks.map(note=>note.id)),new Set([...local.notebooks,...remote.notebooks].map(note=>note.id)));
  assert.deepEqual(mergeCloudLibraries(merged,remote),merged,'a retry does not grow folders or files');
  const reversed=mergeCloudLibraries(remote,local);
  assert.equal(reversed.folders[0].id,merged.folders[0].id,'both devices choose the same canonical ID');
  assert.deepEqual([local,remote],before,'source copies remain untouched');
});

test('already duplicated course folders consolidate without losing files or child-folder placement', () => {
  const library: NotesLibrary={schema:1,revision:8,folders:[courseFolder('folder-z'),courseFolder('folder-a'),
    {id:'child',parentId:'folder-z',title:'Projects',color:'#fff',courseId:null}],
    notebooks:[courseNote('one','folder-z'),courseNote('two','folder-a'),courseNote('three','child')]};
  const normalized=coalesceCourseFolders(library);
  assert.equal(normalized.folders.length,2);
  assert.equal(normalized.folders.find(folder=>folder.id==='child')?.parentId,'folder-a');
  assert.deepEqual(normalized.notebooks.map(note=>note.folderId),['folder-a','folder-a','child']);
  assert.equal(coalesceCourseFolders(normalized),normalized,'an unchanged library needs no extra save');
  assert.equal(normalized.notebooks[0].pages,library.notebooks[0].pages,'page contents are retained');
});

test('a shared course ID wins over folder metadata differences, but titles never join unrelated courses', () => {
  const a:NotesLibrary={schema:1,revision:0,folders:[courseFolder('a')],notebooks:[]};
  const b:NotesLibrary={schema:1,revision:0,folders:[{...courseFolder('b'),title:'Renamed',promptAtClass:true}],notebooks:[]};
  assert.equal(mergeCloudLibraries(a,b).folders.length,1);
  assert.equal(mergeCloudLibraries(a,{...b,folders:[courseFolder('b','another-term-course')]}).folders.length,2);
  assert.equal(mergeCloudLibraries(a,{...b,folders:[courseFolder('a','another-term-course')]}).folders.length,1,'one folder ID stays one folder, never a copy');
  // Hanaa (2026-11-02): no duplicates. Two plain folders with the same name in the same place are one folder.
  assert.equal(mergeCloudLibraries({...a,folders:[{...courseFolder('a'),courseId:null}]},{...b,folders:[{...courseFolder('b'),courseId:null}]}).folders.length,1);
});

test('divergent edits of one notebook become one notebook inside the single course folder', () => {
  const a:NotesLibrary={schema:1,revision:0,folders:[courseFolder('z')],notebooks:[courseNote('shared','z')]};
  const b:NotesLibrary={schema:1,revision:1,folders:[courseFolder('a')],notebooks:[{...courseNote('shared','a'),title:'Other device edit',updatedAt:2}]};
  const merged=mergeCloudLibraries(a,b);
  assert.equal(merged.folders.length,1);assert.equal(merged.notebooks.length,1);
  assert.equal(merged.notebooks[0].folderId,'a');assert.equal(merged.notebooks[0].title,'Other device edit');
  assert.deepEqual(mergeCloudLibraries(merged,b),merged);
});

const page = (id: string, strokes: string[]) => ({ id, width: 794, height: 1123, paper: 'ruled' as const, paperColor: '#fffef9', bookmarked: false,
  elements: strokes.map(stroke => ({ id: stroke, kind: 'ink' as const, tool: 'pen' as const, color: '#243442', width: 2, points: [[0, 0, .5]] })) });
const note = (id: string, title: string, pages = [page(`${id}-p1`, [])], extra = {}) => ({ id, folderId: null as string | null, title, color: '#fff', cover: 'none' as const,
  pages, createdAt: 10, updatedAt: 10, deletedAt: null, starred: false, ...extra });
const lib = (notebooks: ReturnType<typeof note>[], folders: NotesLibrary['folders'] = []) => ({ schema: 1, revision: 1, folders, notebooks } as unknown as NotesLibrary);

test('edits from two devices arrive on both without copies, and a deletion stays deleted', () => {
  const base = lib([note('x', 'X'), note('y', 'Y'), note('z', 'Z')]);
  const remote = lib([note('x', 'X edited on A', undefined, { updatedAt: 20 }), note('y', 'Y'), note('z', 'Z')]);
  const local = lib([note('x', 'X'), note('y', 'Y edited on B', undefined, { updatedAt: 21 })]);
  assert.deepEqual(mergeLibraries(base, local, remote).notebooks.map(item => item.title), ['X edited on A', 'Y edited on B']);
  assert.deepEqual(mergeLibraries(base, remote, local).notebooks.map(item => item.title).sort(), ['X edited on A', 'Y edited on B'], 'both devices reach the same result');
});

test('writing on the same page from two devices keeps every stroke once', () => {
  const base = lib([note('n', 'N', [page('p', ['s1'])])]);
  const local = lib([note('n', 'N', [page('p', ['s1', 'mine'])], { updatedAt: 11 })]);
  const remote = lib([note('n', 'N', [page('p', ['s1', 'theirs'])], { updatedAt: 12 })]);
  const merged = mergeLibraries(base, local, remote);
  assert.equal(merged.notebooks.length, 1);
  assert.deepEqual(merged.notebooks[0].pages[0].elements.map(item => item.id), ['s1', 'mine', 'theirs']);
  const erased = mergeLibraries(base, lib([note('n', 'N', [page('p', [])], { updatedAt: 11 })]), remote);
  assert.deepEqual(erased.notebooks[0].pages[0].elements.map(item => item.id), ['theirs'], 'a stroke erased on one device is erased on both');
});

test('copies left by the old merge fold back into one, but a Duplicate the user made stays', () => {
  const original = { ...note('a', 'Lecture', [page('p1', ['s1'])]), folderId: 'f2' };
  const copy = { ...note('b', 'Lecture', [page('p1', ['s1', 's2'])]), folderId: 'f1', updatedAt: 30 };
  const userDuplicate = { ...note('c', 'Lecture · copy', [page('q1', ['s1'])]), createdAt: 99 };
  const folders = [{ id: 'f1', parentId: null, title: 'Math', color: '#fff', courseId: null }, { id: 'f2', parentId: null, title: 'Math ', color: '#abc', courseId: null }];
  const folded = foldDuplicates(lib([original, copy, userDuplicate], folders));
  assert.deepEqual(folded.folders.map(item => item.id), ['f1']);
  assert.deepEqual(folded.notebooks.map(item => item.id), ['a', 'c']);
  assert.deepEqual(folded.notebooks[0].pages[0].elements.map(item => item.id), ['s1', 's2'], 'no writing is lost when copies fold');
  assert.equal(folded.notebooks[0].folderId, 'f1');
  assert.equal(foldDuplicates(folded), folded, 'an already clean library is returned unchanged');
});

test('while a cloud copy arrives, a course made into a folder on two devices shows as one folder', () => {
  const durable: NotesLibrary={schema:1,revision:4,folders:[courseFolder('folder-local')],notebooks:[courseNote('mine','folder-local')]};
  const incoming: NotesLibrary={schema:1,revision:6,folders:[courseFolder('folder-cloud')],notebooks:[courseNote('theirs','folder-cloud')]};
  const shown=withCloudPreview(durable,incoming)!;
  assert.equal(shown.folders.length,1);
  assert.deepEqual(new Set(shown.notebooks.map(note=>note.folderId)),new Set([shown.folders[0].id]));
  assert.equal(withCloudPreview(durable,null),durable,'without an incoming copy the saved library shows as it is');
});

test('highlights survive a device whose app predates them, and leave only by their deletion mark', () => {
  const highlight = (id: string, extra = {}) => ({ id, category: 'Review', color: '#477680', title: id, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], order: 0, collectionOrder: 0, updatedAt: 5, ...extra });
  const page = (highlights?: unknown[]) => ({ id: 'p1', width: 794, height: 1123, paper: 'plain', paperColor: '#fff', bookmarked: false, elements: [], ...(highlights ? { highlights } : {}) });
  const library = (highlights?: unknown[]) => ({ schema: 1, revision: 1, folders: [], notebooks: [{ id: 'n1', folderId: null, title: 'ECE 201', color: '#fff', cover: 'linen', pages: [page(highlights)], createdAt: 1, updatedAt: 2, deletedAt: null, starred: false }] }) as unknown as NotesLibrary;
  const withTwo = library([highlight('a'), highlight('b')]);
  // The agreed copy and this device have both highlights; the other device's older app saved the page without the field.
  const merged = mergeLibraries(withTwo, withTwo, library());
  assert.deepEqual(merged.notebooks[0].pages[0].highlights?.map(item => item.id), ['a', 'b']);
  assert.deepEqual(mergeLibraries(withTwo, library(), withTwo).notebooks[0].pages[0].highlights?.map(item => item.id), ['a', 'b']);
  // An item missing from one side is not a deletion either; a deletion mark is.
  const deleted = library([highlight('a', { deletedAt: 9, updatedAt: 9 }), highlight('b')]);
  const result = mergeLibraries(withTwo, deleted, library([highlight('b')])).notebooks[0].pages[0].highlights!;
  assert.equal(result.find(item => item.id === 'a')?.deletedAt, 9);
  assert.ok(result.some(item => item.id === 'b'));
});

const endedPage = (id: string) => ({ id, width: 794, height: 1123, paper: 'plain' as const, paperColor: '#fffef9', elements: [], bookmarked: false });
const endedNote = (id: string, extra: Partial<NotesLibrary['notebooks'][number]> = {}) => ({ id, folderId: null, title: id, color: '#000', cover: 'none' as const, pages: [endedPage(`${id}-p`)], createdAt: 1, updatedAt: 1, deletedAt: null, starred: false, ...extra });
const endedLibrary = (...notebooks: NotesLibrary['notebooks']): NotesLibrary => ({ schema: 1, revision: 1, folders: [], notebooks });

test('three devices reach the same deletion mark in any merge order, and merging again changes nothing', () => {
  const mark = (title: string, updatedAt: number) => ({ ...endedNote('n', { title, updatedAt, deletedAt: 5, purgedAt: 900 }), pages: [endedPage('n')] });
  const a = endedLibrary(mark('A', 901)), b = endedLibrary(mark('B', 950)), c = endedLibrary(endedNote('n', { title: 'C', updatedAt: 999 }));
  const orders = [mergeCloudLibraries(mergeCloudLibraries(a, b), c), mergeCloudLibraries(mergeCloudLibraries(a, c), b), mergeCloudLibraries(mergeCloudLibraries(b, c), a), mergeCloudLibraries(a, mergeCloudLibraries(b, c))];
  for (const result of orders) assert.deepEqual(result.notebooks, orders[0].notebooks);
  assert.equal(orders[0].notebooks[0].updatedAt, 999);
  assert.deepEqual(mergeCloudLibraries(orders[0], orders[0]).notebooks, orders[0].notebooks);
  assert.deepEqual(mergeCloudLibraries(orders[0], c).notebooks, orders[0].notebooks);
});

test('a notebook restored or changed offline survives the mark as a new notebook; one left alone accepts it', () => {
  const trashed = endedNote('n', { deletedAt: 5, updatedAt: 5 });
  const base = endedLibrary(trashed);
  const mark = { ...trashed, pages: [endedPage('n')], purgedAt: 900, updatedAt: 900 };
  const remote = endedLibrary(mark);

  const restored = endedLibrary({ ...trashed, deletedAt: null });
  const kept = mergeLibraries(base, restored, remote);
  assert.equal(kept.notebooks.length, 2);
  assert.equal(kept.notebooks.find(note => note.id === 'n')?.purgedAt, 900, 'the mark stays');
  const copy = kept.notebooks.find(note => note.id !== 'n')!;
  assert.equal(copy.deletedAt, null);
  assert.equal(copy.purgedAt, undefined);
  assert.notEqual(copy.pages[0].id, 'n-p', 'the rescue has its own IDs');
  assert.equal(mergeLibraries(remote, kept, remote).notebooks.length, 2, 'merging again adds nothing');

  const live = endedNote('n', { updatedAt: 5 });
  const untouched = mergeLibraries(endedLibrary(live), endedLibrary(live), remote);
  assert.deepEqual(untouched.notebooks.map(note => note.id), ['n'], 'a device that did nothing accepts the deletion');

  const edited = mergeLibraries(endedLibrary(live), endedLibrary({ ...live, updatedAt: 800 }), remote);
  assert.equal(edited.notebooks.length, 2, 'new work is kept');

  assert.equal(mergeCloudLibraries(restored, remote).notebooks.length, 1, 'without an agreed copy the mark alone stays');
});

test('a page trash entry that ended stays ended and blank in any merge', () => {
  const full = { page: { ...endedPage('t'), elements: [{ id: 'e', kind: 'text' as const, x: 0, y: 0, w: 1, h: 1, text: 'old', fontSize: 9, color: '#000' }] }, index: 0, deletedAt: 5 };
  const ended = { page: endedPage('t'), index: 0, deletedAt: 5, purgedAt: 900 };
  const mine = endedLibrary(endedNote('n', { pageTrash: [full] })), theirs = endedLibrary(endedNote('n', { pageTrash: [ended], updatedAt: 2 }));
  for (const merged of [mergeCloudLibraries(mine, theirs), mergeCloudLibraries(theirs, mine)]) {
    assert.equal(merged.notebooks[0].pageTrash?.[0].purgedAt, 900);
    assert.equal(merged.notebooks[0].pageTrash?.[0].page.elements.length, 0);
  }
});

test('restoring an older version never asks for what ended', () => {
  const asset = '28f00b45-d7f3-4e84-b167-52612fae329d';
  const withImage = { ...endedPage('p'), elements: [{ id: 'i', kind: 'image' as const, assetId: asset, x: 0, y: 0, w: 1, h: 1 }] };
  const version = endedLibrary(endedNote('gone', { pages: [withImage] }), endedNote('live', { pageTrash: [{ page: withImage, index: 0, deletedAt: 5 }] }));
  const mark = { ...endedNote('gone', { deletedAt: 5, purgedAt: 900 }), pages: [endedPage('gone')] };
  const current = endedLibrary(mark, endedNote('live', { pageTrash: [{ page: endedPage('p'), index: 0, deletedAt: 5, purgedAt: 900 }] }));
  const result = withoutEndedContent(version, current);
  assert.ok(!JSON.stringify(result).includes(asset));
  assert.equal(mergeCloudLibraries(current, result).notebooks.find(note => note.id === 'gone')?.purgedAt, 900);
  assert.equal(withoutEndedContent(version, endedLibrary()).notebooks[0].pages[0].elements.length, 1, 'with nothing ended the version is untouched');
});
