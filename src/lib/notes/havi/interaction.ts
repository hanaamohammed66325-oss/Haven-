import type {Point} from './doodles';
import type {Play,Mark} from './play';
import {clamp,ease} from './life';

export type Rect={x:number;y:number;w:number;h:number};
export type Reaction='pond'|'hop'|'surprise'|'land'|'tool'|'rear';
/** Reactions to a tap on his back, picked at random (owner chose C and D): C pouty scoot, D jelly wobble then shy. */
export type RearVariant='C'|'D';
/** stay: seconds he spends in the pond; scale: his size, so a peek lifts just his eyes above the water; taps: water taps (pond age). */
export type Interaction={kind:Reaction;from:Point;to:Point;age:number;duration:number;pond?:Point;stay?:number;scale?:number;taps?:{point:Point;at:number}[];variant?:RearVariant};
export type InteractionPose={position:Point;rotate:number;scaleX:number;scaleY:number;visible:boolean;wave:number;surprise:boolean;happy:boolean;walk:boolean;waterline?:number;peekUp?:boolean;rear?:{variant:RearVariant;t:number};pond?:{point:Point;alpha:number;phase:number;taps?:{point:Point;age:number}[]}};
const mix=(a:Point,b:Point,t:number):Point=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
export const inPane=(point:Point,pane:Rect):Point=>[clamp(point[0],pane.x+32,Math.max(pane.x+32,pane.x+pane.w-32)),clamp(point[1],pane.y-30,Math.max(pane.y-30,pane.y+pane.h-80))];

export function nextReaction(last:Reaction|null,random=Math.random):Reaction{
  if(!last)return 'pond';
  const pool=(['pond','hop','surprise'] as const).filter(kind=>kind!==last);
  return pool[Math.min(pool.length-1,Math.floor(random()*pool.length))];
}
// Pond timeline (seconds): get ready, jump in, stay a while peeking up now and then, climb back out.
const POND_READY=.74,POND_IN=1.38,POND_OUT=1.1,POND_SETTLE=.56,PEEK=1.5;
export const pondStayStart=POND_READY+POND_IN;
/** Peek start times inside the stay: the first soon after he dives, then every few seconds. */
export const pondPeeks=(stay:number)=>{const out:number[]=[];for(let t=1.6;t+PEEK<=stay-.4;t+=4.2)out.push(t);return out;};
/** True while he is under the water (taps there only ripple the water). */
export const inPondStay=(action:Interaction)=>action.kind==='pond'&&action.age>=pondStayStart&&action.age<pondStayStart+(action.stay??0);
/** True while his head is up over the water: only then can he be pulled out. */
export const pondPeeking=(action:Interaction)=>{
  if(!inPondStay(action))return false;
  const t=action.age-pondStayStart;return pondPeeks(action.stay!).some(start=>t>=start+.15&&t<start+PEEK-.15);
};
/** A tap on his back: usually just the pat (a squash and a star, no face, he carries on), sometimes C or D (owner). */
export const pickRear=(random=Math.random):RearVariant|'pat'=>{const r=random();return r<.5?'pat':r<.75?'C':'D';};
const REAR_SECONDS:Record<RearVariant,number>={C:3.1,D:3.6};
export function startInteraction(kind:Reaction,from:Point,pane:Rect,target?:Point,options:{random?:()=>number;scale?:number;variant?:RearVariant}={}):Interaction{
  const to=target??inPane([from[0]+(from[0]>pane.x+pane.w/2?-55:55),from[1]],pane);
  if(kind==='rear'){const variant=options.variant??((options.random??Math.random)()<.5?'C':'D'),scale=options.scale??1;return {kind,from,to:variant==='C'?[from[0],from[1]-16*scale]:from,age:0,duration:REAR_SECONDS[variant],scale,variant};}
  if(kind==='pond'){
    const point:Point=[clamp(to[0],pane.x+55,Math.max(pane.x+55,pane.x+pane.w-55)),clamp(from[1]+90,pane.y+100,Math.max(pane.y+100,pane.y+pane.h-25))];
    const stay=16+(options.random??Math.random)()*10;
    return {kind,from,to:inPane([point[0]-50,point[1]-66],pane),pond:point,age:0,stay,scale:options.scale??1,duration:pondStayStart+stay+POND_OUT+POND_SETTLE};
  }
  return {kind,from,to:kind==='surprise'?from:to,age:0,duration:kind==='tool'?3:kind==='land'?.45:kind==='surprise'?1.4:1.15};
}
export function sampleInteraction(action:Interaction):InteractionPose{
  const p=clamp(action.age/action.duration),pose:InteractionPose={position:action.from,rotate:0,scaleX:1,scaleY:1,visible:true,wave:0,surprise:false,happy:false,walk:false};
  if(action.kind==='pond'){
    const pond=action.pond!,stay=action.stay??.8,a=action.age,under:Point=[pond[0],pond[1]+8];
    const leave=pondStayStart+stay,end=action.duration;
    pose.pond={point:pond,alpha:ease(a/.6)*(1-ease((a-(end-.45))/.45)),phase:a,taps:(action.taps??[]).filter(tap=>a-tap.at<1.2).map(tap=>({point:tap.point,age:a-tap.at}))};
    pose.happy=true;
    if(a<POND_READY){const squash=Math.sin(a/POND_READY*Math.PI)*.14;pose.scaleX=1+squash*.5;pose.scaleY=1-squash;}
    else if(a<pondStayStart){const t=(a-POND_READY)/POND_IN;pose.position=mix(action.from,under,ease(t));pose.position[1]-=Math.sin(t*Math.PI)*88;pose.rotate=Math.sin(t*Math.PI)*.22;if(t>.6)pose.waterline=pond[1];}
    else if(a<leave){
      // Under the water; now and then he sneaks a look up over the surface.
      const t=a-pondStayStart,peek=pondPeeks(stay).find(start=>t>=start&&t<start+PEEK);
      pose.position=under;pose.visible=false;pose.waterline=pond[1];
      if(peek!==undefined){const u=t-peek,rise=u<.35?ease(u/.35):u<1.15?1:1-ease((u-1.15)/.35);pose.visible=rise>0;pose.position=[pond[0],under[1]-60*(action.scale??1)*rise];pose.peekUp=true;}
    }
    else if(a<leave+POND_OUT){const t=(a-leave)/POND_OUT;pose.position=mix(under,action.to,ease(t));pose.position[1]-=Math.sin(t*Math.PI)*68;if(t<.32)pose.waterline=pond[1];pose.rotate=-Math.sin(t*Math.PI)*.15;}
    else{pose.position=action.to;const settle=Math.sin(clamp((a-leave-POND_OUT)/POND_SETTLE)*Math.PI)*.09;pose.scaleX=1+settle*.4;pose.scaleY=1-settle;}
  }else if(action.kind==='rear'){
    // Tapped on his back: the scene draws the turn and faces; here only the body motion.
    const a=action.age,s=action.scale??1,variant=action.variant??'C';pose.rear={variant,t:a};
    if(variant==='D'){
      // A springy wobble, then (after the startled look) a shy little sway that settles to rest.
      const decay=Math.max(0,1-a);pose.scaleX=1+Math.sin(a*22)*.12*decay;pose.scaleY=1-Math.sin(a*22)*.1*decay;
      if(a>=2){const u=clamp((a-2)/(action.duration-2));pose.position=[action.from[0]+Math.sin((a-2)*6)*1.5*s*Math.sin(u*Math.PI),action.from[1]];}
    }else{
      if(a<.12){const u=a/.12;pose.scaleY=1-.12*u;pose.scaleX=1+.08*u;}
      else{const u=clamp((a-.12)/.78);pose.position=mix(action.from,action.to,ease(u));pose.position[1]-=Math.abs(Math.sin(u*Math.PI*2))*6*s;}
    }
  }else if(action.kind==='hop'){
    pose.position=mix(action.from,action.to,ease(p));pose.position[1]-=Math.sin(p*Math.PI)*42;pose.rotate=Math.sin(p*Math.PI*2)*.1;pose.happy=true;
  }else if(action.kind==='surprise'){
    pose.position=[action.from[0],action.from[1]-Math.sin(p*Math.PI)*11];pose.surprise=true;
  }else if(action.kind==='land'){
    pose.position=mix(action.from,action.to,ease(p));const squash=Math.sin(p*Math.PI)*.12;pose.scaleX=1+squash*.4;pose.scaleY=1-squash;
  }else{
    if(p<.44){pose.position=mix(action.from,action.to,ease(p/.44));pose.walk=true;}
    else if(p<.76){pose.position=[action.to[0],action.to[1]+Math.sin((p-.44)/.32*Math.PI*4)*3];pose.wave=.7;pose.happy=true;}
    else{pose.position=mix(action.to,action.from,ease((p-.76)/.24));pose.walk=true;}
  }
  return pose;
}

