// ---------------------------------------------------------------------------
// Cloud data layer. Wraps all Supabase reads/writes for the user's academic
// data so the rest of the app never talks to Supabase directly.
//
// Translation happens HERE (and only here): the app keeps its own field names
// (creditHours, weight, unit, date, …); this module maps them to the database
// column names (credits, percentage, unit, graded_on, …) on the way in/out.
//
// Every insert includes user_id = the current logged-in user's id, which Row
// Level Security requires. Functions return the (translated) data on success
// and throw a clear Error on failure — consistently.
//
// Built to grow: attendance / tasks / schedule features can add their own
// functions to this same file later.
// ---------------------------------------------------------------------------

import { supabase, sessionUserId } from "./supabase";
import { tourIsActive } from "./tour/state";
import { latestSync } from "./latestSync";
import { toISODate } from "./dates";
import { createAbsenceSync, type AbsenceAlertRow } from "./absenceSync";
import { createOutbox, type OutboxStore } from "./pushOutbox";
import type { ComponentType, GradeComponent, WeightUnit } from "@/types";

export type { AbsenceAlertRow };

/** Resolve the current user's id (required on every insert by RLS). */
async function currentUserId(): Promise<string> {
  const id = await sessionUserId();
  if (!id) throw new Error("Not signed in.");
  return id;
}

// ---------------------------------------------------------------------------
// Per-user activity tracking (public.user_events)
// ---------------------------------------------------------------------------
/**
 * Fire-and-forget activity event for the current user. No-ops when signed out
 * and never throws — tracking must never break the app. Powers the admin
 * activity feed (admin_user_activity UNIONs public.user_events).
 */
export async function logEvent(event: string, meta: Record<string, unknown> = {}, expectedUserId?: string): Promise<void> {
  // What the tour does on the page never reaches the student's activity feed.
  if (tourIsActive() && !event.startsWith("tour_")) return;
  try {
    const uid = await sessionUserId();
    if (!uid || (expectedUserId && uid !== expectedUserId)) return;
    await supabase.from("user_events").insert({ user_id: uid, event, meta });
  } catch {
    // best-effort — ignore failures
  }
}

/**
 * Percentage cutoffs the admin approved from students' real results
 * (public.grade_cutoffs, readable by everyone): catalogue slug → lowest % per
 * letter. Never throws — without them the estimated cutoffs stay.
 */
