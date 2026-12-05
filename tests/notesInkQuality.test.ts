import { test } from 'node:test';
import assert from 'node:assert/strict';
import { denoiseInkInput, stabilizeWritingTip } from '../src/lib/notes/inkFilter';
import { resizeElements } from '../src/lib/notes/ink';
import { mergeCloudLibraries } from '../src/lib/notes/mergeCloudLibraries';
import { writingOutline } from '../src/lib/notes/inkGeometry';
import { emptyLibrary, newNotebook, type InkStroke } from '../src/lib/notes/types';
import { validateNotesLibrary } from '../src/lib/notes/storage';
const dot=(width:number):InkStroke=>({id:'dot',kind:'stroke',tool:'pen',color:'#111',renderer:5,width,pressure:true,tuning:{style:'fountain',streamline:1,smoothing:1,response:1,pressureSensitivity:1,tipFlatness:1,tipSharpness:1,speedSensitivity:0},points:[{x:10,y:10,p:.02,t:1}]});
test('live stabilization filters the visible tip at every input rate instead of restoring raw jitter',()=>{
  for(const hz of [60,120,240]) {
    const points=Array.from({length:120},(_,i)=>({x:40,y:20+Math.sin(i*2.1)*3,p:.5,t:i*1000/hz}));
    const original=structuredClone(points),live=points.map((_,i)=>stabilizeWritingTip(points.slice(0,i+1),1,1,false).at(-1)!);
    const rms=(values:typeof points)=>Math.sqrt(values.reduce((sum,p)=>sum+(p.y-20)**2,0)/values.length);
    assert.ok(rms(live)<rms(points)*.4,`${hz}Hz live tip is stabilized`);
    assert.deepEqual(stabilizeWritingTip(points,0,1,false),points);
    assert.deepEqual(stabilizeWritingTip(points,1,1,true).at(-1),points.at(-1));
    assert.deepEqual(points,original);
  }
});
test('renderer5 dots scale with nib size/pressure without a swollen fixed minimum and legacy dots stay unchanged',()=>{
  const extent=(stroke:InkStroke)=>{const xs=writingOutline(stroke).map(p=>p[0]);return Math.max(...xs)-Math.min(...xs);};
  assert.ok(Math.abs(extent(dot(1))/extent(dot(.1))-10)<1e-8);
  assert.ok(extent(dot(.1))<.1);
  assert.equal(extent({...dot(.1),renderer:4}),extent({...dot(1),renderer:4}));
  const notebook=newNotebook('quality fixture');notebook.pages[0].elements=[dot(.1)];
  assert.doesNotThrow(()=>validateNotesLibrary({...emptyLibrary(),notebooks:[notebook]}));
});

// A handwriting curve at 240Hz whose coordinates arrive rounded to whole CSS pixels (zoom 2.57).
const zoom=2.57;
const handwriting=(count:number,round=true)=>Array.from({length:count},(_,i)=>{
  const u=i/576,x=40+330*u+8*Math.sin(u*30),y=70+26*Math.sin(u*22)+10*Math.sin(u*7.3);
  return {x:(round?Math.round(x):x)/zoom,y:(round?Math.round(y):y)/zoom,p:.42+.22*Math.sin(u*22+1),t:i/.24};
});
const zeroStroke=(points:ReturnType<typeof handwriting>,inputStep?:number):InkStroke=>({id:'z',kind:'stroke',tool:'pen',color:'#111',renderer:6,width:2.5,pressure:true,nibAngle:325,points,...(inputStep?{inputStep}:{}),
  tuning:{style:'fountain',streamline:0,smoothing:.58,response:0,pressureSensitivity:.5,tipFlatness:0,tipSharpness:0,speedSensitivity:0}});
