import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachExistingStickyWriting, attachNewStickyWriting, remapStickyOwners, stickySelection } from '@/lib/notes/stickyNotes';
import { translateElements, rotateElements, resizeElements } from '@/lib/notes/ink';
import { createCourseCollection, courseCollection, saveHighlightGroup, collectionEntries, notebookCourseId, parsePageSelection, coveredPageIds, mergeHighlightCollections, remoteLosesStudyData, linkReviewHighlight } from '@/lib/notes/studyOrganisation';
import { newNotebook, emptyLibrary, type NoteElement, type NotesLibrary, type DocumentStudyCoverage } from '@/lib/notes/types';
import { mergeCloudLibraries, withCloudPreview } from '@/lib/notes/mergeCloudLibraries';
import { copyNotebook } from '@/lib/notes/libraryActions';
import { validateNotesLibrary } from '@/lib/notes/storage';
import { diffNotebooks } from '@/lib/notes/sharedOpsCore.js';
import { saveHighlightMetadata } from '@/lib/notes/highlights';

const paper: NoteElement = { id:'paper', kind:'image', assetId:'asset', stickyNote:true, x:100,y:100,w:200,h:200 };
const ink = (id='ink',x=150,y=150): NoteElement => ({ id,kind:'stroke',tool:'pen',color:'#000000',width:2,pressure:false,points:[{x,y,p:.5,t:0},{x:x+20,y:y+10,p:.5,t:1}] });

test('new writing attaches to its paper; old and outside writing stay independent',()=>{
  const old=ink('old'), fresh=ink(), outside=ink('outside',10,10);
  const result=attachNewStickyWriting([paper,old],[paper,old,fresh,outside],10);
  assert.equal(result[1].stickyNoteId,undefined);assert.equal(result[2].stickyNoteId,'paper');assert.equal(result[3].stickyNoteId,undefined);
  assert.deepEqual(stickySelection(result,['paper']),['paper','ink']);assert.deepEqual(stickySelection(result,['ink']),['ink']);
  assert.deepEqual((result[2] as any).points,(fresh as any).points);
});
test('paper move, rotation and scaling carry writing through the shared transform path',()=>{
  const elements=attachNewStickyWriting([paper],[paper,ink()]);
  const moved=translateElements(elements,['paper'],30,40);assert.equal((moved[1] as any).points[0].x,180);assert.equal((moved[1] as any).points[0].y,190);
  assert.notDeepEqual(rotateElements(elements,['paper'],90)[1],elements[1]);assert.notDeepEqual(resizeElements(elements,['paper'],2)[1],elements[1]);
  assert.deepEqual(elements[0],paper);
});
test('rotated paper uses its writable interior; explicit attachment handles existing paper',()=>{
  const rotated={...paper,rotation:90} as NoteElement;
  assert.equal(attachNewStickyWriting([rotated],[rotated,ink('rotated',250,150)])[1].stickyNoteId,'paper');
  const plain={...paper,stickyNote:undefined};const elements=[plain,ink()];
  assert.equal(attachNewStickyWriting(elements,elements)[1].stickyNoteId,undefined);
  assert.equal(attachExistingStickyWriting(elements,'paper')[1].stickyNoteId,'paper');
});
test('copied paper owns only its own fresh writing; copying writing alone detaches it',()=>{
  const elements=attachNewStickyWriting([paper],[paper,ink()]);
  const copies=remapStickyOwners(elements,elements.map((item,i)=>({...item,id:`copy-${i}`})));
  assert.equal(copies[1].stickyNoteId,'copy-0');assert.equal(remapStickyOwners([elements[1]],[{...elements[1],id:'alone'}])[0].stickyNoteId,null);
});