export async function getGradeCutoffs(): Promise<Record<string, Record<string, number>>> {
  try {
    const { data, error } = await supabase.from("grade_cutoffs").select("university, cutoffs");
    if (error || !data) return {};
    const out: Record<string, Record<string, number>> = {};
    for (const r of data as { university: string; cutoffs: unknown }[]) {
      if (r.cutoffs && typeof r.cutoffs === "object") out[r.university] = r.cutoffs as Record<string, number>;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Queue a push reminder for later delivery (the "outbox"). The CLIENT computes
 * the smart content and the exact send time; the scheduler-tick edge function
 * delivers it even when the app is closed. Upsert on (user_id, dedup_key) keeps
 * one row per logical reminder (e.g. one per day) — re-running refreshes the
 * content but never clears `sent_at`, so a delivered reminder is not re-sent.
 * Fire-and-forget; never throws.
 */
export async function enqueueScheduledPush(p: {
  dedupKey: string;
  sendAt: string; // ISO timestamp
  title: string;
  body: string;
}): Promise<void> {
  await outbox.enqueue(p);
}

// The outbox rules live in lib/pushOutbox (testable); this is the table it writes.
// Only an unsent row can be cancelled and only a row marked before its send time
// can be revived, so delivered reminders are never touched.
const outboxStore: OutboxStore = {
  async read(uid, dedupKey) {
    const { data } = await supabase
      .from("scheduled_pushes")
      .select("send_at, sent_at, cancelled_at")
      .eq("user_id", uid)
      .eq("dedup_key", dedupKey)
      .maybeSingle();
    return data ? { sendAt: data.send_at as string, sentAt: (data.sent_at as string | null) ?? null, cancelledAt: (data.cancelled_at as string | null) ?? null } : null;
  },
  async upsert(uid, p, revive) {
    await supabase.from("scheduled_pushes").upsert(
      {
        user_id: uid, dedup_key: p.dedupKey, send_at: p.sendAt, title: p.title, body: p.body,
        // Only a cancelled row comes back; a delivered one never carries these fields here.
        ...(revive ? { sent_at: null, cancelled_at: null } : {}),
      },
      { onConflict: "user_id,dedup_key" }
    );
  },
  async undeliveredKeys(uid, prefix) {
    const { data } = await supabase
      .from("scheduled_pushes")
      .select("dedup_key")
      .eq("user_id", uid)
      .is("sent_at", null)
      .like("dedup_key", `${prefix}%`);
    return (data ?? []).map((row) => row.dedup_key as string);
  },
  async cancel(uid, dedupKeys, nowIso) {
    // In small groups: a long list of keys would make the request URL too long.
    for (let i = 0; i < dedupKeys.length; i += 40) {
      await supabase
        .from("scheduled_pushes")
        .update({ sent_at: nowIso, cancelled_at: nowIso })
        .eq("user_id", uid)
        .is("sent_at", null)
        .in("dedup_key", dedupKeys.slice(i, i + 40));
    }
  },
};
const outbox = createOutbox({ sessionUserId, store: outboxStore });

/**
 * Reconcile the outbox: keep only the undelivered reminders that SHOULD still
 * fire. Among this user's rows whose dedup_key starts with `prefix` and that
 * haven't been sent yet, any key not in `keep` is deleted. This is how a
 * reminder stops firing once its task is checked off OR deleted — a deleted
 * task leaves no note to cancel by key, so we prune by "not in the live set"
 * instead. A stale row is CANCELLED by stamping `sent_at` (the delivery cron,
 * deliverOutbox, only picks `sent_at IS NULL`), rather than deleted: the table
 * grants owners insert/select/update but not delete, and an UPDATE keeps this
 * working with no schema/RLS change. Only undelivered rows are touched.
 * Fire-and-forget; never throws.
 */
export async function reconcileScheduledPushes(prefix: string, keep: Set<string>): Promise<void> {
  // The stale rows are marked cancelled (sent_at and cancelled_at) so the cron
  // skips them; queuing the same reminder again brings one back (lib/pushOutbox).
  await outbox.reconcile(prefix, keep);
}

// Absence alerts (lib/absenceSync): bound to the account whose data built them,
// one request at a time, retried when the connection comes back.
const absenceSync = createAbsenceSync({
  sessionUserId,
  rpc: async (expectedUid, alerts) => {
    const { error } = await supabase.rpc("sync_absence_alerts", { p_expected_uid: expectedUid, p_alerts: alerts });
    return error ? { code: error.code ?? "" } : null;
  },
});
let absenceRetryHooked = false;

/**
 * Make the outbox's absence alerts (`att-` rows) of `accountId` match the
 * levels the student is at now, in one locked server step
 * (sync_absence_alerts): a new level is queued, a level no longer current is
 * cancelled without being used up, a cancelled one is brought back, and a
 * delivered one is never sent again. The server refuses it unless the request
 * comes from that same account. Never throws.
 */
export function syncAbsenceAlerts(accountId: string | null | undefined, alerts: AbsenceAlertRow[]): void {
  if (!absenceRetryHooked && typeof window !== "undefined") {
    absenceRetryHooked = true;
    window.addEventListener("online", () => absenceSync.retry());
  }
  absenceSync.sync(accountId, alerts);
}

// ---------------------------------------------------------------------------
// Subscription / premium entitlement (public.subscriptions)
// ---------------------------------------------------------------------------

// Fields are kept in snake_case to match the DB row exactly, so the access
// predicates in premium.js (isInTrial / isActiveSubscriber) can read them
// directly. Status enum: 'trial' | 'active' | 'cancelled' | 'expired' |
// 'payment_failed'.
export interface DbSubscription {
  plan: string; // 'free' | 'premium'
  status: string;
  billing_cycle: string | null; // '4months' | '6months' | 'yearly' | null
  trial_ends_at: string | null;
  expires_at: string | null;
  amount_sar: number | null;
  next_billing_at: string | null;
  cancelled_at: string | null;
}

/** The current user's subscription row, or null if none / not signed in.
 *  Unlike the academic reads, this does NOT throw when signed out — callers
 *  (e.g. the mascot gate) just treat "no session" as "not premium". */
export async function getSubscription(): Promise<DbSubscription | null> {
  const userId = await sessionUserId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from("subscriptions")
    .select("plan, status, billing_cycle, trial_ends_at, expires_at, amount_sar, next_billing_at, cancelled_at")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    plan: data.plan,
    status: data.status,
    billing_cycle: data.billing_cycle ?? null,
    trial_ends_at: data.trial_ends_at ?? null,
    expires_at: data.expires_at ?? null,
    amount_sar: data.amount_sar ?? null,
    next_billing_at: data.next_billing_at ?? null,
    cancelled_at: data.cancelled_at ?? null,
  };
}

/** The current user's premium-relevant profile flags, or null if not signed in.
 *  Like getSubscription, this never throws on "no session". `is_vip` grants
 *  Premium free forever (set by the DB for the VIP accounts). */
export interface DbProfileFlags {
  is_vip: boolean;
  is_beta: boolean;
}

export async function getProfileFlags(): Promise<DbProfileFlags | null> {
  const userId = await sessionUserId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from("profiles")
    .select("is_vip, is_beta")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return { is_vip: Boolean(data?.is_vip), is_beta: Boolean(data?.is_beta) };
}

/** Touch last_active_at on the current user's profile. Fire-and-forget. */
export async function touchLastActive(): Promise<void> {
  const userId = await sessionUserId();
  if (!userId) return;
  await supabase
    .from("profiles")
    .update({ last_active_at: new Date().toISOString() })
    .eq("id", userId);
}

// --- app-facing shapes (already in the app's field names) -------------------

export interface DbSemester {
  id: string;
  name: string;
  weeks: number; // teaching_weeks
  finalsWeeks: number; // finals_weeks
  startDate: string | null; // start_date
  endDate: string | null; // end_date
  progress: Record<string, unknown>;
  isActive: boolean;
}

export interface DbCourse {
  id: string;
  name: string;
  creditHours: number; // credits
  position: number;
  attendanceLimit: number; // attendance_limit (per-course withdrawal % )
  attendanceMode?: "hour" | "lecture"; // attendance_mode (counting method)
  perLecturePct?: number; // per_lecture_pct (manual % per lecture, lecture mode)
  instructorName?: string;
  color?: string;
}

// ---------------------------------------------------------------------------
// Semester
// ---------------------------------------------------------------------------

const mapSemester = (row: {
  id: string;
  name: string;
  teaching_weeks: number;
  finals_weeks: number;
  start_date: string | null;
  end_date: string | null;
  progress?: unknown;
  is_active?: boolean;
}): DbSemester => ({
  id: row.id,
  name: row.name,
  weeks: row.teaching_weeks,
  finalsWeeks: row.finals_weeks,
  startDate: row.start_date,
  endDate: row.end_date,
  progress: row.progress && typeof row.progress === "object" && !Array.isArray(row.progress)
    ? row.progress as Record<string, unknown>
    : {},
  isActive: row.is_active === true,
});

const SEMESTER_COLS = "id, name, teaching_weeks, finals_weeks, start_date, end_date, progress, is_active";
const LEGACY_SEMESTER_COLS = "id, name, teaching_weeks, finals_weeks, start_date, end_date, is_active";

/** The current user's active semester, or null if none exists yet.
 *  ALWAYS scoped to the current auth user — a semester is never resolved for
 *  anyone else, which is what keeps a course from attaching to the wrong account.
 *  Two first loads racing can each create one, so a student may have two
 *  active terms (one empty). Always pick the same one: the one holding their
 *  courses, else the oldest — never whichever row the database returns first. */
export async function getActiveSemester(): Promise<DbSemester | null> {
  const userId = await currentUserId();
  let { data, error } = await supabase
    .from("semesters")
    .select(`${SEMESTER_COLS}, courses(count)`)
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("created_at", { ascending: true });
  if (error) {
    const legacy = await supabase
      .from("semesters")
      .select(`${LEGACY_SEMESTER_COLS}, courses(count)`)
      .eq("user_id", userId)
      .eq("is_active", true)
      .order("created_at", { ascending: true });
    data = legacy.data as unknown as typeof data;
    error = legacy.error;
  }
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as (Parameters<typeof mapSemester>[0] & { courses?: { count: number }[] })[];
  const pick = rows.find((r) => (r.courses?.[0]?.count ?? 0) > 0) ?? rows[0];
  return pick ? mapSemester(pick) : null;
}

export async function listSemesters(): Promise<DbSemester[]> {
  const userId = await currentUserId();
  let { data, error } = await supabase
    .from("semesters")
    .select(SEMESTER_COLS)
    .eq("user_id", userId)
    .order("start_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error) {
    const legacy = await supabase
      .from("semesters")
      .select(LEGACY_SEMESTER_COLS)
      .eq("user_id", userId)
      .order("start_date", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false });
    data = legacy.data as unknown as typeof data;
    error = legacy.error;
  }
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapSemester);
}