const meanTurn=(outline:number[][])=>{let sum=0;for(let i=2;i<outline.length;i++){let d=Math.abs(Math.atan2(outline[i][1]-outline[i-1][1],outline[i][0]-outline[i-1][0])-Math.atan2(outline[i-1][1]-outline[i-2][1],outline[i-1][0]-outline[i-2][0]));if(d>Math.PI)d=2*Math.PI-d;sum+=d;}return sum/(outline.length-2)*180/Math.PI;};
test('zero stabilization removes rounded-input corners and stays on the hand',()=>{
  const rounded=handwriting(577),clean=writingOutline(zeroStroke(handwriting(577,false))),raw=writingOutline(zeroStroke(rounded)),fixed=writingOutline(zeroStroke(rounded,1/zoom));
  assert.ok(raw.length>clean.length*2,'the fixture reproduces the fault');
  assert.ok(fixed.length<clean.length*1.2,`${fixed.length} outline points`);
  assert.ok(meanTurn(fixed)<meanTurn(clean)*1.1,`${meanTurn(fixed)} degrees`);
  const truth=handwriting(577,false),filtered=denoiseInkInput(rounded,1/zoom);
  const drift=filtered.reduce((sum,p)=>sum+Math.min(...truth.map(q=>Math.hypot(p.x-q.x,p.y-q.y))),0)/filtered.length*zoom;
  assert.ok(drift<.5,`${drift} CSS px from the hand`);
  assert.deepEqual(filtered[0],rounded[0]);
  assert.deepEqual(filtered.at(-1),rounded.at(-1));
});
test('input denoising keeps earlier ink still and leaves the saved samples alone',()=>{
  const points=handwriting(577),original=structuredClone(points);
  const later=denoiseInkInput(points,1/zoom),earlier=denoiseInkInput(points.slice(0,300),1/zoom);
  for(let i=0;i<earlier.length-30;i++) assert.deepEqual(earlier[i],later[i]);
  assert.deepEqual(points,original);
  assert.deepEqual(denoiseInkInput(points.slice(0,2),1),points.slice(0,2));
});
test('strokes without an input step keep their exact outline',()=>{
  const points=handwriting(200);
  const expected=writingOutline(zeroStroke(points));
  assert.deepEqual(writingOutline({...zeroStroke(points),inputStep:undefined}),expected);
  assert.notDeepEqual(writingOutline(zeroStroke(points,1/zoom)),expected);
});
test('the input step survives validation, merging and resizing, and bad values are refused',()=>{
  const notebook=newNotebook('step fixture');const stroke=zeroStroke(handwriting(20),.5);notebook.pages[0].elements=[stroke];
  const library={...emptyLibrary(),notebooks:[notebook]};
  assert.doesNotThrow(()=>validateNotesLibrary(library));
  assert.equal((mergeCloudLibraries(library,library).notebooks[0].pages[0].elements[0] as InkStroke).inputStep,.5);
  assert.equal((resizeElements([stroke],['z'],.5)[0] as InkStroke).inputStep,.25);
  notebook.pages[0].elements=[{...stroke,inputStep:0}];
  assert.throws(()=>validateNotesLibrary(library));
});

test('the 0% filter adds points where the line curves, not along straight runs, and its segments have a limit',()=>{
  const step=.39;
  const straight=Array.from({length:960},(_,i)=>({x:20+Math.round(i*.4/step)*step,y:40,p:.5,t:i*4}));
  assert.ok(denoiseInkInput(straight,step).length<=straight.length*1.05,'a straight line does not grow');
  const curve=Array.from({length:400},(_,i)=>({x:40+6*Math.cos(i/18),y:40+6*Math.sin(i/18),p:.5,t:i*4}));
  const filtered=denoiseInkInput(curve,step);
  for(let i=1;i<filtered.length;i++)assert.ok(Math.hypot(filtered[i].x-filtered[i-1].x,filtered[i].y-filtered[i-1].y)<step*1.3,'a curve keeps fine points');
  const fast=[{x:0,y:0,p:.5,t:0},{x:300,y:40,p:.5,t:4},{x:0,y:80,p:.5,t:8},{x:300,y:120,p:.5,t:12},{x:0,y:160,p:.5,t:16}];
  assert.ok(denoiseInkInput(fast,step).length<=(fast.length-1)*24+1,'a fast long segment has a limit');
  const sharp=[...Array.from({length:30},(_,i)=>({x:i*.5,y:10,p:.5,t:i*4})),...Array.from({length:30},(_,i)=>({x:14.5,y:10+(i+1)*.5,p:.5,t:(i+30)*4}))];
  const corner=denoiseInkInput(sharp,step);
  const nearest=Math.min(...corner.map(p=>Math.hypot(p.x-14.5,p.y-10)));
  assert.ok(nearest<.7,'a sharp corner stays close to where the hand turned');
});
