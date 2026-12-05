'use client';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import type { Bounds } from '@/lib/notes/ink';
import s from './notes.module.css';

export function SelectionPopover({viewport,pageNode,pageWidth,bounds,label,moreLabel,primary,children,preferAbove=false,textFormat=false}: {
  viewport: RefObject<HTMLDivElement | null>; pageNode?: HTMLElement; bounds: Bounds | null;
  pageWidth: number;
  label: string; moreLabel: string; primary: ReactNode; children?: ReactNode;
  preferAbove?: boolean; textFormat?: boolean;
}) {
  const root=useRef<HTMLDivElement>(null), [more,setMore]=useState(false);
  useEffect(()=>{ setMore(false); },[pageNode]);
  useLayoutEffect(()=>{
    const element=root.current, container=viewport.current;if(!element || !container)return;
    let frame=0;
    const place=()=>{
      frame=0;
      const view=container.getBoundingClientRect(), page=pageNode?.getBoundingClientRect();
      const visual=window.visualViewport;
      const visualLeft=visual?.offsetLeft ?? 0, visualTop=visual?.offsetTop ?? 0;
      const left=Math.max(visualLeft+8,view.left+8), right=Math.min(visualLeft+(visual?.width ?? window.innerWidth)-8,view.right-8);
      const top=Math.max(visualTop+8,view.top+8), bottom=Math.min(visualTop+(visual?.height ?? window.innerHeight)-8,view.bottom-8);
      const style=getComputedStyle(container);
      for(const name of ['--n-panel','--n-ink','--n-muted','--n-line','--n-soft','--n-accent']) element.style.setProperty(name,style.getPropertyValue(name));
      element.style.maxWidth=`${Math.max(1,right-left)}px`;
      element.style.maxHeight=`${Math.max(1,bottom-top)}px`;
      const width=element.offsetWidth,height=element.offsetHeight;
      const scale=page ? page.width/pageWidth : 1;
      const writing=textFormat ? pageNode?.querySelector('textarea')?.getBoundingClientRect() : undefined;
      const writingActions=textFormat ? pageNode?.querySelector('[data-note-inline-text] textarea')?.nextElementSibling?.getBoundingClientRect() : undefined;
      const x=writing ? writing.left+writing.width/2 : page && bounds ? page.left+(bounds.x+bounds.w/2)*scale : (left+right)/2;
      const below=writing ? Math.max(writing.bottom,writingActions?.bottom ?? 0)+14 : page && bounds ? page.top+(bounds.y+bounds.h)*scale+14 : bottom-height;
      const above=writing ? writing.top-height-14 : page && bounds ? page.top+bounds.y*scale-height-14 : below;
      let y=preferAbove && above>=top ? above : below+height<=bottom ? below : above>=top ? above : top;
      const placedLeft=Math.max(left,Math.min(right-width,x-width/2));
      const toolbar=container.closest('[data-toolbar-dock]')?.querySelector<HTMLElement>('[data-dock]')?.getBoundingClientRect();
      const overlapsToolbar=(candidate:number)=>toolbar && placedLeft<toolbar.right+8 && placedLeft+width>toolbar.left-8 && candidate<toolbar.bottom+8 && candidate+height>toolbar.top-8;
      if(overlapsToolbar(y)) {
        if(below+height<=bottom && !overlapsToolbar(below)) y=below;
        else if(above>=top && !overlapsToolbar(above)) y=above;
        else if(toolbar && toolbar.bottom+8+height<=bottom) y=toolbar.bottom+8;
        else if(toolbar && toolbar.top-8-height>=top) y=toolbar.top-8-height;
      }
      element.style.left=`${placedLeft}px`;
      element.style.top=`${Math.max(top,Math.min(bottom-height,y))}px`;
      element.style.visibility=page && bounds && (page.top+(bounds.y+bounds.h)*scale<top || page.top+bounds.y*scale>bottom) ? 'hidden' : 'visible';
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(place)};
    place(); const observer=new ResizeObserver(schedule);observer.observe(container);observer.observe(element);if(pageNode)observer.observe(pageNode);const writing=textFormat ? pageNode?.querySelector('textarea') : undefined;if(writing)observer.observe(writing);
    container.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule);
    window.visualViewport?.addEventListener('resize',schedule);window.visualViewport?.addEventListener('scroll',schedule);
    return()=>{observer.disconnect();container.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('scroll',schedule);if(frame)cancelAnimationFrame(frame)};
  },[viewport,pageNode,pageWidth,bounds,more,preferAbove,textFormat]);
  useEffect(()=>{
    if(!more)return;
    const dismiss=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setMore(false)};
    document.addEventListener('pointerdown',dismiss,true);return()=>document.removeEventListener('pointerdown',dismiss,true);
  },[more]);
  return createPortal(<div ref={root} className={s.selectionPopover} data-note-selection-popover data-note-text-format={textFormat || undefined} onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape')setMore(false)}}>
    <div className={s.selectionPrimary} role="toolbar" aria-label={label}>{primary}{children && <button type="button" className={s.selectionMore} title={moreLabel} aria-label={moreLabel} aria-expanded={more} onClick={()=>setMore(value=>!value)}><MoreHorizontal size={20}/></button>}</div>
    {more && <div className={s.selectionDetails} role="group" aria-label={moreLabel}>{children}</div>}
  </div>,document.body);
}
