import { remapStickyOwners } from './stickyNotes';
import type { NoteElement } from './types';
import { newId } from './types';
import { selectionBounds, translateElements } from './ink';
import { currentDataGeneration } from '../accountReset';

// Asset references are valid only inside this account's Notes scope. Never let
// a clipboard copied before an account switch leak elements to another account.
let clipboard: { scope: string; generation: number | null; elements: NoteElement[]; image?: Blob;
  imported?: Promise<{assetId:string;width:number;height:number}> } | undefined;
const generationFor = (scope: string) => scope.startsWith('account:') ? currentDataGeneration(scope.slice(8)) : null;
export function copyNoteElements(scope: string, elements: NoteElement[]): boolean {
  if(!scope || !elements.length)return false;
  clipboard={scope,generation:generationFor(scope),elements:structuredClone(elements)};
  if(typeof window!=='undefined')window.dispatchEvent(new Event('haven:notes-clipboard'));
  return true;
}
export function copyNoteImage(scope: string, image: Blob): void {
  clipboard={scope,generation:generationFor(scope),elements:[],image};
  if(typeof window!=='undefined')window.dispatchEvent(new Event('haven:notes-clipboard'));
}
export function canPasteNoteElements(scope: string): boolean { return !!clipboard && clipboard.scope===scope && clipboard.generation===generationFor(scope) && (clipboard.elements.length>0 || !!clipboard.image); }
export async function pasteNoteImage(scope: string) {
  const source=clipboard;
  if(!source?.image || !canPasteNoteElements(scope))return null;
  if(!source.imported) source.imported=import('./media').then(({importImage})=>importImage(scope,new File([source.image!],'selection.png',{type:source.image!.type})));
  try {
    const image=await source.imported;
    if(source.scope!==scope || source.generation!==generationFor(scope))throw Error('account_generation_changed');
    return {id:newId(),kind:'image' as const,assetId:image.assetId,x:0,y:0,w:image.width,h:image.height};
  } catch(error) { source.imported=undefined;throw error; }
}
/** Copies with fresh IDs; elements grouped together stay grouped under a new group ID. */
export function withFreshIds(elements: NoteElement[]): NoteElement[] {
  const groups=new Map<string,string>();
  return remapStickyOwners(elements, elements.map(element=>({...element,id:newId(),...(element.groupId?{groupId:groups.get(element.groupId)??(()=>{const id=newId();groups.set(element.groupId!,id);return id;})()}: {})})));
}
export function pasteNoteElements(scope: string, x?: number, y?: number): NoteElement[] {
  if(!clipboard || !canPasteNoteElements(scope) || !clipboard.elements.length)return [];
  const elements=withFreshIds(structuredClone(clipboard.elements));
  const ids=elements.map(element=>element.id),bounds=selectionBounds(elements,ids)!;
  return translateElements(elements,ids,x===undefined?20:x-bounds.x,y===undefined?20:y-bounds.y);
}
