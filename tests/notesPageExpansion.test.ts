import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPage, newNotebook, emptyLibrary, newId, DEFAULT_NOTE_DOCUMENT_SETTINGS, type NotePage, type NotesLibrary } from '../src/lib/notes/types';
import { expandNotePage, rotateNotePage, restoreNotePageLayouts, noteContentFrame, notePageExpansion, setNotePageExpansion } from '../src/lib/notes/pageActions';
import { mergeLibraries } from '../src/lib/notes/mergeCloudLibraries';
import { validateNotesLibrary } from '../src/lib/notes/storage';

function sample(): NotePage {
  return { ...newPage('plain'), width: 960, height: 540, background: { assetId: newId(), pageIndex: 0 },
    elements: [{ id: newId(), kind: 'stroke', tool: 'pen', color: '#000', width: 2, pressure: true, transformOrigin: [20, 30], points: [{ x: 20, y: 30, p: .7, t: 123, angle: 40 }] }],
    highlights: [{ id: newId(), category: 'A', color: '#477680', title: 'A', points: [{x:10,y:10},{x:30,y:10},{x:30,y:30}], regions: [[{x:10,y:10},{x:30,y:10},{x:30,y:30}]], order: 1, collectionOrder: 1, updatedAt: 1 }] };
}
function library(page: NotePage, updatedAt = 1): NotesLibrary {
  const note = newNotebook('Expanded');
  return { ...emptyLibrary(), notebooks: [{ ...note, id: 'dcb788e4-2d00-4603-a548-be83d28b78ef', pages: [page], updatedAt }] };
}

test('expanding sides preserves source size, ink metadata, IDs, highlight regions and input immutability', () => {
  const page = sample(), original = structuredClone(page), expanded = expandNotePage(page, 120, 230, 10);
  assert.deepEqual(page, original); assert.equal(expanded.id, page.id);
  assert.equal(expanded.width, 1310); assert.equal(expanded.height, 540);
  assert.deepEqual(expanded.layout, {x:120,y:0,width:960,height:540,updatedAt:10});
  assert.deepEqual(expanded.elements[0].kind === 'stroke' && expanded.elements[0].points[0], {x:140,y:30,p:.7,t:123,angle:40});
  assert.deepEqual(expanded.elements[0].kind === 'stroke' && expanded.elements[0].transformOrigin, [140,30]);
  assert.equal(expanded.highlights![0].regions![0][0].x,130);
  assert.equal(expanded.highlights![0].id,page.highlights![0].id);
  const repeated = expandNotePage(expanded, 50, 80, 11);
  assert.equal(repeated.width,1440); assert.equal(repeated.layout!.x,170);
  assert.deepEqual(repeated.background,page.background);
  validateNotesLibrary(library(repeated));
});

test('four rotations preserve expanded geometry, writing and highlighting', () => {
  const page = expandNotePage(sample(),100,200,10);
  const turned = rotateNotePage(page,'clockwise');
  assert.equal(turned.width,540); assert.equal(turned.height,1260);
  assert.deepEqual({...turned.layout,updatedAt:10},{x:0,y:100,width:540,height:960,updatedAt:10});
  let result=page; for(let i=0;i<4;i++) result=rotateNotePage(result,'clockwise');
  assert.equal(result.width,page.width);assert.equal(result.height,page.height);
  assert.deepEqual(result.elements,page.elements);assert.deepEqual(result.highlights,page.highlights);
  assert.deepEqual({...result.layout,updatedAt:10},page.layout);
  validateNotesLibrary(library(result));
});