/** Which of these terms hold no courses, planner items or timetable rows. Called
 *  with the few terms that could be an empty copy (duplicateSemesterCandidates),
 *  one tiny query per table, so it costs nothing for an account without copies. */
export async function semestersWithoutRows(ids: string[]): Promise<Set<string>> {
  const userId = await currentUserId();
  const empty = new Set<string>();
  await Promise.all(ids.map(async (id) => {
    for (const table of ["courses", "planner_items", "timetable_entries"] as const) {
      const { data, error } = await supabase.from(table).select("id")
        .eq("user_id", userId).eq("semester_id", id).limit(1);
      if (error) throw new Error(error.message);
      if ((data ?? []).length) return;
    }
    empty.add(id);
  }));
  return empty;
}

export interface DbSemesterArchive {
  semester: DbSemester;
  courses: Array<DbCourse & {
    components: GradeComponent[];
    sessions: DbAttendanceSession[];
    absences: DbAbsence[];
    timetable: DbTimetableEntry[];
  }>;
  planner: DbPlannerItem[];
}

/** Read a past term without activating it or exposing any write path. */
export async function getSemesterArchive(id: string): Promise<DbSemesterArchive> {
  const userId = await currentUserId();
  const semester = (await listSemesters()).find((item) => item.id === id);
  if (!semester) throw new Error("Semester not found.");
  const [courseResult, plannerResult] = await Promise.all([
    supabase.from("courses").select(COURSE_COLS)
      .eq("user_id", userId).eq("semester_id", id).order("position", { ascending: true }),
    supabase.from("planner_items").select(PLANNER_COLS)
      .eq("user_id", userId).eq("semester_id", id).order("created_at", { ascending: true }),
  ]);
  if (courseResult.error) throw new Error(courseResult.error.message);
  if (plannerResult.error) throw new Error(plannerResult.error.message);
  const rows = courseResult.data ?? [];
  const ids = rows.map((row) => row.id);
  const planner = (plannerResult.data ?? []).map((row) => ({
    id: row.id,
    week: row.week_number ?? 0,
    day: row.day_of_week == null || row.day_of_week === PLANNER_WHOLE_WEEK ? null : row.day_of_week,
    tag: row.tag ?? null,
    text: row.note ?? "",
    done: !!row.done,
    dueTime: row.due_time ?? null,
    color: row.color ?? null,
  }));
  if (!ids.length) return { semester, courses: [], planner };
  const [grades, sessions, absences, timetable] = await Promise.all([
    supabase.from("grade_components").select(`course_id, ${COMPONENT_COLS}`)
      .eq("user_id", userId).in("course_id", ids).order("created_at", { ascending: true }),
    supabase.from("attendance_sessions").select("id, course_id, day_of_week, duration_minutes")
      .eq("user_id", userId).in("course_id", ids),
    supabase.from("attendance_absences").select("id, course_id, absent_on, minutes, excused, tardiness")
      .eq("user_id", userId).in("course_id", ids).order("created_at", { ascending: true }),
    supabase.from("timetable_entries").select("id, course_id, day_of_week, start_time, end_time, room, note")
      .eq("user_id", userId).eq("semester_id", id),
  ]);
  for (const result of [grades, sessions, absences, timetable]) {
    if (result.error) throw new Error(result.error.message);
  }
  return {
    semester,
    planner,
    courses: rows.map((row) => ({
      ...mapCourse(row),
      components: (grades.data ?? []).filter((item) => item.course_id === row.id).map(mapComponent),
      sessions: (sessions.data ?? []).filter((item) => item.course_id === row.id).map((item) => ({
        id: item.id, courseId: item.course_id,
        day: fromDayOfWeek(item.day_of_week), minutes: item.duration_minutes ?? 0,
      })),
      absences: (absences.data ?? []).filter((item) => item.course_id === row.id).map((item) => ({
        id: item.id, courseId: item.course_id, day: weekdayFromIso(item.absent_on),
        minutes: Number(item.minutes) || 0, date: item.absent_on ?? undefined,
        excused: item.excused ?? false,
        tardiness: item.tardiness != null ? Number(item.tardiness) : undefined,
      })),
      timetable: (timetable.data ?? []).filter((item) => item.course_id === row.id).map((item) => {
        const detail = decodeTtNote(item.note);
        return {
          id: item.id,
          sessionId: detail.sessionId,
          courseId: item.course_id,
          day: fromDayOfWeek(item.day_of_week),
          time: item.start_time ?? undefined,
          endTime: item.end_time ?? undefined,
          building: detail.building,
          room: item.room ?? undefined,
          notes: detail.notes,
        };
      }),
    })),
  };
}

export async function activateSemester(id: string): Promise<void> {
  const { error } = await supabase.rpc("activate_owned_semester", { p_semester_id: id });
  if (error) throw new Error(error.message);
}

