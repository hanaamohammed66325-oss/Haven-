'use client';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { drawElements, drawStroke, isHighlighterStroke } from '@/lib/notes/ink';
import type { InkStroke, NoteElement } from '@/lib/notes/types';

export type InkErasePreview = ReadonlyMap<string, { source: InkStroke; cuts: string[] }>;
export type InkVectorHandle = { paint: (elements: NoteElement[], images: Record<string, HTMLImageElement>, complete?: boolean, preview?: InkErasePreview) => void; clear: () => void };
const NS = 'http://www.w3.org/2000/svg';
type CachedQuadratic = { endX: number; endY: number; path: string };
const livePaths = new WeakMap<SVGGElement, { size: number; commands: Map<number, Map<number, CachedQuadratic>> }>();
const fountainPaths = new WeakMap<number[], { x: number; y: number; precise: boolean; path: string }>();
const MAX_LIVE_COMMANDS = 8192;
type Matrix = [number, number, number, number, number, number];
type State = { matrix: Matrix; fillStyle: string; strokeStyle: string; globalAlpha: number; lineWidth: number; lineCap: string; lineJoin: string; font: string; textBaseline: string; direction: string; textAlign: string };
const multiply = (a: Matrix, b: Matrix): Matrix => [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];

/** The existing canvas renderer records vector commands instead of pixels.
 * One geometry/text layout remains authoritative for viewing, erasing and export. */
function vectorElement(element: NoteElement, images: Record<string, HTMLImageElement>, measure: CanvasRenderingContext2D, complete: boolean, reuse?: SVGGElement): SVGGElement {
  const group = reuse ?? document.createElementNS(NS, 'g');
  let nodeIndex = 0;
  if (element.kind === 'stroke' && isHighlighterStroke(element)) group.style.mixBlendMode = 'multiply';
  let state: State = { matrix: [1,0,0,1,0,0], fillStyle: '#000', strokeStyle: '#000', globalAlpha: 1, lineWidth: 1, lineCap: 'round', lineJoin: 'round', font: '10px sans-serif', textBaseline: 'top', direction: 'inherit', textAlign: 'left' };
  const stack: State[] = [];
  let path = '';
  // Keep raw samples lossless. New ink needs only sub-pixel display precision;
  // serializing every binary float digit makes Safari reparse huge paths per frame.
  const precise = element.kind === 'stroke' && element.inputModel === 'precise' && !element.transform;
  const coordinate = (value: number) => precise ? Math.round(value * 1000) / 1000 : value;
  let pathCache = precise && !complete ? livePaths.get(group) : undefined;
  if (precise && !complete && !pathCache) { pathCache = { size: 0, commands: new Map() }; livePaths.set(group, pathCache); }
  const node = (tag: string, attributes: Record<string, string | number>, text?: string) => {
    const existing = reuse?.children[nodeIndex++];
    const item = (existing?.tagName.toLowerCase() === tag ? existing : document.createElementNS(NS, tag)) as SVGElement;
    if (existing && item !== existing) existing.replaceWith(item);
    const values = { transform: `matrix(${state.matrix.join(' ')})`, opacity: state.globalAlpha, ...attributes };
    if (item === existing) for (const key of item.getAttributeNames()) if (!(key in values)) item.removeAttribute(key);
    for (const [key, value] of Object.entries(values)) {
      const next = String(value);
      if (item !== existing || item.getAttribute(key) !== next) item.setAttribute(key, next);
    }
    if (text !== undefined) item.textContent = text;
    if (!item.parentNode) group.append(item); return item;
  };
  const operations = {
    save() { stack.push({ ...state, matrix: [...state.matrix] }); },
    restore() { state = stack.pop() ?? state; },
    translate(x: number,y: number) { state.matrix = multiply(state.matrix,[1,0,0,1,x,y]); },
    rotate(angle: number) { state.matrix = multiply(state.matrix,[Math.cos(angle),Math.sin(angle),-Math.sin(angle),Math.cos(angle),0,0]); },
    transform(a: number,b: number,c: number,d: number,e: number,f: number) { state.matrix = multiply(state.matrix,[a,b,c,d,e,f]); },
    beginPath() { path = ''; }, moveTo(x: number,y: number) { path += `M${coordinate(x)} ${coordinate(y)}`; }, lineTo(x: number,y: number) { path += `L${coordinate(x)} ${coordinate(y)}`; },
    quadraticCurveTo(x: number,y: number,endX: number,endY: number) {
      const row=pathCache?.commands.get(x),cached=row?.get(y);
      if(cached&&cached.endX===endX&&cached.endY===endY){path+=cached.path;return;}
      const command=`Q${coordinate(x)} ${coordinate(y)} ${coordinate(endX)} ${coordinate(endY)}`;
      path+=command;
      // Cache display strings only, never samples. Bound memory even for a pen
      // held down indefinitely, and let clear() release the whole live group.
      if(pathCache&&(cached||pathCache.size<MAX_LIVE_COMMANDS)){
        const target=row??new Map<number,CachedQuadratic>();
        if(!row)pathCache.commands.set(x,target);
        if(!cached)pathCache.size++;
        target.set(y,{endX,endY,path:command});
      }
    },
    closePath() { path += 'Z'; },
    arc(x: number,y: number,radius: number) { path += `M${x+radius} ${y}A${radius} ${radius} 0 1 0 ${x-radius} ${y}A${radius} ${radius} 0 1 0 ${x+radius} ${y}`; },
    fill() { if (path) node('path',{d:path,fill:state.fillStyle}); },
    stroke() { if (path) node('path',{d:path,fill:'none',stroke:state.strokeStyle,'stroke-width':state.lineWidth,'stroke-linecap':state.lineCap,'stroke-linejoin':state.lineJoin}); },
    measureText(text: string) { measure.font=state.font; measure.direction=state.direction as CanvasDirection; return measure.measureText(text); },
    fillText(text: string,x: number,y: number) {
      const rtl = state.direction==='rtl';
      const anchor=state.textAlign==='center'?'middle':(state.textAlign==='right')!==rtl?'end':'start';
      const item=node('text',{x,y,fill:state.fillStyle,'text-anchor':anchor,'dominant-baseline':'text-before-edge',direction:state.direction,'xml:space':'preserve'},text);
      item.style.font=state.font; item.style.whiteSpace='pre';
    },
    drawImage(image: HTMLImageElement,x: number,y: number,width: number,height: number) { node('image',{href:image.src,x,y,width,height,preserveAspectRatio:'none'}); },
  };
  if (element.kind === 'stroke' && (element.fountainInk || element.nativeInk || element.pencilOutline)) {
    Object.assign(operations, { recordFountainRing(ring: number[], origin: { x: number; y: number }) {
      const cached = fountainPaths.get(ring);
      if (cached?.x === origin.x && cached.y === origin.y && cached.precise === precise) {
        path += cached.path;
        return;
      }
      let commands = '';
      for (let i = 0; i < ring.length; i += 2) {
        commands += `${i === 0 ? 'M' : 'L'}${coordinate(origin.x + ring[i])} ${coordinate(origin.y + ring[i + 1])}`;
      }
      commands += 'Z';
      fountainPaths.set(ring, { x: origin.x, y: origin.y, precise, path: commands });
      path += commands;
    } });
  }
  // Path methods are called thousands of times per frame. Keep them ordinary
  // properties rather than dispatching every command through a Proxy trap.
  const context = Object.defineProperties(operations, Object.fromEntries(Object.keys(state).map(key => [key, {
    get: () => state[key as keyof State],
    set: (value: unknown) => { (state as unknown as Record<string,unknown>)[key] = value; },
  }]))) as unknown as CanvasRenderingContext2D;
  if (element.kind==='stroke') drawStroke(context,element,complete); else drawElements(context,[element],images);
  if (reuse) while (group.children.length > nodeIndex) group.lastElementChild?.remove();
  return group;
}