function fixture(): NotesLibrary {
  const note=newNotebook('Lecture','nested');note.id='note';note.pages[0].id='p1';
  note.pages[0].highlights=[{id:'h',category:'Definitions',color:'#477680',title:'',points:[{x:0,y:0},{x:20,y:0},{x:20,y:20}],order:1,collectionOrder:1,updatedAt:1}];
  return {...emptyLibrary(),folders:[{id:'course-a',courseId:'a',parentId:null,title:'A',color:'#477680'},{id:'nested',parentId:'course-a',courseId:null,title:'Folder',color:'#477680'},{id:'course-b',courseId:'b',parentId:null,title:'B',color:'#477680'}],notebooks:[note]};
}
test('course ownership follows folder ancestry and existing highlights migrate without copying content',()=>{
  const old=fixture(),created=createCourseCollection(old,'a','A review',10),collection=courseCollection(created,'a')!;
  assert.equal(notebookCourseId(old.notebooks[0],old.folders),'a');assert.equal(collectionEntries(created,collection).length,1);
  assert.equal(created.notebooks[0].pages[0].highlights![0].id,'h');assert.equal(courseCollection(created,'b'),undefined);
  assert.equal(created.notebooks[0],old.notebooks[0]);assert.equal(old.notebooks[0].pages[0].highlights![0].groupId,undefined);assert.equal(createCourseCollection(created,'a','ignored'),created);
  validateNotesLibrary(created);
});
test('empty named groups persist independently of other courses and merge concurrent creation',()=>{
  const base=createCourseCollection(createCourseCollection(fixture(),'a','A',10),'b','B',10),id=courseCollection(base,'a')!.id;
  const left=saveHighlightGroup(base,id,'Midterm','#477680','g1',20),right=saveHighlightGroup(base,id,'Final','#b8975a','g2',21);
  const merged=mergeCloudLibraries(left,right);assert.deepEqual(new Set(courseCollection(merged,'a')!.groups.map(g=>g.id)),new Set([courseCollection(base,'a')!.groups[0].id,'g1','g2']));
  assert.equal(courseCollection(merged,'b')!.groups.length,0);assert(remoteLosesStudyData(left,{...base,highlightCollections:undefined}));validateNotesLibrary(merged);
});
test('old devices cannot drop collection or document assessment metadata',()=>{
  const modern=createCourseCollection(fixture(),'a','A',10),note=modern.notebooks[0];
  const coverage:DocumentStudyCoverage={id:'exam',name:'Midterm',courseId:'a',componentId:'mid',type:'midterm',mode:'pages',pageIds:['p1'],excludedPageIds:[],updatedAt:20,deletedAt:null};
  note.studyCoverage=[coverage];note.pages[0].elements=attachNewStickyWriting([paper],[paper,ink()]);
  const old=structuredClone(modern);delete old.highlightCollections;delete old.notebooks[0].studyCoverage;delete old.notebooks[0].pages[0].elements[1].stickyNoteId;delete old.notebooks[0].pages[0].highlights![0].groupId;old.notebooks[0].updatedAt=100;
  const result=mergeCloudLibraries(old,modern);assert.equal(result.notebooks[0].studyCoverage?.[0].id,'exam');assert.equal(result.notebooks[0].pages[0].elements[1].stickyNoteId,'paper');assert.equal(result.highlightCollections?.length,1);assert.deepEqual(result.highlightCollections?.[0].items,modern.highlightCollections?.[0].items);
  assert(remoteLosesStudyData(modern,old));validateNotesLibrary(result);
});
test('deleted groups are explicit tombstones and never resurrect from an older copy',()=>{
  const base=createCourseCollection(fixture(),'a','A',10),collection=courseCollection(base,'a')!,group=collection.groups[0];
  const removed={...collection,groups:[{...group,deletedAt:30,updatedAt:30}],updatedAt:30};
  assert.equal(mergeHighlightCollections([removed],[collection])[0].groups[0].deletedAt,30);
});
test('included/excluded slides use stable page IDs across insertions, reordering and duplication',()=>{
  const note=fixture().notebooks[0];note.pages=Array.from({length:6},(_,i)=>({...note.pages[0],id:`p${i+1}`}));
  assert.deepEqual(parsePageSelection('١–٣، ٥',note),['p1','p2','p3','p5']);assert.equal(parsePageSelection('0,7',note),null);
  const coverage:DocumentStudyCoverage={id:'exam',courseId:'a',name:'Final',type:'final',mode:'pages',pageIds:parsePageSelection('1–5',note)!,excludedPageIds:['p2','p4'],updatedAt:1,deletedAt:null};note.studyCoverage=[coverage];
  assert.deepEqual(coveredPageIds(note,coverage),['p1','p3','p5']);note.pages.unshift({...note.pages[0],id:'new'});note.pages.reverse();assert.deepEqual(new Set(coveredPageIds(note,coverage)),new Set(['p1','p3','p5']));
  const copy=copyNotebook(note,{});assert.equal(coveredPageIds(copy,copy.studyCoverage![0]).length,3);assert(!copy.studyCoverage![0].pageIds.includes('p1'));assert.equal(copy.studyCoverage![0].componentId,coverage.componentId);
});

