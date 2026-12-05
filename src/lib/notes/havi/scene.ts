// Shared Notes companion renderer. Temporary pixels never enter notebook data.
import { drawHaviFrame } from '@/components/HaviMascot';
import { type Drawing, type Point } from './doodles';
import { APPROACH, eraseSeconds, type HaviTool, type NotesScene, type Play } from './play';
import * as props from './props';
import { clamp, ease, sampleLife, transitionLife } from './life';
import type {InteractionPose,Rect} from './interaction';

export const W = 960, H = 620;
export const MOTION_PACE = .5;
export const NOTES_MOTION_PACE = .6;
export const NOTES_ACTOR_SCALE = .58;
/** Notes walking speed in logical units per second at actor scale .58 (about 60 CSS px per real second). */
const NOTES_WALK_SPEED = 100;
/** Logical seconds he stands at the toolbar to swap his own tool (back turned when it is above him). */
const FETCH = 2.2;
const CREASE='#78a85c', LIGHT='#cfe9b8', SHADE='#93c974', BODY_G='#a8d98a', INK='#111111';
// Steady walk: short ease in and out, constant speed in between, so long trips take more steps instead of gliding.
function walkProgress(t:number,total:number){
  const a=Math.min(.4,total/2);if(t<=0)return 0;if(t>=total)return 1;
  const v=1/(total-a);
  if(t<a)return v*t*t/(2*a);
  if(t>total-a)return 1-v*(total-t)*(total-t)/(2*a);
  return v*(t-a/2);
}
// The real app's press reaction: slam flat, spring tall, settle (HaviMascot squish curve).
export function squishScale(seconds:number){
  const p=Math.min(1,Math.max(0,seconds/.42));
  const sy=p<.22?1-p/.22*.45:p<.55?.55+(p-.22)/.33*.6:p<.8?1.15-(p-.55)/.25*.22:.93+(p-.8)/.2*.07;
  return {scaleX:1+(1-sy)*.35,scaleY:sy};
}
export const scenes = [
  { id: 'sneak', label: 'يتسلل', duration: 4, detail: 'يطل من خلف الحافة، ثم يمشي طبيعيًا نحو الصفحة.' },
  { id: 'write', label: 'يخربش', duration: 6, detail: 'يختار رسمة عشوائية، ثم ينتقل ويتركها على الصفحة.' },
  { id: 'draw', label: 'يرسم', duration: 6, detail: 'رسمة جديدة من مكتبة الأشكال، في مساحة أخرى.' },
  { id: 'heart', label: 'يرسم قلبًا ويخجل', duration: 6, detail: 'يرسم قلبًا ويختلس نظرة خجولة، ثم يغادر.' },
  { id: 'erase', label: 'يمسح', duration: 9, detail: 'يحرك ممحاته على الخربشة بحركات فرك صغيرة.' },
  { id: 'watch', label: 'يراقب من البطاقة', duration: 9, detail: 'يجلس بهدوء أعلى البطاقة، ويراقب الصفحة من مكانه.' },
  { id: 'tired', label: 'يتعب', duration: 6, detail: 'تثقل عيناه تدريجيًا، ويبقى فمه طبيعيًا.' },
  { id: 'hide', label: 'يختبئ', duration: 4, detail: 'يختبئ خلف الحافة، ثم يميل ليطل بجزئه العلوي فقط.' },
] as const;
export type SceneId = typeof scenes[number]['id'] | NotesScene;
const SEATED = new Set<string>(['bookdrop','coffee','laptop','chef']);
// Notes figure: Havi and his props painted at true pixel size (one unit per body pixel), then scaled by whole device pixels so edges stay sharp.
const FIG_X = 18, FIG_Y = 92, FIG_W = 84, FIG_H = 124;
let figure: HTMLCanvasElement | null = null;
export type Actor = { x: number; y: number; visible: boolean; back?: boolean };
function length(points: Point[]) {
  return points.slice(1).reduce((n,p,i) => n + Math.hypot(p[0]-points[i][0],p[1]-points[i][1]),0);
}
function partial(points: Point[], progress: number) {
  let remaining = length(points) * clamp(progress);
  const result = [points[0]];
  for (let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i], d=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if (remaining < d) { const p=d ? remaining/d : 0; result.push([a[0]+(b[0]-a[0])*p,a[1]+(b[1]-a[1])*p]); break; }
    result.push(b); remaining-=d;
  }
  return result as Point[];
}
// Deliberate pen-down bursts with a pause within each stroke and a lift between strokes.
function strokeTime(age: number, index: number, total: number) {
  const slot = total, local = age - index * slot;
  const active = local >= 0 && local < slot;
  const f = clamp(local / (slot * .74));
  const progress = f < .42 ? f / .42 * .48 : f < .56 ? .48 : .48 + (f-.56)/.44*.52;
  return { progress: clamp(progress), active, lifted: local > slot*.74 || (f >= .42 && f < .56) };
}
function drawDrawing(ctx: CanvasRenderingContext2D, drawing: Drawing, age: number, duration: number) {
  let tip = drawing.strokes[0][0], lifted = false;
  drawing.strokes.forEach((stroke,i) => {
    const state = strokeTime(age,i,duration/drawing.strokes.length);
    const points = partial(stroke,state.progress);
    if (state.progress > 0) {
      ctx.strokeStyle=drawing.color; ctx.lineWidth=drawing.width??2; ctx.lineCap='round'; ctx.lineJoin='round'; ctx.globalAlpha=drawing.alpha??1;
      ctx.beginPath(); ctx.moveTo(...points[0]); points.slice(1).forEach(p=>ctx.lineTo(...p)); ctx.stroke(); ctx.globalAlpha=1;
      tip=points[points.length-1];
    }
    if (state.active) {
      tip=points[points.length-1]; lifted=state.lifted;
      const slot=duration/drawing.strokes.length, local=age-i*slot;
      const next=drawing.strokes[i+1]?.[0];
      if(next&&local>slot*.74){
        const move=ease((local-slot*.74)/(slot*.26));
        tip=[tip[0]+(next[0]-tip[0])*move,tip[1]+(next[1]-tip[1])*move];
      }
    }
  });
  return { tip, lifted };
}
// One cached local rubbing route per temporary drawing; discarded drawings remain collectible.
const eraserTrails = new WeakMap<Drawing, Point[]>();
function eraserTrail(drawing: Drawing): Point[] {
  const cached=eraserTrails.get(drawing);if(cached)return cached;
  const path=drawing.strokes.flat();
  const trail=Array.from({length:391},(_,i)=>{
    const t=i/390*7,route=partial(path,i/390),p=route[route.length-1];
    return [p[0]+Math.sin(t*9)*3,p[1]+Math.cos(t*8)*2] as Point;
  });
  eraserTrails.set(drawing,trail);return trail;
}
// Havi's own pencil, pen or highlighter, held by his little green hand.
function drawTool(ctx: CanvasRenderingContext2D, kind: HaviTool, color: string, at: Point, angle: number) {
  ctx.save(); ctx.translate(at[0],at[1]); ctx.rotate(angle);
  if(kind==='highlighter'){
    ctx.fillStyle=color; ctx.fillRect(-3.5,-33,7,22);
    ctx.fillStyle='#4f5a52'; ctx.beginPath(); ctx.moveTo(-3.5,-11); ctx.lineTo(3.5,-11); ctx.lineTo(1.5,0); ctx.lineTo(-2.5,-2); ctx.closePath(); ctx.fill();
  }else if(kind==='pen'){
    ctx.fillStyle='#34413a'; ctx.fillRect(-2,-35,4,27);
    ctx.fillStyle=color; ctx.fillRect(-2,-35,4,5);
    ctx.fillStyle='#34413a'; ctx.beginPath(); ctx.moveTo(-2,-8); ctx.lineTo(2,-8); ctx.lineTo(0,0); ctx.closePath(); ctx.fill();
    ctx.fillStyle=color; ctx.fillRect(-1,-2,2,2);
  }else{
    ctx.fillStyle='#647a59'; ctx.fillRect(-2,-35,4,27);
    ctx.fillStyle='#d9b688'; ctx.beginPath(); ctx.moveTo(-2,-8); ctx.lineTo(2,-8); ctx.lineTo(0,0); ctx.closePath(); ctx.fill();
    ctx.fillStyle='#31392f'; ctx.fillRect(-1,-2,2,2);
  }
  ctx.fillStyle='#93c974'; ctx.fillRect(-4,-29,8,5); ctx.restore();
}
function tinyHeart(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save(); ctx.translate(x,y); ctx.scale(size/20,size/20);
  ctx.beginPath(); ctx.moveTo(0,9); ctx.bezierCurveTo(-19,-3,-8,-16,0,-7);
  ctx.bezierCurveTo(8,-16,19,-3,0,9); ctx.fill(); ctx.restore();
}

