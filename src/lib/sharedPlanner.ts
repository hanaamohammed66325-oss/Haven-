/**
 * Shared planners: a shared copy of the student's semester planner that two or
 * more students edit together. The copy is made once and is independent of the
 * student's own planner afterwards. All reads and writes go through the locked
 * shared_planner_* RPCs (supabase/migrations/20261111120000_shared_planners.sql).
 */
import { supabase } from "@/lib/supabase";
import type { PlannerCopy } from "@/lib/plannerCopy";
import type { AcademicInfo, CustomHoliday, PlannerData, PlannerNote, PlannerWeekIcon, PlannerWeekStrike, Semester } from "@/types";

export type SharedRole = "owner" | "editor" | "viewer";

export interface SharedPlannerSummary {
  id: string;
  title: string;
  role: SharedRole;
  /** Last change on the server (ISO); orders "most recent" for Workspace links. */
  updatedAt: string;
}

/** The part of a term the planner grid needs. */
export type SharedSemester = Pick<Semester, "startDate" | "endDate" | "calendarType"> & Partial<Pick<Semester, "weeks" | "finalsWeeks">> & {
  includeUniversityHolidays?: boolean;
  purpose?: "workspace";
  dismissedHolidays?: string[];
  customHolidays?: CustomHoliday[];
};

export interface SharedMember {
  userId: string;
  name: string;
  role: SharedRole;
  isMe: boolean;
}

export interface SharedPlanner {
  id: string;
  title: string;
  semester: SharedSemester;
  academic: Pick<AcademicInfo, "universitySlug" | "universityName">;
  planner: PlannerData;
  version: number;
  role: SharedRole;
  isOwner: boolean;
  members: SharedMember[];
}

export interface GroupMate {
  userId: string;
  name: string;
  groupName: string;
}

type MarkKind = "completedWeeks" | "weekIcons" | "weekStrikes";

const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};

export async function listSharedPlanners(purpose?: "workspace"): Promise<SharedPlannerSummary[]> {
  const { data, error } = await supabase.rpc(purpose === "workspace" ? "haven_group_workspace_list" : "shared_planner_list");
  fail(error);
  return ((data ?? []) as { id: string; title: string; role: SharedRole; updated_at: string }[])
    .map((r) => ({ id: r.id, title: r.title, role: r.role, updatedAt: r.updated_at }));
}

const strMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === "string") out[k] = x;
  }
  return out;
};

/** The planner, or null when it has not changed since `knownVersion`. */
export async function getSharedPlanner(id: string, knownVersion?: number): Promise<SharedPlanner | null> {
  const { data, error } = await supabase.rpc("shared_planner_get", { p_planner: id, p_known_version: knownVersion ?? null });
  fail(error);
  const d = data as Record<string, unknown>;
  if (d.unchanged) return null;
  const marks = (d.marks ?? {}) as Record<string, unknown>;
  const items = (d.items ?? []) as { id: string; week: number; day: number | null; text: string; tag: string | null; color: string | null; done: boolean; dueTime: string | null }[];
  const notes: PlannerNote[] = items.map((i) => ({
    id: i.id,
    week: i.week,
    day: i.day ?? undefined,
    text: i.text,
    color: i.color ?? "#477680",
    tag: i.tag ?? undefined,
    done: i.done,
    dueTime: i.dueTime,
  }));
  return {
    id: d.id as string,
    title: d.title as string,
    semester: d.semester as SharedSemester,
    academic: (d.academic ?? {}) as SharedPlanner["academic"],
    planner: {
      notes,
      strokes: [],
      highlights: [],
      autoEdits: {},
      completedWeeks: strMap(marks.completedWeeks),
      weekIcons: strMap(marks.weekIcons) as Record<string, PlannerWeekIcon>,
      weekStrikes: strMap(marks.weekStrikes) as Record<string, PlannerWeekStrike>,
    },
    version: Number(d.version),
    role: d.role as SharedRole,
    isOwner: d.isOwner === true,
    members: (d.members ?? []) as SharedMember[],
  };
}

const hex = (c: string | undefined) => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : null);