test('organising locked content does not modify it or emit private shared operations',()=>{
  const base=fixture();base.notebooks[0].documentSettings={locked:true,showPageNumbers:true,toolbarPosition:'top',sidebarPosition:'start',undoRedoPosition:'header'};
  const result=createCourseCollection(base,'a','Review',10);
  assert.equal(result.notebooks[0],base.notebooks[0]);assert.deepEqual(diffNotebooks(base.notebooks[0],result.notebooks[0]),[]);
  assert.equal(result.notebooks[0].pages[0].highlights![0].collectionId,undefined);
  assert.equal(collectionEntries(result,result.highlightCollections![0])[0].highlight.collectionId,result.highlightCollections![0].id);
});
test('an incoming old preview cannot hide durable-only personal groups or links',()=>{
  const old=fixture(),modern=createCourseCollection(old,'a','Review',10),preview=withCloudPreview(modern,old)!;
  assert.deepEqual(preview.highlightCollections,modern.highlightCollections);
  assert.equal(collectionEntries(preview,preview.highlightCollections![0]).length,1);
});
test('personal group reassignment merges by reference and duplicated source stays independent',()=>{
  let base=createCourseCollection(fixture(),'a','Review',10);const collection=base.highlightCollections![0];
  base=saveHighlightGroup(base,collection.id,'Final','#477680','final',20);
  const note=base.notebooks[0],h=note.pages[0].highlights![0];
  const moved=linkReviewHighlight(base,collection.id,'final',note.id,note.pages[0].id,h.id,30);
  const merged=mergeCloudLibraries(base,moved);assert.equal(merged.highlightCollections![0].items![0].groupId,'final');assert.equal(merged.highlightCollections![0].items!.length,1);
  const copy=copyNotebook(note,{});assert.equal(collectionEntries({...merged,notebooks:[note,copy]},merged.highlightCollections![0]).length,1);
  const old=structuredClone(merged);delete old.highlightCollections![0].items;
  assert(remoteLosesStudyData(merged,old));assert.equal(mergeCloudLibraries(old,merged).highlightCollections![0].items!.length,1);
});
test('UI group projection is never stored as account-local IDs on a shared highlight',()=>{
  const note=fixture().notebooks[0],page=note.pages[0],h=page.highlights![0];
  const updated=saveHighlightMetadata(page,{...h,collectionId:'private',groupId:'group'},{category:'Review',title:'Edited',color:'#477680',groupId:'group',collectionId:'private'});
  assert.equal(updated.highlights![0].groupId,undefined);assert.equal(updated.highlights![0].collectionId,undefined);
  assert(!JSON.stringify(diffNotebooks(note,{...note,pages:[updated]})).includes('private'));
});
test('new reference validation rejects corrupt links without dropping otherwise valid data',()=>{
  const library=createCourseCollection(fixture(),'a','Review',10);validateNotesLibrary(library);
  const invalid=structuredClone(library);invalid.highlightCollections![0].items![0].pageId='';assert.throws(()=>validateNotesLibrary(invalid));
});
