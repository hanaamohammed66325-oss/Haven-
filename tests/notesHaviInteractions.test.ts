import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inPane,nextReaction,pickRear,startInteraction,sampleInteraction,shiftPlay,shiftInteraction,mapPlay,mapInteraction,pondPeeks,pondStayStart,inPondStay,pondPeeking,type Reaction} from '../src/lib/notes/havi/interaction';
import {beginVisit,createPlay,finishVisit} from '../src/lib/notes/havi/play';

const pane={x:20,y:180,w:600,h:560};
test('tap reactions vary without consecutive repetition and the first introduces the pond',()=>{
  let last:Reaction|null=null;assert.equal(nextReaction(last),'pond');
  const seen=new Set<string>();
  for(let i=0;i<40;i++){const next=nextReaction(last,()=>i%7/7);assert.notEqual(next,last);seen.add(next);last=next;}
  // pond, hop and surprise (the wave was removed, owner 2026-11-03).
  assert.deepEqual([...seen].sort(),['hop','pond','surprise']);
});
test('pond: Havi dives in, stays a while peeking up, then climbs out and the water disappears',()=>{
  const a=startInteraction('pond',[300,350],pane,undefined,{random:()=>.5});
  const at=(seconds:number)=>sampleInteraction({...a,age:seconds});
  assert.equal(a.stay,21);assert.equal(at(0).pond!.alpha,0);assert.equal(at(1.2).visible,true);
  const peeks=pondPeeks(a.stay!);assert.ok(peeks.length>=2);
  assert.equal(at(pondStayStart+.5).visible,false,'under the water between peeks');
  const peek=at(pondStayStart+peeks[0]+.7);assert.equal(peek.visible,true);assert.equal(peek.peekUp,true);assert.equal(peek.waterline,a.pond![1]);
  assert.ok(inPondStay({...a,age:pondStayStart+1}));assert.ok(!pondPeeking({...a,age:pondStayStart+.5}),'no pulling him out while he is under');assert.ok(pondPeeking({...a,age:pondStayStart+peeks[0]+.7}));assert.ok(!inPondStay({...a,age:pondStayStart+a.stay!+.1}));
  assert.deepEqual(at(a.duration).position,a.to);assert.equal(at(a.duration).pond!.alpha,0);
  for(let i=0;i<=200;i++){const f=at(i/200*a.duration);assert.ok(f.position.every(Number.isFinite));assert.ok(f.pond!.alpha>=0&&f.pond!.alpha<=1);}
});
test('zoom remapping scales doodles and interactions around the page',()=>{
  const play={...createPlay(),scale:.55};beginVisit(play,'draw',0,null,()=>0);finishVisit(play,'draw');
  const point=play.marks[0].drawing.strokes[0][0];
  mapPlay(play,([x,y])=>[10+x*2,20+y*2],2);
  assert.deepEqual(play.marks[0].drawing.strokes[0][0],[10+point[0]*2,20+point[1]*2]);assert.equal(play.scale,1.1);
  const a=startInteraction('pond',[300,400],pane,undefined,{scale:1});mapInteraction(a,([x,y])=>[x*2,y*2],2);
  assert.deepEqual(a.from,[600,800]);assert.equal(a.scale,2);
});
test('land and tool motions settle at exact destinations and only the tool visit walks above the document',()=>{
  for(const kind of ['land','hop','surprise','tool'] as const){
    const a=startInteraction(kind,[300,350],pane,[400,100]);
    const initial=sampleInteraction(a),final=sampleInteraction({...a,age:a.duration});
    assert.deepEqual(initial.position,a.from);
    assert.deepEqual(final.position,kind==='tool'?a.from:a.to);
    assert.equal(final.scaleX,1);assert.equal(final.scaleY,1);
  }
  const p=inPane([-500,4000],pane);assert.ok(p[0]>=pane.x&&p[1]<pane.y+pane.h);
});
test('scroll rebasing preserves marks, eraser identity and interaction geometry without touching a notebook',()=>{
  const play=createPlay();beginVisit(play,'draw',0,null,()=>0);finishVisit(play,'draw');beginVisit(play,'erase',5,[300,400]);
  const original=play.marks[0],point=original.drawing.strokes[0][0];
  shiftPlay(play,-14,-90);
  assert.deepEqual(play.marks[0].drawing.strokes[0][0],[point[0]-14,point[1]-90]);
  assert.equal(play.erasing,play.marks[0]);assert.deepEqual(play.from,[286,310]);
  assert.deepEqual(original.drawing.strokes[0][0],point,'prior drawing snapshot is not mutated');
  const a=startInteraction('pond',[300,400],pane),p=a.pond!;shiftInteraction(a,-14,-90);
  assert.deepEqual(a.pond,[p[0]-14,p[1]-90]);assert.deepEqual(a.from,[286,310]);
});
test('back-tap reactions play out and settle back to normal size; C or D at random',()=>{
  assert.equal(startInteraction('rear',[300,350],pane,undefined,{random:()=>.2}).variant,'C');assert.equal(startInteraction('rear',[300,350],pane,undefined,{random:()=>.8}).variant,'D');
  for(const variant of ['C','D'] as const){
    const a=startInteraction('rear',[300,350],pane,undefined,{variant});
    const end=sampleInteraction({...a,age:a.duration});
    assert.equal(end.rear!.variant,variant);assert.ok(Math.abs(end.scaleX-1)<.01&&Math.abs(end.scaleY-1)<.01);
    assert.deepEqual(end.position,a.to);
  }
});
test('a back tap is most often just the pat (no face, he carries on), otherwise C or D',()=>{
  assert.equal(pickRear(()=>.1),'pat');assert.equal(pickRear(()=>.49),'pat');assert.equal(pickRear(()=>.6),'C');assert.equal(pickRear(()=>.9),'D');
  const counts={pat:0,C:0,D:0};for(let i=0;i<1000;i++)counts[pickRear(()=>i/1000)]++;
  assert.ok(counts.pat>counts.C&&counts.pat>counts.D);
});
