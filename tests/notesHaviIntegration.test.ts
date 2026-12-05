import {test} from 'node:test';
import assert from 'node:assert/strict';
import {safeExtraPreferences} from '../src/lib/notes/preferenceDefaults';
import {companionSpots,companionPerch} from '../src/lib/notes/havi/layout';
import {createPlay,beginVisit,finishVisit,nextVisit} from '../src/lib/notes/havi/play';

test('Havi settings default safely and preserve explicit hide independently from visit frequency',()=>{
  assert.deepEqual(safeExtraPreferences(null).havi,{hidden:false,mode:'auto',drawing:true});
  assert.deepEqual(safeExtraPreferences({havi:{hidden:true,lessOften:true}}).havi,{hidden:true,mode:'calm',drawing:true});
  assert.deepEqual(safeExtraPreferences({havi:{hidden:'false',lessOften:1}}).havi,{hidden:false,mode:'auto',drawing:true});
  assert.deepEqual(safeExtraPreferences({havi:{mode:'normal',drawing:false}}).havi,{hidden:false,mode:'normal',drawing:false});
});
test('split panes fall back to observation and drawing spots stay inside available space',()=>{
  assert.deepEqual(companionSpots(240,300),[]);
  for(const [w,h] of [[280,320],[390,600],[800,700]]){
    const spots=companionSpots(w,h);
    const p=createPlay();
    for(let i=0;i<Math.min(3,spots.length);i++){
      beginVisit(p,'draw',i,null,()=>i/3,undefined,spots);
      const mark=p.current!;
      for(const [x,y] of mark.drawing.strokes.flat()){assert.ok(x>=0&&x<w-70);assert.ok(y>=0&&y<h);}
      finishVisit(p,'draw');
    }
  }
  assert.deepEqual(companionPerch(800,[700,300]),[48,12]);
  assert.deepEqual(companionPerch(800,[100,300]),[740,12]);
});
test('Havi avoids the active writing area and never commits an absent drawing in tiny panes',()=>{
  const p=createPlay();
  assert.equal(beginVisit(p,'draw',0,null,()=>0,undefined,[],null),'watch');
  finishVisit(p,'watch');assert.equal(p.marks.length,0);
  beginVisit(p,'draw',1,null,()=>0,undefined,[[48,140],[400,400]],[50,140]);
  assert.equal(p.current!.slot,1);
});
test('calm mode and the drawing switch keep Havi from drawing when they should',()=>{
  const p={...createPlay(),tools:true};
  for(const r of [0,.3,.6,.9]){assert.notEqual(nextVisit(p,'watch',0,()=>r,false,false),'draw');assert.notEqual(nextVisit(p,'watch',0,()=>r,true,false),'draw');}
  assert.equal(nextVisit(p,'draw',0,()=>0,true,true),'watch');
  p.marks=[{id:1,shape:'star',label:'',slot:0,drawing:{strokes:[[[0,0]]]} as never,born:0,seconds:1}];
  assert.equal(nextVisit(p,'watch',0,()=>.9,false,false),'erase');
});
