'use client';
import { useEffect, useRef, useState, type RefObject, type PointerEvent as ReactPointerEvent } from 'react';
import {inPane,nextReaction,pickRear,startInteraction,sampleInteraction,shiftPlay,shiftInteraction,mapPlay,mapInteraction,inPondStay,pondPeeking,type Rect,type Interaction,type InteractionPose,type Reaction} from '@/lib/notes/havi/interaction';
import { notesCopy } from '@/lib/notes/copy';
import { readNotesPreferences, saveNotesPreferences } from '@/lib/notes/notesPreferences';
import type { ExtraNotesPreferences } from '@/lib/notes/preferenceDefaults';
import { localDataWriteAllowed } from '@/lib/accountReset';
import { paintScene, squishScale, NOTES_MOTION_PACE, NOTES_ACTOR_SCALE, type SceneId } from '@/lib/notes/havi/scene';
import { beginVisit, createPlay, finishVisit, nextVisit, visitDuration } from '@/lib/notes/havi/play';
import type { Point } from '@/lib/notes/havi/doodles';
import s from './notes.module.css';

const CHANGE='haven-notes-havi-change';
// Notes doodles stay small beside the 49px sprite, drawn with Havi's own kit.
const DOODLE_SCALE=.55;
const newPlay=(zoom:number)=>({...createPlay(),scale:DOODLE_SCALE*zoom,tools:true});
// Full size on a page drawn this wide (an A4 page at 100% on a desktop or iPad); smaller pages shrink him, down to a readable minimum.
const REFERENCE_PAGE=953,MIN_SCALE=.3,MAX_SCALE=2;
export type HaviPreferences=ExtraNotesPreferences['havi'];
type Preferences=HaviPreferences;
const NO_GESTURES={down:(_event:ReactPointerEvent<HTMLButtonElement>)=>{},move:(_event:ReactPointerEvent<HTMLButtonElement>)=>{},up:(_event:ReactPointerEvent<HTMLButtonElement>)=>{},cancel:()=>{},tap:()=>{}};
/** His saved settings, plus whether he is calm now ('auto' follows the device's reduce-motion setting). */
export function useHaviPreferences(scope:string){
  const [value,setValue]=useState<Preferences|null>(null),deviceCalm=useDeviceCalm();
  useEffect(()=>{
    const refresh=()=>setValue(readNotesPreferences(scope).havi);
    const storage=(event:StorageEvent)=>{if(event.key===`haven-notes-preferences:${scope}` || event.key===null)refresh();};
    refresh();window.addEventListener(CHANGE,refresh);window.addEventListener('storage',storage);
    return()=>{window.removeEventListener(CHANGE,refresh);window.removeEventListener('storage',storage);};
  },[scope]);
  const update=(patch:Partial<Preferences>)=>{
    const next={...readNotesPreferences(scope).havi,...patch};
    if(!saveNotesPreferences(scope,{havi:next}))return false;
    window.dispatchEvent(new Event(CHANGE));return true;
  };
  return {value,update,deviceCalm,calm:value?.mode==='calm'||value?.mode==='auto'&&deviceCalm};
}

/** True while the device asks for reduced motion; in 'auto' mode that means calm. */
export function useDeviceCalm(){
  const [calm,setCalm]=useState(false);
  useEffect(()=>{const media=matchMedia('(prefers-reduced-motion: reduce)'),sync=()=>setCalm(media.matches);sync();media.addEventListener('change',sync);return()=>media.removeEventListener('change',sync);},[]);
  return calm;
}
// Two minutes away (switching notebooks, a quick look elsewhere) still counts as the same visit to Notes.
const SAME_VISIT_MS=120_000;
type Visit={seen:number;due:number|null};
const visitKey=(scope:string)=>`haven-notes-havi-visit:${scope}`;
const readVisit=(scope:string):Visit|null=>{try{const v=JSON.parse(sessionStorage.getItem(visitKey(scope))||'null');return v&&typeof v.seen==='number'?v:null;}catch{return null;}};
const writeVisit=(scope:string,visit:Visit)=>{try{sessionStorage.setItem(visitKey(scope),JSON.stringify(visit));}catch{}};

