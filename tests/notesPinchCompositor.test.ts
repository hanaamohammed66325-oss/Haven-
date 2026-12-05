import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

test('120 pinch frames update only a compositor transform, retaining the focal point without layout reads or React updates',()=>{
  const source=readFileSync(new URL('../src/components/notes/NotebookEditor.tsx',import.meta.url),'utf8'), ast=ts.createSourceFile('editor.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let zoomAt:ts.VariableDeclaration|undefined;
  function visit(node:ts.Node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='zoomAt')zoomAt=node;ts.forEachChild(node,visit);}visit(ast);assert.ok(zoomAt);
  const visual={base:1,scale:1,x:0,y:0,left:20,top:60,clientX:200,clientY:300},style={transform:''};
  const fail=()=>{throw Error('Pinch must not measure layout or update React on a movement frame');};
  const context=vm.createContext({viewport:{current:{getBoundingClientRect:fail}},paperStage:{current:{style}},pinchVisual:{current:visual},recenterEnabled:false,clampZoom:(value:number)=>Math.min(5,Math.max(.5,value)),setZoom:fail,pageAtPoint:fail,zoom:1});
  vm.runInContext(ts.transpileModule(`const ${zoomAt!.getText(ast)};globalThis.runZoom=zoomAt;`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
  for(let i=0;i<120;i++)context.runZoom(1.01,200,300,undefined,200,300);
  assert.ok(visual.scale>3);assert.match(style.transform,/translate3d\(/);
  assert.ok(Math.abs(20+visual.x+(200-20)*visual.scale-200)<1e-6);
  assert.ok(Math.abs(60+visual.y+(300-60)*visual.scale-300)<1e-6);
  for(let i=0;i<120;i++)context.runZoom(1/1.01,200,300,undefined,200,300);
  assert.ok(Math.abs(visual.scale-1)<1e-8);assert.ok(Math.abs(visual.x)<1e-6);
});


test('fit-width pinch recenters lateral movement without layout reads and leaves enlarged movement free', () => {
  const source=readFileSync(new URL('../src/components/notes/NotebookEditor.tsx',import.meta.url),'utf8'), ast=ts.createSourceFile('editor.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let declaration:ts.VariableDeclaration|undefined;
  function visit(node:ts.Node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='zoomAt')declaration=node;ts.forEachChild(node,visit);}visit(ast);assert.ok(declaration);
  const visual={base:2,scale:1,x:0,y:0,left:-300,top:0,clientX:200,clientY:200,centerX:500,pageCenterX:700};
  const context=vm.createContext({viewport:{current:{}},paperStage:{current:{style:{transform:''}}},pinchVisual:{current:visual},recenterEnabled:true,clampZoom:(v:number)=>Math.max(1,Math.min(5,v))});
  vm.runInContext(ts.transpileModule(`const ${declaration!.getText(ast)};globalThis.runZoom=zoomAt;`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
  context.runZoom(.5,350,200,undefined,200,200);
  assert.equal(visual.scale,.5);
  assert.equal(visual.left+visual.x+(visual.pageCenterX-visual.left)*visual.scale,500);
  context.runZoom(1,410,220,undefined,350,200);
  assert.equal(visual.left+visual.x+(visual.pageCenterX-visual.left)*visual.scale,500);
  context.runZoom(2,410,220,undefined,410,220);
  const enlarged=visual.x;
  context.runZoom(1,470,220,undefined,410,220);
  assert.equal(visual.x-enlarged,60);
});