export async function createSharedPlanner(args: {
  title: string;
  displayName: string;
  semester: SharedSemester;
  academic: Pick<AcademicInfo, "universitySlug" | "universityName">;
  includeUniversityHolidays: boolean;
  purpose?: "workspace";
  /** starting content when the planner is a copy of an existing one */
  copy?: PlannerCopy;
}): Promise<string> {
  const { semester } = args;
  const snapshot: SharedSemester = {
    startDate: semester.startDate,
    endDate: semester.endDate,
    calendarType: semester.calendarType,
    weeks: semester.weeks,
    finalsWeeks: semester.finalsWeeks,
    includeUniversityHolidays: args.includeUniversityHolidays,
    purpose: args.purpose,
    // A copy shows the same holidays as its source.
    ...(args.copy && semester.dismissedHolidays?.length ? { dismissedHolidays: semester.dismissedHolidays } : {}),
    ...(args.copy && semester.customHolidays?.length ? { customHolidays: semester.customHolidays } : {}),
  };
  const { data, error } = await supabase.rpc("shared_planner_create", {
    p_title: args.title.trim().slice(0, 60),
    p_display_name: args.displayName.trim().slice(0, 40),
    p_semester: snapshot,
    p_academic: { universitySlug: args.academic.universitySlug ?? null, universityName: args.academic.universityName ?? "" },
    p_marks: args.copy?.marks ?? {},
    p_items: args.copy?.items ?? [],
  });
  fail(error);
  return data as string;
}

export async function addSharedItem(plannerId: string, note: Omit<PlannerNote, "id">): Promise<string> {
  const { data, error } = await supabase.rpc("shared_planner_add_item", {
    p_planner: plannerId,
    p_week: note.week,
    p_day: note.day ?? null,
    p_text: note.text,
    p_tag: note.tag ?? null,
    p_color: hex(note.color),
    p_due_time: note.dueTime ?? null,
  });
  fail(error);
  return data as string;
}

export async function updateSharedItem(id: string, patch: Partial<PlannerNote>): Promise<void> {
  const p: Record<string, unknown> = {};
  if (patch.text !== undefined) p.text = patch.text;
  if (patch.tag !== undefined) p.tag = patch.tag ?? null;
  if (patch.color !== undefined) p.color = hex(patch.color);
  if (patch.done !== undefined) p.done = !!patch.done;
  if (patch.dueTime !== undefined) p.dueTime = patch.dueTime ?? null;
  if (!Object.keys(p).length) return;
  const { error } = await supabase.rpc("shared_planner_update_item", { p_item: id, p_patch: p });
  fail(error);
}

export async function deleteSharedItem(id: string): Promise<void> {
  const { error } = await supabase.rpc("shared_planner_delete_item", { p_item: id });
  fail(error);
}

export async function setSharedWeekMark(plannerId: string, kind: MarkKind, key: string, value: string | null): Promise<void> {
  const { error } = await supabase.rpc("shared_planner_set_week_mark", { p_planner: plannerId, p_kind: kind, p_key: key, p_value: value });
  fail(error);
}

export async function sharedInviteToken(plannerId: string, role: "editor" | "viewer"): Promise<string> {
  const { data, error } = await supabase.rpc("shared_planner_invite", { p_planner: plannerId, p_role: role });
  fail(error);
  return data as string;
}

export async function joinSharedPlanner(token: string, displayName: string): Promise<string> {
  const { data, error } = await supabase.rpc("shared_planner_join", { p_token: token, p_display_name: displayName.trim().slice(0, 40) });
  fail(error);
  return data as string;
}

export async function sharedGroupMates(plannerId: string): Promise<GroupMate[]> {
  const { data, error } = await supabase.rpc("shared_planner_group_mates", { p_planner: plannerId });
  fail(error);
  return ((data ?? []) as { user_id: string; display_name: string; group_name: string }[]).map((r) => ({ userId: r.user_id, name: r.display_name, groupName: r.group_name }));
}

export async function addSharedMember(plannerId: string, userId: string, role: "editor" | "viewer"): Promise<void> {
  const { error } = await supabase.rpc("shared_planner_add_member", { p_planner: plannerId, p_user: userId, p_role: role });
  fail(error);
}

export async function addSharedPlannerFriend(plannerId: string, userId: string, role: "editor" | "viewer"): Promise<void> {
  const { error } = await supabase.rpc("shared_planner_add_friend", { p_planner: plannerId, p_user: userId, p_role: role });
  if (error) throw new Error(error.code === "PGRST202" ? "offline" : error.message);
}

export async function setSharedRole(plannerId: string, userId: string, role: "editor" | "viewer"): Promise<void> {
  const { error } = await supabase.rpc("shared_planner_set_role", { p_planner: plannerId, p_user: userId, p_role: role });
  fail(error);
}

export async function removeSharedMember(plannerId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc("shared_planner_remove_member", { p_planner: plannerId, p_user: userId });
  fail(error);
}

export async function deleteSharedPlanner(plannerId: string): Promise<void> {
  const { error } = await supabase.rpc("shared_planner_delete", { p_planner: plannerId });
  fail(error);
}
