import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as ink from '../src/lib/notes/ink';
import type { NoteElement } from '../src/lib/notes/types';

class SvgNode {
  static created=0;
  attributes: Record<string,string>={};style:Record<string,string>={};children:SvgNode[]=[];textContent='';
  parentNode:SvgNode|null=null;
  readonly tag:string;
  constructor(tag:string) { this.tag=tag; SvgNode.created++; }
  get tagName(){return this.tag;}
  get lastElementChild(){return this.children.at(-1);}
  getAttribute(name:string){return this.attributes[name]??null;}
  getAttributeNames(){return Object.keys(this.attributes);}
  removeAttribute(name:string){delete this.attributes[name];}
  setAttribute(name:string,value:string){this.attributes[name]=value;}
  append(...nodes:SvgNode[]){for(const node of nodes){node.remove();this.children.push(node);node.parentNode=this;}}
  remove(){if(this.parentNode){const siblings=this.parentNode.children;siblings.splice(siblings.indexOf(this),1);this.parentNode=null;}}
  replaceWith(node:SvgNode){if(this.parentNode){const parent=this.parentNode;parent.children[parent.children.indexOf(this)]=node;node.parentNode=parent;this.parentNode=null;}}
}
function recorder() {
  const exports:Record<string,Function>={};
  let rounds=0;
  const math=Object.create(Math);math.round=(value:number)=>{rounds++;return Math.round(value);};
  const source=readFileSync(new URL('../src/components/notes/InkVectorLayer.tsx',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(compiled+'\nexports.recordVector = vectorElement;',{
    Math:math,
    exports,require(name:string){if(name==='react')return {forwardRef:(fn:Function)=>fn};if(name==='@/lib/notes/ink')return ink;if(name==='react/jsx-runtime')return {};throw Error(name);},
    document:{createElementNS(_ns:string,tag:string){return new SvgNode(tag);}},
  });
  return Object.assign((element:NoteElement,complete=true,reuse?:SvgNode)=>exports.recordVector(element,{}, {measureText:(value:string)=>({width:value.length*10})},complete,reuse) as SvgNode,{rounds:()=>rounds});
}
test('saved and live vector ink use shared geometry, preserve thin shape widths and never allocate a page bitmap',()=>{
  const render=recorder();
  const shape:NoteElement={id:'shape',kind:'stroke',tool:'line',width:.1,color:'#123456',pressure:false,rotation:30,transform:[2,0,0,1],points:[{x:10,y:10,p:.5,t:0},{x:100,y:100,p:.5,t:20}]};
  const path=render(shape).children[0];
  assert.equal(path.tag,'path');assert.equal(path.attributes['stroke-width'],'0.1');
  assert.equal(path.attributes.stroke,'#123456');assert.match(path.attributes.transform,/^matrix\(/);
  const stroke:NoteElement={...shape,tool:'pen',renderer:5,tuning:{style:'fountain',streamline:1,smoothing:.5,response:0,pressureSensitivity:.5,tipFlatness:0,tipSharpness:0,speedSensitivity:0}};
  const live=render(stroke,false),saved=render(stroke);
  assert.equal(live.children[0].attributes.fill,stroke.color);assert.equal(saved.children[0].tag,'path');
  assert.notEqual(live.children[0].attributes.d,saved.children[0].attributes.d,'live tip is not forced to the raw endpoint');
});
test('vector text is textContent rather than markup and highlighter alpha is applied only once',()=>{
  const render=recorder();
  const text:NoteElement={id:'text',kind:'text',text:'<script>& محفوظ',fontSize:20,color:'#123456',x:10,y:10,w:400,h:40};
  const node=render(text).children[0];assert.equal(node.tag,'text');assert.equal(node.textContent,text.text);
  const mark:NoteElement={id:'mark',kind:'stroke',renderer:5,tool:'highlighter',width:.5,color:'#ffee00',pressure:false,highlight:{opacity:.25,stabilization:0,straight:false},points:[{x:10,y:10,p:.5,t:0},{x:100,y:10,p:.5,t:50}]};
  const result=render(mark);assert.equal(result.children.length,1);assert.equal(result.children[0].attributes.opacity,'0.25');
});


test('highlighter saved and live groups multiply while other vector ink keeps ordinary compositing',()=>{
  const render=recorder();
  const mark:NoteElement={id:'marker',kind:'stroke',renderer:6,tool:'highlighter',width:24,color:'#ffee00',pressure:false,highlight:{opacity:.35,stabilization:0,straight:false},points:[{x:10,y:20,p:.5,t:0},{x:100,y:20,p:.5,t:30}]};
  for(const complete of [true,false]){
    const group:SvgNode=render(mark,complete);assert.equal(group.style.mixBlendMode,'multiply');assert.equal(group.children[0].attributes.opacity,'0.35');
    for(const tool of ['line','rectangle','ellipse','polygon'] as const){
      const shape:NoteElement={...mark,tool,points:[...mark.points,{x:100,y:80,p:.5,t:60}]};
      const held:SvgNode=render(shape,complete);assert.equal(held.style.mixBlendMode,'multiply');assert.equal(held.children[0].attributes.opacity,'0.35');
      assert.equal(render({...shape,highlight:undefined},complete).style.mixBlendMode,undefined);
    }
  }
  assert.equal(render({...mark,tool:'pen',highlight:undefined}).style.mixBlendMode,undefined);
  assert.equal(render({id:'text',kind:'text',text:'Readable',fontSize:20,color:'#123456',x:0,y:0,w:120,h:40}).style.mixBlendMode,undefined);
});

test('writing guard: live SVG updates allocate no replacement nodes and use bounded display precision',()=>{
  const render=recorder();
  const stroke:NoteElement={id:'live-guard',kind:'stroke',tool:'pen',renderer:6,inputModel:'precise',inputStep:1,width:2.5,color:'#123456',pressure:false,
    tuning:{style:'fountain',streamline:0,smoothing:.58,response:0,pressureSensitivity:.5,tipFlatness:0,tipSharpness:0,speedSensitivity:0},
    points:Array.from({length:3000},(_,i)=>({x:30+i*.14,y:70+5*Math.sin(i/20),p:.5,t:i*4}))};
  const first=render(stroke,false),path=first.children[0],oldD=path.attributes.d,count=SvgNode.created,rounds=render.rounds();
  stroke.points.push({x:451,y:74,p:.5,t:12000});
  const next=render(stroke,false,first);
  assert.equal(next,first);assert.equal(next.children[0],path);assert.equal(SvgNode.created,count,'one frame must not rebuild the live DOM');
  assert.ok(render.rounds()-rounds<rounds*.2,'unchanged curve commands must not be reformatted each frame');
  assert.notEqual(path.attributes.d,oldD);
  const numbers=path.attributes.d.match(/-?\d+(?:\.\d+)?/g)!;
  assert.ok(numbers.every(value=>!value.includes('.')||value.split('.')[1].length<=3),'new display coordinates do not serialize binary-float tails');
  assert.equal(render(stroke,true).children[0].attributes.d,path.attributes.d,'live and saved precision must agree');
});