export async function createSemester(fields: {
  name: string;
  weeks?: number;
  finalsWeeks?: number;
  startDate?: string;
  endDate?: string;
  progress: Record<string, unknown>;
}): Promise<DbSemester> {
  const weeks = fields.weeks ?? 13;
  const finalsWeeks = fields.finalsWeeks ?? 2;
  const range = fields.startDate && fields.endDate
    ? { startDate: fields.startDate, endDate: fields.endDate }
    : defaultDateRange(weeks, finalsWeeks);
  const { data, error } = await supabase
    .rpc("create_owned_semester", {
      p_name: fields.name.trim(),
      p_weeks: weeks,
      p_finals_weeks: finalsWeeks,
      p_start_date: range.startDate,
      p_end_date: range.endDate,
      p_progress: fields.progress,
    })
  if (error) throw new Error(error.message);
  const created = (await listSemesters()).find((semester) => semester.id === data);
  if (!created) throw new Error("The new semester could not be loaded.");
  return created;
}

/** Today + a total term length (weeks), as a start/end ISO pair. Used ONLY to
 *  seed a brand-new semester row's dates at creation, and to backfill a
 *  pre-existing row that has neither date set — never to override a semester
 *  that already has a real saved date. */
function defaultDateRange(teachingWeeks: number, finalsWeeks: number): { startDate: string; endDate: string } {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const totalWeeks = Math.max(1, teachingWeeks + finalsWeeks);
  const end = new Date(+start + totalWeeks * 7 * 864e5);
  return { startDate: toISODate(start), endDate: toISODate(end) };
}

/** The owner (user_id) of a semester row, or null if it can't be read. Used to
 *  double-check ownership right before inserting a course under it. */
async function semesterOwnerId(semesterId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("semesters")
    .select("user_id")
    .eq("id", semesterId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.user_id as string | undefined) ?? null;
}

/** The name a new account's term is saved with; shown translated. */
export const DEFAULT_SEMESTER_NAME = "Current semester";

/**
 * Return the active semester, creating one if the user has none yet.
 * `settings` (the app's semester settings) seeds the new row's week counts.
 *
 * "Default start date = today" is applied HERE, at most once, and persisted
 * immediately — never as a client-side fallback recomputed on every load
 * (which would silently show a DIFFERENT "today" each day for anyone who
 * hasn't set a real date yet, and could look like an existing date being
 * reset). Two cases:
 *   - No row yet (first-ever load for this user): the new row is created
 *     WITH today's date + a default term already set.
 *   - A row exists but was created before dates were seeded (both columns
 *     still null): backfilled once, here, and never touched again once set.
 * A semester with ANY real saved date (from either path) is always returned
 * as-is — this function never overwrites one.
 */
export async function ensureActiveSemester(settings?: {
  name?: string;
  weeks?: number;
  finalsWeeks?: number;
}): Promise<DbSemester> {
  const existing = await getActiveSemester();
  if (existing) {
    if (!existing.startDate && !existing.endDate) {
      const range = defaultDateRange(existing.weeks, existing.finalsWeeks);
      await updateSemester(existing.id, range);
      return { ...existing, startDate: range.startDate, endDate: range.endDate };
    }
    return existing;
  }

  const userId = await currentUserId();
  const teachingWeeks = settings?.weeks ?? 13;
  const finalsWeeks = settings?.finalsWeeks ?? 2;
  const range = defaultDateRange(teachingWeeks, finalsWeeks);
  const { data, error } = await supabase
    .from("semesters")
    .insert({
      user_id: userId,
      name: settings?.name?.trim() || DEFAULT_SEMESTER_NAME,
      teaching_weeks: teachingWeeks,
      finals_weeks: finalsWeeks,
      is_active: true,
      start_date: range.startDate,
      end_date: range.endDate,
    })
    .select(LEGACY_SEMESTER_COLS)
    .single();
  // Another first load may have created one at the same moment. The database
  // allows one active term per student (unique index), so the second insert is
  // refused (23505); either way, settle on the term getActiveSemester picks, so
  // both loads use the same one.
  if (error) {
    const winner = error.code === "23505" ? await getActiveSemester() : null;
    if (winner) return winner;
    throw new Error(error.message);
  }
  const created = await getActiveSemester();
  if (!created) throw new Error("The new semester could not be loaded.");
  return created;
}

