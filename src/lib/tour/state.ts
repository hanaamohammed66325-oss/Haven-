// What the running tour shares with the app shell: whether it is on, whether the
// page shows the demo copy, and which generation of the in-memory copy is mounted.
// No dependencies, so low-level helpers (logEvent) can read it too.

import { useSyncExternalStore } from "react";
import type { TourScene } from "./chapters";

export interface TourState {
  active: boolean;
  /** The student has no courses, so the page shows demo data instead of theirs. */
  demo: boolean;
  /** Bumped to throw away the in-memory copy and everything the page holds. */
  generation: number;
  scene: TourScene | null;
}

const OFF: TourState = { active: false, demo: false, generation: 0, scene: null };
let state = OFF;
const listeners = new Set<() => void>();

export function setTourState(patch: Partial<TourState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const snapshot = () => state;
const serverSnapshot = () => OFF;

export const tourIsActive = () => state.active;
export const useTourState = () => useSyncExternalStore(subscribe, snapshot, serverSnapshot);

/** How the tour changes page. The local preview swaps its own pages instead. */
let navigator: ((route: string) => void) | null = null;
export function setTourNavigator(fn: ((route: string) => void) | null): void { navigator = fn; }
export const tourNavigator = () => navigator;
