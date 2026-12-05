import type { Point } from './doodles';

/** Keep hands and drawings inside the visible pane, even in a split workspace. */
export function companionSpots(width:number, height:number): readonly Point[] {
  if(width<280 || height<320)return [];
  if(width<430)return [[width-192,140],[width-192,height-104]];
  return [[48,140],[width-192,140],[48,height-104],[width-192,height-104]];
}

export function companionPerch(width:number, pointer:Point|null):Point {
  return [pointer && pointer[0]>width/2 ? 48 : Math.max(48,width-60),12];
}
