import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { newPage } from '../src/lib/notes/types';

function extraction(permissions:number[]|null) {
  let released=0,reads=0;
  const exports:Record<string,Function>={};
  const source=ts.transpileModule(readFileSync(new URL('../src/lib/notes/documentText.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source,{exports,require(name:string){if(name==='./media')return {acquirePdfAsset:async()=>({release(){released++;},pdf:{getPermissions:async()=>permissions,getPage:async(index:number)=>{reads++;assert.equal(index,3);return {rotate:0,getTextContent:async()=>({items:[{str:'Financial الإدارة'}]}),getViewport:(options:object)=>options};}}})};throw Error(name);}});
  return {read:exports.pdfTextSource,released:()=>released,reads:()=>reads};
}
test('native PDF extraction preserves real bilingual text and page rotation without OCR or notebook writes',async()=>{
  const fixture=extraction(null),page={...newPage(),background:{assetId:'fixture',pageIndex:2},rotation:90};
  const result=await fixture.read('fixture-only',page,2);
  assert.equal(result.content.items[0].str,'Financial الإدارة');assert.equal(result.viewport.rotation,90);assert.equal(result.viewport.scale,2);
  assert.equal(fixture.released(),1);assert.equal(fixture.reads(),1);
});
test('copy-restricted PDFs are not bypassed and their document lease is released',async()=>{
  const fixture=extraction([]);
  await assert.rejects(fixture.read('fixture-only',{...newPage(),background:{assetId:'fixture',pageIndex:2}},1),/textCopyRestricted/);
  assert.equal(fixture.reads(),0);assert.equal(fixture.released(),1);
});