export async function updateSemester(
  id: string,
  fields: Partial<{
    name: string;
    weeks: number;
    finalsWeeks: number;
    // startDate/endDate mirror the same values still written to
    // profiles.preferences; the DATE columns feed notification scheduling.
    // An empty string means "cleared" and is stored as NULL — never a fallback.
    startDate: string;
    endDate: string;
    progress: Record<string, unknown>;
  }>
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (fields.name !== undefined) patch.name = fields.name;
  if (fields.weeks !== undefined) patch.teaching_weeks = fields.weeks;
  if (fields.finalsWeeks !== undefined) patch.finals_weeks = fields.finalsWeeks;
  if (fields.startDate !== undefined) patch.start_date = fields.startDate.trim() || null;
  if (fields.endDate !== undefined) patch.end_date = fields.endDate.trim() || null;
  if (fields.progress !== undefined) patch.progress = fields.progress;
  if (Object.keys(patch).length === 0) return;
  const { error } = await supabase.from("semesters").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function saveSemesterProgress(semesterId: string, patch: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.rpc("merge_owned_semester_progress", {
    p_semester_id: semesterId,
    p_patch: patch,
  });
  if (!error) return;
  // Older production schemas do not have the new column yet. Keep the local
  // preview and existing accounts functional until the migration is applied;
  // the semester-keyed preference is read back as a compatibility fallback.
  if (error.code === "PGRST202" || error.code === "42883") {
    const prefs = await getPreferences();
    const previous = prefs[`semesterProgress_${semesterId}`];
    const merged = {
      ...(previous && typeof previous === "object" && !Array.isArray(previous) ? previous as Record<string, unknown> : {}),
      ...patch,
    };
    await savePreferences({ [`semesterProgress_${semesterId}`]: merged });
    return;
  }
  throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

const mapCourse = (row: {
  id: string;
  name: string;
  credits: number;
  position: number;
  attendance_limit: number | null;
  attendance_mode: string | null;
  per_lecture_pct: number | null;
  instructor_name: string | null;
  color: string | null;
}): DbCourse => ({
  id: row.id,
  name: row.name,
  creditHours: Number(row.credits) || 0,
  position: row.position ?? 0,
  attendanceLimit: Number(row.attendance_limit) || 0,
  attendanceMode: row.attendance_mode === "lecture" ? "lecture" : "hour",
  perLecturePct: row.per_lecture_pct != null ? Number(row.per_lecture_pct) : undefined,
  instructorName: row.instructor_name ?? undefined,
  color: row.color ?? undefined,
});

const COURSE_COLS =
  "id, name, credits, position, attendance_limit, attendance_mode, per_lecture_pct, instructor_name, color";

/** The courses of the user's active semester, each with its semester id so
 *  the caller can keep only the semester it resolved. Like
 *  getActiveGradeComponents, it needs no semester id, so launch doesn't wait
 *  for the semester before asking. */
export async function getActiveCourses(): Promise<(DbCourse & { semesterId: string })[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("courses")
    .select(`${COURSE_COLS}, semester_id, semesters!inner(is_active)`)
    .eq("user_id", userId)
    .eq("semesters.is_active", true)
    .order("position", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({ ...mapCourse(row), semesterId: row.semester_id }));
}

export async function addCourse(
  course: { name: string; creditHours: number; position?: number; attendanceLimit?: number; attendanceMode?: "hour" | "lecture" },
  semesterId?: string
): Promise<DbCourse> {
  const userId = await currentUserId();
  // An explicit historical target must still belong to the authenticated user.
  // Normal creation continues resolving the active semester at insert time.
  let sem = semesterId ? { id: semesterId } : await ensureActiveSemester();
  if ((await semesterOwnerId(sem.id)) !== userId && !semesterId) sem = await ensureActiveSemester();
  if ((await semesterOwnerId(sem.id)) !== userId) throw new Error("Semester does not belong to the current user.");
  const { data, error } = await supabase
    .from("courses")
    .insert({
      user_id: userId,
      semester_id: sem.id,
      name: course.name,
      credits: course.creditHours,
      position: course.position ?? 0,
      // The student's own limit, or 0 = follow the term's rule (the column's
      // default of 25 would otherwise read as a limit nobody chose).
      attendance_limit: course.attendanceLimit != null && course.attendanceLimit > 0 ? course.attendanceLimit : 0,
      ...(course.attendanceMode ? { attendance_mode: course.attendanceMode } : {}),
    })
    .select(COURSE_COLS)
    .single();
  if (error) throw new Error(error.message);
  return mapCourse(data);
}

export async function updateCourse(
  id: string,
  fields: Partial<{ name: string; creditHours: number; position: number; attendanceLimit: number; attendanceMode: "hour" | "lecture"; perLecturePct: number | null; instructorName: string | null; color: string | null }>
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (fields.name !== undefined) patch.name = fields.name;
  if (fields.creditHours !== undefined) patch.credits = fields.creditHours;
  if (fields.position !== undefined) patch.position = fields.position;
  if (fields.attendanceLimit !== undefined) patch.attendance_limit = fields.attendanceLimit;
  if (fields.attendanceMode !== undefined) patch.attendance_mode = fields.attendanceMode;
  if (fields.perLecturePct !== undefined) patch.per_lecture_pct = fields.perLecturePct;
  if (fields.instructorName !== undefined) patch.instructor_name = fields.instructorName;
  if (fields.color !== undefined) patch.color = fields.color;
  if (Object.keys(patch).length === 0) return;
  const { error } = await supabase.from("courses").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteCourse(id: string): Promise<void> {
  // Remove every child row that references the course first, then the course
  // itself, so the delete succeeds regardless of the FKs' ON DELETE behaviour.
  for (const table of [
    "grade_components",
    "attendance_absences",
    "attendance_sessions",
    "timetable_entries",
  ]) {
    const del = await supabase.from(table).delete().eq("course_id", id);
    if (del.error) throw new Error(del.error.message);
  }
  const delCourse = await supabase.from("courses").delete().eq("id", id);
  if (delCourse.error) throw new Error(delCourse.error.message);
}

/** Delete every course (and its components) in a semester — used by reset/demo. */
export async function deleteCoursesForSemester(semesterId: string): Promise<void> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("courses")
    .select("id")
    .eq("user_id", userId)
    .eq("semester_id", semesterId);
  if (error) throw new Error(error.message);
  const ids = (data ?? []).map((r) => r.id);
  if (!ids.length) return;
  for (const table of [
    "grade_components",
    "attendance_absences",
    "attendance_sessions",
    "timetable_entries",
  ]) {
    const del = await supabase.from(table).delete().in("course_id", ids);
    if (del.error) throw new Error(del.error.message);
  }
  const delCourses = await supabase.from("courses").delete().in("id", ids);
  if (delCourses.error) throw new Error(delCourses.error.message);
}

// ---------------------------------------------------------------------------
// Grade components
// ---------------------------------------------------------------------------

const mapComponent = (row: {
  id: string;
  name: string;
  type: string | null;
  percentage: number | null;
  unit: string | null;
  total: number | null;
  score: number | null;
  graded_on: string | null;
}): GradeComponent => ({
  id: row.id,
  name: row.name,
  type: (row.type ?? "quiz") as ComponentType,
  weight: Number(row.percentage) || 0,
  unit: (row.unit === "points" ? "points" : "percent") as WeightUnit,
  total: Number(row.total) || 0,
  score: row.score == null ? null : Number(row.score),
  date: row.graded_on,
});

const COMPONENT_COLS = "id, name, type, percentage, unit, total, score, graded_on";

/** The grade components of every course in the user's active semester,
 *  grouped by course id. One request instead of one per course, and it needs no
 *  semester id, so launch sends it together with everything else. */
export async function getActiveGradeComponents(): Promise<Map<string, GradeComponent[]>> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("grade_components")
    .select(`course_id, ${COMPONENT_COLS}, courses!inner(semesters!inner(is_active))`)
    .eq("user_id", userId)
    .eq("courses.semesters.is_active", true)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const byCourse = new Map<string, GradeComponent[]>();
  for (const row of data ?? []) {
    const list = byCourse.get(row.course_id) ?? [];
    list.push(mapComponent(row));
    byCourse.set(row.course_id, list);
  }
  return byCourse;
}

export async function addGradeComponent(
  courseId: string,
  comp: Omit<GradeComponent, "id">
): Promise<GradeComponent> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("grade_components")
    .insert({
      user_id: userId,
      course_id: courseId,
      name: comp.name,
      type: comp.type,
      percentage: comp.weight,
      unit: comp.unit,
      total: comp.total,
      score: comp.score,
      graded_on: comp.date,
    })
    .select(COMPONENT_COLS)
    .single();
  if (error) throw new Error(error.message);
  return mapComponent(data);
}