const highlighter = (element: NoteElement) => element.kind === 'stroke' && isHighlighterStroke(element);

type EraseMask = { mask: SVGMaskElement; cuts: string[]; applied: number };
const eraseMasks = new WeakMap<SVGGElement, EraseMask>();
let nextEraseMask = 0;

function updateEraseMask(group: SVGGElement, cuts: string[], width: number, height: number) {
  let state = eraseMasks.get(group);
  if (!state || state.cuts !== cuts) {
    state?.mask.remove();
    const mask = document.createElementNS(NS, 'mask');
    const id = `haven-eraser-${++nextEraseMask}`;
    mask.id = id;
    // The mask raster covers the stroke's bounds at high zoom.
    mask.setAttribute('maskUnits', 'objectBoundingBox');
    mask.setAttribute('maskContentUnits', 'userSpaceOnUse');
    mask.setAttribute('mask-type', 'luminance');
    const white = document.createElementNS(NS, 'rect');
    white.setAttribute('width', String(width)); white.setAttribute('height', String(height));
    white.setAttribute('fill', 'white');
    mask.append(white);
    group.append(mask);
    group.setAttribute('mask', `url(#${id})`);
    state = { mask, cuts, applied: 0 };
    eraseMasks.set(group, state);
  }
  if (state.applied < cuts.length) {
    const cut = document.createElementNS(NS, 'path');
    cut.setAttribute('d', cuts.slice(state.applied).join(''));
    cut.setAttribute('fill', 'black');
    state.mask.append(cut);
    state.applied = cuts.length;
  }
}

function clearEraseMask(group: SVGGElement) {
  eraseMasks.get(group)?.mask.remove();
  group.removeAttribute('mask');
  eraseMasks.delete(group);
}

/** One drawing layer: consecutive ordinary ink shares an <svg>; consecutive highlighter strokes share one that multiplies. */
type Run = { blend: boolean; svg: SVGSVGElement; layer: Element };

