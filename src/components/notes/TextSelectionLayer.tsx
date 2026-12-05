'use client';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { InkPointerInput } from './InkCanvas';
import type { NotePage } from '@/lib/notes/types';
import { noteContentFrame } from '@/lib/notes/pageActions';
import { pdfTextSource } from '@/lib/notes/documentText';
import s from './notes.module.css';

/**
 * pdf.js spans are absolutely positioned with gaps between them. When a finger
 * or selection handle passes over a gap, the browser resolves the selection end
 * to the layer start and the selection collapses to the first letter. The
 * pdf.js viewer avoids that with an "end of content" block that, while
 * selecting, covers the layer and sits right after the selection's moving end.
 */
function keepSelectionSteady(layer:HTMLDivElement,end:HTMLDivElement):()=>void{
  const controller=new AbortController(),{signal}=controller;let previous:Range|null=null,pointerDown=false;
  const reset=()=>{if(end.parentNode!==layer||layer.lastChild!==end)layer.append(end);layer.removeAttribute('data-selecting');previous=null;};
  layer.addEventListener('pointerdown',event=>{if(event.pointerType!=='pen')layer.setAttribute('data-selecting','');},{signal});
  document.addEventListener('pointerdown',event=>{if(event.pointerType!=='pen')pointerDown=true;},{signal,capture:true});
  document.addEventListener('pointerup',event=>{if(event.pointerType==='pen')return;pointerDown=false;if(!document.getSelection()?.toString())reset();},{signal});
  document.addEventListener('selectionchange',()=>{
    const selection=document.getSelection();
    if(!selection?.rangeCount||selection.isCollapsed){if(!pointerDown)reset();return;}
    const range=selection.getRangeAt(0);
    if(!range.intersectsNode(layer)){reset();return;}
    layer.setAttribute('data-selecting','');
    // Which end is moving: the start if the end stayed put since the last change.
    const modifyStart=!!previous&&(range.compareBoundaryPoints(Range.END_TO_END,previous)===0||range.compareBoundaryPoints(Range.START_TO_END,previous)===0);
    let anchor:Node|null=modifyStart?range.startContainer:range.endContainer;
    if(anchor?.nodeType===Node.TEXT_NODE)anchor=anchor.parentNode;
    if(!modifyStart&&range.endOffset===0&&anchor){
      do{while(anchor&&!anchor.previousSibling)anchor=anchor.parentNode;anchor=anchor?.previousSibling??null;}while(anchor&&!anchor.childNodes.length);
    }
    const parent=anchor instanceof Element?anchor.parentElement:null;
    // Move only when needed: every move re-fires selectionchange, and an endless
    // chain would starve listeners that wait for the selection to settle.
    const before=modifyStart?anchor:anchor?.nextSibling??null;
    if(anchor&&anchor!==end&&parent&&layer.contains(parent)&&parent!==end&&before!==end&&(modifyStart?anchor.previousSibling:anchor.nextSibling)!==end)parent.insertBefore(end,before);
    previous=range.cloneRange();
  },{signal});
  return()=>controller.abort();
}