function paintPond(ctx:CanvasRenderingContext2D,pond:NonNullable<InteractionPose['pond']>){
  const [x,y]=pond.point;
  ctx.save();ctx.globalAlpha=pond.alpha;ctx.translate(x,y);ctx.scale(.35+.65*pond.alpha,.35+.65*pond.alpha);
  ctx.fillStyle='#b8d9ce';ctx.beginPath();ctx.ellipse(0,0,53,15,-.04,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#78b5ad';ctx.beginPath();ctx.ellipse(0,1,45,10,0,0,Math.PI*2);ctx.fill();
  ctx.strokeStyle='#e4f3e7';ctx.lineWidth=1.3;
  for(let i=0;i<3;i++){const p=(pond.phase*.7+i/3)%1;ctx.globalAlpha=pond.alpha*(1-p)*.8;ctx.beginPath();ctx.ellipse(0,0,12+p*32,3+p*7,0,0,Math.PI*2);ctx.stroke();}
  if(pond.phase>1.5&&pond.phase<3.8){
    for(let i=0;i<4;i++){const p=(pond.phase*1.2+i*.25)%1;ctx.globalAlpha=pond.alpha*(1-p)*.8;ctx.fillStyle='#78b5ad';ctx.beginPath();ctx.ellipse((i-1.5)*12,-4-Math.sin(p*Math.PI)*19,1.8,2.8,0,0,Math.PI*2);ctx.fill();}
  }
  ctx.restore();
  // A tap on the water while he is under: rings spread from the finger and a drop jumps up; Havi stays put.
  for(const tap of pond.taps??[]){
    const u=tap.age/1.2,[tx,ty]=tap.point;
    ctx.save();ctx.strokeStyle='#e4f3e7';ctx.lineWidth=1.4;
    for(const lag of [0,.25]){const v=clamp(u-lag);if(v<=0)continue;ctx.globalAlpha=pond.alpha*(1-v)*.9;ctx.beginPath();ctx.ellipse(tx,ty,3+v*24,1.2+v*6,0,0,Math.PI*2);ctx.stroke();}
    if(tap.age<.45){const h=Math.sin(tap.age/.45*Math.PI)*9;ctx.globalAlpha=pond.alpha*.85;ctx.fillStyle='#78b5ad';ctx.beginPath();ctx.ellipse(tx,ty-h,1.6,2.4,0,0,Math.PI*2);ctx.fill();}
    ctx.restore();
  }
}

// Tapped on his back (C or D at random). Sprite pixels are body pixels; p is the sprite cell size.
type Rear=NonNullable<InteractionPose['rear']>;
/** Which way he faces through the reaction: his back first, then a look over the shoulder, then front. */
function rearView({variant,t}:Rear):'back'|'three'|'front'{
  const [three,front]=variant==='C'?[.9,1.9]:[1,1.4];
  return t<three?'back':t<front?'three':'front';
}
function rearThree(sc:CanvasRenderingContext2D,p:number,{variant}:Rear){
  // Looking back over his shoulder: replace the plain three-quarter face.
  sc.fillStyle=BODY_G;sc.fillRect(10*p,8*p,13*p,7*p);sc.fillStyle=INK;
  if(variant==='D'){sc.fillRect(11*p,8*p,2*p,3*p);sc.fillRect(19*p,8*p,2*p,3*p);sc.fillStyle='#ffffff';sc.fillRect(11*p,8*p,p,p);sc.fillRect(19*p,8*p,p,p);sc.fillStyle=INK;sc.fillRect(15*p,12*p,2*p,2*p);sc.fillStyle='#f0a0a8';sc.fillRect(21*p,12*p,2*p,p);}
  else{sc.fillRect(10*p,8*p,2*p,p);sc.fillRect(12*p,9*p,p,p);sc.fillRect(11*p,10*p,2*p,2*p);sc.fillRect(20*p,8*p,2*p,p);sc.fillRect(19*p,9*p,p,p);sc.fillRect(19*p,10*p,2*p,2*p);sc.fillRect(15*p,13*p,3*p,p);sc.fillStyle=SHADE;sc.fillRect(22*p,11*p,2*p,2*p);}
}
function rearFront(sc:CanvasRenderingContext2D,p:number,{variant,t}:Rear,blink:number){
  sc.fillStyle=BODY_G;sc.fillRect(5*p,8*p,19*p,7*p);sc.fillStyle=INK;
  const h=Math.max(1,Math.round(3*(1-blink)));
  if(variant==='D'&&t<2){
    // Startled: round eyes, a small "o" mouth and pink cheeks.
    sc.fillRect(8*p,8*p,2*p,h*p);sc.fillRect(18*p,8*p,2*p,h*p);if(h>=2){sc.fillStyle='#ffffff';sc.fillRect(8*p,8*p,p,p);sc.fillRect(18*p,8*p,p,p);sc.fillStyle=INK;}
    sc.fillRect(13*p,12*p,2*p,2*p);sc.fillStyle='#f0a0a8';sc.fillRect(5*p,12*p,2*p,p);sc.fillRect(21*p,12*p,2*p,p);
  }else if(variant==='D'){
    // Then shy: the existing bashful look (side glance, tiny smile line), with fuller blush.
    const side=t%1.2<.6?-1:1,e=Math.max(1,Math.round(2*(1-blink)));sc.fillRect((8+side)*p,(12-e)*p,2*p,e*p);sc.fillRect((18+side)*p,(12-e)*p,2*p,e*p);
    sc.fillRect(13*p,14*p,2*p,p);sc.fillRect(12*p,13*p,p,p);sc.fillRect(15*p,13*p,p,p);sc.fillStyle='#efb4b2';sc.fillRect(5*p,12*p,3*p,2*p);sc.fillRect(21*p,12*p,3*p,2*p);
  }else{
    // Pouting: brows slanting in, flat eyes, a small turned-down mouth and one puffed cheek.
    sc.fillRect(7*p,8*p,2*p,p);sc.fillRect(9*p,9*p,p,p);sc.fillRect(19*p,8*p,2*p,p);sc.fillRect(18*p,9*p,p,p);
    sc.fillRect(8*p,10*p,2*p,2*p);sc.fillRect(18*p,10*p,2*p,2*p);sc.fillRect(13*p,13*p,3*p,p);sc.fillRect(12*p,14*p,p,p);sc.fillRect(16*p,14*p,p,p);
    sc.fillStyle=SHADE;sc.fillRect(20*p,12*p,3*p,2*p);
  }
}
/** The tap mark on his back, drawn in figure (body pixel) units. */
function tapStar(fc:CanvasRenderingContext2D,t:number){
  if(t<.35){const a=1-t/.35;fc.save();fc.globalAlpha=a;fc.fillStyle='#f2d94e';fc.fillRect(24,15,1,3);fc.fillRect(23,16,3,1);fc.fillStyle='#ffffff';fc.fillRect(27,13,1,1);fc.fillRect(26,19,1,1);fc.fillRect(28,16,1,1);fc.restore();}
}
/** Effects drawn in figure (body pixel) units: the tap mark, and D's springy lines. */
function rearFx(fc:CanvasRenderingContext2D,{variant,t}:Rear){
  tapStar(fc,t);
  if(variant==='D'&&t<1){fc.save();fc.globalAlpha=1-t;fc.fillStyle='#bdb8ab';const w=Math.round(Math.sin(t*22)*1);for(const [x,dir] of [[1,-1],[27,1]] as const){fc.fillRect(x+dir*(1+w),13,1,2);fc.fillRect(x+dir*(2+w),15,1,2);fc.fillRect(x+dir*(1+w),17,1,2);}fc.restore();}
}

export function paintScene(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement, id: SceneId,
  age: number, reduced: boolean, sample: string, pokeAge: number | null, ink: HTMLCanvasElement, play: Play, lifetime = age, pointer: Point | null = null, visible = true, surface?: { width:number; height:number; perch:Point; pace?:number; scale?:number; pane?:Rect; clear?:boolean; interaction?:InteractionPose; held?:boolean; pat?:number }): Actor {
  const width=surface?.width??W, height=surface?.height??H;
  const perch=surface?.perch??[740,94];
  const pane=surface?.pane;
  const peekX=surface?(pane?pane.x+pane.w:width)-40:850, peekY=surface?(pane?pane.y+pane.h:height)-130:296;
  const size=surface?.scale??.8;
  const t = reduced ? (id === 'heart' ? 8 : id === 'hide' ? 3 : id === 'tired' ? 4 : 0) : age * (surface?.pace??MOTION_PACE);
  const life=sampleLife(lifetime,reduced);
  // Notes mode (own kit): steady-speed walks whose length depends on distance, sizes follow the page zoom.
  const notes=!!play.tools&&!!surface, k=notes?size/NOTES_ACTOR_SCALE:1;
  // Prop scenes sit a little lower than the perch so the parachute stays on the paper.
  const seatOf=():Point=>{const a=pane??{x:0,y:0,w:width,h:height};return [Math.max(a.x+48*k,Math.min(a.x+a.w-48*k,perch[0])),perch[1]+30*k];};
  const wizardSpot=(drawing:Drawing):Point=>{const pts=drawing.strokes.flat(),ys=pts.map(q=>q[1]);return [Math.max(...pts.map(q=>q[0]))+40*k,(Math.min(...ys)+Math.max(...ys))/2-50*k];};
  if(notes&&play.from&&play.approach===undefined){
    const first=play.current?.drawing.strokes[0][0], rub=play.erasing?eraserTrail(play.erasing.drawing)[0]:null;
    const target:Point|null=first?[first[0]+44*k,first[1]-76*k]:play.erasing&&play.wizard?wizardSpot(play.erasing.drawing):rub?[rub[0]+38*k,rub[1]-62*k]:id==='watch'?perch:SEATED.has(id)?seatOf():id==='detective'?play.target??perch:null;
    const leg=(a:Point,b:Point)=>Math.max(APPROACH,Math.hypot(b[0]-a[0],b[1]-a[1])/(NOTES_WALK_SPEED*k));
    const fetch=play.current?.fetch;
    if(target&&fetch){play.split=leg(play.from,fetch);play.approach=play.split+FETCH+leg(fetch,target);}
    else play.approach=target?leg(play.from,target):APPROACH;
  }
  const approach=notes?play.approach??APPROACH:APPROACH;
  const arrival=transitionLife(t,approach,reduced);
  if(notes)arrival.progress=walkProgress(t,approach);
  const layer=ink.getContext('2d')!;
  layer.clearRect(0,0,ink.width,ink.height);
  if(surface?.clear!==false)ctx.clearRect(0,0,width,height);
  if(!surface){
  ctx.fillStyle='#edf0ed';ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#fffefa';ctx.fillRect(70,28,820,563);
  ctx.strokeStyle='#e2e5e0';ctx.strokeRect(70.5,28.5,819,562);
  ctx.strokeStyle='#edf0e9';
  for(let y=147;y<570;y+=35){ctx.beginPath();ctx.moveTo(108,y+.5);ctx.lineTo(852,y+.5);ctx.stroke();}
  ctx.fillStyle='#354b42';ctx.font='600 27px Georgia, serif';ctx.fillText('A little more curious.',117,98);
  ctx.font='15px Georgia, serif';ctx.fillStyle='#7b827d';ctx.fillText('Study notes / 01',117,126);
  ctx.fillStyle='#465449';ctx.font='italic 22px Georgia, serif';
  ctx.fillText('Small steps make room for big ideas.',118,198);
  ctx.fillText('One page, one thought at a time.',118,234);
  ctx.font='21px Georgia, serif';ctx.fillText('f(x) = x² + 2x + 1',118,283);
  ctx.font='17px sans-serif';ctx.fillText(sample.slice(-62),118,479,640);

  ctx.save();ctx.fillStyle='#f5f6f1';ctx.fillRect(640,160,180,92);
  ctx.strokeStyle='#dde3d9';ctx.strokeRect(640.5,160.5,179,91);
  ctx.textAlign='right';ctx.direction='rtl';ctx.fillStyle='#425548';ctx.font='16px sans-serif';ctx.fillText('خطة المراجعة',802,196);
  ctx.fillStyle='#657265';ctx.font='13px sans-serif';ctx.fillText('خطوة واحدة كل مرة',802,224);ctx.restore();
  }
  if(!visible)return {x:0,y:0,visible:false};

  let x=690,y=315,activity='hang',lean=0;
  let tip: Point | null=null, lifted=false, erasing=false, peek=false, shy=false, pleased=-1, carry=false, walkFrom:Point|null=null, segFrom:Point|null=play.from, walkMove=arrival.progress, fetching=-1, magic=-1;
  const mark=play.current, erasingMark=play.erasing;
  if(mark&&!play.cancelled){
    const drawingAge=reduced?mark.seconds:t-approach;
    const result=drawDrawing(layer,mark.drawing,drawingAge,mark.seconds);
    tip=result.tip;lifted=result.lifted||drawingAge>=mark.seconds;
    x=tip[0]+44*k;y=tip[1]-76*k;
    shy=mark.shape==='heart'&&drawingAge>=mark.seconds;
    if(shy)tip=null;
    else if(play.tools&&drawingAge>=mark.seconds){pleased=drawingAge-mark.seconds;tip=[tip[0]-6,tip[1]-14];}
  }else if(erasingMark&&play.wizard){
    // Wizard erase: a wave of the wand, then the doodle fades out in sparkles.
    const elapsed=reduced?eraseSeconds(play):Math.max(0,t-approach);magic=clamp((elapsed-1)/2.5);
    drawDrawing(layer,erasingMark.drawing,100,1);
    if(magic>0){const pts=erasingMark.drawing.strokes.flat(),xs=pts.map(q=>q[0]),ys=pts.map(q=>q[1]);
      layer.save();layer.globalCompositeOperation='destination-out';layer.globalAlpha=magic;layer.fillRect(Math.min(...xs)-6,Math.min(...ys)-6,Math.max(...xs)-Math.min(...xs)+12,Math.max(...ys)-Math.min(...ys)+12);layer.restore();}
    [x,y]=wizardSpot(erasingMark.drawing);
  }else if(erasingMark){
    erasing=true;
    const rub=eraseSeconds(play),elapsed=reduced?rub:Math.max(0,t-approach);
    const trail=eraserTrail(erasingMark.drawing);
    const end=Math.floor(clamp(elapsed/rub)*(trail.length-1));
    // Erase only this mark's layer; unrelated drawings remain untouched.
    drawDrawing(layer,erasingMark.drawing,100,1);
    layer.save();layer.globalCompositeOperation='destination-out';layer.lineWidth=Math.max(14,23*(play.scale??1));layer.lineCap='round';layer.beginPath();
    for(let i=0;i<=end;i++){const p=trail[i];if(!i)layer.moveTo(...p);else layer.lineTo(...p);}
    layer.stroke();layer.restore();
    tip=trail[end];
    const bounds=erasingMark.drawing.strokes.flat();
    x=Math.max(...bounds.map(p=>p[0]))+45;
    y=Math.max(...bounds.map(p=>p[1]))-65;
    if(play.tools){
      // Small Notes doodles: his body drifts slowly with a smoothed eraser path, staying close without jitter.
      const from=Math.max(0,end-90),window=trail.slice(from,end+1);
      const avg=window.reduce((n,p)=>[n[0]+p[0]/window.length,n[1]+p[1]/window.length],[0,0]);
      x=avg[0]+38*k;y=avg[1]-62*k;
    }
    if(elapsed>=rub)tip=null;
  }else if(id==='sneak'&&notes){
    // Walk in from the paper's edge (the layer clips him to the paper), then settle at the perch.
    const start:Point=[(pane?pane.x+pane.w:width)+30*k,perch[1]];
    const total=Math.max(APPROACH,(start[0]-perch[0])/(NOTES_WALK_SPEED*k)),move=walkProgress(t,total);
    x=start[0]+(perch[0]-start[0])*move;y=perch[1];if(move<1){activity='walk';walkFrom=perch;play.from=start;}
  }else if(id==='sneak'){
    if(t<1.4){x=peekX;y=peekY;peek=true;}
    else{const progress=ease((t-1.4)/2.5);x=peekX-(surface?120:170)*progress;y=peekY+19+Math.abs(Math.sin(t*6));activity='walk';}
  }else if(id==='hide'){
    if(t<1){x=peekX-130+205*ease(t);y=peekY+19;activity='walk';}
    else{x=peekX+75-75*ease((t-1.3)/1.3);y=peekY;peek=true;}
  }else if(notes&&id==='parachute'){
    // First visit: floats down onto the paper, lands, the canopy folds away.
    const seat=seatOf(),fall=clamp(t/4.2);[x,y]=seat;y-=240*k*(1-fall)*(1-fall);x+=Math.sin(t*1.6)*4*k*(1-fall);
  }else if(notes&&SEATED.has(id)){[x,y]=seatOf();}
  else if(notes&&id==='detective'){[x,y]=play.target??perch;}
  else if(id==='watch'){[x,y]=perch;}
  else if(id==='tired'){[x,y]=surface?perch:[600,190];}
  // Walk between spots before touching the pen/eraser to the page.
  if(mark?.fetch&&play.split!==undefined&&t<approach&&!reduced&&play.from){
    // Toolbar visit: walk to the toolbar, stand facing it while he swaps his own tool, then walk to the drawing spot.
    const a1=play.split,a2=approach-a1-FETCH,target:Point=[x,y],stand=mark.fetch;
    activity='walk';tip=null;
    if(t<a1){walkMove=walkProgress(t,a1);segFrom=play.from;walkFrom=stand;x=play.from[0]+(stand[0]-play.from[0])*walkMove;y=play.from[1]+(stand[1]-play.from[1])*walkMove;}
    else if(t<a1+FETCH){fetching=t-a1;[x,y]=stand;activity='hang';carry=fetching>1.3;}
    else{walkMove=walkProgress(t-a1-FETCH,a2);segFrom=stand;walkFrom=target;x=stand[0]+(target[0]-stand[0])*walkMove;y=stand[1]+(target[1]-stand[1])*walkMove;carry=true;}
  }else if((mark||erasingMark)&&t<approach&&!reduced&&play.from){
    const move=arrival.progress;
    const steps=Math.max(2,Math.round(Math.hypot(x-play.from[0],y-play.from[1])/26));
    walkFrom=[x,y];
    x=play.from[0]+(x-play.from[0])*move;y=play.from[1]+(y-play.from[1])*move-(surface&&!notes?Math.abs(Math.sin(move*Math.PI*steps))*2.4:0);
    activity='walk';tip=null;carry=!!mark&&!!mark.tool;
  }
  // Staying in the same seat is not a walk: no stepping in place.
  const dest:Point|null=id==='watch'?perch:notes&&(SEATED.has(id)||id==='detective')?[x,y]:null;
  if(dest&&play.from&&t<approach&&!reduced&&Math.hypot(dest[0]-play.from[0],dest[1]-play.from[1])>4){
    const move=arrival.progress,steps=Math.max(2,Math.round(Math.hypot(dest[0]-play.from[0],dest[1]-play.from[1])/26));
    walkFrom=dest;
    x=play.from[0]+(dest[0]-play.from[0])*move;y=play.from[1]+(dest[1]-play.from[1])*move-(surface&&!notes?Math.abs(Math.sin(move*Math.PI*steps))*2.4:0);
    activity='walk';
  }
  // Composite the other marks after the local erase mask, so they cannot be rubbed away.
  for(const saved of play.marks){
    if(saved.id!==erasingMark?.id)drawDrawing(layer,saved.drawing,100,1);
  }
  const fleeing=pokeAge!==null;
  let sx=1,sy=1,melt=0;
  // Prop scenes: landing squash, and melting flat under the book before he sleeps.
  const local=id==='parachute'?t:t-approach;
  if(notes&&!reduced&&id==='parachute'&&t>4.2&&t<4.7){const b=Math.sin((t-4.2)/.5*Math.PI)*.12;sx=1+b*.5;sy=1-b;}
  if(notes&&!reduced&&id==='bookdrop'){
    // Squash on impact, then the flat melted body while he sleeps, then spring back up.
    melt=local>=4.9&&local<21?1:0;
    const squash=local>=4.5&&local<4.9?ease((local-4.5)/.4):local>=21&&local<22.5?1-ease((local-21)/1.5):0;
    sx=1+.25*squash;sy=1-.4*squash;
  }
  if(fleeing){
    layer.clearRect(0,0,ink.width,ink.height);tip=null;shy=false;peek=false;
    if(play.from){x=play.from[0];y=play.from[1];}
    if(pokeAge<.42){const p=pokeAge/.42;sy=p<.25?1-p*1.8:.55+.45*ease((p-.25)/.75);sx=1+(1-sy)*.5;activity='squish';}
    else{x+=320*ease((pokeAge-.42)/.8);activity='walk';}
  }
  const pose=surface?.interaction;
  // A small proud bounce right after finishing a drawing.
  if(pleased>=0&&!reduced){const u=clamp(pleased/.5);const b=Math.sin(u*Math.PI)*.06;sy=1+b;sx=1-b*.5;y-=Math.sin(u*Math.PI)*2;}
  // Patted on his back: a quick squash, and whatever he was doing carries on.
  const pat=notes&&!pose&&surface?.pat!==undefined?surface.pat:undefined;
  if(pat!==undefined){const b=Math.sin(clamp(pat/.4)*Math.PI);sy*=1-.12*b;sx*=1+.08*b;}
  if(pose){[x,y]=pose.position;sx=pose.scaleX;sy=pose.scaleY;lean=pose.rotate;activity=pose.walk?'walk':'hang';tip=null;shy=false;peek=false;pleased=-1;carry=false;walkFrom=null;fetching=-1;}
  if(surface?.held)activity='squish';
  ctx.drawImage(ink,0,0);
  if(pose?.pond)paintPond(ctx,pose.pond);
  // Never use the old peek sprite's straight horizontal body cut.
  if(peek){activity='hang';lean=-.3;}
  drawHaviFrame(sprite,activity,reduced?0:Math.floor(lifetime*(surface?12:8)));
  const sc=sprite.getContext('2d')!,p=3;
  const noticesPointer=!reduced&&pointer&&Math.hypot(pointer[0]-x,pointer[1]-(y+36*k))<150*k;
  // Notes: his back shows only on purpose: walking up the page, facing the toolbar to swap his tool, or a rare quiet gaze.
  let view:'front'|'three'|'back'='front',stepDy=0;
  const rear=notes?pose?.rear:undefined;
  if(rear)view=rearView(rear);
  if(notes&&!pose&&!surface?.held&&!reduced){
    if(activity==='walk'&&walkFrom&&segFrom){
      const vx=walkFrom[0]-segFrom[0],vy=walkFrom[1]-segFrom[1];
      if(vy<0&&-vy>Math.abs(vx)*.6)view=walkMove<.06||walkMove>.94?'three':'back';
    }else if(fetching>=0){
      const facing=mark?.fetchFacing??'up',edge=fetching<.25||fetching>FETCH-.3;
      view=facing==='up'?(edge?'three':'back'):facing==='side'?'three':'front';
    }else if(id==='watch'&&activity==='hang'&&!noticesPointer&&play.gazeAt!==undefined){
      const g=t-approach-play.gazeAt;
      if(g>=0&&g<4)view=g<.3||g>3.7?'three':'back';
    }
  }
  if(notes&&activity==='walk'&&!reduced){
    // Real steps: a foot lifts off the ground and the body rises a pixel on that beat (original stubby legs, no outline).
    // Three steps per second keeps each stride short for his stubby legs.
    const f=Math.floor(lifetime*6)%4,lift=f===1?'r':f===3?'l':null,dir=walkFrom&&segFrom?Math.sign(walkFrom[0]-segFrom[0]):0;
    stepDy=lift?-1:0;
    sc.clearRect(6*p,19*p,17*p,4*p);sc.fillStyle=INK;sc.fillRect(6*p,19*p,p,p);sc.fillRect(9*p,19*p,6*p,p);sc.fillRect(17*p,19*p,6*p,p);
    for(const [side,fx] of [['l',7],['r',18]] as const){
      const up=lift===side;sc.fillStyle=up?SHADE:BODY_G;sc.fillRect((fx+(up?dir:0))*p,20*p,3*p,(up?1:2-stepDy)*p);
    }
  }
  if(view!=='front'){
    sc.fillStyle=BODY_G;sc.fillRect(5*p,8*p,19*p,7*p);
    if(view==='three'){sc.fillStyle=INK;sc.fillRect(11*p,9*p,2*p,3*p);sc.fillRect(19*p,9*p,2*p,3*p);sc.fillRect(15*p,13*p,3*p,p);sc.fillStyle=SHADE;sc.fillRect(3*p,8*p,p,10*p);sc.fillRect(2*p,12*p,p,6*p);if(rear)rearThree(sc,p,rear);}
    else{
      // B2 (owner's pick): a small crease with two softly lit round cheeks.
      sc.fillStyle=CREASE;sc.fillRect(14*p,16*p,p,3*p);sc.fillRect(13*p,15*p,p,p);sc.fillRect(15*p,15*p,p,p);
      sc.fillStyle=LIGHT;sc.fillRect(9*p,15*p,2*p,p);sc.fillRect(8*p,16*p,p,p);sc.fillRect(18*p,15*p,2*p,p);sc.fillRect(17*p,16*p,p,p);
      sc.fillStyle=SHADE;sc.fillRect(11*p,18*p,2*p,p);sc.fillRect(16*p,18*p,2*p,p);
      // Reaching up to the toolbar for his tool.
      if(fetching>=.8&&fetching<1.5){const up=Math.round(Math.sin((fetching-.8)/.7*Math.PI)*2);sc.fillStyle=INK;sc.fillRect(21*p,(4-up)*p,3*p,p);sc.fillRect(23*p,(5-up)*p,p,(3+up)*p);sc.fillStyle=BODY_G;sc.fillRect(21*p,(5-up)*p,2*p,(3+up)*p);}
    }
  }
  if(activity==='hang'&&view==='front'){
    sc.fillStyle=BODY_G;sc.fillRect(5*p,8*p,19*p,7*p);
    sc.fillStyle=INK;
    const sleepy=id==='tired'&&!pose?clamp(t/3):0;
    const eyeH=Math.max(1,Math.round((3-sleepy*2)*(1-life.blink)));
    if(rear){rearFront(sc,p,rear,life.blink);}
    else if(notes&&!pose&&!mark&&(id==='parachute'||SEATED.has(id)||id==='detective')){
      // Prop scene faces, built from the owner's picks (7A, 1B, 8B-style closed eyes, 5C).
      const h=Math.max(1,Math.round(3*(1-life.blink)));
      const eyes=(ex:number,ey:number,eh:number)=>{sc.fillRect(ex*p,ey*p,2*p,eh*p);sc.fillRect((ex+10)*p,ey*p,2*p,eh*p);if(eh>=2){sc.fillStyle='#ffffff';sc.fillRect(ex*p,ey*p,p,p);sc.fillRect((ex+10)*p,ey*p,p,p);sc.fillStyle=INK;}};
      const closed=()=>{sc.fillRect(7*p,11*p,3*p,p);sc.fillRect(18*p,11*p,3*p,p);};
      const dot=()=>sc.fillRect(13*p,13*p,2*p,p);
      if(id==='parachute'){eyes(8,9,h);dot();}
      else if(id==='bookdrop'){if(local<4.4)eyes(8,8,h);else closed();dot();}
      else if(id==='coffee'){const sip=(local%4)>2.4&&(local%4)<3.4;if(sip)closed();else eyes(7,9,h);dot();}
      else if(id==='laptop'){eyes(9,10,Math.min(2,h));dot();}
      else if(id==='detective'){sc.fillRect(9*p,9*p,2*p,h*p);if(h>=2){sc.fillStyle='#ffffff';sc.fillRect(9*p,9*p,p,p);sc.fillStyle=INK;}sc.fillRect(19*p,10*p,2*p,p);dot();}
      else{sc.fillRect(7*p,10*p,4*p,p);sc.fillRect(8*p,11*p,2*p,p);sc.fillRect(17*p,10*p,4*p,p);sc.fillRect(18*p,11*p,2*p,p);sc.fillRect(13*p,13*p,3*p,p);sc.fillRect(16*p,12*p,p,p);sc.fillStyle='#f0a0a8';sc.fillRect(5*p,12*p,2*p,p);sc.fillRect(21*p,12*p,2*p,p);}
    }else if(shy){
      // A brief bashful side glance and tiny smile, not closed cartoon eyes or red face bars.
      const side=life.lookX||-1;
      const shyEyes=Math.max(1,Math.round(2*(1-life.blink)));
      const shyY=Math.min(10,12-shyEyes);
      sc.fillRect((8+side)*p,shyY*p,2*p,shyEyes*p);sc.fillRect((18+side)*p,shyY*p,2*p,shyEyes*p);
      sc.fillRect(13*p,14*p,2*p,p);sc.fillRect(12*p,13*p,p,p);sc.fillRect(15*p,13*p,p,p);
      sc.fillStyle='#efb4b2';sc.fillRect(6*p,13*p,2*p,p);sc.fillRect(21*p,13*p,2*p,p);
      sc.fillStyle='#93c974';sc.fillRect(11*p,17*p,3*p,2*p);sc.fillRect(15*p,17*p,3*p,2*p);
    }else if(notes&&!mark&&!pose){
      // Owner-picked faces: 7A patient (default), 1B curious (pen nearby), 8B sleepy (normal mouth), 5C playful (erasing).
      const dot=()=>{sc.fillRect(13*p,13*p,2*p,p);};
      const shine=(ex:number,ey:number,h:number,side:number)=>{if(h>=2){sc.fillStyle='#ffffff';sc.fillRect((ex+side)*p,ey*p,p,p);sc.fillStyle=INK;}};
      if(erasingMark){
        sc.fillRect(7*p,10*p,4*p,p);sc.fillRect(8*p,11*p,2*p,p);sc.fillRect(17*p,10*p,4*p,p);sc.fillRect(18*p,11*p,2*p,p);
        sc.fillRect(13*p,13*p,3*p,p);sc.fillRect(16*p,12*p,p,p);
        sc.fillStyle='#f0a0a8';sc.fillRect(5*p,12*p,2*p,p);sc.fillRect(21*p,12*p,2*p,p);
      }else if(sleepy>.5){
        sc.fillRect(7*p,11*p,3*p,p);sc.fillRect(17*p,10*p,3*p,p);sc.fillRect(18*p,11*p,2*p,p);sc.fillRect(12*p,13*p,4*p,p);
      }else if(noticesPointer){
        const g=Math.sign(pointer![0]-x)||1,h=Math.max(1,Math.round(3*(1-life.blink)));
        sc.fillRect((8+g)*p,9*p,2*p,h*p);sc.fillRect((18+g)*p,9*p,2*p,h*p);shine(8+g,9,h,0);shine(18+g,9,h,0);dot();
      }else{
        const g=life.lookX,eyeY=Math.min(9+life.lookY,12-eyeH),side=g<0?1:0;
        sc.fillRect((8+g)*p,eyeY*p,2*p,eyeH*p);sc.fillRect((18+g)*p,eyeY*p,2*p,eyeH*p);shine(8+g,eyeY,eyeH,side);shine(18+g,eyeY,eyeH,side);
        dot();
        if(id==='watch'&&life.chin>.2){sc.fillStyle='#93c974';sc.fillRect(10*p,15*p,3*p,2*p);sc.fillRect(9*p,16*p,2*p,2*p);}
      }
    }else{
      // Peeking out of the pond: eyes up, glancing one way then the other.
      const peekUp=!!pose?.peekUp;
      const glance=peekUp?(Math.sin(lifetime*2.6)>0?1:-1):noticesPointer?Math.sign(pointer![0]-x):mark||erasingMark||peek?-1:life.lookX;
      const requestedEyeY=peekUp?8:noticesPointer?9+Math.sign(pointer![1]-(y+36)):mark||erasingMark?10:9+life.lookY;
      // Keep a full green row between the eyes and mouth, even during down-glances.
      const eyeY=Math.min(requestedEyeY,12-eyeH);
      sc.fillRect((8+glance)*p,eyeY*p,2*p,eyeH*p);sc.fillRect((18+glance)*p,eyeY*p,2*p,eyeH*p);
      // Normal mouth stays unchanged during tiredness.
      sc.fillRect(12*p,13*p,4*p,p);
      // The smile is cancelled in Notes for now (owner); the shy face keeps its own look.
      if(!notes&&(pose?.happy||pleased>=0)){sc.fillStyle=BODY_G;sc.fillRect(12*p,13*p,4*p,2*p);sc.fillStyle=INK;sc.fillRect(12*p,13*p,p,p);sc.fillRect(15*p,13*p,p,p);sc.fillRect(13*p,14*p,2*p,p);}
      if(pose&&Math.abs(pose.wave)>.05){sc.fillStyle='#93c974';sc.fillRect(3*p,(10-Math.round(pose.wave*3))*p,3*p,2*p);sc.fillRect(5*p,12*p,2*p,2*p);}
      if(id==='watch'&&!pose&&life.chin>.2){
        sc.fillStyle='#93c974';sc.fillRect(10*p,15*p,3*p,2*p);sc.fillRect(9*p,16*p,2*p,2*p);
      }
    }
    // The eyes move while his seated body stays grounded. Feet occasionally shift by a pixel.
  if(id==='watch'&&!pose&&!reduced&&Math.abs(life.feet)>.65&&view==='front'){
      sc.clearRect(0,20*p,sprite.width,3*p);
      const offset=life.feet>0?1:-1;
      sc.fillStyle='#93c974';sc.fillRect((7+offset)*p,20*p,3*p,2*p);sc.fillRect((18-offset)*p,20*p,3*p,2*p);
    }
  }
  if(notes){
    ctx.save();ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
    if(pose?.waterline!==undefined){ctx.beginPath();ctx.rect(0,0,width,pose.waterline);ctx.clip();}
    if(pose?.visible!==false){
      figure??=document.createElement('canvas');if(figure.width!==FIG_W){figure.width=FIG_W;figure.height=FIG_H;}
      const fc=figure.getContext('2d')!;fc.setTransform(1,0,0,1,0,0);fc.clearRect(0,0,FIG_W,FIG_H);fc.imageSmoothingEnabled=false;
      fc.save();fc.translate(FIG_X,FIG_Y+stepDy);
      if(melt>=1)props.meltedBody(fc,local);else fc.drawImage(sprite,0,0,28,23);
      if(rear)rearFx(fc,rear);else if(pat!==undefined)tapStar(fc,pat);
      if(!pose&&!surface?.held&&!reduced){
        if(id==='parachute'){const drift=Math.max(0,local-4.6);props.parachute(fc,14+drift*6,-6-drift*2,[[1,4],[26,4]],1-drift);if(local<4.8)props.raisedArms(fc);}
        else if(id==='bookdrop'&&local>=0){
          const rest=-2,descent=clamp(local/4),squash=local>=4.5?ease((local-4.5)/.4):0;
          const bookY=local<4?-70+(rest-8+70)*(1-(1-descent)*(1-descent)):local<4.5?rest-8+8*((local-4)/.5)**2:local<21?rest+(8-rest)*squash:8-(local-21)*6;
          const gone=Math.max(0,local-21);
          if(local<5){const lift=Math.max(0,local-4);props.parachute(fc,14+lift*6,bookY-8-lift*12,[[-1,bookY],[29,bookY]],1-lift);}
          fc.save();fc.globalAlpha=1-clamp(gone/1.5);props.bigBook(fc,-3+gone*12,bookY);fc.restore();
          if(local>=5.4&&local<21)props.sleepZ(fc,local);
        }else if(id==='coffee'){const sip=(local%4)>2.4&&(local%4)<3.4;props.mug(fc,-4,sip?9:11,local);}
        else if(id==='laptop'&&local>=0){
          const land=clamp(local/3),ly=local<3?-50+64*(1-(1-land)*(1-land)):14,leave=Math.max(0,local-16);
          // The canopy lets go before the laptop reaches his face, then drifts off.
          if(local<2.6){const off=Math.max(0,local-1.6);props.parachute(fc,14+off*14,ly-9-off*12,[[4,ly],[24,ly]],1-off);}
          fc.save();fc.globalAlpha=1-clamp(leave/1.5);props.laptop(fc,6,ly);
          if(local>3.4&&local<16)props.laptopHands(fc,6,ly,Math.floor(local*6)%2);
          fc.restore();if(play.combo)props.mug(fc,-4,11,local);
        }
        else if(id==='detective'){props.detectiveHat(fc);props.magnifier(fc,local);}
        else if(id==='chef'){props.chefHat(fc);props.pan(fc,local);}
        else if(erasingMark&&play.wizard){props.wizardHat(fc);props.wand(fc,t,-.9+Math.sin(t*3)*.5);}
      }
      fc.restore();
      // Pivot: body pixel (14,20) sits at (x, y+60k). Whole device pixels per body pixel keep it crisp at any zoom.
      const m=ctx.getTransform(),dpr=Math.hypot(m.a,m.b)||1,unit=Math.max(1,Math.round(3*size*dpr)),ux=unit*sx,uy=unit*sy;
      const px0=x,py0=y+60*k,devX=m.a*px0+m.c*py0+m.e,devY=m.b*px0+m.d*py0+m.f;
      ctx.setTransform(1,0,0,1,0,0);ctx.imageSmoothingEnabled=false;
      ctx.drawImage(figure,Math.round(devX-(FIG_X+14)*ux),Math.round(devY-(FIG_Y+20)*uy),Math.round(FIG_W*ux),Math.round(FIG_H*uy));
    }
    ctx.restore();
  }else{
  ctx.save();ctx.beginPath();if(surface)ctx.rect(0,0,width,height);else ctx.rect(72,29,816,560);ctx.clip();
  if(pose?.waterline!==undefined){ctx.beginPath();ctx.rect(0,0,width,pose.waterline);ctx.clip();}
  // Foreground geometry alone hides the lower body. Never crop the head with a second mask.
  ctx.translate(x,y+60*k);ctx.rotate(lean);ctx.scale(size*sx,size*sy);ctx.imageSmoothingEnabled=false;
  if(stepDy)ctx.translate(0,stepDy*p);
  // Breathing expands above the foot pivot; no floating or shaking along the brush path.
  const acting=!fleeing;
  const settling=!!play.from&&(!!mark||!!erasingMark||id==='watch');
  ctx.translate(0,9);
  ctx.scale(acting?life.scaleX*(settling?arrival.scaleX:1):1,acting?life.scaleY*(settling?arrival.scaleY:1):1);
  ctx.translate(0,-9+(acting?life.headY:0));
  if(pose?.visible!==false)ctx.drawImage(sprite,-42,-60,84,69);
  ctx.restore();
  }
  // Sparkles rise from the doodle as the wand makes it fade.
  if(magic>0&&magic<1&&erasingMark){const pts=erasingMark.drawing.strokes.flat();ctx.save();ctx.fillStyle='#f2d94e';
    for(let i=0;i<10;i++){const q=pts[Math.floor(i*pts.length/10)];ctx.globalAlpha=(1-magic)*.9;ctx.fillRect(q[0]+Math.sin(i*7)*4,q[1]-magic*14-(i%3)*3,2*k,2*k);}ctx.restore();}
  if(pose?.surprise){ctx.save();ctx.strokeStyle='#526b58';ctx.lineWidth=1.5;for(let i=0;i<3;i++){ctx.beginPath();ctx.moveTo(x+(i-1)*9*k,y+10*k);ctx.lineTo(x+(i-1)*13*k,y+2*k);ctx.stroke();}ctx.restore();}
  if(tip&&!fleeing&&!shy){
    if(erasing){
      ctx.fillStyle='#e9b2b9';ctx.fillRect(tip[0]-9,tip[1]-5,18,10);
      ctx.fillStyle='#f8e6dd';ctx.fillRect(tip[0]-9,tip[1]-5,6,10);
      ctx.fillStyle='#93c974';ctx.fillRect(tip[0]+5,tip[1]-9,5,6);
      ctx.fillStyle='#b5c3aa';for(let i=0;i<4;i++)ctx.fillRect(tip[0]-15-i*5,tip[1]+8+Math.sin(t*9+i)*2,2,2);
    }else{
      // The tool tip is the actual newest stroke point, not a decorative bob nearby.
      drawTool(ctx,mark?.tool??'pencil',mark?.drawing.color??'#547459',[tip[0],tip[1]-(lifted?7:0)],.65);
    }
  }
  // While walking to a free spot he carries the tool he chose.
  if(carry&&mark?.tool&&!fleeing&&fetching>=0)drawTool(ctx,mark.tool,mark.drawing.color,[x+16*k,y+64*k],.5);
  else if(carry&&mark?.tool&&!fleeing&&view==='front')drawTool(ctx,mark.tool,mark.drawing.color,[x-38*k,y+66*k],1);
  if(shy&&!fleeing){
    ctx.fillStyle='#ce8792';
    for(let i=0;i<2;i++){
      const u=reduced?.35+i*.3:((t-approach-(mark?.seconds??0))*.25+i*.5)%1;
      ctx.globalAlpha=(1-u)*.8;tinyHeart(ctx,x-16+i*14+Math.sin(u*4+i)*5,y+5-u*58,7+u*3);
    }ctx.globalAlpha=1;
  }
  if(id==='tired'&&!pose&&!fleeing){
    for(let i=0;i<3;i++){const u=reduced?.4+i*.15:(t*.5+i*.32)%1;ctx.globalAlpha=.5*(1-u);ctx.fillStyle='#93a09b';ctx.beginPath();ctx.arc(x-16+i*13+Math.sin(u*7)*6,y-8-u*60,4+u*9,0,Math.PI*2);ctx.fill();}ctx.globalAlpha=1;
  }
  if(surface){
    if(peek){const edge=pane?pane.x+pane.w:width;ctx.fillStyle='#dce3d9';ctx.beginPath();ctx.moveTo(edge,peekY+42);ctx.lineTo(edge-84,peekY+74);ctx.lineTo(edge,peekY+106);ctx.closePath();ctx.fill();}
  }else{
  ctx.fillStyle='#edf0ed';ctx.fillRect(890,28,70,563);
  // A real foreground fold hides the body; the head leans out above its diagonal edge.
  ctx.fillStyle='#dce3d9';ctx.beginPath();ctx.moveTo(890,338);ctx.lineTo(806,370);ctx.lineTo(890,402);ctx.closePath();ctx.fill();
  }
  return{x,y:y+5*k,visible:pose?.visible!==false&&x<(surface?width-10:930)&&(!fleeing||pokeAge<1.2),back:view==='back'};
}
