'use client';
import {useLayoutEffect,useRef} from 'react';

/** Reveal the active preset by scrolling this group only, never the document behind it. */
export function usePresetScroll(value:unknown){
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const group=ref.current;if(!group)return;
    const reveal=()=>{
      const selected=group.querySelector<HTMLElement>('[aria-pressed=true]');if(!selected)return;
      const item=selected.getBoundingClientRect(),bounds=group.getBoundingClientRect();
      if(group.scrollWidth>group.clientWidth)group.scrollLeft+=item.left<bounds.left?item.left-bounds.left:item.right>bounds.right?item.right-bounds.right:0;
      if(group.scrollHeight>group.clientHeight)group.scrollTop+=item.top<bounds.top?item.top-bounds.top:item.bottom>bounds.bottom?item.bottom-bounds.bottom:0;
    };
    reveal();const observer=new ResizeObserver(reveal);observer.observe(group);
    return()=>observer.disconnect();
  },[value]);
  return ref;
}