/** Move (and, when the page zooms, scale) every temporary point so it stays on the same spot of the page. */
export function mapPlay(play:Play,map:(point:Point)=>Point,scale=1){
  const moved=new Map<number,Mark>();
  const shift=(mark:Mark):Mark=>{
    let next=moved.get(mark.id);
    if(!next){
      const drawing={...mark.drawing,strokes:mark.drawing.strokes.map(stroke=>stroke.map(map))};
      if(drawing.width!==undefined)drawing.width*=scale;
      next={...mark,drawing,...(mark.at?{at:map(mark.at)}:{}),...(mark.fetch?{fetch:map(mark.fetch)}:{})};moved.set(mark.id,next);
    }
    return next;
  };
  play.marks=play.marks.map(shift);if(play.current)play.current=shift(play.current);if(play.erasing)play.erasing=shift(play.erasing);
  if(play.from)play.from=map(play.from);if(play.target)play.target=map(play.target);
  if(play.scale!==undefined)play.scale*=scale;
}
export function mapInteraction(action:Interaction,map:(point:Point)=>Point,scale=1){
  action.from=map(action.from);action.to=map(action.to);if(action.pond)action.pond=map(action.pond);
  if(action.taps)action.taps=action.taps.map(tap=>({...tap,point:map(tap.point)}));
  if(action.scale!==undefined)action.scale*=scale;
}
/** Rebase temporary document pixels without moving them on screen after a scroll. */
export function shiftPlay(play:Play,dx:number,dy:number){if(dx||dy)mapPlay(play,([x,y])=>[x+dx,y+dy]);}
export function shiftInteraction(action:Interaction,dx:number,dy:number){mapInteraction(action,([x,y])=>[x+dx,y+dy]);}