export function TextSelectionLayer({scope,page,scale,enabled,onError,emptyLabel,onInkPointer,reading=false,touchInk=false,mouseInk=false}: {scope:string;page:NotePage;scale:number;enabled:boolean;onError:(message:string)=>void;emptyLabel:string;reading?:boolean;touchInk?:boolean;mouseInk?:boolean;onInkPointer?:(kind:keyof InkPointerInput,event:PointerEvent)=>boolean|void}) {
  const container=useRef<HTMLDivElement>(null), error=useRef(onError);error.current=onError;
  const [empty,setEmpty]=useState(false);
  useEffect(()=>{
    if(!enabled || !container.current)return;
    const target=container.current;let stale=false,layer:{cancel:()=>void}|undefined,cleanupSelection:(()=>void)|undefined;
    target.replaceChildren();setEmpty(false);
    void (async()=>{
      const source=await pdfTextSource(scope,page,scale);
      if(stale)return;
      if(!source || !source.content.items.some(item=>'str' in item && item.str.trim())) { setEmpty(true);return; }
      const url='/notes-pdf/pdf.min.mjs';
      const pdfjs=await import(/* webpackIgnore: true */ url) as typeof import('pdfjs-dist/legacy/build/pdf.mjs');
      if(stale)return;
      const textLayer=new pdfjs.TextLayer({textContentSource:source.content,container:target,viewport:source.viewport});layer=textLayer;
      await textLayer.render();
      if(stale)return;
      const end=document.createElement('div');end.dataset.noteTextEnd='';target.append(end);
      cleanupSelection=keepSelectionSteady(target,end);
    })().catch(reason=>{if(!stale)error.current(reason instanceof Error && reason.message==='textCopyRestricted'?'textCopyRestricted':'textSelectionFailed');});
    return()=>{stale=true;cleanupSelection?.();layer?.cancel();target.replaceChildren();};
  },[enabled,scope,page.id,page.background?.assetId,page.background?.pageIndex,page.rotation,scale]);
  // Who owns each press on the PDF text:
  // - a pen always writes;
  // - a finger selects text natively (long press, handles, system menu) unless
  //   the tool needs fingers or it lands on an object it can move;
  // - a mouse click or double-click selects text like any desktop app, and a
  //   drag that starts on text still writes, unless the document is being read.
  const forwarding=useRef(new Set<number>()),pending=useRef<PointerEvent|null>(null);
  const claims=(event:PointerEvent)=>onInkPointer?.('claims',event)===true;
  const forward=(event:ReactPointerEvent<HTMLDivElement>)=>{forwarding.current.add(event.pointerId);onInkPointer?.('down',event.nativeEvent);event.preventDefault();event.stopPropagation();};
  const down=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const native=event.nativeEvent;pending.current=null;
    if(native.pointerType==='pen'){forward(event);return;}
    if(native.pointerType==='touch'){if(touchInk||claims(native))forward(event);return;}
    if(reading||native.button!==0)return;
    if(claims(native)||mouseInk||!(native.target instanceof HTMLSpanElement))forward(event);
    else pending.current=native;
  };
  const move=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const native=event.nativeEvent,start=pending.current;
    if(start&&start.pointerId===native.pointerId&&Math.hypot(native.clientX-start.clientX,native.clientY-start.clientY)>4){
      // The press became a stroke: drop the text the browser began selecting.
      pending.current=null;document.getSelection()?.removeAllRanges();container.current?.setAttribute('data-inking','');
      forwarding.current.add(native.pointerId);onInkPointer?.('down',start);
    }
    // A hovering Pencil (no contact) reaches the ink layer too, so it can show where the tip will land.
    if(native.pointerType==='pen'&&native.buttons===0&&!forwarding.current.has(native.pointerId)){onInkPointer?.('move',native);return;}
    if(!forwarding.current.has(native.pointerId))return;
    onInkPointer?.('move',native);event.preventDefault();event.stopPropagation();
  };
  const finish=(kind:'up'|'cancel',event:ReactPointerEvent<HTMLDivElement>)=>{
    if(pending.current?.pointerId===event.pointerId)pending.current=null;
    if(!forwarding.current.delete(event.pointerId))return;
    container.current?.removeAttribute('data-inking');onInkPointer?.(kind,event.nativeEvent);event.stopPropagation();
  };
  if(!enabled)return null;
  return <><div ref={container} data-note-text-layer className={s.textSelectionLayer} data-reading={reading||undefined} onPointerDown={down} onPointerMove={move} onPointerLeave={event=>{if(event.pointerType==='pen')onInkPointer?.('leave',event.nativeEvent);}} onPointerUp={event=>finish('up',event)} onPointerCancel={event=>finish('cancel',event)} style={{left:noteContentFrame(page).x*scale,top:noteContentFrame(page).y*scale,'--total-scale-factor':scale,'--scale-factor':scale} as CSSProperties} />{empty && emptyLabel && <div className={s.textSelectionEmpty} role="status">{emptyLabel}</div>}</>;
}
