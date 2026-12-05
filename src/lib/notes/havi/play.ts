import { DOODLES, placeDoodle, type Drawing, type Point } from './doodles';
/** Notes-only prop scenes (owner-approved): parachute entry, book melt and sleep, coffee, laptop, detective, chef. */
export type NotesScene = 'parachute'|'bookdrop'|'coffee'|'laptop'|'detective'|'chef';
export type Action = 'sneak'|'write'|'draw'|'heart'|'erase'|'watch'|'tired'|'hide'|NotesScene;
const NOTES_SCENE_SECONDS:Record<NotesScene,number>={parachute:6,bookdrop:24,coffee:14,laptop:18,detective:11,chef:13};
export type HaviTool = 'pencil'|'pen'|'highlighter';
export type Mark = {id:number;shape:string;label:string;slot:number;drawing:Drawing;born:number;seconds:number;at?:Point;tool?:HaviTool;fetch?:Point;fetchFacing?:'up'|'down'|'side'};
/** scale/tools are opt-in: Notes shrinks doodles and lets Havi use his own kit; the preview keeps its defaults. */
export type Play = {marks:Mark[];current:Mark|null;erasing:Mark|null;from:Point|null;lastShape:string;serial:number;cancelled:boolean;scale?:number;tools?:boolean;lastTool?:HaviTool;approach?:number;split?:number;gazeAt?:number;wizard?:boolean;target?:Point;combo?:boolean};
// Havi's own kit. Never the user's toolbar or saved tool looks.
const KIT:Record<HaviTool,{colors:readonly string[];width:number;alpha:number}>={
  pencil:{colors:['#5f6a61'],width:1.5,alpha:.85},
  pen:{colors:['#547459','#3f6d8c','#8a6a9e'],width:1.8,alpha:1},
  highlighter:{colors:['#f2ce4f','#9fd7b5'],width:5,alpha:.55},
};
export const SPOTS: readonly Point[] = [[430,325],[650,380],[250,500],[620,500]];
export const APPROACH=1.2;
/** Rubbing time; Notes doodles are small, so they need less of it. */
export const eraseSeconds=(play:Play)=>play.tools?(play.wizard?4:4.5):7;
export function createPlay():Play {return {marks:[],current:null,erasing:null,from:null,lastShape:'',serial:0,cancelled:false};}
export function beginVisit(play:Play,action:Action,now:number,from:Point|null,random= Math.random,forced?:string, spots:readonly Point[]=SPOTS, blocked:Point|null=null):Action {
  play.from=from;play.current=null;play.erasing=null;play.cancelled=false;play.approach=undefined;play.split=undefined;play.gazeAt=undefined;play.wizard=false;play.target=undefined;play.combo=false;
  if(action==='write'||action==='draw'||action==='heart'){
    if(play.marks.length>=3)return beginVisit(play,'erase',now,from,random);
    const choices=DOODLES.filter(d=>d.id!==play.lastShape);
    const doodle=DOODLES.find(d=>d.id===(action==='heart'?'heart':forced))??choices[Math.min(choices.length-1,Math.floor(random()*choices.length))];
    const size=80*(play.scale??1);
    const free=spots.map((_,i)=>i).filter(i=>!play.marks.some(m=>m.slot===i&&!m.at||m.at&&Math.abs(m.at[0]-spots[i][0])<size&&Math.abs(m.at[1]-spots[i][1])<size*.85));
    const available=free.filter(i=>!blocked||Math.hypot(spots[i][0]-blocked[0],spots[i][1]-blocked[1])>160);
    if(!available.length)return 'watch';
    // Notes: usually the nearest free spot, so trips stay short and natural.
    const near=play.tools&&from?[...available].sort((a,b)=>Math.hypot(spots[a][0]-from[0],spots[a][1]-from[1])-Math.hypot(spots[b][0]-from[0],spots[b][1]-from[1])):null;
    const slot=near?near[random()<.75||near.length<2?0:1]:available[Math.min(available.length-1,Math.floor(random()*available.length))];
    const drawing=placeDoodle(doodle,spots[slot],play.scale);
    let tool:HaviTool|undefined;
    if(play.tools){
      const options=(doodle.id==='heart'?['pen']:doodle.strokes.length>3?['pencil','pen']:['pencil','pen','highlighter']).filter(id=>id!==play.lastTool) as HaviTool[];
      tool=options.length?options[Math.min(options.length-1,Math.floor(random()*options.length))]:'pen';
      const kit=KIT[tool];play.lastTool=tool;
      if(doodle.id!=='heart')drawing.color=kit.colors[Math.min(kit.colors.length-1,Math.floor(random()*kit.colors.length))];
      drawing.width=kit.width;drawing.alpha=kit.alpha;
    }
    play.current={id:++play.serial,shape:doodle.id,label:doodle.label,slot,drawing,born:now,seconds:play.tools?Math.max(5,Math.min(8,doodle.strokes.length*.95)):Math.max(3,Math.min(5,doodle.strokes.length*.55)),at:spots[slot],tool};
    play.lastShape=doodle.id;
  }else if(action==='erase'){
    play.erasing=play.marks[0]??null;
    if(!play.erasing)return 'watch';
    // Notes: now and then he waves a wand instead of rubbing.
    play.wizard=!!play.tools&&random()<.35;
  }
  return action;
}
export function visitDuration(play:Play,action:Action):number {
  // Notes walks last as long as the trip needs (set by the renderer on the first frame).
  const approach=play.approach??APPROACH;
  // Notes Havi (own kit) pauses to admire a finished drawing before moving on.
  if(play.current)return approach+play.current.seconds+(play.current.shape==='heart'?1.4:play.tools?1.6:.3);
  if(action==='erase')return approach+eraseSeconds(play)+.4;
  // Notes: long, quiet holds instead of frequent switching.
  if(play.tools&&action==='watch')return approach+18;
  if(play.tools&&action in NOTES_SCENE_SECONDS)return (action==='parachute'?0:approach)+NOTES_SCENE_SECONDS[action as NotesScene];
  return action==='sneak'||action==='hide'?4:action==='tired'?(play.tools?9:6):5;
}
export function finishVisit(play:Play,action:Action) {
  if(play.current&&!play.cancelled)play.marks.push(play.current);
  if(action==='erase'&&play.erasing)play.marks=play.marks.filter(m=>m.id!==play.erasing!.id);
  play.current=null;play.erasing=null;
}
export function nextVisit(play:Play,action:Action,now:number,random=Math.random,calm=false,drawing=true):Action {
  const drew=action==='write'||action==='draw'||action==='heart';
  if(calm){
    // Calm: long sitting spells and a rare small drawing. In Notes he never hides
    // behind the page edge to peek out (Hanaa, 2026-11-11: removed entirely).
    if(drew)return 'watch';
    if(action==='watch'||action==='tired'||action==='erase'){
      if(play.marks.length)return 'erase';
      if(!play.tools)return 'hide';
      return drawing&&random()<.2?'draw':'watch';
    }
  }
  if(!drawing){
    if(play.marks.length)return 'erase';
    return 'watch';
  }
  if(play.tools){
    // Calm Notes rhythm: one drawing roughly every two minutes, at most three before he rubs them away.
    if(play.marks.length>=3||play.marks.some(m=>now-m.born>=90))return 'erase';
    if(action==='watch'||action==='tired')return random()<.5?'watch':'draw';
    return 'watch';
  }
  if(play.marks.some(m=>now-m.born>=12)||play.marks.length>=3)return 'erase';
  if(action==='sneak'||action==='hide'||action==='erase')return 'draw';
  if(action==='watch'||action==='tired')return play.marks.length?'erase':'draw';
  return random()<.45?'watch':'draw';
}
export function dismissDrawings(play:Play){play.marks=[];play.cancelled=true;}