test('old device adding ink cannot undo expansion; both merge directions align new ink once', () => {
  const page=sample(), base=library(page), expanded=expandNotePage(page,100,200,10);
  const local={...base,notebooks:[{...base.notebooks[0],pages:[expanded],updatedAt:10}]};
  const remote=structuredClone(base);remote.notebooks[0].updatedAt=20;
  remote.notebooks[0].pages[0].elements.push({id:newId(),kind:'image',assetId:newId(),x:40,y:50,w:60,h:70});
  for (const [a,b] of [[local,remote],[remote,local]]) {
    const merged=mergeLibraries(base,a,b), p=merged.notebooks[0].pages[0];
    assert.equal(p.width,1260);assert.equal(p.layout!.x,100);assert.equal(p.elements.length,2);
    const image=p.elements.find(e=>e.kind==='image'); assert.ok(image?.kind==='image');assert.equal(image.x,140);
    validateNotesLibrary(merged);
    const again=mergeLibraries(null,merged,remote).notebooks[0].pages[0];
    assert.deepEqual(again.elements,p.elements);assert.deepEqual(again.layout,p.layout);
  }
});

test('independent expansions merge to the newer layout without mixing width and origin', () => {
  const page=sample(),base=library(page);
  const local={...base,notebooks:[{...base.notebooks[0],pages:[expandNotePage(page,100,0,10)],updatedAt:30}]};
  const remote={...base,notebooks:[{...base.notebooks[0],pages:[expandNotePage(page,0,200,20)],updatedAt:20}]};
  const merged=mergeLibraries(base,local,remote).notebooks[0].pages[0];
  assert.equal(merged.width,1160);assert.equal(merged.layout!.x,0);
  assert.deepEqual(merged.elements,page.elements);
});

test('fullscreen minimum defaults on and older clients cannot erase an explicit off setting', () => {
  assert.equal(DEFAULT_NOTE_DOCUMENT_SETTINGS.fullscreenFitWidth,true);
  const base=library(sample()), local=structuredClone(base), remote=structuredClone(base);
  local.notebooks[0].documentSettings={...DEFAULT_NOTE_DOCUMENT_SETTINGS,fullscreenFitWidth:false};
  remote.notebooks[0].documentSettings={...DEFAULT_NOTE_DOCUMENT_SETTINGS};delete remote.notebooks[0].documentSettings.fullscreenFitWidth;
  remote.notebooks[0].updatedAt=20;
  assert.equal(mergeLibraries(base,local,remote).notebooks[0].documentSettings!.fullscreenFitWidth,false);
});

test('invalid or cropping layout is rejected and no-op expansion keeps page identity', () => {
  const page=sample();assert.equal(expandNotePage(page,0,0),page);
  for(const value of [-1,NaN,Infinity])assert.throws(()=>expandNotePage(page,value,0));
  assert.throws(()=>validateNotesLibrary(library({...page,layout:{x:10,y:0,width:960,height:540,updatedAt:1}})));
});


test('an absent legacy settings object cannot reset fullscreen customization', () => {
  const base=library(sample()), local=structuredClone(base), remote=structuredClone(base);
  local.notebooks[0].documentSettings={...DEFAULT_NOTE_DOCUMENT_SETTINGS,fullscreenFitWidth:false};
  remote.notebooks[0].updatedAt=30;
  for(const [a,b] of [[local,remote],[remote,local]]) assert.equal(mergeLibraries(base,a,b).notebooks[0].documentSettings!.fullscreenFitWidth,false);
});

test('old-device ink follows a rotated expanded page without a second translation', () => {
  const page=sample(), base=library(page), local=structuredClone(base), remote=structuredClone(base);
  local.notebooks[0].pages=[rotateNotePage(expandNotePage(page,100,200,10),'clockwise')];
  remote.notebooks[0].pages[0].elements.push({id:newId(),kind:'image',assetId:newId(),x:40,y:50,w:60,h:70});
  const result=mergeLibraries(base,local,remote).notebooks[0].pages[0];
  const expected=rotateNotePage(expandNotePage(remote.notebooks[0].pages[0],100,200,10),'clockwise');
  assert.deepEqual(result.elements,expected.elements);validateNotesLibrary(library(result));
});

