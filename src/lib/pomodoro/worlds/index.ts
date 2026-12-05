// The Pomodoro worlds. The public app has the lake only; other worlds stay local.
// Each world brings its own window (the scene at the top of the page) and its own map.

import type { PomodoroBiome } from "@/types";
import type { TranslationKey } from "@/i18n/translations/en";
import { PondView } from "../pondView";
import { LakeWorld } from "../lakeWorld";
import type { SceneWindow, WorldMap } from "./types";

export interface WorldInfo {
  id: PomodoroBiome;
  name: TranslationKey;
  detail: TranslationKey;
  /** a small swatch for the picker: the world's sky over its ground */
  swatch: string;
  /** the map's words: the page's button, its title, and what it counts */
  map: { button: TranslationKey; title: TranslationKey; count: TranslationKey; one: TranslationKey; empty: TranslationKey; rule: TranslationKey };
}
const LAKE_MAP = { button: "pom_grove", title: "pom_groveTitle", count: "pom_groveCount", one: "pom_groveOne", empty: "pom_groveEmpty", rule: "pom_treeRule" } as const;

export const WORLDS: readonly WorldInfo[] = [
  { id: "lake", name: "pom_worldLake", detail: "pom_worldLakeDetail", swatch: "linear-gradient(180deg,#92bcc6 0%,#c2d5c8 48%,#457f9e 52%,#2c6c70 100%)", map: LAKE_MAP },
];

export function worldInfo(id: PomodoroBiome): WorldInfo {
  return WORLDS.find((w) => w.id === id) ?? WORLDS[0];
}

/** The world to show: an unknown or removed saved world falls back to the lake. */
export function shownWorld(id: PomodoroBiome | undefined): PomodoroBiome {
  return id && WORLDS.some((x) => x.id === id) ? id : "lake";
}

/** The world's map (the lake's, unless the world brings its own). */
export function createMap(id: PomodoroBiome): WorldMap {
  return new LakeWorld();
}

export function createWindow(id: PomodoroBiome): SceneWindow {
  return new PondView();
}
