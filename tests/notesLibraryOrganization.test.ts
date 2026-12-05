import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyLibrary, newNotebook, purgedNotebook, type NoteFolder } from '../src/lib/notes/types';
import { validateNotesLibrary } from '../src/lib/notes/storage';
import { folderSection, notebookSection, indexNotesLibrary, moveLibraryItem, canMoveLibraryItem, duplicateLibraryItems, libraryExportEntries, libraryExportFolders, moveLibraryItems, savedLibraryItems, restoreNotebooks, trashLibraryItems } from '../src/lib/notes/libraryActions';
import { mergeCloudLibraries, mergeLibraries } from '../src/lib/notes/mergeCloudLibraries';
import { crc32, storedZip } from '../src/lib/notes/zipStore';
import { upcomingMeetings } from '../src/lib/notes/schedule';

const folder = (id: string, parentId: string | null = null, courseId: string | null = null): NoteFolder => ({ id, parentId, courseId, color: '#477680', title: id });
function fixture() {
  return { ...emptyLibrary(), dividers: [{ id: 'research', title: 'Research', createdAt: 1 }], folders: [folder('course', null, 'course-id'), folder('child', 'course'), folder('personal')], notebooks: [newNotebook('Lecture', 'child')] };
}

test('library index preserves nested sections and notebook identities without flattening folders',()=>{
  const library=fixture(), index=indexNotesLibrary(library);
  assert.equal(index.sections.get('child'),'courses');
  assert.equal(index.notebooks.get('child')?.[0],library.notebooks[0]);
  assert.equal(index.children.get('course')?.[0],library.folders[1]);
  assert.equal(index.notebooks.get(null),undefined);
  const cyclic={...library,folders:[folder('a','b'),folder('b','a')]};
  assert.equal(indexNotesLibrary(cyclic).sections.size,2,'legacy cycles terminate');
});

test('moving a linked course folder moves its whole subtree without duplicating pages or unlinking its course', () => {
  const library = fixture();
  const moved = moveLibraryItem(library, { kind: 'folder', id: 'course' }, { folderId: null, dividerId: 'research' });
  assert.equal(moved.folders[0].courseId, 'course-id');
  assert.equal(folderSection(moved.folders[1], moved.folders), 'research');
  assert.equal(notebookSection(moved.notebooks[0], moved.folders), 'research');
  assert.equal(moved.notebooks, library.notebooks);
  assert.equal(moved.notebooks[0].pages, library.notebooks[0].pages);
  assert.equal(library.folders[0].dividerId, undefined);
  validateNotesLibrary(moved);
});

test('self and descendant folder moves are rejected; missing destinations cannot orphan contents', () => {
  const library = fixture();
  for (const folderId of ['course', 'child', 'missing']) {
    const destination = { folderId, dividerId: 'courses' };
    assert.equal(canMoveLibraryItem(library, { kind: 'folder', id: 'course' }, destination), false);
    assert.equal(moveLibraryItem(library, { kind: 'folder', id: 'course' }, destination), library);
  }
});

test('a notebook moves between any section root and nested folder while keeping its content', () => {
  const library = fixture();
  const item = { kind: 'notebook' as const, id: library.notebooks[0].id };
  const root = moveLibraryItem(library, item, { folderId: null, dividerId: 'research' });
  assert.equal(root.notebooks[0].folderId, null);
  assert.equal(notebookSection(root.notebooks[0], root.folders), 'research');
  const nested = moveLibraryItem(root, item, { folderId: 'child', dividerId: 'courses' });
  assert.equal(nested.notebooks[0].dividerId, undefined);
  assert.equal(notebookSection(nested.notebooks[0], nested.folders), 'courses');
  assert.equal(nested.notebooks[0].pages, library.notebooks[0].pages);
  validateNotesLibrary(nested);
});

test('first-page previews validate alongside legacy covers and section metadata persists', () => {
  const library = fixture();
  library.notebooks[0].cover = 'none';
  const restored = structuredClone(library);
  validateNotesLibrary(restored);
  assert.equal(restored.notebooks[0].cover, 'none');
  restored.notebooks[0].cover = 'unknown' as never;
  assert.throws(() => validateNotesLibrary(restored));
});

