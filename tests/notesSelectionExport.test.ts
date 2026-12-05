import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as ink from '../src/lib/notes/ink';
import * as selection from '../src/lib/notes/selection';
import * as pageActions from '../src/lib/notes/pageActions';
import { newPage } from '../src/lib/notes/types';

test('page-region capture includes the PDF and annotations in crop-sized storage and releases all resources', async()=>{
  const exports:Record<string,Function>={},painted:unknown[][]=[],transforms:number[][]=[],pdfOptions:any[]=[];
  let released=0,cleaned=0,allocated={width:0,height:0};
  const canvas={width:0,height:0,getContext:()=>({setTransform:(...v:number[])=>transforms.push(v),fillRect(){},save(){},restore(){}}),toBlob:(done:(blob:Blob)=>void)=>{allocated={width:canvas.width,height:canvas.height};done(new Blob(['region'],{type:'image/png'}))}};
  const source=ts.transpileModule(readFileSync(new URL('../src/lib/notes/media.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const pdfPage={rotate:0,getViewport:(v:unknown)=>v,render:(v:any)=>{pdfOptions.push(v);return{promise:Promise.resolve()}},cleanup(){cleaned++}};
  vm.runInNewContext(source+'\nacquirePdfAsset = async()=>({pdf:{getPage:async()=>pdfPage},release:()=>released()});',{
    exports,Blob,pdfPage,released:()=>released++,document:{createElement:()=>canvas},require(name:string){
      if(name==='./types'||name==='./storage'||name==='./renderScheduler'||name==='./highlights')return{};
      if(name==='./pageActions')return pageActions;if(name==='./selection')return selection;if(name==='./fonts')return{ensureNoteFonts:async()=>{}};
      if(name==='./ink')return{...ink,drawElements:(_ctx:unknown,elements:unknown[])=>painted.push(elements)};throw Error(name);
    },
  });
  const mark:any={id:'mark',kind:'stroke',tool:'line',width:1,color:'#111',pressure:false,points:[{x:12,y:24,p:.5,t:0},{x:40,y:60,p:.5,t:1}]};
  const page={...newPage('plain'),background:{assetId:'pdf',pageIndex:2},elements:[mark]};
  const result=await exports.regionPng('isolated-fixture',page,[{x:10,y:20},{x:110,y:20},{x:110,y:70},{x:10,y:70}],2);
  assert.equal(result.type,'image/png');assert.deepEqual(allocated,{width:200,height:100});
  assert.deepEqual(Array.from(pdfOptions[0].transform),[1,0,0,1,-20,-40]);assert.deepEqual(painted,[[mark]]);
  assert.equal(cleaned,1);assert.equal(released,1);assert.equal(canvas.width,0);assert.equal(canvas.height,0);
  await assert.rejects(exports.regionPng('isolated-fixture',page,[],2),/emptySelection/);
});

test('transparent selection export excludes paper/PDF/unselected assets and cleans its bounded backing store',async()=>{
  const exports:Record<string,Function>={},painted:unknown[][]=[],transforms:number[][]=[];
  const canvas={width:0,height:0,getContext:()=>({setTransform:(...values:number[])=>transforms.push(values)}),toBlob:(done:(blob:Blob)=>void,type:string)=>done(new Blob(['fixture-png'],{type}))};
  const source=ts.transpileModule(readFileSync(new URL('../src/lib/notes/media.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source,{exports,Blob,document:{createElement:(tag:string)=>{assert.equal(tag,'canvas');return canvas;}},require(name:string){
    if(name==='./pageActions')return pageActions;if(name==='./types'||name==='./highlights')return {};if(name==='./selection')return selection;if(name==='./renderScheduler')return {};if(name==='./storage')return {loadAsset(){throw Error('Unselected assets/PDF must never be read');}};
    if(name==='./fonts')return {ensureNoteFonts:async()=>{}};if(name==='./ink')return {...ink,drawElements:(_ctx:unknown,elements:unknown[])=>painted.push(elements)};throw Error(name);
  }});
  const selected={id:'selected',kind:'stroke',tool:'line',width:.1,color:'#111',pressure:false,points:[{x:20,y:30,p:.5,t:0},{x:80,y:30,p:.5,t:1}]};
  const page={...newPage(),paperColor:'#ff0000',background:{assetId:'unread-pdf',pageIndex:0},elements:[selected,{id:'unselected',kind:'image',assetId:'unread-image',x:0,y:0,w:300,h:300}]};
  const result=await exports.selectionPng('fixture-scope',page,['selected'],4);
  assert.equal(result.type,'image/png');assert.deepEqual(painted,[[selected]]);
  assert.equal(transforms.length,1);assert.ok(transforms[0][4]<0,'crop follows selection bounds rather than the full page');
  assert.equal(canvas.width,0);assert.equal(canvas.height,0);
  await assert.rejects(exports.selectionPng('fixture-scope',page,[],4),/emptySelection/);
});