/** Notes-only UI actor; no notebook data or mutation API is accepted. */
export function HaviNotesCompanion({scope,language,editor,viewport,paused}:{
  scope:string;language:'ar'|'en';editor:RefObject<HTMLDivElement|null>;viewport:RefObject<HTMLDivElement|null>;paused:boolean;
}){
  const {value,calm}=useHaviPreferences(scope),host=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),tap=useRef<HTMLButtonElement>(null);
  const gestures=useRef(NO_GESTURES);
  const t=notesCopy(language),hidden=value?.hidden??true,drawing=value?.drawing??true;
  const started=useRef(false);
  useEffect(()=>{
    const root=editor.current,view=viewport.current,box=host.current,el=canvas.current,button=tap.current;
    if(hidden||paused||!root||!view||!box||!el||!button)return;
    const ctx=el.getContext('2d');if(!ctx)return;
    const sprite=document.createElement('canvas');sprite.width=84;sprite.height=69;
    const ink=document.createElement('canvas');
    // Calm mode moves the same way, just slower and less often.
    const pace=calm?NOTES_MOTION_PACE*.8:NOTES_MOTION_PACE;
    let k=1;const freshPlay=()=>newPlay(k);
    let play=freshPlay(),scene:SceneId='sneak',age=0,total=0,last=0,frame=0;
    let width=0,height=0,pane:Rect={x:0,y:0,w:0,h:0},perch:Point=[48,12],position:Point|null=null,pointer:Point|null=null,pointerAt=-Infinity;
    let origin={x:view.scrollLeft,y:view.scrollTop},resting=false,writing=0,lastInput=-Infinity,fatigue=false;
    let interaction:Interaction|null=null,lastReaction:Reaction|null=null,heldTool:string|null=null,lastGaze=0,lastTyping=-Infinity,lastDetective=-Infinity,lastLaptop=-Infinity,lastSpecial=-Infinity,fatigueTurns=0;
    const firstKey=`haven-notes-havi-parachute:${scope}`,chefKey=`haven-notes-havi-chef:${scope}`;
    const stored=(key:string)=>{try{return localStorage.getItem(key);}catch{return null;}};
    const store=(key:string,value:string)=>{if(!localDataWriteAllowed(scope))return;try{localStorage.setItem(key,value);}catch{}};
    // The parachute comes once per visit at most: always on the first visit of the day, sometimes on later ones,
    // and never right away (one to six minutes in).
    let visit=readVisit(scope);
    if(!visit||Date.now()-visit.seen>SAME_VISIT_MS){
      const firstToday=stored(firstKey)!==new Date().toDateString();
      visit={seen:Date.now(),due:firstToday||Math.random()<.4?Date.now()+(60+Math.random()*300)*1000:null};
    }
    const seen=()=>{visit!.seen=Date.now();writeVisit(scope,visit!);};seen();
    const heartbeat=setInterval(seen,30_000);
    let held:{id:number;start:Point;offset:Point;point:Point;moved:boolean;velocity:number;at:number;fromPond:boolean}|null=null;
    // The page he sits on, and where it was (content coordinates) on the last frame: zoom or layout changes move him with it.
    let homeId:string|null=null,anchor:{id:string;x:number;y:number;w:number}|null=null,pinching=false,lastPaper:Rect|null=null;
    let pondGrab:{point:Point;at:number}|null=null,facingBack=false,patAt:number|null=null;
    let restTimer:ReturnType<typeof setTimeout>|undefined,scrollTimer:ReturnType<typeof setTimeout>|undefined;
    const offsets=()=>({x:view.scrollLeft-origin.x,y:view.scrollTop-origin.y});
    const screenPosition=():Point=>{const d=!!held?{x:0,y:0}:offsets();return position?[position[0]-d.x,position[1]-d.y]:[perch[0]-d.x,perch[1]-d.y];};
    const clear=()=>{ctx.clearRect(0,0,width,height);button.style.visibility='hidden';};
    const schedule=()=>{if(!frame&&!document.hidden&&!resting)frame=requestAnimationFrame(render);};
    const cancelHold=()=>{const id=held?.id;held=null;box.removeAttribute('data-havi-held');if(id!==undefined&&button.hasPointerCapture(id))button.releasePointerCapture(id);};
    const pageNodes=()=>Array.from(view.querySelectorAll<HTMLElement>('[data-note-page-id]'));
    const visiblePart=(node:HTMLElement):Rect|null=>{
      const r=root.getBoundingClientRect(),b=node.getBoundingClientRect(),x=Math.max(b.left-r.left,pane.x),y=Math.max(b.top-r.top,pane.y);
      const w=Math.min(b.right-r.left,pane.x+pane.w)-x,h=Math.min(b.bottom-r.top,pane.y+pane.h)-y;
      return w>0&&h>0?{x,y,w,h}:null;
    };
    const mostVisible=()=>{let best:{id:string;rect:Rect}|null=null;for(const node of pageNodes()){const rect=visiblePart(node);if(rect&&(!best||rect.w*rect.h>best.rect.w*best.rect.h))best={id:node.dataset.notePageId??'',rect};}return best;};
    // Cached between frames; looked up again only when his page changes or leaves the document.
    let homeEl:HTMLElement|null=null;
    const homeNode=()=>{if(!homeEl?.isConnected||homeEl.dataset.notePageId!==homeId)homeEl=pageNodes().find(node=>node.dataset.notePageId===homeId)??null;return homeEl;};
    // He sits on the paper, so he keeps one size relative to his page as drawn on screen: zoom, screen width and
    // split view all scale him with it (updated in place, never by restarting him), within a readable range.
    const pageScale=()=>{const w=homeNode()?.getBoundingClientRect().width;return w?Math.max(MIN_SCALE,Math.min(MAX_SCALE,w/REFERENCE_PAGE)):k;};
    // He belongs to one page: settle on the most visible one only when (re)arriving.
    const rehome=()=>{homeId=mostVisible()?.id??null;anchor=null;k=pageScale();};
    // The visible part of his page: Havi and his doodles never leave it. While pinching, the page geometry is frozen.
    const paperRect=():Rect|null=>{
      if(pinching)return lastPaper;
      const node=homeNode(),rect=node?visiblePart(node):null;
      lastPaper=rect??mostVisible()?.rect??null;
      return lastPaper;
    };
    const bounds=()=>paperRect()??pane;
    // Free spots on the paper only, so every doodle lands on it.
    const drawingSpots=():Point[]=>{
      const best=paperRect(),size=80*DOODLE_SCALE*k;
      if(!best)return [];
      // Room above for his head and to the right for his body while he draws.
      const left=best.x+20,right=best.x+best.w-size-72*k,top=best.y+64*k,bottom=best.y+best.h-size-20;
      if(right<left||bottom<top)return [];
      const xs=right-left<size*2?[left]:[left,right],ys=bottom-top<size*2?[top]:[top,bottom];
      return ys.flatMap(y=>xs.map(x=>[x,y] as Point));
    };
    // Where he stands to reach the toolbar for his own tool (the user's selection is never touched).
    const toolbarStand=():{point:Point;facing:'up'|'down'|'side'}|null=>{
      const bar=root.querySelector<HTMLElement>('[data-note-toolbar-tools]'),paper=paperRect();
      if(!bar||!paper)return null;
      const r=root.getBoundingClientRect(),b=bar.getBoundingClientRect(),cx=b.left+b.width/2-r.left,cy=b.top+b.height/2-r.top;
      // inPaper keeps him on the paper: an infinite coordinate puts him on that edge.
      if(b.height>b.width)return {point:inPaper([cx<paper.x+paper.w/2?-Infinity:Infinity,cy-45*k]),facing:'side'};
      return cy<paper.y+paper.h/2?{point:inPaper([cx,-Infinity]),facing:'up'}:{point:inPaper([cx,Infinity]),facing:'down'};
    };
    const choose=(action:SceneId)=>{
      scene=beginVisit(play,action,total*pace,position,Math.random,undefined,drawingSpots(),pointer);age=0;
      const mark=play.current;
      if(mark?.tool&&mark.tool!==heldTool){const stand=toolbarStand();if(stand){mark.fetch=stand.point;mark.fetchFacing=stand.facing;}heldTool=mark.tool;}
      // Now and then, after a long quiet spell, he turns to gaze up the page for a moment.
      if(scene==='watch'&&performance.now()/1000-lastInput>40&&total-lastGaze>150&&Math.random()<.6){play.gazeAt=6+Math.random()*6;lastGaze=total;}
    };
    // Sits on the paper near a top corner, away from where the pen is.
    const pagePerch=():Point=>{
      const b=bounds(),leftSide=!!pointer&&pointer[0]>b.x+b.w/2;
      return [leftSide?b.x+34*k:b.x+b.w-34*k,b.y+8-25*k];
    };
    const inPaper=(point:Point):Point=>{const b=bounds();return [Math.max(b.x+24*k,Math.min(b.x+b.w-24*k,point[0])),Math.max(b.y+8-25*k,Math.min(b.y+b.h-65*k,point[1]))];};
    const rebase=()=>{
      const d=offsets();if(!d.x&&!d.y)return;
      shiftPlay(play,-d.x,-d.y);perch=[perch[0]-d.x,perch[1]-d.y];
      if(!!!held){
        if(position)position=[position[0]-d.x,position[1]-d.y];
        if(interaction)shiftInteraction(interaction,-d.x,-d.y);
      }
      origin={x:view.scrollLeft,y:view.scrollTop};
    };
    const rest=(seconds:number,next:SceneId='sneak')=>{
      interaction=null;resting=true;clear();box.dataset.haviMarks='0';box.dataset.haviInteraction='';box.dataset.haviScene='resting';
      clearTimeout(restTimer);restTimer=setTimeout(()=>{resting=false;last=0;position=null;origin={x:view.scrollLeft,y:view.scrollTop};rehome();perch=pagePerch();choose(next);schedule();},seconds*1000);
    };
    // A fresh start on his page (re-picking the page when asked) with the given scene.
    const restart=(next:SceneId,newPage=false)=>{if(newPage)rehome();play=freshPlay();interaction=null;position=null;perch=pagePerch();choose(next);};
    const resume=()=>{const from=screenPosition();interaction=null;rebase();position=from;perch=inPaper(inPane(from,bounds()));choose('watch');};
    const react=()=>{
      if(resting||interaction?.kind==='pond')return;
      // Tapped while facing away: usually just the pat while he carries on, sometimes a pouty scoot or a jelly wobble then shy.
      const rear=facingBack?pickRear():null;
      if(rear==='pat'){patAt=total;schedule();return;}
      rebase();play.current=null;play.erasing=null;
      const area=bounds(),kind:Reaction=rear?'rear':area.w<180||area.h<180?'surprise':nextReaction(lastReaction);if(kind!=='rear')lastReaction=kind;
      interaction=startInteraction(kind,screenPosition(),area,undefined,{scale:k,variant:rear??undefined});position=interaction.from;
      schedule();
    };
    // Owner-approved prop scenes, each tied to a moment: long writing, lots of writing, typing, or around noon.
    const pickSpecial=():SceneId|null=>{
      // Only after a quiet sitting spell, so the special moments never chain one after another.
      if(scene!=='watch')return null;
      // Calm mode: at most one special moment every fifteen minutes.
      if(calm&&total-lastSpecial<900)return null;
      const now=performance.now()/1000,today=new Date().toDateString(),hour=new Date().getHours();
      if(fatigue){fatigue=false;writing=0;lastSpecial=total;return fatigueTurns++%2===0?'coffee':'bookdrop';}
      if(writing>=25&&pointer&&total-lastDetective>180){lastDetective=lastSpecial=total;return 'detective';}
      if(now-lastTyping<12&&total-lastLaptop>180){lastLaptop=lastSpecial=total;return 'laptop';}
      if(hour>=11&&hour<14&&stored(chefKey)!==today&&Math.random()<.3){store(chefKey,today);lastSpecial=total;return 'chef';}
      return null;
    };
    // Pinch zoom scales the pages with a transform until release: scale his layer the same way, so he zooms with the page.
    const followPinch=()=>{
      const stage=root.querySelector<HTMLElement>('[data-note-paper-stage]'),transform=stage?.style.transform??'';
      pinching=!!transform;
      if(!pinching){if(box.style.transform){box.style.transform='';box.style.transformOrigin='';}return;}
      const move=/translate3d\(([-\d.e]+)px,\s*([-\d.e]+)px/.exec(transform),r=root.getBoundingClientRect(),b=stage!.getBoundingClientRect();
      const tx=move?Number(move[1]):0,ty=move?Number(move[2]):0;
      box.style.transformOrigin=`${b.left-tx-r.left}px ${b.top-ty-r.top}px`;box.style.transform=transform;
    };
    // After a zoom or layout change, move and scale everything of his so it stays on the same spot of his page.
    const followPage=()=>{
      const node=homeNode();
      // Started (or his page went away) before a page was on screen: he moves onto the page now in view.
      if(!node){anchor=null;if(!held&&!interaction&&mostVisible())restart(scene,true);return;}
      const r=root.getBoundingClientRect(),b=node.getBoundingClientRect();
      const now={id:homeId!,x:b.left-r.left+view.scrollLeft,y:b.top-r.top+view.scrollTop,w:b.width};
      if(anchor&&anchor.id===now.id&&anchor.w>0&&(Math.abs(now.w-anchor.w)>.5||Math.abs(now.x-anchor.x)>.5||Math.abs(now.y-anchor.y)>.5)){
        rebase();
        const scale=now.w/anchor.w,ox=anchor.x-view.scrollLeft,oy=anchor.y-view.scrollTop,nx=now.x-view.scrollLeft,ny=now.y-view.scrollTop;
        const map=(p:Point):Point=>[nx+(p[0]-ox)*scale,ny+(p[1]-oy)*scale];
        if(position)position=map(position);perch=map(perch);mapPlay(play,map,scale);if(interaction)mapInteraction(interaction,map,scale);
        if(pondGrab)pondGrab.point=map(pondGrab.point);
        k=pageScale();settleSoon(120);
      }
      anchor=now;
    };
    const render=(now:number)=>{
      frame=0;if(document.hidden||resting)return;if(width<1||height<1){schedule();return;}
      followPinch();if(!pinching&&!held)followPage();
      const delta=last?Math.max(0,Math.min(.1,(now-last)/1000)):0;last=now;total+=delta;if(!held)age+=delta;
      if(interaction&&!held)interaction.age+=delta;
      let pose:InteractionPose|undefined;
      // Held: the real app's tap reaction (squeezed eyes, open mouth, flatten and spring), kept while dragged.
      if(held){const squash=squishScale(total-held.at);pose={position:held.point,rotate:Math.max(-.12,Math.min(.12,held.velocity*.002)),scaleX:squash.scaleX,scaleY:squash.scaleY,visible:true,wave:0,happy:false,surprise:false,walk:false};}
      else if(interaction)pose=sampleInteraction(interaction);
      // Pulled out of the pond: the water fades away behind him.
      if(pondGrab){const fade=1-(total-pondGrab.at)/.9;if(fade<=0)pondGrab=null;else if(pose&&!pose.pond)pose.pond={point:pondGrab.point,alpha:fade,phase:total};}
      if(patAt!==null&&(pose||total-patAt>=.5))patAt=null;
      const d=!!held?{x:0,y:0}:offsets();
      const area=bounds();
      ctx.clearRect(0,0,width,height);ctx.save();
      // The parachute floats in from above the paper (passing behind the toolbar), so its canopy may show outside it; otherwise Havi stays on the paper.
      ctx.beginPath();
      if(scene==='parachute'){ctx.rect(0,0,width,height);const bar=root.querySelector<HTMLElement>('[data-note-toolbar-tools]')?.parentElement;if(bar){const r=root.getBoundingClientRect(),b=bar.getBoundingClientRect();ctx.rect(b.left-r.left,b.top-r.top,b.width,b.height);}ctx.clip('evenodd');}
      else{ctx.rect(area.x,area.y,area.w,area.h);ctx.clip();}
      ctx.translate(-d.x,-d.y);
      const sceneArea={x:area.x+d.x,y:area.y+d.y,w:area.w,h:area.h};
      const a=paintScene(ctx,sprite,scene,age,false,'',null,ink,play,total,total-pointerAt<1.6?pointer:null,true,{width,height,perch,pane:sceneArea,pace,scale:NOTES_ACTOR_SCALE*k,clear:false,interaction:pose,held:!!held,pat:patAt===null?undefined:total-patAt});
      ctx.restore();position=[a.x,a.y-5*k];facingBack=!!a.back;
      const x=a.x-d.x,y=a.y-5*k-d.y;button.style.left=`${x-28}px`;button.style.top=`${y+45*k-32}px`;
      button.style.visibility=a.visible&&x>=area.x&&x<=area.x+area.w&&y+65*k>=area.y&&y+25*k<=area.y+area.h?'visible':'hidden';
      // Under the water he can still be reached: the hit area sits on the pond so he can be pulled out.
      if(interaction&&inPondStay(interaction)){const [px,py]=interaction.pond!;button.style.left=`${px-d.x-28}px`;button.style.top=`${py-d.y-40}px`;button.style.visibility='visible';}
      box.dataset.haviScene=scene;box.dataset.haviMagic=play.wizard?'1':'';box.dataset.haviMarks=String(play.marks.length+(play.current?1:0));box.dataset.haviInteraction=held?'held':interaction?.kind??(patAt!==null?'pat':'');box.dataset.haviFacing=facingBack?'back':'';
      if(interaction&&interaction.age>=interaction.duration){resume();}
      if(!held&&!interaction&&age*pace>=visitDuration(play,scene)){
        finishVisit(play,scene);
        if(scene==='parachute'){store(firstKey,new Date().toDateString());visit.due=null;seen();}
        const special=pickSpecial();
        if(special){choose(special);if(special==='detective'&&pointer)play.target=inPaper([pointer[0]+130*k,pointer[1]-80*k]);if(special==='laptop')play.combo=Math.random()<.4;}
        else choose(nextVisit(play,scene,total*pace,Math.random,calm,drawing));
      }
      schedule();
    };
    const measure=()=>{
      const r=root.getBoundingClientRect(),v=view.getBoundingClientRect(),nextPane={x:v.left-r.left,y:v.top-r.top,w:view.clientWidth,h:view.clientHeight};
      box.style.left='0px';box.style.top='0px';box.style.width=`${root.clientWidth}px`;box.style.height=`${root.clientHeight}px`;
      if(width===root.clientWidth&&height===root.clientHeight&&JSON.stringify(pane)===JSON.stringify(nextPane))return;
      const first=!width;width=root.clientWidth;height=root.clientHeight;pane=nextPane;
      const ratio=Math.min(2,devicePixelRatio||1);el.width=Math.ceil(width*ratio);el.height=Math.ceil(height*ratio);ctx.setTransform(ratio,0,0,ratio,0,0);
      ink.width=width;ink.height=height;
      if(first){origin={x:view.scrollLeft,y:view.scrollTop};restart('watch',true);}
      schedule();
    };
    const point=(event:{clientX:number;clientY:number}):Point=>{const r=root.getBoundingClientRect();return [event.clientX-r.left,event.clientY-r.top];};
    const markInput=()=>{const now=performance.now()/1000;if(now-lastInput>=8)writing=0;writing+=now-lastInput<4?Math.min(1,now-lastInput):0;lastInput=now;fatigue=writing>=60;};
    const notice=(event:PointerEvent)=>{
      if((event.target as Element).closest('[data-note-havi-tap]'))return;
      pointer=point(event);pointerAt=total;
      // Writing or tapping near him never moves him or clears his doodles (owner): he carries on.
      if(event.buttons||event.type==='pointerdown')markInput();
    };
    const input=()=>{markInput();lastTyping=performance.now()/1000;};
    // Once scrolling or zooming stops: he stays on his spot of the page. If that spot is off screen but his page is
    // still in view, he drops onto the nearest visible spot (never vanishing); only when his page itself has left the
    // view does he walk in on the page now in view.
    const settleSoon=(delay=360)=>{
      clearTimeout(scrollTimer);
      scrollTimer=setTimeout(()=>{
        if(resting||held||interaction?.kind==='pond')return;
        const home=homeNode(),part=home?visiblePart(home):null,p=screenPosition();
        rebase();
        if(!part||part.w<120||part.h<120)restart('sneak',true);
        else if(p[0]<part.x-40||p[0]>part.x+part.w+40||p[1]+60*k<part.y||p[1]+20*k>part.y+part.h){
          const to=inPaper(p);play.current=null;play.erasing=null;position=perch=to;interaction=startInteraction('land',to,bounds(),to,{scale:k});
        }
        schedule();
      },delay);
    };
    const scroll=()=>{
      lastInput=performance.now()/1000;
      if(resting){origin={x:view.scrollLeft,y:view.scrollTop};return;}
      settleSoon();
    };
    const visibility=()=>{cancelAnimationFrame(frame);frame=0;last=0;if(!document.hidden)schedule();else if(held)release(true);};
    const release=(cancelled=false)=>{
      if(!held)return;const hold=held;held=null;box.removeAttribute('data-havi-held');
      if(button.hasPointerCapture(hold.id))button.releasePointerCapture(hold.id);
      if(!hold.moved&&!cancelled&&!hold.fromPond){react();return;}
      position=hold.point;interaction=startInteraction('land',hold.point,bounds(),inPaper(hold.point));
      schedule();
    };
    gestures.current={
      down:event=>{
        if(event.pointerType==='mouse'&&event.button!==0)return;
        event.preventDefault();event.stopPropagation();rebase();
        // Facing away, a press is a pat on the back rather than a grab.
        if(facingBack&&!interaction){react();return;}
        // Under the water a tap only ripples the pond; he can be pulled out only while his head is up.
        if(interaction&&inPondStay(interaction)&&!pondPeeking(interaction)){
          const [px,py]=point(event),d=offsets();(interaction.taps??=[]).push({point:[px+d.x,py+d.y],at:interaction.age});schedule();return;
        }
        const fromPond=!!interaction&&pondPeeking(interaction);
        if(fromPond){const pond=interaction!.pond!;pondGrab={point:pond,at:total};}
        const p=point(event),from:Point=fromPond?[interaction!.pond![0],interaction!.pond![1]-44*k]:screenPosition();interaction=null;play.current=null;play.erasing=null;
        held={id:event.pointerId,start:p,offset:[p[0]-from[0],p[1]-from[1]],point:from,moved:false,velocity:0,at:total,fromPond};position=from;
        button.setPointerCapture(event.pointerId);box.dataset.haviHeld='true';schedule();
      },
      move:event=>{
        if(!held||held.id!==event.pointerId)return;event.preventDefault();event.stopPropagation();
        const p=point(event),[x,y]=inPaper([p[0]-held.offset[0],p[1]-held.offset[1]]);
        held.velocity=x-held.point[0];held.point=[x,y];held.moved ||= Math.hypot(p[0]-held.start[0],p[1]-held.start[1])>4;position=held.point;schedule();
      },
      up:event=>{if(held?.id===event.pointerId){event.preventDefault();event.stopPropagation();release();}},
      cancel:()=>release(true),tap:react,
    };
    // Walk in from the paper edge once. A planned parachute keeps him away until it is due.
    const observer=new ResizeObserver(measure);observer.observe(view);observer.observe(root);measure();
    if(visit.due!=null)rest(Math.max(0,visit.due-Date.now())/1000,'parachute');else choose(started.current?'watch':'sneak');
    started.current=true;schedule();
    box.dataset.haviMotion=calm?'calm':'normal';
    root.addEventListener('pointerdown',notice,true);root.addEventListener('pointermove',notice,true);root.addEventListener('input',input,true);view.addEventListener('scroll',scroll,{passive:true});
    document.addEventListener('visibilitychange',visibility);
    return()=>{
      cancelAnimationFrame(frame);clearInterval(heartbeat);seen();clearTimeout(restTimer);clearTimeout(scrollTimer);observer.disconnect();
      cancelHold();clear();
      root.removeEventListener('pointerdown',notice,true);root.removeEventListener('pointermove',notice,true);root.removeEventListener('input',input,true);view.removeEventListener('scroll',scroll);
      document.removeEventListener('visibilitychange',visibility);
      gestures.current=NO_GESTURES;
    };
  },[hidden,calm,drawing,paused,editor,viewport,scope]);
  if(hidden||paused)return null;
  return <div ref={host} className={s.haviLayer} data-note-havi-layer>
    <canvas ref={canvas} aria-hidden="true"/>
    <button type="button" ref={tap} className={s.haviTap} data-note-havi-tap aria-label={t.haviTap} style={{visibility:'hidden'}}
      onPointerDown={event=>gestures.current.down(event)} onPointerMove={event=>gestures.current.move(event)} onPointerUp={event=>gestures.current.up(event)}
      onPointerCancel={()=>gestures.current.cancel()} onLostPointerCapture={()=>gestures.current.cancel()} onClick={event=>{if(event.detail===0)gestures.current.tap();}}/>
  </div>;
}