test('upcoming meetings sort by their real occurrence, including different times on the same day and next week', () => {
  const now = new Date(2026, 9, 28, 12, 0); // Wednesday noon.
  const sessions = [{ id: 'past', day: 3, time: '09:00' }, { id: 'afternoon', day: 3, time: '15:00' }, { id: 'morning', day: 3, time: '13:00' }, { id: 'sunday', day: 0, time: '10:00' }];
  assert.deepEqual(upcomingMeetings(sessions, now).map(item => item.session.id), ['morning', 'afternoon', 'sunday', 'past']);
  assert.equal(upcomingMeetings(sessions, now).at(-1)!.date.getDate(), 4);
  assert.deepEqual(sessions.map(item => item.id), ['past', 'afternoon', 'morning', 'sunday']);
});

test('invalid or unconfigured meeting times never produce invalid dates in the carousel', () => {
  const sessions = [{ id: 'blank', day: 0 }, { id: 'bad', day: 0, time: '25:00' }, { id: 'bad-day', day: 8, time: '12:00' }, { id: 'valid', day: 0, time: '08:30' }];
  assert.deepEqual(upcomingMeetings(sessions, new Date(2026, 9, 24)).map(item => item.session.id), ['valid']);
});

const notes=()=>{const a=newNotebook('A','child'),b=newNotebook('B',null),trashed=newNotebook('Old','child');trashed.deletedAt=1;return {a,b,trashed,library:{...fixture(),notebooks:[a,b,trashed]}};};
test('several items move together, and a folder cannot move into itself',()=>{
  const {a,b,library}=notes();
  const moved=moveLibraryItems(library,[{kind:'notebook',id:a.id},{kind:'notebook',id:b.id}],{dividerId:'research',folderId:null});
  assert.deepEqual(moved.notebooks.slice(0,2).map(note=>note.dividerId),['research','research']);
  assert.equal(canMoveLibraryItem(library,{kind:'folder',id:'course'},{dividerId:'courses',folderId:'child'}),false);
});
test('bulk delete uses the trash mark, releases folder contents and keeps course folders',()=>{
  const {a,b,library}=notes();
  const next=trashLibraryItems(library,[{kind:'notebook',id:b.id},{kind:'folder',id:'child'},{kind:'folder',id:'course'}],50);
  assert.equal(next.notebooks.find(note=>note.id===b.id)?.deletedAt,50);
  assert.equal(next.notebooks.length,3,'no notebook record is removed');
  assert.ok(next.folders.some(folder=>folder.id==='course'));
  assert.ok(!next.folders.some(folder=>folder.id==='child'));
  const released=next.notebooks.find(note=>note.id===a.id)!;
  assert.equal(released.folderId,'course');assert.equal(released.deletedAt,null);
  assert.equal(restoreNotebooks(next,[b.id]).notebooks.find(note=>note.id===b.id)?.deletedAt,null);
});
test('a duplicate has fresh identities, keeps its contents and leaves the course link behind',()=>{
  const {a,library}=notes();
  a.pages[0].elements=[{id:'text',kind:'text',x:0,y:0,w:10,h:10,text:'x',fontSize:12,color:'#000'}];
  const next=duplicateLibraryItems(library,[{kind:'folder',id:'course'},{kind:'notebook',id:a.id}],'copy',9);
  assert.equal(next.folders.length,library.folders.length+2,'folder and its child');
  const top=next.folders.find(folder=>folder.title==='course · copy')!, inner=next.folders.find(folder=>folder.parentId===top.id)!;
  assert.equal(top.courseId,null);assert.equal(folderSection(top,next.folders),'courses');
  const copies=next.notebooks.slice(library.notebooks.length);
  assert.equal(copies.length,2,'the trashed notebook is not copied');
  assert.equal(copies[0].folderId,inner.id);
  assert.equal(new Set(next.notebooks.map(note=>note.id)).size,next.notebooks.length);
  const ids=next.notebooks.flatMap(note=>note.pages.map(page=>page.id));assert.equal(new Set(ids).size,ids.length);
  assert.notEqual(copies[0].pages[0].elements[0].id,'text');assert.equal(copies[0].pages[0].elements[0].kind,'text');
  assert.equal(a.pages[0].elements[0].id,'text','the original is untouched');
  assert.doesNotThrow(()=>validateNotesLibrary(next));
});
test('export lists folder contents with their path and skips the trash',()=>{
  const {a,b,library}=notes();
  const entries=libraryExportEntries(library,[{kind:'folder',id:'course'},{kind:'notebook',id:b.id}]);
  assert.deepEqual(entries.map(entry=>[entry.notebook.id,entry.path]),[[a.id,['course','child']],[b.id,[]]]);
});
const purgeOne=(library:any,id:string,at:number)=>({...library,notebooks:library.notebooks.map((note:any)=>note.id===id?purgedNotebook(note,at):note)});
test('a permanent deletion mark is blank, valid and cannot be restored',()=>{
  const start=Date.UTC(2026,10,6),day=86_400_000,{library,trashed}=notes();
  const purged=purgeOne(library,trashed.id,start+30*day),mark=purged.notebooks.find((note:any)=>note.id===trashed.id)!;
  assert.equal(mark.purgedAt,start+30*day);assert.equal(mark.pages.length,1);assert.equal(mark.pages[0].elements.length,0);
  assert.equal(purged.notebooks.filter((note:any)=>!note.deletedAt).length,2,'live notebooks are untouched');
  assert.doesNotThrow(()=>validateNotesLibrary(purged));
  assert.equal(restoreNotebooks(purged,[trashed.id]).notebooks.find((note:any)=>note.id===trashed.id)?.deletedAt,mark.deletedAt);
});
test('permanent deletion survives merging with any older copy, in both directions',()=>{
  const start=Date.UTC(2026,10,6),{library,trashed}=notes();
  trashed.pages[0].elements=[{id:'text',kind:'text',x:0,y:0,w:10,h:10,text:'secret',fontSize:12,color:'#000'}];
  const older={...library,notebooks:library.notebooks.map(note=>note.id===trashed.id?{...note,deletedAt:null,updatedAt:start+99*86_400_000}:note)};
  const purged=purgeOne(library,trashed.id,start+31*86_400_000);
  for(const merged of [mergeLibraries(library,purged,older),mergeLibraries(library,older,purged),mergeCloudLibraries(purged,older),mergeCloudLibraries(older,purged)]) {
    const mark=merged.notebooks.find(note=>note.id===trashed.id)!;
    assert.ok(mark.purgedAt);assert.ok(mark.deletedAt);
    assert.ok(!JSON.stringify(mark).includes('secret'));
    assert.equal(mark.pages.length,1);
    assert.deepEqual(mergeCloudLibraries(merged,merged).notebooks.find(note=>note.id===trashed.id),mark);
  }
  const live=mergeLibraries(library,purged,older).notebooks.filter(note=>!note.deletedAt);assert.equal(live.length,3,'a notebook restored on this device is rescued as a new one');
});
test('a stored ZIP has correct checksums and UTF-8 names',async()=>{
  assert.equal(crc32(new TextEncoder().encode('hello')),0x3610a686);
  const blob=storedZip([{name:'مجلد/دفتر.pdf',data:new TextEncoder().encode('hello')}]);
  const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);
  assert.equal(view.getUint32(0,true),0x04034b50);assert.equal(view.getUint16(6,true),0x0800);
  assert.equal(view.getUint32(14,true),0x3610a686);assert.equal(view.getUint32(bytes.length-22,true),0x06054b50);
});