export async function updateGradeComponent(
  id: string,
  fields: Partial<Omit<GradeComponent, "id">>
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (fields.name !== undefined) patch.name = fields.name;
  if (fields.type !== undefined) patch.type = fields.type;
  if (fields.weight !== undefined) patch.percentage = fields.weight;
  if (fields.unit !== undefined) patch.unit = fields.unit;
  if (fields.total !== undefined) patch.total = fields.total;
  if (fields.score !== undefined) patch.score = fields.score;
  if (fields.date !== undefined) patch.graded_on = fields.date;
  if (Object.keys(patch).length === 0) return;
  const { error } = await supabase.from("grade_components").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteGradeComponent(id: string): Promise<void> {
  const { error } = await supabase.from("grade_components").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// User preferences (profiles.preferences jsonb)
//
// Per-account UI/settings — theme, language, calendar, attendance limits, etc.
// These used to live in localStorage (device-scoped, so they leaked between
// accounts on a shared device); they now belong to the signed-in user's row.
// ---------------------------------------------------------------------------

export type Preferences = Record<string, unknown>;

/** The current user's stored preferences, or {} if the column is null/empty.
 *  Throws when the account's row doesn't come back: every account has one, so
 *  that means the request wasn't made as this user, and loading an empty
 *  account in its place would later save the defaults over the real one. */
export async function getPreferences(): Promise<Preferences> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("profiles")
    .select("preferences")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("The account's settings didn't load.");
  const prefs = data.preferences;
  return prefs && typeof prefs === "object" ? (prefs as Preferences) : {};
}

/**
 * Merge `partial` into the current user's preferences.
 *
 * Uses a SERVER-SIDE atomic merge (`merge_preferences` RPC, jsonb `||`).
 * The old read-merge-write here lost data: Settings saves on every keystroke,
 * so two overlapping calls both read the same snapshot and both wrote their own
 * merge — whichever UPDATE landed last silently discarded the other's keys.
 * Typing "20" into the withdrawal limit could persist "2", after which every
 * course was evaluated against a 2% limit and the dashboard filled with false
 * withdrawal warnings.
 */
export async function savePreferences(partial: Preferences): Promise<void> {
  if (!partial || Object.keys(partial).length === 0) return;
  const { error } = await supabase.rpc("merge_preferences", { patch: partial });
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Schedule + attendance (weekly sessions, timetable details, planner, absences)
//
// A weekly class meeting is modelled in the app as ONE CourseSession that
// carries BOTH the attendance duration and the timetable display fields. The DB
// splits that across attendance_sessions (day + duration — drives the % ) and a
// SEPARATE timetable_entries row (its OWN id) for the display extras (time /
// room / building / notes). The two rows are linked by the session id stored in
// the timetable row's JSON note (`sid`) — never by sharing a primary key — so
// each is created/updated/deleted independently and one never clobbers the
// other. Absences store their weekday inside the date-only `absent_on` column.
// ---------------------------------------------------------------------------

// Canonical weekday integers used for BOTH read and write:
//   Sunday=0, Monday=1, Tuesday=2, Wednesday=3, Thursday=4, Friday=5, Saturday=6
// (identical to the app's day values and JS Date.getUTCDay()). `toDayOfWeek`
// preserves any valid selection 0..6 exactly and only falls back to 0 for
// genuinely invalid input — it never overrides a real weekday.
function toDayOfWeek(day: number): number {
  const n = Math.trunc(Number(day));
  return Number.isFinite(n) && n >= 0 && n <= 6 ? n : 0;
}
const fromDayOfWeek = toDayOfWeek;

// Pick a real calendar date whose weekday equals `day` (0=Sun..6=Sat) so an
// absence can carry its weekday through the date-only `absent_on` column.
// All UTC to stay timezone-stable.
function isoForWeekday(day: number): string {
  const base = new Date();
  const offset = ((((day | 0) - base.getUTCDay()) % 7) + 7) % 7;
  const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + offset));
  return d.toISOString().slice(0, 10);
}
export function weekdayFromIso(iso: string | null): number {
  if (!iso) return 0;
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return 0;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// timetable_entries.note holds the fields with no column of their own, plus the
// owning session id (`sid`) that links this detail row back to its session.
function encodeTtNote(sessionId: string, building?: string, notes?: string[]): string {
  const b = building && building.trim() ? building.trim() : undefined;
  const ns = (notes ?? []).filter((n): n is string => typeof n === "string");
  return JSON.stringify({ sid: sessionId, building: b, notes: ns });
}
function decodeTtNote(note: string | null): { sessionId: string | null; building?: string; notes: string[] } {
  if (!note) return { sessionId: null, notes: [] };
  try {
    const o = JSON.parse(note) as { sid?: unknown; building?: unknown; notes?: unknown };
    if (o && typeof o === "object") {
      return {
        sessionId: typeof o.sid === "string" ? o.sid : null,
        building: typeof o.building === "string" ? o.building : undefined,
        notes: Array.isArray(o.notes) ? o.notes.filter((x): x is string => typeof x === "string") : [],
      };
    }
  } catch {
    // not JSON → treat legacy plain text as a single note (unlinked)
  }
  return { sessionId: null, notes: [note] };
}

// ---- Attendance sessions (day + duration) ---------------------------------
export interface DbAttendanceSession {
  id: string;
  courseId: string;
  day: number;
  minutes: number;
}

export async function getAttendanceSessions(): Promise<DbAttendanceSession[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("attendance_sessions")
    .select("id, course_id, day_of_week, duration_minutes")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    courseId: r.course_id,
    day: fromDayOfWeek(r.day_of_week), // integer weekday back to the app's value
    minutes: r.duration_minutes ?? 0,
  }));
}

