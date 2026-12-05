// What a Pomodoro world is made of, so the page can host any of them the same
// way it hosts the lake.
//
// A world has two halves, like the lake:
//   • the window at the top of the page (`SceneWindow`): the world seen from the
//     side, with the timer in its sky and Havi on a trail of platforms, one per
//     finished session (the lake: lily pads, pondView.ts);
//   • the map (opened from the page), which grows with the student's sessions
//     (the lake: "your lake" seen from above, lakeWorld.ts; the rainforest: the
//     village seen from the front, rainforest/map.ts).
// PondScene drives the window: the camera, Havi's mood and jumps, the platform
// growing with the session. The window only draws.

import type { GrovePadSpec } from "../pondRenderer";
import type { HudBox, PondFrame, PondInput } from "../pondView";
import type { Camera, LakeInput, Pt } from "../lakeWorld";
import type { CameraWorld } from "../lakeCamera";

export interface SceneWindow {
  /** Scene scale: 1 on a desktop window, smaller on a phone. */
  u: number;
  build(inp: PondInput): void;
  setData(padSpecs: GrovePadSpec[], count: number, haviPad: number): void;
  /** Cross-fades from what the canvas shows now (call before a rebuild). */
  crossfade(canvas: HTMLCanvasElement): void;
  dispose(): void;
  // geometry (world x = CSS px along the trail)
  padX(i: number): number;
  camFor(x: number): number;
  padRange(cam: number): [number, number];
  seat(i: number, cam: number): [number, number];
  onHavi(i: number, cam: number, x: number, y: number): boolean;
  draw(ctx: CanvasRenderingContext2D, f: PondFrame): void;
  hud(): HudBox;
  resetHud(): void;
}

/** What the map overlay (GroveModal) needs from a world's map. The lake's map
 *  (LakeWorld) dives out of the clouds; a map that brings its own way in and its
 *  own air draws them in `drawOver`, and the lake's clouds stay out. */
export interface WorldMap extends CameraWorld {
  /** Zoom levels (scale), closest first; 1 = the landing view. */
  levels: number[];
  /** Only this subject's things stand out, or null for all. */
  filterKey: string | null;
  readonly night: boolean;
  /** How long the way in lasts. */
  readonly diveMs: number;
  /** For the lake's clouds: the altitude the dive starts at, and where it passes. */
  readonly diveTop: number;
  cameraAtAltitude(A: number): Pt;
  build(inp: LakeInput): void;
  /** The way in: p 0 → 1 over diveMs. */
  diveCamera(p: number): Camera;
  hazeAlpha(cam: Camera, diving: boolean): number;
  /** Havi waves hello when the camera lands. */
  greet(now: number): void;
  riverExit(): Pt;
  hitRiver(sx: number, sy: number, cam: Camera): boolean;
  tap(sx: number, sy: number, cam: Camera, now: number): void;
  draw(ctx: CanvasRenderingContext2D, cam: Camera, now: number, showHavi: boolean, budgetMs: number, deferAir?: boolean, cosmetics?: readonly string[]): void;
  drawHaze(ctx: CanvasRenderingContext2D, alpha: number): void;
  /** Drawn last, over everything, in place of the lake's clouds; `dive` is the
   *  way in's progress (1 once landed). */
  drawOver?(ctx: CanvasRenderingContext2D, cam: Camera, now: number, dive: number): void;
  dispose(): void;
}

/** A pre-drawn canvas layer (a world's far or middle scenery). */
export interface Tile {
  c: HTMLCanvasElement;
  w: number;
  h: number;
}