test('a duplicate has fresh IDs in its page trash, groups and converted ink, and keeps sharing assets',()=>{
  const{library}=notes();const note=library.notebooks.find(item=>!item.deletedAt)!;
  const image={id:'img',kind:'image' as const,assetId:'file',x:0,y:0,w:1,h:1,groupId:'g1'},second={id:'img2',kind:'image' as const,assetId:'file',x:0,y:0,w:1,h:1,groupId:'g1'};
  const stroke={id:'ink',kind:'stroke' as const,tool:'pen' as const,color:'#000',width:1,pressure:false,points:[]};
  const text={id:'txt',kind:'text' as const,x:0,y:0,w:1,h:1,text:'x',fontSize:9,color:'#000',sourceInk:[stroke]};
  const trashPage={...note.pages[0],id:'trash-page',elements:[image]};
  const source={...note,pages:[{...note.pages[0],elements:[image,second,text]}],pageTrash:[{page:trashPage,index:0,deletedAt:5},{page:{...trashPage,id:'ended',elements:[]},index:1,deletedAt:5,purgedAt:9}]};
  const copy=duplicateLibraryItems({...library,notebooks:library.notebooks.map(item=>item.id===note.id?source:item)},[{kind:'notebook',id:note.id}],'copy').notebooks.at(-1)!;
  assert.notEqual(copy.pageTrash![0].page.id,'trash-page');
  assert.notEqual(copy.pageTrash![0].page.elements[0].id,'img');
  assert.equal((copy.pageTrash![0].page.elements[0] as any).assetId,'file','the file stays shared');
  assert.equal(copy.pageTrash!.length,1,'an entry that ended is not copied');
  const[a,b,c]=copy.pages[0].elements as any[];
  assert.notEqual(a.groupId,'g1');assert.equal(a.groupId,b.groupId,'a group stays one group');
  assert.notEqual(c.sourceInk[0].id,'ink');
  assert.doesNotThrow(()=>validateNotesLibrary({...library,notebooks:[copy]}));
});
test('an export lists selected folders with their sub-folders, empty ones included',()=>{
  const library=fixture();
  assert.deepEqual(libraryExportFolders(library,[{kind:'folder',id:'course'}]),[['course'],['course','child']]);
  assert.deepEqual(libraryExportFolders(library,[{kind:'folder',id:'course'},{kind:'folder',id:'child'}]),[['course'],['course','child']],'no folder twice');
  assert.deepEqual(libraryExportFolders(library,[{kind:'notebook',id:'x'}]),[]);
});
test('a stored ZIP keeps empty folders as entries and refuses what the format cannot hold',async()=>{
  const blob=storedZip([{name:'مجلد فارغ/',data:new Uint8Array()},{name:'a.pdf',data:new TextEncoder().encode('x')}]);
  const bytes=new Uint8Array(await blob.arrayBuffer());
  assert.equal(new DataView(bytes.buffer).getUint16(bytes.length-12,true),2);
  assert.ok(new TextDecoder().decode(bytes).includes('مجلد فارغ/'));
  assert.throws(()=>storedZip(Array.from({length:65_001},(_,i)=>({name:`${i}`,data:new Uint8Array()}))),/exportTooLarge/);
});
test('while another copy is arriving, only what is saved here can be selected',()=>{
  const library=fixture(),saved={...library,folders:library.folders.filter(folder=>folder.id!=='personal'),notebooks:library.notebooks.slice(0,1)};
  const items=[...library.folders.map(folder=>({kind:'folder' as const,id:folder.id})),...library.notebooks.map(note=>({kind:'notebook' as const,id:note.id}))];
  const result=savedLibraryItems(items,saved);
  assert.ok(!result.some(item=>item.id==='personal'),'an arriving folder cannot be selected');
  assert.ok(result.some(item=>item.id==='course'),'a saved folder can');
  assert.equal(result.filter(item=>item.kind==='notebook').length,1);
  assert.deepEqual(savedLibraryItems(items,null),[]);
});
test('a folder selection can never be moved into itself or its children',()=>{
  const library=fixture();
  assert.equal(canMoveLibraryItem(library,{kind:'folder',id:'course'},{folderId:'child',dividerId:'courses'}),false);
  assert.equal(canMoveLibraryItem(library,{kind:'folder',id:'course'},{folderId:'course',dividerId:'courses'}),false);
  const moved=moveLibraryItems(library,[{kind:'folder',id:'child'},{kind:'folder',id:'personal'}],{folderId:null,dividerId:'personal'});
  assert.equal(moved.folders.find(folder=>folder.id==='child')?.parentId,null);
  assert.equal(moved.folders.length,library.folders.length,'nothing is lost');
});
