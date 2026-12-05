import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SELECTION, safeSelection, selectElements, selectElementAtPoint, selectionPolygon } from '../src/lib/notes/selection';
import { copyNoteElements, canPasteNoteElements, pasteNoteElements } from '../src/lib/notes/selectionClipboard';
import type { NoteElement } from '../src/lib/notes/types';
const image: NoteElement = {id:'image',kind:'image',assetId:'asset',x:20,y:20,w:30,h:30,groupId:'mixed'};
const ink: NoteElement = {id:'ink',kind:'stroke',tool:'pen',color:'#111',width:.2,pressure:false,groupId:'mixed',points:[{x:5,y:5,p:.5,t:0},{x:40,y:40,p:.5,t:10}]};
const arrow: NoteElement = {...ink,id:'arrow',tool:'arrow',groupId:undefined};
test('rectangle selection is independent of drag direction and category filters protect mixed groups',()=>{
  const settings=safeSelection({...DEFAULT_SELECTION,mode:'rectangle',targets:{images:false,arrows:false}});
  const points=[{x:60,y:60},{x:0,y:0}];
  assert.equal(selectionPolygon(points,'rectangle').length,4);
  assert.deepEqual(selectElements([image,ink,arrow],points,settings),['ink']);
  assert.deepEqual(selectElements([image],points,DEFAULT_SELECTION),[],'a freehand path requires an area');
});
test('containment excludes a partially crossing image while intersection includes it',()=>{
  const points=[{x:0,y:0},{x:35,y:35}];
  assert.deepEqual(selectElements([image],points,safeSelection({mode:'rectangle'})),['image']);
  assert.deepEqual(selectElements([image],points,safeSelection({mode:'rectangle',containment:true})),[]);
});
test('a tap selects an eligible top object and excluded group members remain protected',()=>{
  assert.deepEqual(selectElementAtPoint([ink,image],{x:30,y:30},safeSelection({targets:{images:false}})),['ink']);
  assert.deepEqual(selectElementAtPoint([ink,image],{x:30,y:30},DEFAULT_SELECTION),['ink','image']);
});
test('selection defaults migrate old preferences and all categories can be disabled',()=>{
  assert.deepEqual(safeSelection(null),DEFAULT_SELECTION);
  const targets=Object.fromEntries(Object.keys(DEFAULT_SELECTION.targets).map(key=>[key,false]));
  assert.deepEqual(selectElements([image,ink,arrow],[{x:0,y:0},{x:70,y:70}],safeSelection({mode:'rectangle',targets})),[]);
});
test('clipboard preserves source elements/assets/groups but creates new IDs and cannot cross accounts',()=>{
  const original=structuredClone([image,ink]);
  assert.equal(copyNoteElements('fixture:one',original),true);
  assert.equal(canPasteNoteElements('fixture:two'),false);
  assert.deepEqual(pasteNoteElements('fixture:two'),[]);
  const pasted=pasteNoteElements('fixture:one');
  assert.equal(pasted.length,2);assert.notEqual(pasted[0].id,image.id);
  assert.equal(pasted[0].groupId,pasted[1].groupId);assert.notEqual(pasted[0].groupId,'mixed');
  assert.equal(pasted[0].kind==='image' && pasted[0].assetId,'asset');
  assert.deepEqual(original,[image,ink]);
  assert.notEqual(pasteNoteElements('fixture:one')[0].id,pasted[0].id);
});