export async function addAttendanceSession(
  courseId: string,
  fields: { day: number; minutes: number }
): Promise<DbAttendanceSession> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("attendance_sessions")
    .insert({
      user_id: userId,
      course_id: courseId,
      day_of_week: toDayOfWeek(fields.day), // store the selected weekday, not 0
      duration_minutes: fields.minutes,
    })
    .select("id, course_id, day_of_week, duration_minutes")
    .single();
  if (error) throw new Error(error.message);
  return {
    id: data.id,
    courseId: data.course_id,
    day: fromDayOfWeek(data.day_of_week),
    minutes: data.duration_minutes ?? 0,
  };
}

export async function updateAttendanceSession(
  id: string,
  fields: Partial<{ day: number; minutes: number }>
): Promise<void> {
  const patch: Record<string, unknown> = {};
  // Persist the exact weekday the user picked (0..6) — never hardcode/default.
  if (fields.day !== undefined) patch.day_of_week = toDayOfWeek(fields.day);
  if (fields.minutes !== undefined) patch.duration_minutes = fields.minutes;
  if (Object.keys(patch).length === 0) return;
  const { error } = await supabase.from("attendance_sessions").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteAttendanceSession(id: string): Promise<void> {
  const { error } = await supabase.from("attendance_sessions").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ---- Timetable details (its OWN row/id, linked to a session by `sessionId`) -
export interface DbTimetableEntry {
  id: string; // the timetable row's own id (NOT the session id)
  sessionId: string | null; // owning attendance_sessions id, from the note JSON
  courseId: string | null;
  day: number;
  time?: string;
  endTime?: string;
  building?: string;
  room?: string;
  notes: string[];
}

export async function getTimetable(): Promise<DbTimetableEntry[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("timetable_entries")
    .select("id, course_id, day_of_week, start_time, end_time, room, note")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => {
    const { sessionId, building, notes } = decodeTtNote(r.note);
    return {
      id: r.id,
      sessionId,
      courseId: r.course_id,
      day: fromDayOfWeek(r.day_of_week),
      time: r.start_time ?? undefined,
      endTime: r.end_time ?? undefined,
      building,
      room: r.room ?? undefined,
      notes,
    };
  });
}

interface TimetableFields {
  sessionId: string;
  courseId: string;
  day: number;
  time?: string;
  endTime?: string;
  building?: string;
  room?: string;
  notes?: string[];
}

/** Create a NEW timetable-detail row (its own id) for a session; returns its id. */
export async function addTimetableEntry(fields: TimetableFields, semesterId?: string): Promise<string> {
  const userId = await currentUserId();
  const sem = semesterId ? { id: semesterId } : await ensureActiveSemester();
  if ((await semesterOwnerId(sem.id)) !== userId) throw new Error("Semester does not belong to the current user.");
  const { data, error } = await supabase
    .from("timetable_entries")
    .insert({
      user_id: userId,
      semester_id: sem.id,
      course_id: fields.courseId,
      day_of_week: toDayOfWeek(fields.day),
      start_time: fields.time && fields.time.trim() ? fields.time.trim() : null,
      end_time: fields.endTime && fields.endTime.trim() ? fields.endTime.trim() : null,
      room: fields.room && fields.room.trim() ? fields.room.trim() : null,
      note: encodeTtNote(fields.sessionId, fields.building, fields.notes),
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id;
}

/** Update an existing timetable-detail row by its OWN id. */
export async function updateTimetableEntry(id: string, fields: TimetableFields): Promise<void> {
  const { error } = await supabase
    .from("timetable_entries")
    .update({
      course_id: fields.courseId,
      day_of_week: toDayOfWeek(fields.day),
      start_time: fields.time && fields.time.trim() ? fields.time.trim() : null,
      end_time: fields.endTime && fields.endTime.trim() ? fields.endTime.trim() : null,
      room: fields.room && fields.room.trim() ? fields.room.trim() : null,
      note: encodeTtNote(fields.sessionId, fields.building, fields.notes),
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteTimetableEntry(id: string): Promise<void> {
  const { error } = await supabase.from("timetable_entries").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ---- Absences (missed sessions) -------------------------------------------
export interface DbAbsence {
  id: string;
  courseId: string;
  day: number;
  minutes: number;
  date?: string;
  excused?: boolean;
  tardiness?: number;
}

export async function getAbsences(): Promise<DbAbsence[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("attendance_absences")
    .select("id, course_id, absent_on, minutes, excused, tardiness")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    courseId: r.course_id,
    day: weekdayFromIso(r.absent_on),
    minutes: Number(r.minutes) || 0,
    date: r.absent_on ?? undefined,
    excused: r.excused ?? false,
    tardiness: r.tardiness != null ? Number(r.tardiness) : undefined,
  }));
}

export async function addAbsence(
  courseId: string,
  fields: { day: number; minutes: number; date?: string; excused?: boolean; tardiness?: number }
): Promise<DbAbsence> {
  const userId = await currentUserId();
  const absentOn = fields.date ?? isoForWeekday(fields.day);
  const { data, error } = await supabase
    .from("attendance_absences")
    .insert({
      user_id: userId,
      course_id: courseId,
      absent_on: absentOn,
      minutes: fields.minutes,
      excused: fields.excused ?? false,
      tardiness: fields.tardiness ?? null,
    })
    .select("id, course_id, absent_on, minutes, excused, tardiness")
    .single();
  if (error) throw new Error(error.message);
  return {
    id: data.id,
    courseId: data.course_id,
    day: weekdayFromIso(data.absent_on),
    minutes: Number(data.minutes) || 0,
    date: data.absent_on ?? undefined,
    excused: data.excused ?? false,
    tardiness: data.tardiness != null ? Number(data.tardiness) : undefined,
  };
}

export async function updateAbsence(
  id: string,
  patch: { excused?: boolean; tardiness?: number | null; date?: string }
): Promise<void> {
  const updates: Record<string, unknown> = {};
  if (patch.date) updates.absent_on = patch.date;
  if (patch.excused !== undefined) updates.excused = patch.excused;
  if (patch.tardiness !== undefined) updates.tardiness = patch.tardiness ?? null;
  if (!Object.keys(updates).length) return;
  const { error } = await supabase.from("attendance_absences").update(updates).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteAbsence(id: string): Promise<void> {
  const { error } = await supabase.from("attendance_absences").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ---- Planner items ---------------------------------------------------------
export interface DbPlannerItem {
  id: string;
  week: number;
  day: number | null;
  tag: string | null;
  text: string;
  done: boolean;
  dueTime: string | null; // due_time "HH:MM" (24h) or null
  color: string | null; // custom colour-wheel pick; null = follow the tag's colour
}
// planner_items.day_of_week is NOT NULL — sentinel for whole-week (general) notes.
const PLANNER_WHOLE_WEEK = -1;

// Normalize a time to "HH:MM" (24h) or null; guards the DB CHECK constraint.
const cleanTime = (t?: string | null): string | null => {
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
};

// Normalize a colour to "#rrggbb" or null; guards the DB CHECK constraint.
const cleanColor = (c?: string | null): string | null =>
  c && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : null;

const PLANNER_COLS = "id, week_number, day_of_week, tag, note, done, due_time, color";

export async function getPlannerItems(): Promise<DbPlannerItem[]> {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("planner_items")
    .select(`${PLANNER_COLS}, semesters!inner(is_active)`)
    .eq("user_id", userId)
    .eq("semesters.is_active", true)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    week: r.week_number ?? 0,
    day: r.day_of_week == null || r.day_of_week === PLANNER_WHOLE_WEEK ? null : r.day_of_week,
    tag: r.tag ?? null,
    text: r.note ?? "",
    done: !!r.done,
    dueTime: r.due_time ?? null,
    color: r.color ?? null,
  }));
}

export async function addPlannerItem(item: {
  week: number;
  day: number | null;
  tag?: string | null;
  text: string;
  done?: boolean;
  dueTime?: string | null;
  color?: string | null;
}, semesterId?: string): Promise<DbPlannerItem> {
  const userId = await currentUserId();
  const sem = semesterId ? { id: semesterId } : await ensureActiveSemester();
  if ((await semesterOwnerId(sem.id)) !== userId) throw new Error("Semester does not belong to the current user.");
  const { data, error } = await supabase
    .from("planner_items")
    .insert({
      user_id: userId,
      semester_id: sem.id,
      week_number: item.week,
      day_of_week: item.day == null ? PLANNER_WHOLE_WEEK : item.day,
      tag: item.tag ?? null,
      note: item.text,
      done: item.done ?? false,
      due_time: cleanTime(item.dueTime),
      color: cleanColor(item.color),
    })
    .select(PLANNER_COLS)
    .single();
  if (error) throw new Error(error.message);
  return {
    id: data.id,
    week: data.week_number ?? 0,
    day: data.day_of_week === PLANNER_WHOLE_WEEK ? null : data.day_of_week,
    tag: data.tag ?? null,
    text: data.note ?? "",
    done: !!data.done,
    dueTime: data.due_time ?? null,
    color: data.color ?? null,
  };
}

export async function updatePlannerItem(
  id: string,
  fields: Partial<{
    week: number;
    day: number | null;
    tag: string | null;
    text: string;
    done: boolean;
    dueTime: string | null;
    color: string | null;
  }>
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (fields.week !== undefined) patch.week_number = fields.week;
  if (fields.day !== undefined) patch.day_of_week = fields.day == null ? PLANNER_WHOLE_WEEK : fields.day;
  if (fields.tag !== undefined) patch.tag = fields.tag;
  if (fields.text !== undefined) patch.note = fields.text;
  if (fields.done !== undefined) patch.done = fields.done;
  if (fields.dueTime !== undefined) patch.due_time = cleanTime(fields.dueTime); // null when unset
  if (fields.color !== undefined) patch.color = cleanColor(fields.color);
  if (Object.keys(patch).length === 0) return;
  const { error } = await supabase.from("planner_items").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deletePlannerItem(id: string): Promise<void> {
  const { error } = await supabase.from("planner_items").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

type SmartSnapshot = { uid: string; start: string; end: string; sendAt: string; title: string;
  candidates: import("./smartNotificationPolicy").SmartCandidate[] };
const smartSync = latestSync(async (s: SmartSnapshot) => {
  if (await sessionUserId() !== s.uid) return true;
  const { error } = await supabase.rpc("sync_smart_notifications", {
    p_expected_uid: s.uid, p_start: s.start, p_end: s.end, p_send_at: s.sendAt,
    p_title: s.title, p_candidates: s.candidates,
  });
  return !error || ["42501", "22023"].includes(error.code);
});
let smartRetryHooked = false;
/** Ordered/retryable writes are bound to the account whose data built them. */
export function syncSmartNotifications(expectedUid: string | null | undefined,
  start: string, end: string, sendAt: string, title: string,
  candidates: import("./smartNotificationPolicy").SmartCandidate[]): void {
  if (!expectedUid) return;
  if (!smartRetryHooked && typeof window !== "undefined") {
    smartRetryHooked = true; window.addEventListener("online", () => smartSync.retry());
  }
  smartSync.push({ uid: expectedUid, start, end, sendAt, title, candidates });
}
export async function claimSmartSeasonDisplay(uid: string, keys: string[]): Promise<string[]> {
  try {
    if (await sessionUserId() !== uid) return [];
    const { data, error } = await supabase.rpc("claim_smart_season_display", { p_expected_uid: uid, p_keys: keys });
    if (error) return [];
    return Array.isArray(data) ? data.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return []; // Offline/auth failures must not produce an unhandled rejection.
  }
}
