import type { NoteElement } from './types';
import { elementAtPoint, elementBounds, elementIntersectsPolygon, expandSelectionGroups, pointInPolygon, type Point, type Bounds } from './ink';
import { isShapeTool } from './shapes';

export const SELECTION_TARGETS = ['handwriting', 'pencil', 'highlighter', 'images', 'shapes', 'arrows', 'text'] as const;
export type SelectionTarget = typeof SELECTION_TARGETS[number];
export interface SelectionSettings { mode: 'freehand' | 'rectangle'; containment: boolean; targets: Record<SelectionTarget, boolean> }
export const DEFAULT_SELECTION: SelectionSettings = { mode: 'freehand', containment: false, targets: { handwriting:true,pencil:true,highlighter:true,images:true,shapes:true,arrows:true,text:true } };
export function safeSelection(value: unknown): SelectionSettings {
  const source=value && typeof value==='object'?value as Partial<SelectionSettings>:{};
  return { mode:source.mode==='rectangle'?'rectangle':'freehand', containment:source.containment===true,
    targets:Object.fromEntries(SELECTION_TARGETS.map(key=>[key,source.targets?.[key]!==false])) as Record<SelectionTarget,boolean> };
}
export function selectionCategory(element: NoteElement): SelectionTarget {
  if(element.kind==='image') return 'images'; if(element.kind==='text') return 'text';
  return element.tool==='arrow'?'arrows':isShapeTool(element.tool)?'shapes':element.tool==='highlighter'?'highlighter':element.tool==='pencil'?'pencil':'handwriting';
}
export function selectionPolygon(points: readonly Point[], mode: SelectionSettings['mode']): Point[] {
  if(mode==='freehand' || points.length<2) return [...points];
  const a=points[0],b=points[points.length-1];return [{x:a.x,y:a.y},{x:b.x,y:a.y},{x:b.x,y:b.y},{x:a.x,y:b.y}];
}

export function selectionRegionBounds(points: readonly Point[], page: {width:number;height:number}): Bounds | null {
  if (points.length < 3 || points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return null;
  let left=page.width, top=page.height, right=0, bottom=0;
  for(const point of points) { left=Math.min(left,point.x);top=Math.min(top,point.y);right=Math.max(right,point.x);bottom=Math.max(bottom,point.y); }
  left=Math.max(0,left);top=Math.max(0,top);right=Math.min(page.width,right);bottom=Math.min(page.height,bottom);
  return right-left>=1 && bottom-top>=1 ? {x:left,y:top,w:right-left,h:bottom-top} : null;
}
export function selectElements(elements: NoteElement[], points: readonly Point[], settings: SelectionSettings): string[] {
  const polygon=selectionPolygon(points,settings.mode);if(polygon.length<3)return [];
  const eligible=elements.filter(element=>settings.targets[selectionCategory(element)]);
  const hit=eligible.filter(element=>{
    if(!settings.containment)return elementIntersectsPolygon(element,polygon);
    const b=elementBounds(element);return [{x:b.x,y:b.y},{x:b.x+b.w,y:b.y},{x:b.x+b.w,y:b.y+b.h},{x:b.x,y:b.y+b.h}].every(point=>pointInPolygon(point,polygon));
  }).map(element=>element.id);
  const allowed=new Set(eligible.map(element=>element.id));
  return expandSelectionGroups(elements,hit).filter(id=>allowed.has(id));
}

/**
 * Objects a finger or mouse picks up with any tool: stickers, images, text
 * boxes and shapes. Handwriting stays ink, and a page-sized scan stays a
 * writing surface rather than something that slides away under the pointer.
 */
export function movableObjectAtPoint(elements: NoteElement[], point: Point, page: { width: number; height: number }, tolerance = 3): string[] {
  const eligible=elements.filter(element=>{
    const category=selectionCategory(element);
    if(category==='images') return element.kind==='image' && element.w*element.h < page.width*page.height*.7;
    return category==='text'||category==='shapes'||category==='arrows';
  });
  const hit=elementAtPoint(eligible,point,tolerance);
  return hit ? expandSelectionGroups(elements,[hit.id]) : [];
}

export function selectElementAtPoint(elements: NoteElement[], point: Point, settings: SelectionSettings, tolerance = 3): string[] {
  const eligible=elements.filter(element=>settings.targets[selectionCategory(element)]),hit=elementAtPoint(eligible,point,tolerance);
  if(!hit)return [];
  const allowed=new Set(eligible.map(element=>element.id));
  return expandSelectionGroups(elements,[hit.id]).filter(id=>allowed.has(id));
}