export const InkVectorLayer = forwardRef<InkVectorHandle, { width: number; height: number; live?: boolean; revision?: number }>(function InkVectorLayer({width,height,live,revision=0},ref) {
  const surface=useRef<HTMLDivElement>(null), measure=useRef<CanvasRenderingContext2D | null>(null);
  const runs=useRef<Run[]>([]), viewBox=useRef('');viewBox.current=`0 0 ${width} ${height}`;
  useEffect(()=>{ for (const run of runs.current) run.svg.setAttribute('viewBox',viewBox.current); },[width,height]);
  const cache=useRef(new WeakMap<NoteElement,SVGGElement>()), lastImages=useRef<Record<string,HTMLImageElement> | null>(null);
  const lastRevision=useRef(revision);
  const lastPaint=useRef<{elements: NoteElement[]; images: Record<string,HTMLImageElement>; revision: number; preview?: InkErasePreview} | null>(null);
  const liveNode=useRef<{element: NoteElement; node: SVGGElement} | null>(null);
  const masked = useRef(new Set<SVGGElement>());
  useImperativeHandle(ref,()=>({
    clear() {
      for (const group of masked.current) clearEraseMask(group);
      masked.current.clear();
      surface.current?.replaceChildren(); runs.current=[]; lastPaint.current=null; liveNode.current=null;
    },
    paint(elements,images,complete=true,preview) {
      const host=surface.current; if(!host) return;
      const previous = lastPaint.current;
      if(complete && !preview && previous?.elements===elements && previous.images===images && previous.revision===revision && !previous.preview)return;
      lastPaint.current=complete?{elements,images,revision,preview}:null;
      measure.current ??= document.createElement('canvas').getContext('2d'); if(!measure.current) return;
      if(images!==lastImages.current || revision!==lastRevision.current) { cache.current=new WeakMap();lastImages.current=images;lastRevision.current=revision; }
      let currentMasks: Set<SVGGElement> | undefined;
      const nodes=elements.map(element=>{
        const erasing = preview?.get(element.id);
        const source = erasing?.source ?? element;
        let item=complete?cache.current.get(source):undefined;
        if(!item) {
          const reuse = live && !complete && liveNode.current?.element === element ? liveNode.current.node : undefined;
          item=vectorElement(source,images,measure.current!,complete,reuse);
          if(complete)cache.current.set(source,item);
          else if(live)liveNode.current={element,node:item};
        }
        if (erasing) {
          updateEraseMask(item, erasing.cuts, width, height);
          (currentMasks ??= new Set()).add(item);
        }
        return item;
      });
      for (const group of masked.current) if (!currentMasks?.has(group)) clearEraseMask(group);
      if (currentMasks) masked.current = currentMasks;
      else masked.current.clear();
      if (complete && (preview?.size || previous?.preview?.size) && previous?.elements.length === elements.length &&
          previous.elements.every((element, index) => element.id === elements[index].id && highlighter(element) === highlighter(elements[index]))) {
        let index = 0;
        for (const run of runs.current) for (const current of Array.from(run.svg.children)) {
          const next = nodes[index++];
          if (next && current !== next) current.replaceWith(next);
        }
        if (index === nodes.length) return;
      }
      // Keep unchanged prefix nodes in place while appending ordinary writing.
      let index=0,run=0,child=0;
      find: for (;run<runs.current.length;run++) {
        const shown=runs.current[run].svg.childNodes;
        for (child=0;child<shown.length;child++) { if(index>=nodes.length || shown[child]!==nodes[index]) break find; index++; }
      }
      if(run===runs.current.length && index===nodes.length)return;
      if(run<runs.current.length) {
        for (const later of runs.current.splice(run+1)) later.layer.remove();
        const cut=runs.current[run];
        while(cut.svg.childNodes.length>child)cut.svg.lastChild?.remove();
        if(!child) { runs.current.pop(); cut.layer.remove(); }
      }
      for (let i=index;i<nodes.length;i++) {
        const blend=highlighter(elements[i]);
        let last=runs.current[runs.current.length-1];
        if(!last || last.blend!==blend) {
          const svg=document.createElementNS(NS,'svg') as SVGSVGElement;
          svg.setAttribute('viewBox',viewBox.current);
          svg.style.cssText='position:absolute;inset:0;width:100%;height:100%;overflow:hidden';
          // Safari blends HTML elements only, never SVG ones: the multiply sits on an HTML wrapper so the
          // writing and PDF text under a highlighter stay dark there too, and ordinary ink never blends.
          let layer:Element=svg;
          if(blend) { layer=document.createElement('div'); (layer as HTMLElement).style.cssText='position:absolute;inset:0;mix-blend-mode:multiply'; layer.append(svg); }
          host.append(layer); last={blend,svg,layer}; runs.current.push(last);
        }
        last.svg.append(nodes[i]);
      }
    },
  }),[height, revision, width]);
  return <div ref={surface} data-note-vector={live?'live':'saved'} aria-hidden style={{position:'absolute',inset:0,pointerEvents:'none',overflow:'hidden'}} />;
});
