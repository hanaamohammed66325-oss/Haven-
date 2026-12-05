import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeExtraPreferences } from '../src/lib/notes/preferenceDefaults';
import { pendingNoteAsset, registerNoteAsset } from '../src/lib/notes/assetAvailability';

test('tool defaults preserve settings while new documents never inherit content locks',()=>{
  const value=safeExtraPreferences({documentDefaults:{locked:true,drawWithFinger:true,toolbarPosition:'left',toolbarTools:['text','pen']},textFormatting:{bold:true,fontFamily:'serif',alignment:'center',lineSpacing:1.7},savedColors:['#AA1100','#aa1100','bad'],sizePresets:{pen:[1,3,5],pencil:[NaN,-2,Infinity,2]}});
  assert.equal(value.documentDefaults.locked,false);assert.equal(value.documentDefaults.drawWithFinger,true);assert.equal(value.documentDefaults.toolbarPosition,'left');assert.deepEqual(value.documentDefaults.toolbarTools,['text','pen']);
  assert.deepEqual(value.savedColors,['#aa1100']);assert.equal(value.textFormatting.bold,true);assert.equal(value.textFormatting.lineSpacing,1.7);assert.deepEqual(value.sizePresets.pencil,[2]);
  const legacy=safeExtraPreferences(null);assert.equal(legacy.textFormatting.fontFamily,'sans');assert.deepEqual(legacy.sizePresets.pen,[1,2.5,5]);
});

test('pending attachments are isolated by account, settle individually and clean up after failure',async()=>{
  const first=registerNoteAsset('account:a','one'),second=registerNoteAsset('account:a','two');
  assert.equal(pendingNoteAsset('account:b','one'),undefined);
  first.finish();await first.promise;assert.ok(pendingNoteAsset('account:a','two'));
  second.finish(new Error('offline'));await assert.rejects(second.promise,/offline/);
  await new Promise(resolve=>setTimeout(resolve,0));assert.equal(pendingNoteAsset('account:a','one'),undefined);assert.equal(pendingNoteAsset('account:a','two'),undefined);
});

test('each tool keeps its own colour slots and older shared colours are carried over once',()=>{
  const legacy=safeExtraPreferences({savedColors:['#AA1100','#243442']});
  assert.deepEqual(legacy.colorPresets.pen,['#243442','#426ab2','#ae4c56','#aa1100']);
  assert.deepEqual(legacy.colorPresets.highlighter,['#f2ce4f','#73cdb7','#ef9ab0']);
  const saved=safeExtraPreferences({savedColors:['#aa1100'],colorPresets:{pen:['#111111','bad','#111111'],text:[]}});
  assert.deepEqual(saved.colorPresets.pen,['#111111']);assert.deepEqual(saved.colorPresets.text,[]);assert.deepEqual(saved.colorPresets.pencil,['#243442','#63736c','#42766c','#aa1100']);
  const many=safeExtraPreferences({colorPresets:{shape:Array.from({length:20},(_,i)=>`#0000${(10+i).toString(16).padStart(2,'0')}`)}});
  assert.equal(many.colorPresets.shape.length,12);
});