test('source handwriting remains aligned when expanded converted text is restored', () => {
  const page=sample(), stroke=page.elements[0];assert.ok(stroke.kind==='stroke');
  page.elements=[{id:newId(),kind:'text',text:'Example',x:10,y:20,w:100,h:30,fontSize:20,color:'#000',sourceInk:[stroke]}];
  const expanded=expandNotePage(page,100,0,20), text=expanded.elements[0];assert.ok(text.kind==='text');
  assert.equal(text.x,110);assert.equal(text.sourceInk![0].points[0].x,120);
});


test('undo and redo of expansion survive cloud merges as explicit newer layout edits', () => {
  const original=sample(), expanded=expandNotePage(original,100,200,10), undone=restoreNotePageLayouts([original],[expanded],10)[0];
  assert.equal(undone.layout!.updatedAt,11);assert.equal(undone.layout!.x,0);assert.equal(undone.width,960);
  const base=library(expanded), local={...base,notebooks:[{...base.notebooks[0],pages:[undone],updatedAt:11}]};
  const merged=mergeLibraries(base,local,base).notebooks[0].pages[0];assert.equal(merged.width,960);assert.deepEqual(merged.elements,original.elements);
  const redone=restoreNotePageLayouts([expanded],[undone],11)[0];assert.equal(redone.layout!.updatedAt,12);
  const result=mergeLibraries(null,library(redone,12),library(undone,11)).notebooks[0].pages[0];assert.equal(result.width,1260);assert.equal(result.layout!.x,100);assert.deepEqual(result.elements,expanded.elements);
});

test('expansion can be set exactly, edited and removed without moving the content twice', () => {
  const page = sample(), expanded = setNotePageExpansion(page, 120, 230, 10);
  assert.deepEqual(notePageExpansion(page), { left: 0, right: 0 });
  assert.deepEqual(notePageExpansion(expanded), { left: 120, right: 230 });
  assert.equal(expanded.width, 1310); assert.deepEqual(expanded, expandNotePage(page, 120, 230, 10));
  const edited = setNotePageExpansion(expanded, 40, 0, 11);
  assert.equal(edited.width, 1000); assert.equal(edited.layout!.x, 40);
  assert.deepEqual(edited.elements[0].kind === 'stroke' && edited.elements[0].points[0], { x: 60, y: 30, p: .7, t: 123, angle: 40 });
  const removed = setNotePageExpansion(edited, 0, 0, 12);
  assert.equal(removed.width, 960); assert.deepEqual(removed.layout, { x: 0, y: 0, width: 960, height: 540, updatedAt: 12 });
  assert.deepEqual(removed.elements, page.elements); assert.deepEqual(removed.highlights, page.highlights);
  assert.equal(setNotePageExpansion(page, 0, 0, 13), page);
  validateNotesLibrary(library(removed));
});

test('removing an expansion wins over the older expanded copy in both merge directions', () => {
  const page = sample(), base = library(page), expanded = setNotePageExpansion(page, 100, 200, 10), removed = setNotePageExpansion(expanded, 0, 0, 20);
  const older = { ...base, notebooks: [{ ...base.notebooks[0], pages: [expanded], updatedAt: 10 }] };
  const newer = { ...base, notebooks: [{ ...base.notebooks[0], pages: [removed], updatedAt: 20 }] };
  for (const [a, b] of [[older, newer], [newer, older]]) {
    const p = mergeLibraries(base, a, b).notebooks[0].pages[0];
    assert.equal(p.width, 960); assert.equal(p.layout!.x, 0);
    assert.deepEqual(p.elements[0].kind === 'stroke' && p.elements[0].points[0], { x: 20, y: 30, p: .7, t: 123, angle: 40 });
  }
});

test('a rotated expanded page keeps its vertical frame when its side margins change', () => {
  const turned = rotateNotePage(expandNotePage(sample(), 100, 200, 10), 'clockwise');
  const widened = setNotePageExpansion(turned, 30, 30, 20);
  assert.equal(widened.width, 600); assert.equal(widened.height, turned.height);
  assert.equal(widened.layout!.y, turned.layout!.y); assert.equal(widened.layout!.x, 30);
});
