import type { PlannerData, PlannerNote, PlannerWeekIcon, PlannerWeekStrike } from "@/types";

export type PlannerMarkKind = "completedWeeks" | "weekIcons" | "weekStrikes";

/** What this page changed that the server copy may not show yet. */
export interface LocalPlannerChanges {
  /** Items whose screen copy wins (unsent, being saved, or saved after the fetch began); absent on screen = deleted here. */
  items: ReadonlySet<string>;
  /** Week marks whose screen value wins, as `${kind}:${key}`. */
  marks: ReadonlySet<string>;
  /** Items deleted on this page, waiting for undo to close or the delete to land. */
  hidden: ReadonlySet<string>;
  /** Server ids of new items still shown under their temporary id. */
  shownAsTemp: ReadonlySet<string>;
}

/**
 * The server copy of a shared planner with this page's own unconfirmed changes
 * kept on top, so other members' edits appear while this member is typing.
 */
export function overlayLocalPlanner(server: PlannerData, screen: PlannerData, local: LocalPlannerChanges): PlannerData {
  const onScreen = new Map(screen.notes.map((note) => [note.id, note]));
  const onServer = new Set(server.notes.map((note) => note.id));
  const notes: PlannerNote[] = [];
  for (const note of server.notes) {
    if (local.hidden.has(note.id) || local.shownAsTemp.has(note.id)) continue;
    if (!local.items.has(note.id)) { notes.push(note); continue; }
    const own = onScreen.get(note.id);
    if (own) notes.push(own);
  }
  // Items only this page has: new ones not on the server yet, and ones being saved.
  for (const note of screen.notes) {
    if (onServer.has(note.id) || local.hidden.has(note.id)) continue;
    if (note.id.startsWith("temp-") || local.items.has(note.id)) notes.push(note);
  }
  const marks = <V extends string>(kind: PlannerMarkKind) => {
    const values = { ...(server[kind] ?? {}) } as Record<string, V>;
    const own = (screen[kind] ?? {}) as Record<string, V>;
    for (const mark of local.marks) {
      if (!mark.startsWith(`${kind}:`)) continue;
      const key = mark.slice(kind.length + 1);
      if (key in own) values[key] = own[key]; else delete values[key];
    }
    return values;
  };
  return {
    ...server,
    notes,
    completedWeeks: marks("completedWeeks"),
    weekIcons: marks<PlannerWeekIcon>("weekIcons"),
    weekStrikes: marks<PlannerWeekStrike>("weekStrikes"),
  };
}
