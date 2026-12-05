"use client";
import { gpaReviewId, captureGpaSystem, readGpaSystem, gpaSystemChanged, priorGpaReview, priorGpaReviewKey, legacyReferenceBeforeChange, type PriorGpaReviewReason } from "@/lib/gpaSystem";
import { createGpaReviewTracker } from "@/lib/gpaReviewTracking";
import { nonNegativeFinite, validPriorGpa } from "@/lib/gpaInputs";
import { accountDataChanging, bindAccountGeneration, changeAccountData, initializeAccountData } from "@/lib/accountReset";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  ReactNode,
} from "react";
import type {
  AppData,
  AcademicInfo,
  CustomSchemeData,
  GradeCheck,
  HolidayCheck,
  SetupConfirmed,
  CompanionKind,
  Course,
  CourseSession,
  CustomHoliday,
  GradeComponent,
  MissedEntry,
  NotifPrefs,
  PlannerData,
  PlannerNote,
  Semester,
  ThemeId,
  RewardMotionId,
  RewardMotionTheme,
  GpaMode,
  PomodoroSettings,
  PomodoroStats,
  PomodoroBiome,
  TaskFocus,
  TermCheck,
  PastTerm,
  RepeatInfo,
  CourseCurve,
  AttendanceRule,
  PersonalAttendanceRule,
} from "@/types";
import { isCompanionKind } from "@/types";
import { useReferralSession } from "@/lib/useReferralSession";
import type { ReferralProgram } from "@/lib/referrals";
import { canUseReferralReward, filterReferralPreferences } from "@/lib/referralRewards";
import { DEFAULT_NOTIF_PREFS, normalizeNotifPrefs } from "@/lib/notifPrefs";
import { DEFAULT_REWARD_MOTIONS, normalizeRewardMotions, isAllowedRewardMotion } from "@/lib/rewardMotions";
import { clearStudyDestination } from "@/lib/study/destination";
import { groupStudyAvailable } from "@/lib/featureFlags";
import { pendingStudyAwards, applySemesterStudyAwardProjection } from "@/lib/study/client";
import { addStudyAwards } from "@/lib/study/awards";
import { activeStreak, advanceStreak } from "@/lib/streak";
import { classOffDays } from "@/lib/holidays";
import { appendAchievement, prepareAchievementHistory, semesterPomodoroProgress, type AchievementSemester } from "@/lib/pomodoro/achievementHistory";
import { syncEarnedAwards } from "@/lib/study/awardSync";
import { supabase, hasStoredSession } from "@/lib/supabase";
import { toISODate, addDays } from "@/lib/dates";
import { addMinutesToTime } from "@/lib/format";
import * as db from "@/lib/db";
import { fetchUniversityPolicies, isStudentAlternative, policyAckKey, submitVote, type AttendancePolicy } from "@/lib/attendancePolicy";
import { loadPublishedCalendar, mayHavePublishedCalendar } from "@/lib/publishedCalendars";
import {
  defaultGamification,
  totalGamificationXp,
  updateStreak,
  checkIn as gamCheckIn,
  awardXP,
  checkBadges,
  type GamificationState,
  type BadgeContext,
  XP_REWARDS,
  MAX_TIER,
} from "@/lib/gamification";
import { refreshChallenges, type ChallengeContext } from "@/lib/challenges";
import { preserveEarnedBadges } from "@/lib/badgeProgress";
import { ruleMode, semesterGPA } from "@/lib/grades";
import { resolveScheme, setLearnedCutoffs, SCHEMES, type LearnedCutoffs, type GradeScheme } from "@/lib/gradeSchemes";
import { readPastTerms, readTermCheck, withOfficial } from "@/lib/termCheck";
import { canPinSemester, currentSemesterForDate, nextSemesterProgress, prepareSemesterProgress, semesterDatesProblem, semesterForAward, semesterWeeks } from "@/lib/semesterProgress";
import { readRepeats, withRepeats } from "@/lib/repeats";
import { curveSaver, curvesPref, curveUniversity, nextCurves, readCurves, withCurves } from "@/lib/curves";
import { readTaskFocus } from "@/lib/pomodoro/focusTasks";
import type { Session } from "@supabase/supabase-js";
import { holidayCalendar } from "@/lib/universityCountry";
import { releaseUniversityHolidays } from "@/lib/universityFacts";

// localStorage scope depends on whether someone is signed in:
//   • Signed OUT (anonymous): holds the full app state (theme/language/etc) so a
//     visitor's choices survive a reload. There's no account to leak to.
//   • Signed IN: holds ONLY the not-yet-cloud layer — planner, task order, and
//     the per-course attendance layer (sessions + missed). All real per-account
//     settings (theme, language, calendar, gpa goal, profile, semester settings)
//     now live in profiles.preferences in Supabase, so they no longer leak
//     between accounts on a shared device. Course identity + grade components
//     live in Supabase too — see src/lib/db.ts.
// localStorage is device-scoped, so it is wiped on account switch / sign out.
import { readWhatsNewSeen, whatsNewPrefKey, saveWhatsNewSeen, WHATS_NEW_VERSION } from "@/lib/whatsNew";

const STORAGE_KEY = "haven-data";
// Tiny pre-paint cache: the last-applied theme + language, mirrored to
// localStorage so the blocking boot script in the root <head> can apply them
// BEFORE first paint — even for signed-in users whose real prefs live in the
// cloud (a DB round-trip is far too slow for pre-paint). Starts with "haven" so
// clearHavenLocalStorage() wipes it on sign-out (→ logged-out falls back to the
// default theme). Keep this key in sync with the boot script in src/app/layout.tsx.
const BOOT_CACHE_KEY = "haven-boot";
const historicalViewKey = (accountId: string) => `haven-history-view:${accountId}`;

/** Remove every Haven localStorage key (called on sign-out / account switch so
 *  one account never inherits another's device-local data). */
function clearHavenLocalStorage() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("haven")) keys.push(k);
    }
    keys.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

const THEME_IDS: ThemeId[] = [
  "haven",
  "midnight",
  "rose",
  "lavender",
  "sand",
  "forest",
  "ocean",
  "mono",
  "aurora",
  "coral",
  "ambassador",
];

// Fallback semester shown before the cloud has answered (initial render) and
// used by the signed-OUT/local-only path. For a signed-in user, the REAL
// "default a brand-new semester to today" behavior lives in
// db.ensureActiveSemester — it seeds/backfills the semesters table row itself,
// at most once, so it's never re-applied on a later load. This object is only
// reached here as a last-resort fallback if that somehow returns nothing.
const DEFAULT_TEACHING_WEEKS = 15;
const DEFAULT_FINALS_WEEKS = 2;
const defaultSemesterStart = new Date();

const defaultSemester: Semester = {
  name: "Current Semester",
  startDate: toISODate(defaultSemesterStart),
  endDate: toISODate(
    addDays(defaultSemesterStart, (DEFAULT_TEACHING_WEEKS + DEFAULT_FINALS_WEEKS) * 7)
  ),
  calendarType: "gregorian",
  gradingSystem: "saudi5",
  weeks: DEFAULT_TEACHING_WEEKS,
  finalsWeeks: DEFAULT_FINALS_WEEKS,
  withdrawalLimit: 25,
};

const emptyPlanner: PlannerData = { notes: [], strokes: [], highlights: [], autoEdits: {} };

const emptyAcademic: AcademicInfo = {
  universitySlug: null,
  universityName: "",
  major: "",
  level: "",
  gpaSchemeId: "auto",
};

// Read from the scheme registry itself: a hand-kept copy of the ids silently
// reset a student to "auto" (another scale) if a new scheme was left out.
function isSchemeChoice(v: unknown): v is NonNullable<AcademicInfo["gpaSchemeId"]> {
  return v === "auto" || v === "custom" || SCHEMES.some((s) => s.id === v);
}

/** Validate preferences.academic.gradeCheck. */
function readGradeCheck(raw: unknown): GradeCheck | undefined {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!r || typeof r.key !== "string" || (r.answer !== "yes" && r.answer !== "no")) return undefined;
  return { key: r.key, answer: r.answer, at: typeof r.at === "string" ? r.at : "" };
}

/** Validate preferences.academic.holidayCheck. */
function readHolidayCheck(raw: unknown): HolidayCheck | undefined {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!r || typeof r.calendar !== "string" || !r.calendar || r.calendar.length > 60) return undefined;
  return { calendar: r.calendar, at: typeof r.at === "string" ? r.at : "" };
}

/** Validate preferences.academic.schemeUpdate (the GPA-update pop-up answer). */
function readSchemeUpdate(raw: unknown): AcademicInfo["schemeUpdate"] {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!r || typeof r.id !== "string" || !r.id || r.id.length > 120) return undefined;
  if (r.answer !== "yes" && r.answer !== "no" && r.answer !== "custom" && r.answer !== "new") return undefined;
  return { id: r.id, answer: r.answer, at: typeof r.at === "string" ? r.at : "" };
}

/** Validate preferences.academic.customScheme — bad rows are dropped. */
function readCustomScheme(raw: unknown): CustomSchemeData | undefined {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!r || typeof r.max !== "number" || !(r.max > 0) || !Array.isArray(r.bands)) return undefined;
  const bands = r.bands.flatMap((b) => {
    const o = b && typeof b === "object" ? (b as Record<string, unknown>) : null;
    if (!o || typeof o.letter !== "string" || typeof o.points !== "number") return [];
    return [{ letter: o.letter.slice(0, 24), points: o.points, min: typeof o.min === "number" ? o.min : null }];
  });
  if (!bands.length) return undefined;
  return { max: r.max, bands: bands.slice(0, 40), ...(r.percent === true ? { percent: true } : {}) };
}

/** Reshape the stored preferences.academic blob into a safe AcademicInfo. */
/** A stored list of course ids; anything else is dropped. */
function readIdList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 80) : [];
}

/** Validate preferences.setupConfirmed — unknown keys and bad values dropped. */
function readSetupConfirmed(raw: unknown): SetupConfirmed {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: SetupConfirmed = {};
  if (r.semester === true) out.semester = true;
  if (typeof r.calendar === "string" && r.calendar.length <= 120) out.calendar = r.calendar;
  if (typeof r.termApplied === "string" && r.termApplied.length <= 120) out.termApplied = r.termApplied;
  if (typeof r.termAnswered === "string" && r.termAnswered.length <= 120) out.termAnswered = r.termAnswered;
  const p = (r.termPrev && typeof r.termPrev === "object" ? r.termPrev : null) as Record<string, unknown> | null;
  const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const a = (r.termAppliedDates && typeof r.termAppliedDates === "object" ? r.termAppliedDates : null) as Record<string, unknown> | null;
  if (a && isDate(a.start) && isDate(a.end)) out.termAppliedDates = { start: a.start, end: a.end };
  if (p && isDate(p.startDate) && isDate(p.endDate) && Number.isFinite(p.weeks) && Number.isFinite(p.finalsWeeks)) {
    out.termPrev = { startDate: p.startDate, endDate: p.endDate, weeks: Number(p.weeks), finalsWeeks: Number(p.finalsWeeks) };
  }
  return out;
}

function readAcademic(raw: unknown): AcademicInfo {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const scheme = isSchemeChoice(o.gpaSchemeId) ? o.gpaSchemeId : "auto";
  return {
    universitySlug: typeof o.universitySlug === "string" ? o.universitySlug : null,
    universityName: str(o.universityName),
    major: str(o.major),
    level: str(o.level),
    gpaSchemeId: scheme,
    gradeCheck: readGradeCheck(o.gradeCheck),
    holidayCheck: readHolidayCheck(o.holidayCheck),
    schemeUpdate: readSchemeUpdate(o.schemeUpdate),
    customScheme: readCustomScheme(o.customScheme),
    ...(o.repeatPolicy === "higher" || o.repeatPolicy === "latest" || o.repeatPolicy === "both" || o.repeatPolicy === "other"
      ? { repeatPolicy: o.repeatPolicy }
      : {}),
    ...(typeof o.repeatPolicyNote === "string" && o.repeatPolicyNote.trim()
      ? { repeatPolicyNote: o.repeatPolicyNote.slice(0, 300) }
      : {}),
    ...(typeof o.gradMinGpa === "number" && o.gradMinGpa >= 0 && o.gradMinGpa <= 100 ? { gradMinGpa: o.gradMinGpa } : {}),
  };
}

/** Validate the stored preferences.customHolidays blob into safe CustomHoliday[].
 *  A bad entry is dropped rather than trusted, so it can never skew the حرمان
 *  math. Returns undefined when there are none, matching the optional field. */
export function sanitizeCustomHolidays(raw: unknown): CustomHoliday[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const out: CustomHoliday[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : "";
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const startDate = typeof o.startDate === "string" ? o.startDate : "";
    const endDate = typeof o.endDate === "string" ? o.endDate : "";
    if (!id || !name || !iso.test(startDate) || !iso.test(endDate)) continue;
    if (endDate < startDate) continue;
    out.push({ id, name, startDate, endDate });
  }
  return out.length ? out : undefined;
}

/** Validate preferences.attendanceRule (the student's own absence rule). A bad
 *  number is dropped rather than trusted, so it can never skew the حرمان math. */
export function readPersonalRule(raw: unknown): PersonalAttendanceRule | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const pct = (v: unknown) => (typeof v === "number" && v > 0 && v <= 100 ? v : null);
  const maxAbsence = pct(o.maxAbsence);
  const maxUnexcused = pct(o.maxUnexcused);
  if (maxAbsence == null && maxUnexcused == null) return null;
  const method = o.method === "hours" || o.method === "lectures" ? o.method : "unspecified";
  return {
    maxAbsence,
    maxUnexcused,
    excusedCounts: o.excusedCounts !== false,
    method,
    lateRule: typeof o.lateRule === "string" ? o.lateRule.slice(0, 200) : null,
    regulationUrl: typeof o.regulationUrl === "string" && /^https?:\/\//.test(o.regulationUrl) ? o.regulationUrl : null,
    reportedAt: typeof o.reportedAt === "string" ? o.reportedAt : "",
  };
}

/** The university rule in force: the one the student confirmed (the main rule
 *  or one from their fellow students), else the main one, waiting for them. */
export function policyInForce(options: AttendancePolicy[], ack: string | null): AttendancePolicy | null {
  return options.find((p) => ack === policyAckKey(p)) ?? options[0] ?? null;
}

/** The absence rule a student's screens use, from their own answer, their
 *  university's rules and the one they confirmed. */
export function termAttendanceRule(
  personal: PersonalAttendanceRule | null,
  options: AttendancePolicy[],
  ack: string | null
): AttendanceRule {
  const policy = policyInForce(options, ack);
  return resolveAttendanceRule(personal, policy, !!policy && ack === policyAckKey(policy));
}

/** The rule the term's absence is held to: the student's own answer first
 *  (they told us it differs), then the university's rule once the student has
 *  confirmed it, else none. A rule not confirmed yet is `pending`: absence is
 *  shown without a percentage until the student confirms it. */
export function resolveAttendanceRule(
  personal: PersonalAttendanceRule | null,
  policy: AttendancePolicy | null,
  confirmed = true
): AttendanceRule {
  if (personal) {
    return {
      source: "personal",
      maxAbsence: personal.maxAbsence,
      maxUnexcused: personal.maxUnexcused,
      excusedCounts: personal.excusedCounts,
      warnings: [],
      method: personal.method,
    };
  }
  if (policy && confirmed) {
    return {
      source: "university",
      maxAbsence: policy.max_absence,
      maxUnexcused: policy.max_unexcused,
      excusedCounts: policy.excused_counts,
      warnings: Array.isArray(policy.warnings) ? policy.warnings.filter((w) => typeof w === "number") : [],
      method: policy.method,
      inclusive: policy.details?.limit_inclusive === true,
    };
  }
  return {
    source: "none",
    maxAbsence: null,
    maxUnexcused: null,
    excusedCounts: true,
    warnings: [],
    method: "unspecified",
    ...(policy ? { pending: true } : {}),
  };
}

const defaultPomodoroSettings: PomodoroSettings = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  sessionsBeforeLong: 4,
  soundEnabled: true,
  autoStartBreaks: false,
  autoStartFocus: false,
  biome: "lake",
};

const defaultPomodoroStats: PomodoroStats = {
  totalSessions: 0,
  totalFocusMinutes: 0,
  longestDailyStreak: 0,
  currentDailyStreak: 0,
  lastSessionDate: null,
  recentDays: [],
  lilyPadCount: 0,
  pads: [],
};

const POMODORO_HISTORY_LIMIT = 30;
// Keep the newest N pads with per-course detail; older sessions still count in
// lilyPadCount but render as plain (unassigned) pads. Bounds the JSONB size.
const POMODORO_PAD_LIMIT = 200;

// The saved progress objects, as the app holds them (missing fields → defaults).
function readGamification(raw: unknown): GamificationState {
  const g = (raw && typeof raw === "object" ? raw : {}) as Partial<GamificationState>;
  return {
    ...defaultGamification,
    ...g,
    streak: { ...defaultGamification.streak, ...(g.streak ?? {}) },
    challenges: { ...defaultGamification.challenges, ...(g.challenges ?? {}) },
  };
}

function readPomodoroStats(raw: unknown, semester?: AchievementSemester): PomodoroStats {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<PomodoroStats>;
  const stats: PomodoroStats = {
    ...defaultPomodoroStats,
    ...p,
    recentDays: Array.isArray(p.recentDays) ? p.recentDays.slice(-POMODORO_HISTORY_LIMIT) : [],
    pads: Array.isArray(p.pads) ? p.pads.slice(-POMODORO_PAD_LIMIT) : [],
  };
  return semester ? { ...stats, achievementHistory: prepareAchievementHistory(stats, semester) } : stats;
}

const POMODORO_BIOMES = new Set<PomodoroBiome>(["lake", "mushroom"]);

// The server's progress has moved on from what this screen holds (another
// device counted a day, a check-in, a badge…).
function gamificationAhead(server: GamificationState, local: GamificationState): boolean {
  return (
    server.xp > local.xp ||
    server.totalCheckIns > local.totalCheckIns ||
    server.badgeTier > local.badgeTier ||
    (server.badgeTier === local.badgeTier && server.badges.some((id) => !local.badges.includes(id))) ||
    (server.streak.lastActiveDate ?? "") > (local.streak.lastActiveDate ?? "")
  );
}

// Fire the achievement toast when new badges are earned or the tier advances.
// `newTier` is passed in so each caller keeps its own tier-base semantics.
function emitAchievement(newBadges: string[], tierAdvanced: boolean, newTier: number) {
  if (newBadges.length > 0 || tierAdvanced) {
    setTimeout(
      () => window.dispatchEvent(new CustomEvent("haven-achievement", { detail: { newBadges, tierAdvanced, newTier } })),
      0
    );
  }
}


const initialData: AppData = {
  profileName: "Student",
  email: "",
  academic: emptyAcademic,
  profilePhoto: null,
  gpaGoal: 4.5,
  language: "ar",
  theme: "haven",
  rewardMotionChoices: DEFAULT_REWARD_MOTIONS,
  semester: defaultSemester,
  courses: [],
  planner: emptyPlanner,
  taskOrder: [],
  reminderDays: 2,
  gpaMode: "semester",
  cumulativeGpa: 0,
  cumulativeHours: 0,
  notifPrefs: DEFAULT_NOTIF_PREFS,
  haviName: "Havi",
  haviCosmetics: [],
  haviCompanions: [],
  onboardingSeen: false,
  setupConfirmed: {},
  attendanceEnabled: false,
  personalAttendanceRule: null,
  attendancePolicyAck: null,
  ownLimits: [],
  gpaExcluded: [],
  gamification: defaultGamification,
  pomodoroSettings: defaultPomodoroSettings,
  pomodoroStats: defaultPomodoroStats,
  taskFocus: {},
  termCheck: null,
  pastTerms: [],
  repeats: {},
  curves: {},
};

// Planner note colours are derived from the tag (mirror of Planner.tsx TAGS).
// The cloud stores only the tag, so the colour is rebuilt on load.
const PLANNER_TAG_COLORS: Record<string, string> = {
  tagExam: "#d9534f",
  tagQuiz: "#e89b4a",
  tagAssignment: "#477680",
  tagDeadline: "#b8975a",
  tagHoliday: "#5fa98c",
};
const DEFAULT_NOTE_COLOR = "#477680";
const colorForTag = (tag?: string | null) =>
  (tag && PLANNER_TAG_COLORS[tag]) || DEFAULT_NOTE_COLOR;
/** The colour to store in the cloud: null when it's just the tag's own colour,
 *  so only a real colour-wheel pick is persisted (and a retag resets it). */
const customColor = (color: string | undefined, tag?: string | null): string | null =>
  color && color.toLowerCase() !== colorForTag(tag).toLowerCase() ? color : null;

/** Client-side id for optimistic rows before the cloud assigns a real one. */
const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/** Whether a session carries any timetable detail worth its own detail row. */
const sessionHasDetails = (
  s: Pick<CourseSession, "time" | "endTime" | "building" | "room" | "notes">
) => !!(s.time || s.endTime || s.building || s.room || (s.notes && s.notes.length));

/** Reshape cloud planner rows + the per-account autoEdits into PlannerData. */
function buildPlanner(
  items: db.DbPlannerItem[],
  autoEditsPref: unknown,
  completedWeeksPref: unknown,
  weekIconsPref: unknown,
  weekStrikesPref: unknown
): PlannerData {
  const notes: PlannerNote[] = items.map((it) => ({
    id: it.id,
    week: it.week,
    day: it.day == null ? undefined : it.day,
    text: it.text,
    color: it.color ?? colorForTag(it.tag),
    tag: it.tag ?? undefined,
    done: it.done,
    dueTime: it.dueTime,
  }));
  const autoEdits =
    autoEditsPref && typeof autoEditsPref === "object"
      ? (autoEditsPref as PlannerData["autoEdits"])
      : {};
  const completedWeeks = Object.fromEntries(
    Object.entries(completedWeeksPref && typeof completedWeeksPref === "object" ? completedWeeksPref : {})
      .filter((entry): entry is [string, string] => typeof entry[1] === "string" && /^#[0-9a-f]{6}$/i.test(entry[1]))
  );
  const weekIcons = Object.fromEntries(
    Object.entries(weekIconsPref && typeof weekIconsPref === "object" ? weekIconsPref : {})
      .filter((entry) => ["check", "x", "heart", "skull"].includes(String(entry[1])))
  ) as NonNullable<PlannerData["weekIcons"]>;
  const weekStrikes = Object.fromEntries(
    Object.entries(weekStrikesPref && typeof weekStrikesPref === "object" ? weekStrikesPref : {})
      .filter((entry) => ["none", "corners", "right", "left"].includes(String(entry[1])))
  ) as NonNullable<PlannerData["weekStrikes"]>;
  return { notes, strokes: [], highlights: [], autoEdits, completedWeeks, weekIcons, weekStrikes };
}

/** Rebuild the same semester-owned fields used by the live workspace. */
function dataForSemesterArchive(current: AppData, archive: db.DbSemesterArchive): AppData {
  const { semester, courses, planner } = archive;
  const progress = semester.progress;
  const settings = progress.semesterSettings && typeof progress.semesterSettings === "object" && !Array.isArray(progress.semesterSettings)
    ? progress.semesterSettings as Record<string, unknown> : {};
  const number = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const timetableBySession = new Map(archive.courses.flatMap((course) => course.timetable)
    .filter((entry) => entry.sessionId).map((entry) => [entry.sessionId!, entry]));
  const mappedCourses: Course[] = courses.map((course) => ({
    id: course.id,
    name: course.name,
    creditHours: course.creditHours,
    attendanceLimit: course.attendanceLimit,
    attendanceMode: course.attendanceMode,
    perLecturePct: course.perLecturePct,
    instructorName: course.instructorName,
    color: course.color,
    components: course.components,
    sessions: course.sessions.map((session) => {
      const detail = timetableBySession.get(session.id);
      return {
        ...session,
        ...(detail?.time ? { time: detail.time } : {}),
        ...(detail?.endTime ? { endTime: detail.endTime } : {}),
        ...(detail?.building ? { building: detail.building } : {}),
        ...(detail?.room ? { room: detail.room } : {}),
        notes: detail?.notes ?? [],
        ...(detail ? { timetableId: detail.id } : {}),
      };
    }),
    missedLectures: 0,
    missedSessions: course.absences,
  }));
  return {
    ...current,
    academic: progress.academic ? readAcademic(progress.academic) : current.academic,
    planner: buildPlanner(planner, progress.plannerAutoEdits, progress.plannerCompletedWeeks, progress.plannerWeekIcons, progress.plannerWeekStrikes),
    taskOrder: Array.isArray(progress.taskOrder) ? progress.taskOrder.filter((id): id is string => typeof id === "string") : [],
    cumulativeGpa: number(progress.cumulativeStartGpa, 0),
    cumulativeHours: number(progress.cumulativeStartHours, 0),
    cumulativeGpaSystem: readGpaSystem(progress.cumulativeStartSystem),
    personalAttendanceRule: readPersonalRule(progress.attendanceRule),
    attendancePolicyAck: typeof progress.attendancePolicyAck === "string" ? progress.attendancePolicyAck : null,
    ownLimits: Array.isArray(progress.ownLimits) ? progress.ownLimits.filter((id): id is string => typeof id === "string") : [],
    gpaExcluded: readIdList(progress.gpaExcluded),
    setupConfirmed: readSetupConfirmed(progress.setupConfirmed),
    termCheck: readTermCheck(progress.termCheck, semester.id),
    pastTerms: readPastTerms(progress.pastTerms),
    repeats: readRepeats(progress.repeats, semester.id),
    curves: readCurves(progress.curves, semester.id),
    pomodoroStats: readPomodoroStats(progress.pomodoroStats, {
      id: semester.id,
      name: semester.name,
      startDate: semester.startDate ?? defaultSemester.startDate,
      endDate: semester.endDate ?? defaultSemester.endDate,
    }),
    taskFocus: readTaskFocus(progress.taskFocus),
    gamification: readGamification(progress.gamification),
    semester: {
      ...defaultSemester,
      id: semester.id,
      name: semester.name,
      weeks: semester.weeks,
      finalsWeeks: semester.finalsWeeks,
      startDate: semester.startDate ?? defaultSemester.startDate,
      endDate: semester.endDate ?? defaultSemester.endDate,
      calendarType: settings.calendarType === "hijri" || settings.calendarType === "gregorian"
        ? settings.calendarType : current.semester.calendarType,
      withdrawalLimit: number(settings.withdrawalLimit, defaultSemester.withdrawalLimit),
      ...(typeof settings.tardinessRuleId === "string" ? { tardinessRuleId: settings.tardinessRuleId } : {}),
      ...(typeof settings.customTardinessThreshold === "number" ? { customTardinessThreshold: settings.customTardinessThreshold } : {}),
      ...(typeof settings.customTardiesPerAbsence === "number" ? { customTardiesPerAbsence: settings.customTardiesPerAbsence } : {}),
      dismissedHolidays: Array.isArray(settings.dismissedHolidays)
        ? settings.dismissedHolidays.filter((id): id is string => typeof id === "string") : [],
      customHolidays: sanitizeCustomHolidays(settings.customHolidays),
    },
    courses: mappedCourses,
  };
}

/**
 * Result of a cloud-backed "add" mutation. Add flows return this instead of
 * void so the calling modal can react: keep itself open and show an error when
 * `ok` is false, and only close once the row is really in the store. Before
 * this, every add swallowed its error in a catch and the modal closed
 * regardless — a failed save looked identical to a successful one.
 */
export type MutationResult = { ok: true } | { ok: false; error: string };

const asError = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const NOT_SIGNED_IN: MutationResult = { ok: false, error: "not signed in" };
const HISTORICAL_READ_ONLY: MutationResult = { ok: false, error: "This semester is view only." };

const historicalMutationKeys = [
  "setAcademic", "reportGradeTable", "setTermCheck", "reportTermCheck", "setPastTerms",
  "setCourseRepeat", "setCourseGpaExcluded", "setCourseCurve", "addPlannerNote", "updatePlannerNote",
  "deletePlannerNote", "softDeletePlannerNote", "restorePlannerNote", "setPlannerAutoEdit",
  "setPlannerWeekStrike", "setPlannerWeekIcon", "setPlannerWeekDone", "setTaskOrder",
  "setCumulativeGpa", "setCumulativeHours", "confirmPreviousGpa", "recordPriorGpaReviewShown", "confirmCumulativeForSemester", "confirmSetup",
  "setPersonalAttendanceRule", "ackAttendancePolicy", "setSemester", "saveClassOff",
  "addCourse", "updateCourse", "deleteCourse", "softDeleteCourse", "restoreCourse",
  "addComponent", "updateComponent", "deleteComponent", "softDeleteComponent",
  "restoreComponent", "addSession", "updateSession", "deleteSession", "softDeleteSession",
  "restoreSession", "addMissedSession", "updateMissedSession", "removeMissedSession",
  "resetData", "setTaskFocus", "setPomodoroSettings",
] as const satisfies readonly (keyof StoreValue)[];

function blockedHistoricalMutation(key: string): unknown {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("haven-history-write-blocked"));
  if (["setCourseCurve", "addPlannerNote", "addCourse", "addComponent", "addSession", "addMissedSession", "updateMissedSession"].includes(key))
    return Promise.resolve(HISTORICAL_READ_ONLY);
  return undefined;
}

// Hard ceiling on a single cloud-load attempt. Without it, a resumed PWA whose
// access-token refresh stalls on a waking-up network radio leaves the very first
// db.* call (getPreferences / ensureActiveSemester) pending FOREVER — it never
// resolves and never rejects — so the store never hydrates and the app is wedged
// on the Havi loader until a manual reload (the exact "stuck on loading, have to
// refresh and reopen" bug). Racing each load attempt against this timer turns the
// infinite hang into a normal rejection, which the retry/backoff below recovers
// from (and, worst case, surfaces the working "Try again" screen instead of a
// dead spinner).
const LOAD_TIMEOUT_MS = 12000;

// The stuck-start-up reload (see the watchdog in StoreProvider).
const STUCK_RELOAD_MS = 25000;
const RELOAD_GUARD_KEY = "haven-stuck-reload-at";
const RELOAD_GUARD_MS = 2 * 60 * 1000;

function withTimeout<T>(p: Promise<T>, label: string, ms = LOAD_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(
      () => reject(new Error(`Haven: cloud load timed out (${label})`)),
      ms
    );
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      }
    );
  });
}

export type GradeTableEvent =
  | "grade_table_confirmed"
  | "grade_table_rejected"
  | "grade_table_submitted"
  | "scheme_update_answered";
export type TermCheckEvent =
  | "term_gpa_match"
  | "term_gpa_mismatch"
  | "term_grades_saved"
  | "term_mismatch_reason"
  | "term_consent_withdrawn"
  | "past_term_checked"
  | "past_term_reason"
  | "repeat_policy_other"
  | "term_cum_checked"
  | "term_cum_reason";

export type AuthStatus = "pending" | "signedIn" | "signedOut";

export interface StoreValue extends AppData {
  /** Account-bound, transient server rewards; never persisted in AppData. */
  referralProgram: ReferralProgram;
  displayXp: number;
  hydrated: boolean;
  loadFailed: boolean;
  /** Who is signed in, decided once here for the whole app: "pending" until
   *  auth answers (or while a signed-in device waits out a network failure),
   *  then "signedIn" / "signedOut". AuthGuard reads it. */
  authStatus: AuthStatus;
  /** The account whose data the store holds, once it has fully loaded; null
   *  before that, signed out, or in the demo. */
  accountId?: string | null;
  /** All semesters belonging to this account, newest first. */
  semesterOptions: db.DbSemester[];
  /** The current database-active semester remains unchanged while browsing history. */
  activeSemesterId: string | null;
  currentSemesterManualId: string | null;
  historicalSemesterId: string | null;
  historicalReadOnly: boolean;
  openSemester: (id: string) => Promise<void>;
  returnToActiveSemester: () => void;
  setHistoricalEditing: (editing: boolean) => void;
  /** Create a new empty semester; a future term does not replace today's term. */
  createSemester: (input: { name: string; startDate: string; endDate: string; switchNow: boolean }) => Promise<void>;
  setCurrentSemester: (id: string) => Promise<void>;
  useAutomaticCurrentSemester: () => Promise<void>;
  semesterEndPromptDismissed: boolean;
  dismissSemesterEndPrompt: () => Promise<void>;
  markWhatsNewSeen: (version: number, page?: string) => Promise<boolean>;
  setProfileName: (name: string) => void;
  setEmail: (email: string) => void;
  /** Update the student's academic info (university/major/level); persisted per
   *  account in preferences.academic. Selecting a known university also applies
   *  its usual حرمان limit to the semester. */
  setAcademic: (patch: Partial<AcademicInfo>, previousScheme?: GradeScheme) => void;
  /** Report a student's answer about their university's points table (confirm /
   *  reject / their own table) to the admin activity feed. No-op in the demo. */
  reportGradeTable: (event: GradeTableEvent, meta: Record<string, unknown>) => void;
  /** Save the end-of-term check answers for the current semester (null clears
   *  them); persisted per account in preferences.termCheck. */
  setTermCheck: (check: Omit<TermCheck, "term"> | null) => void;
  /** Report an end-of-term check answer to the admin activity feed. Callers
   *  new comparisons include diagnostic details after the review notice. No-op in the demo. */
  reportTermCheck: (event: TermCheckEvent, meta?: Record<string, unknown>) => void;
  /** Replace the saved past terms (Profile → "try it on a past term");
   *  persisted per account in preferences.pastTerms. */
  setPastTerms: (terms: PastTerm[]) => void;
  /** Mark a course as repeated with its earlier attempt's grade, or clear it
   *  (null); persisted to preferences.repeats for the current semester. */
  setCourseRepeat: (courseId: string, earlier: RepeatInfo | null) => void;
  /** Leave a course out of the GPA (points and hours), or count it again;
   *  persisted to the semester's progress (gpaExcluded). */
  setCourseGpaExcluded: (courseId: string, excluded: boolean) => void;
  /** Mark a course as graded on the cohort average with the cutoffs the
   *  student entered, or clear it (null); persisted to preferences.curves for
   *  the current semester. Resolves with whether the account saved it. */
  setCourseCurve: (courseId: string, curve: CourseCurve | null) => Promise<MutationResult>;
  setProfilePhoto: (photo: string | null) => void;
  setGpaGoal: (goal: number) => void;
  // Planner notes are cloud-backed (planner_items); autoEdits ride in
  // profiles.preferences. Each mutation persists per account.
  addPlannerNote: (note: Omit<PlannerNote, "id">) => Promise<MutationResult>;
  updatePlannerNote: (id: string, patch: Partial<PlannerNote>) => void;
  deletePlannerNote: (id: string) => void;
  /** Remove a planner note from local state only, returning it for undo. */
  softDeletePlannerNote: (id: string) => PlannerNote | undefined;
  /** Re-add a previously soft-deleted planner note to local state. */
  restorePlannerNote: (note: PlannerNote) => void;
  setPlannerAutoEdit: (id: string, patch: PlannerData["autoEdits"][string]) => void;
  setPlannerWeekStrike: (key: string, strike: NonNullable<PlannerData["weekStrikes"]>[string]) => void;
  setPlannerWeekIcon: (key: string, icon: NonNullable<PlannerData["weekIcons"]>[string]) => void;
  setPlannerWeekDone: (key: string, color: string | null) => void;
  setLanguage: (lang: "en" | "ar") => void;
  setTheme: (theme: ThemeId) => void;
  setRewardMotion: (theme: RewardMotionTheme, motion: RewardMotionId) => void;
  /** Set the Tasks page section order and persist it to the cloud per account
   *  (profiles.preferences.taskOrder). Drives the Tasks page drag-to-reorder. */
  setTaskOrder: (order: string[]) => void;
  /** Semester-GPA card mode (semester / cumulative); persisted per account. */
  setGpaMode: (mode: GpaMode) => void;
  /** The user's current cumulative GPA (cumulative mode); persisted per account. */
  setCumulativeGpa: (gpa: number) => void;
  /** Completed credit hours behind the cumulative GPA; persisted per account. */
  setCumulativeHours: (hours: number) => void;
  /** Explicitly review previous values against the current grading rules. */
  confirmPreviousGpa: (gpa: number, hours: number, requested?: boolean) => boolean;
  recordPriorGpaReviewShown: (reason: PriorGpaReviewReason) => void;
  /** Confirm the checked end-of-semester cumulative result for carry-forward. */
  /** Validates and queues the confirmation; false leaves the record unchanged. */
  confirmCumulativeForSemester: (gpa: number, hours: number) => boolean;
  /** Customizable notification preferences; persisted to preferences.notifPrefs. */
  setNotifPrefs: (next: NotifPrefs) => void;
  /** Custom name for Havi mascot; persisted to preferences.haviName. */
  setHaviName: (name: string) => void;
  /** Equipped Havi outfit ids; persisted to preferences.haviCosmetics. */
  setHaviCosmetics: (ids: string[]) => void;
  /** Which companion pets roam beside Havi; persisted to preferences.haviCompanions. */
  setHaviCompanions: (ids: CompanionKind[]) => void;
  /** Mark the first-run onboarding walkthrough as completed/skipped. */
  completeOnboarding: () => void;
  /** Record essential-setup answers; persisted to preferences.setupConfirmed. */
  confirmSetup: (patch: Partial<SetupConfirmed>) => void;
  /** The university's absence rule in force for the student: the one they
   *  confirmed, else the main one (null when none is on record). */
  universityPolicy: AttendancePolicy | null;
  /** The university's rules the student can pick from: the main one first,
   *  then any its students describe (empty when none is on record). */
  policyOptions: AttendancePolicy[];
  /** The key of the calendar the admin published for the student's university
   *  (lib/publishedCalendars), once fetched; null when there's none. */
  publishedCalendar: string | null;
  holidayDays: ReadonlySet<string>;
  holidayCalendarReady: boolean;
  /** Turn the whole absence system on/off (preferences.attendanceEnabled). */
  setAttendanceEnabled: (on: boolean) => void;
  /** Save (or clear) the student's own absence rule; applies to them at once. */
  setPersonalAttendanceRule: (rule: PersonalAttendanceRule | null) => void;
  /** The student confirmed the university's verified rule matches theirs. */
  ackAttendancePolicy: (policy: AttendancePolicy) => void;
  setSemester: (patch: Partial<Semester>) => void;
  /** Save the student's holiday days and time zone for the server's lecture
   *  reminders (preferences.classOff). */
  saveClassOff: (v: { tz: string; days: string[] }) => void;
  addCourse: (course: {
    name: string;
    creditHours: number;
    attendanceLimit?: number;
    /** the earlier attempt, when the course is being repeated */
    repeat?: RepeatInfo | null;
    /** left out of the GPA */
    gpaExcluded?: boolean;
  }) => Promise<MutationResult>;
  updateCourse: (
    id: string,
    data: Partial<Omit<Course, "id" | "components">>
  ) => void;
  deleteCourse: (id: string) => void;
  softDeleteCourse: (id: string) => Course | undefined;
  restoreCourse: (course: Course) => void;
  addComponent: (
    courseId: string,
    component: Omit<GradeComponent, "id">
  ) => Promise<MutationResult>;
  updateComponent: (
    courseId: string,
    componentId: string,
    data: Partial<Omit<GradeComponent, "id">>
  ) => void;
  deleteComponent: (courseId: string, componentId: string) => void;
  /** Remove a grade component from local state only, returning it for undo. */
  softDeleteComponent: (courseId: string, componentId: string) => GradeComponent | undefined;
  /** Re-add a previously soft-deleted grade component to local state. */
  restoreComponent: (courseId: string, component: GradeComponent) => void;
  addSession: (courseId: string, session: Omit<CourseSession, "id">) => Promise<MutationResult>;
  updateSession: (
    courseId: string,
    sessionId: string,
    data: Partial<Omit<CourseSession, "id">>
  ) => void;
  deleteSession: (courseId: string, sessionId: string) => void;
  /** Remove a class session from local state only, returning it for undo. */
  softDeleteSession: (courseId: string, sessionId: string) => CourseSession | undefined;
  /** Re-add a previously soft-deleted class session to local state. */
  restoreSession: (courseId: string, session: CourseSession) => void;
  addMissedSession: (
    courseId: string,
    sessionId: string,
    extra?: { date?: string; excused?: boolean; tardiness?: number }
  ) => Promise<MutationResult>;
  updateMissedSession: (courseId: string, missedId: string, patch: { excused?: boolean; tardiness?: number | null; date?: string }) => Promise<MutationResult>;
  removeMissedSession: (courseId: string, missedId: string) => void;
  resetData: () => Promise<void>;
  recordAppOpen: () => { xpEarned: number; streakBroke: boolean; streakCurrent: number };
  doCheckIn: () => { xpEarned: number; alreadyDone: boolean; newBadges: string[]; tierAdvanced: boolean };
  awardGamificationXP: (amount: number, reason: string) => { newBadges: string[]; tierAdvanced: boolean };
  refreshGamChallenges: () => { xpEarned: number; newlyCompleted: string[] };
  /** Update Pomodoro timer settings; persisted to preferences.pomodoroSettings. */
  setPomodoroSettings: (patch: Partial<PomodoroSettings>) => void;
  /** Record a completed focus session (stats + XP + challenges + a new lily pad),
   *  and the focus on its task when it was spent on one. */
  recordPomodoroComplete: (courseId?: string | null, task?: string | null, semester?: AchievementSemester) => { xpEarned: number; lilyPadCount: number };
  syncStudyAwards: () => Promise<boolean>;
  /** Set a task's estimate / done (preferences.taskFocus). */
  setTaskFocus: (key: string, patch: Partial<Pick<TaskFocus, "estimate" | "done" | "doneAt">>) => void;
  /** Record an abandoned focus session (withers a lily pad). */
  recordPomodoroAbandon: () => void;
}

export const StoreContext = createContext<StoreValue | null>(null);

// What badges are judged against (the same for check-ins and XP).
/** What badges are judged on: the courses and term exactly as the student's
 *  screens show them (official results, repeats, their absence rule), so a
 *  badge is earned on the same numbers its progress bar shows. */
export function badgeContext({
  courses,
  planner,
  academic,
  semester,
  pomodoroStats,
  displayXp,
}: Pick<AppData, "courses" | "planner" | "academic" | "semester"> & Partial<Pick<AppData, "pomodoroStats">> & { displayXp?: number }): BadgeContext {
  const scheme = resolveScheme(academic);
  const calendar = holidayCalendar(academic);
  return {
    displayXp,
    courses,
    planner,
    semesterGpa: semesterGPA(courses, scheme),
    gpaMax: scheme.max,
    semesterStartDate: semester.startDate,
    semesterWeeks: semester.weeks,
    semester,
    holidayCalendar: calendar,
    // This term only: the Pomodoro badges reward the current semester's work.
    pomodoro: pomodoroStats ? semesterPomodoroProgress(pomodoroStats, semester, new Set(classOffDays(semester, calendar))) : undefined,
  };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(initialData);
  const [streakToday, setStreakToday] = useState(() => toISODate(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setStreakToday(toISODate(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, midnight.getTime() - now.getTime() + 50);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const [calendarLookup, setCalendarLookup] = useState<{ university: string; key: string | null } | null>(null);
  const typedUni = mayHavePublishedCalendar(data.academic) ? data.academic.universityName.trim() : "";
  const holidayCalendarReady = !typedUni || calendarLookup?.university === typedUni;
  const publishedCalendar = typedUni && calendarLookup?.university === typedUni ? calendarLookup.key : null;
  const calendar = publishedCalendar ?? holidayCalendar(data.academic);
  const { startDate, endDate, customHolidays, dismissedHolidays } = data.semester;
  const holidayDays = useMemo(
    () => new Set(classOffDays({ startDate, endDate, customHolidays, dismissedHolidays }, calendar)),
    [startDate, endDate, customHolidays, dismissedHolidays, calendar]
  );
  // Expiration is a read-time projection, preserving dates and earned records
  // for delayed awards and device sync. No server write is needed on a timer.
  const visibleGamification = useMemo(() => ({ ...data.gamification,
    streak: { ...data.gamification.streak, current: activeStreak(data.gamification.streak.current, data.gamification.streak.lastActiveDate, streakToday, holidayDays) },
  }), [data.gamification, streakToday, holidayDays]);
  const visiblePomodoroStats = useMemo(() => ({ ...data.pomodoroStats,
    currentDailyStreak: activeStreak(data.pomodoroStats.currentDailyStreak, data.pomodoroStats.lastSessionDate, streakToday, holidayDays),
  }), [data.pomodoroStats, streakToday, holidayDays]);
  // The latest data for callbacks that must save what they computed: a setData
  // updater can run later (during the next render), so a value assigned inside
  // one isn't there yet when the call returns.
  const dataRef = useRef(data);
  dataRef.current = data;
  // The courses and term as the screens read them (set further down, each
  // render), for badge checks made inside callbacks.
  const viewRef = useRef<Pick<AppData, "courses" | "semester">>(data);
  // Recording a typed university name waits until the student stops typing.
  const universityLogTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("pending");

  // Cloud bookkeeping kept in refs so the (stable) callbacks below always see
  // the latest value without being re-created.
  const semesterIdRef = useRef<string | null>(null);
  const semesterProgressRef = useRef<Record<string, unknown>>({});
  const historicalSelectionRef = useRef<string | null>(null);
  const activeDataRef = useRef<AppData | null>(null);
  const activeProgressRef = useRef<Record<string, unknown> | null>(null);
  const loggedInRef = useRef(false);
  // How the term's rule counts absence, so a new course starts on it.
  const ruleModeRef = useRef<"hour" | "lecture" | null>(null);
  // The user id the in-memory store is currently populated for, so we can tell
  // a real account switch apart from a token refresh on the same account.
  const currentUidRef = useRef<string | null>(null);
  const loadedOnceRef = useRef(false);
  const loadingRef = useRef(false);
  // The account whose data the store holds, once it has fully loaded. Nothing
  // is saved to an account before then: an effect running on the empty
  // start-up state (the dashboard counting today's visit) would save it over
  // the real data. That is how signing in wiped streaks, XP and check-ins.
  const readyUidRef = useRef<string | null>(null);
  const gpaReviewTrackerRef = useRef<ReturnType<typeof createGpaReviewTracker> | null>(null);
  if (!gpaReviewTrackerRef.current) gpaReviewTrackerRef.current = createGpaReviewTracker(
    (event, meta) => db.logEvent(event, meta, readyUidRef.current ?? undefined),
  );
  const studyAwardEpoch = useRef(0);
  const pendingPreferenceSaves = useRef(new Set<Promise<void>>());
  const pendingSemesterMutations = useRef(new Set<Promise<unknown>>());
  function trackSemesterMutation<T>(promise: Promise<T>): Promise<T> {
    pendingSemesterMutations.current.add(promise);
    void promise.then(
      () => pendingSemesterMutations.current.delete(promise),
      () => pendingSemesterMutations.current.delete(promise)
    );
    return promise;
  }
  // The same account as state, for the context: whose data is on screen (null
  // until it has loaded). Server writes that must never land on another
  // account carry it (NotifScheduler's absence alerts).
  const [accountId, setAccountId] = useState<string | null>(null);
  const [semesterOptions, setSemesterOptions] = useState<db.DbSemester[]>([]);
  const [activeSemesterId, setActiveSemesterId] = useState<string | null>(null);
  const [currentSemesterManualId, setCurrentSemesterManualId] = useState<string | null>(null);
  const [historicalSemesterId, setHistoricalSemesterId] = useState<string | null>(null);
  const [historicalEditing, setHistoricalEditingState] = useState(false);
  const historicalEditingRef = useRef(false);
  const setHistoricalEditing = useCallback((editing: boolean) => {
    historicalEditingRef.current = !!historicalSelectionRef.current && editing;
    setHistoricalEditingState(historicalEditingRef.current);
  }, []);
  const [semesterEndPromptDismissed, setSemesterEndPromptDismissed] = useState(false);
  const referralProgram = useReferralSession(hydrated && authStatus === "signedIn" ? accountId : null);
  const referralProfile = referralProgram.profile?.accountId === accountId ? referralProgram.profile : null;
  const referralProfileRef = useRef(referralProfile);
  referralProfileRef.current = referralProfile;
  const visibleRewards = filterReferralPreferences(data, referralProfile);
  const visibleTheme = visibleRewards.theme;
  const displayXp = totalGamificationXp(data.gamification.xp, referralProfile?.earnedXp ?? 0);
  useEffect(() => {
    if (!referralProfile) return;
    setData(previous => {
      const clean = filterReferralPreferences(previous, referralProfile);
      if (previous.theme === clean.theme && JSON.stringify(previous.haviCosmetics) === JSON.stringify(clean.haviCosmetics) && JSON.stringify(previous.haviCompanions) === JSON.stringify(clean.haviCompanions)) return previous;
      return { ...previous, ...clean };
    });
  }, [referralProfile]);
  // Course cutoffs are saved on their semester one request at a time, in
  // order, and a failed save puts back what the account holds (lib/curves).
  const [curveSaves] = useState(() =>
    curveSaver({
      send: (curves) => {
        if (readyUidRef.current === null || readyUidRef.current !== currentUidRef.current) {
          return Promise.reject(new Error("the account hasn't loaded yet"));
        }
        const semesterId = semesterIdRef.current;
        if (!semesterId) return Promise.reject(new Error("the active semester has not loaded yet"));
        const patch = { curves: curvesPref(semesterId, curves) };
        const save = db.saveSemesterProgress(semesterId, patch);
        pendingPreferenceSaves.current.add(save);
        return save.finally(() => pendingPreferenceSaves.current.delete(save)).catch((e) => {
          console.error("Haven: failed to save course cutoffs", e);
          throw e;
        });
      },
      show: (curves) => {
        dataRef.current = { ...dataRef.current, curves };
        setData((d) => ({ ...d, curves }));
      },
    })
  );
  // Set when we restored the account's progress (preferences.gamificationRecheck):
  // work its badge tier out again once, from its own data.
  const recheckTierRef = useRef(false);
  const retryCountRef = useRef(0);
  const MAX_RETRIES = 3;

  // Last-resort recovery while start-up isn't finished. Requests are bounded
  // (lib/supabase.ts) and a failed load retries, but a refresh that failed on
  // the network is cached by auth for a minute, and only a fresh page clears
  // it. So if the app is still loading after STUCK_RELOAD_MS of time actually
  // on screen, reload it — what the user would otherwise do by force-closing.
  // At most once per RELOAD_GUARD_MS, so a device that truly can't load never
  // loops; after that the retries end on the "Try again" screen.
  useEffect(() => {
    if (hydrated || loadFailed) return;
    let visibleMs = 0;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      visibleMs += 1000;
      if (visibleMs < STUCK_RELOAD_MS || navigator.onLine === false) return;
      window.clearInterval(id);
      try {
        const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
        if (Date.now() - last < RELOAD_GUARD_MS) return;
        sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
      } catch {
        return;
      }
      window.location.reload();
    }, 1000);
    return () => window.clearInterval(id);
  }, [hydrated, loadFailed]);

  // Load (and re-load) the store from auth state. A single onAuthStateChange
  // listener drives everything: the initial session, sign-in, sign-out, and
  // account switches. On a switch we wipe the previous account's device-local
  // data before loading the new one, so nothing leaks between accounts.
  useEffect(() => {
    let cancelled = false;

    // Read the anonymous localStorage layer (theme / language / semester /
    // profile). For signed-in users NONE of this is read — settings come from
    // profiles.preferences and schedule/attendance from their own cloud tables.
    const readLocal = (): Partial<AppData> => {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw) as Partial<AppData>;
      } catch {
        // corrupt storage — ignore
      }
      return {};
    };

    // Signed-out / anonymous: localStorage IS the store (no account to leak to).
    // Planner / courses require an account, so they stay empty here.
    const applyAnonymous = () => {
      bindAccountGeneration(null, null);
      const local = readLocal();
      setSemesterOptions([]);
      setCurrentSemesterManualId(null);
      setSemesterEndPromptDismissed(false);
      setData({
        ...initialData,
        ...local,
        theme: THEME_IDS.includes(local.theme as ThemeId) ? (local.theme as ThemeId) : "haven",
        rewardMotionChoices: normalizeRewardMotions(local.rewardMotionChoices),
        semester: { ...defaultSemester, ...(local.semester ?? {}) },
        notifPrefs: normalizeNotifPrefs(local.notifPrefs),
        planner: emptyPlanner,
        taskOrder: [],
        courses: [],
      });
      loadedOnceRef.current = true;
      loadingRef.current = false;
      setHydrated(true);
    };

    // Signed-in: everything comes from the cloud — settings + section order from
    // profiles.preferences; courses, grade components, weekly sessions, timetable
    // details, planner items, and absences from their own per-account tables.
    const applyForUser = async (session: Session) => {
      const user = session.user;
      // Approved cutoffs for universities that don't publish them; fetched
      // alongside everything else and applied before the first GPA is shown.
      const cutoffs = db.getGradeCutoffs();
      // Load each schedule/attendance domain independently: a hiccup in one
      // (e.g. a bad row) must not blank the others — that would look exactly
      // like "nothing saved" after a refresh. Errors are logged, not thrown.
      const safe = <T,>(p: Promise<T[]>, label: string): Promise<T[]> =>
        p.catch((e) => {
          console.error(`Haven: failed to load ${label}`, e);
          return [];
        });
      try {
        await initializeAccountData(user.id);
        // Resolve the dated current term before any active-only course query.
        // A future term created by an older client may still be active in the
        // database; loading its courses first would display the wrong workspace.
        const [prefs, initiallyActive] = await withTimeout(Promise.all([
          db.getPreferences(), db.ensureActiveSemester(),
        ]), "semester selection");
        const semesters = await withTimeout(db.listSemesters(), "semester history");
        if (cancelled || currentUidRef.current !== user.id) return;
        const manualId = typeof prefs.currentSemesterManualId === "string" ? prefs.currentSemesterManualId : null;
        const chosen = currentSemesterForDate(semesters, toISODate(new Date()), manualId) ?? initiallyActive;
        // A chosen term that no longer holds (it ended and the next one runs, or it is gone)
        // is forgotten, so the dates decide from now on.
        const manualHeld = !!manualId && chosen.id === manualId;
        if (manualId && !manualHeld) void db.savePreferences({ currentSemesterManualId: null }).catch(() => {});
        if (chosen.id !== initiallyActive.id) await db.activateSemester(chosen.id);
        if (cancelled || currentUidRef.current !== user.id) return;
        const sem = { ...chosen, isActive: true };
        const [activeCourses, componentsByCourse, cloudSessions, cloudTimetable, cloudAbsences, cloudPlanner] =
          await withTimeout(Promise.all([
            safe(db.getActiveCourses(), "courses"),
            db.getActiveGradeComponents(),
            safe(db.getAttendanceSessions(), "attendance sessions"),
            safe(db.getTimetable(), "timetable"),
            safe(db.getAbsences(), "absences"),
            safe(db.getPlannerItems(), "planner"),
          ]), "cloud data");
        if (cancelled || currentUidRef.current !== user.id) return;
        semesterIdRef.current = sem.id;
        historicalSelectionRef.current = null;
        activeDataRef.current = null;
        activeProgressRef.current = null;
        setActiveSemesterId(sem.id);
        setCurrentSemesterManualId(manualHeld ? manualId : null);
        setHistoricalSemesterId(null);
        setHistoricalEditing(false);
        setSemesterOptions(semesters.map((item) => ({ ...item, isActive: item.id === sem.id })));
        // Semester-owned progress is authoritative for signed-in accounts.
        // The preference values remain the migration fallback for older rows.
        const compatibilityProgress = prefs[`semesterProgress_${sem.id}`];
        // The account preferences describe the old single active semester.
        // Import them once into that row; a newly created term carries the
        // marker already and never reads the preceding term's preference keys.
        const legacyProgress = {
          cumulativeStartGpa: prefs.cumulativeGpa,
          cumulativeStartHours: prefs.cumulativeHours,
          termCheck: prefs.termCheck,
          pastTerms: prefs.pastTerms,
          repeats: prefs.repeats,
          curves: prefs.curves,
          pomodoroStats: prefs.pomodoroStats,
          taskFocus: prefs.taskFocus,
          gamification: prefs.gamification,
          taskOrder: prefs.taskOrder,
          plannerAutoEdits: prefs.plannerAutoEdits,
          plannerCompletedWeeks: prefs.plannerCompletedWeeks,
          plannerWeekIcons: prefs.plannerWeekIcons,
          plannerWeekStrikes: prefs.plannerWeekStrikes,
          setupConfirmed: prefs.setupConfirmed,
          academic: prefs.academic,
          attendanceRule: prefs.attendanceRule,
          attendancePolicyAck: prefs.attendancePolicyAck,
          ownLimits: prefs.ownLimits,
          semesterSettings: {
            calendarType: prefs.calendarType,
            withdrawalLimit: prefs.withdrawalLimit,
            tardinessRuleId: prefs.tardinessRuleId,
            customTardinessThreshold: prefs.customTardinessThreshold,
            customTardiesPerAbsence: prefs.customTardiesPerAbsence,
            dismissedHolidays: prefs.dismissedHolidays,
            customHolidays: prefs.customHolidays,
          },
        };
        const prepared = prepareSemesterProgress(
          sem.progress ?? {}, compatibilityProgress, legacyProgress, sem.startDate, sem.endDate
        );
        const semesterProgress = prepared.progress;
        if (prepared.savePatch) {
          await db.saveSemesterProgress(sem.id, prepared.savePatch);
          if (cancelled || currentUidRef.current !== user.id) return;
        }
        semesterProgressRef.current = { ...semesterProgress };
        setSemesterEndPromptDismissed(semesterProgress.endPromptDismissed === true);
        const semesterValue = (key: string, fallback: unknown) =>
          Object.prototype.hasOwnProperty.call(semesterProgress, key) ? semesterProgress[key] : fallback;
        const rawSemesterSettings = semesterValue("semesterSettings", {});
        const semesterSettings = rawSemesterSettings && typeof rawSemesterSettings === "object" && !Array.isArray(rawSemesterSettings)
          ? rawSemesterSettings as Record<string, unknown> : {};
        // Only the semester that was resolved (a brand-new one has no courses).
        const cloudCourses = activeCourses.filter((c) => c.semesterId === sem.id);

        // Merge each attendance session (day + duration, its own id) with its
        // optional timetable-detail row (own id, linked back by `sessionId`).
        const ttBySession = new Map<string, (typeof cloudTimetable)[number]>();
        for (const tt of cloudTimetable) {
          if (tt.sessionId) ttBySession.set(tt.sessionId, tt);
        }
        const sessionsByCourse = new Map<string, CourseSession[]>();
        for (const s of cloudSessions) {
          const tt = ttBySession.get(s.id);
          // Backfill: a timetable row that has a start time but no end time yet
          // (added before end_time existed) gets one computed from its stored
          // duration, so it immediately shows "From/To" without the user
          // re-entering anything. Fire-and-forget write-through below so this
          // only needs to compute once per row.
          const backfilledEndTime =
            tt && tt.time && !tt.endTime && s.minutes > 0
              ? addMinutesToTime(tt.time, s.minutes)
              : undefined;
          const endTime = tt?.endTime ?? backfilledEndTime;
          const session: CourseSession = {
            id: s.id,
            day: s.day,
            minutes: s.minutes,
            ...(tt?.time ? { time: tt.time } : {}),
            ...(endTime ? { endTime } : {}),
            ...(tt?.building ? { building: tt.building } : {}),
            ...(tt?.room ? { room: tt.room } : {}),
            notes: tt?.notes ?? [],
            ...(tt ? { timetableId: tt.id } : {}),
          };
          if (backfilledEndTime && tt) {
            db.updateTimetableEntry(tt.id, {
              sessionId: s.id,
              courseId: s.courseId,
              day: tt.day,
              time: tt.time,
              endTime: backfilledEndTime,
              building: tt.building,
              room: tt.room,
              notes: tt.notes,
            }).catch((e) => console.error("Haven: failed to backfill lecture end time", e));
          }
          const arr = sessionsByCourse.get(s.courseId) ?? [];
          arr.push(session);
          sessionsByCourse.set(s.courseId, arr);
        }
        const absencesByCourse = new Map<string, MissedEntry[]>();
        for (const a of cloudAbsences) {
          const arr = absencesByCourse.get(a.courseId) ?? [];
          arr.push({
            id: a.id,
            day: a.day,
            minutes: a.minutes,
            date: a.date,
            excused: a.excused,
            tardiness: a.tardiness,
          });
          absencesByCourse.set(a.courseId, arr);
        }

        const courses: Course[] = cloudCourses.map((cc) => ({
          id: cc.id,
          name: cc.name,
          creditHours: cc.creditHours,
          attendanceLimit: cc.attendanceLimit,
          attendanceMode: cc.attendanceMode,
          perLecturePct: cc.perLecturePct,
          instructorName: cc.instructorName,
          color: cc.color,
          sessions: sessionsByCourse.get(cc.id) ?? [],
          missedLectures: 0,
          missedSessions: absencesByCourse.get(cc.id) ?? [],
          components: componentsByCourse.get(cc.id) ?? [],
        }));
        // Never hold the app back for them: a stalled request just keeps the estimates.
        setLearnedCutoffs(
          await Promise.race([cutoffs, new Promise<LearnedCutoffs>((r) => setTimeout(() => r({}), 4000))])
        );
        if (cancelled || currentUidRef.current !== user.id) return;

        const num = (v: unknown, fb: number) => (typeof v === "number" ? v : fb);
        const str = (v: unknown, fb: string) => (typeof v === "string" ? v : fb);
        // Calendar preference: the canonical `calendar` key (read by server-side
        // Edge Functions for notifications/emails) wins; fall back to the legacy
        // `calendarType` pref, then the anonymous localStorage value, then default.
        const asCal = (v: unknown): "hijri" | "gregorian" | null =>
          v === "hijri" ? "hijri" : v === "gregorian" ? "gregorian" : null;
        const localCal = asCal(readLocal().semester?.calendarType);
        const canonicalCal = asCal(prefs.calendar);
        const legacyCal = asCal(prefs.calendarType);
        const resolvedCalendar: "hijri" | "gregorian" =
          canonicalCal ?? legacyCal ?? localCal ?? "gregorian";
        const loadedCurves = readCurves(semesterValue("curves", {}), sem.id);
        setData({
          ...initialData,
          profileName:
            str(prefs.profileName, "") ||
            ((user.user_metadata?.full_name as string) ?? "") ||
            initialData.profileName,
          email: user.email ?? "",
          academic: readAcademic(semesterValue("academic", prefs.academic)),
          profilePhoto: typeof prefs.profilePhoto === "string" ? prefs.profilePhoto : null,
          gpaGoal: num(prefs.gpaGoal, initialData.gpaGoal),
          language: prefs.language === "en" ? "en" : "ar",
          theme: THEME_IDS.includes(prefs.theme as ThemeId) ? (prefs.theme as ThemeId) : "haven",
          rewardMotionChoices: normalizeRewardMotions({ aurora: prefs.theme_motion_aurora, coral: prefs.theme_motion_coral, ambassador: prefs.theme_motion_ambassador }),
          planner: buildPlanner(cloudPlanner, semesterValue("plannerAutoEdits", {}), semesterValue("plannerCompletedWeeks", {}), semesterValue("plannerWeekIcons", {}), semesterValue("plannerWeekStrikes", {})),
          taskOrder: Array.isArray(semesterValue("taskOrder", []))
            ? (semesterValue("taskOrder", []) as unknown[]).filter((id): id is string => typeof id === "string")
            : [],
          reminderDays:
            typeof prefs.reminderDays === "number" && prefs.reminderDays > 0
              ? Math.round(prefs.reminderDays)
              : initialData.reminderDays,
          gpaMode: prefs.gpaMode === "cumulative" ? "cumulative" : "semester",
          cumulativeGpa: num(semesterValue("cumulativeStartGpa", initialData.cumulativeGpa), initialData.cumulativeGpa),
          cumulativeHours: num(semesterValue("cumulativeStartHours", initialData.cumulativeHours), initialData.cumulativeHours),
          cumulativeGpaSystem: readGpaSystem(semesterValue("cumulativeStartSystem", undefined)),
          // notifPrefs supersedes the legacy `reminderDays`; missing → defaults.
          notifPrefs: normalizeNotifPrefs(prefs.notifPrefs),
          haviName: str(prefs.haviName, "Havi") || "Havi",
          // New shape is an array; migrate the legacy single `haviCosmetic` string.
          haviCosmetics: Array.isArray(prefs.haviCosmetics)
            ? (prefs.haviCosmetics as unknown[]).filter(
                (c): c is string => typeof c === "string" && c !== "none"
              )
            : prefs.haviCosmetic && prefs.haviCosmetic !== "none"
              ? [String(prefs.haviCosmetic)]
              : [],
          // Missing companion preferences start empty; earned choices are projected below.
          haviCompanions: Array.isArray(prefs.haviCompanions)
            ? (prefs.haviCompanions as unknown[]).filter(isCompanionKind)
            : [],
          onboardingSeen: prefs.onboardingSeen === true,
          whatsNewSeen: readWhatsNewSeen(prefs),
          // Off unless the account turned it on. Accounts that existed before the
          // default changed (2026-10-13) were saved as on by a migration.
          attendanceEnabled: prefs.attendanceEnabled === true,
          personalAttendanceRule: readPersonalRule(semesterValue("attendanceRule", null)),
          attendancePolicyAck: typeof semesterValue("attendancePolicyAck", null) === "string"
            ? semesterValue("attendancePolicyAck", null) as string : null,
          ownLimits: Array.isArray(semesterValue("ownLimits", []))
            ? (semesterValue("ownLimits", []) as unknown[]).filter((x): x is string => typeof x === "string")
            : [],
          gpaExcluded: readIdList(semesterValue("gpaExcluded", [])),
          setupConfirmed: readSetupConfirmed(semesterValue("setupConfirmed", {})),
          termCheck: readTermCheck(semesterValue("termCheck", null), sem.id),
          pastTerms: readPastTerms(semesterValue("pastTerms", [])),
          repeats: readRepeats(semesterValue("repeats", {}), sem.id),
          curves: loadedCurves,
          pomodoroSettings: {
            ...defaultPomodoroSettings,
            ...((prefs.pomodoroSettings as Partial<PomodoroSettings>) ?? {}),
            biome: POMODORO_BIOMES.has((prefs.pomodoroSettings as Partial<PomodoroSettings> | undefined)?.biome as PomodoroBiome)
              ? ((prefs.pomodoroSettings as Partial<PomodoroSettings>).biome as PomodoroBiome)
              : "lake",
          },
          pomodoroStats: readPomodoroStats(semesterValue("pomodoroStats", null), { id: sem.id, name: sem.name, startDate: str(sem.startDate, defaultSemester.startDate), endDate: str(sem.endDate, defaultSemester.endDate) }),
          taskFocus: readTaskFocus(semesterValue("taskFocus", {})),
          gamification: readGamification(semesterValue("gamification", null)),
          semester: {
            ...defaultSemester,
            id: sem.id,
            name: sem.name,
            // weeks/finalsWeeks/startDate/endDate: `sem` (the semesters table
            // row) is written via plain atomic column UPDATEs and is always
            // trustworthy. `prefs.*` mirrors the same values into
            // profiles.preferences via a client-side read-merge-write, which
            // CAN lose a rapid edit to a race (e.g. typing "16" fires a save
            // on every keystroke; if the "1" save's write lands after the
            // "16" save's, prefs.weeks is stuck at 1) — so `sem` wins outright
            // for weeks/finalsWeeks (always a real number), and for the dates
            // `prefs.*` is kept only as a fallback for rows that predate the
            // semesters-table date columns (ensureActiveSemester backfills
            // those going forward), with "today" as the last-resort default
            // for a genuinely brand-new/empty semester only.
            weeks: sem.weeks,
            finalsWeeks: sem.finalsWeeks,
            calendarType: asCal(semesterSettings.calendarType) ?? resolvedCalendar,
            startDate: str(sem.startDate, str(prefs.startDate, defaultSemester.startDate)),
            endDate: str(sem.endDate, str(prefs.endDate, defaultSemester.endDate)),
            withdrawalLimit: num(semesterSettings.withdrawalLimit, defaultSemester.withdrawalLimit),
            // Tardiness rule is saved to preferences by setSemester; restore it
            // here or every reload silently fell back to the default rule.
            ...(typeof semesterSettings.tardinessRuleId === "string" ? { tardinessRuleId: semesterSettings.tardinessRuleId } : {}),
            ...(typeof semesterSettings.customTardinessThreshold === "number"
              ? { customTardinessThreshold: semesterSettings.customTardinessThreshold }
              : {}),
            ...(typeof semesterSettings.customTardiesPerAbsence === "number"
              ? { customTardiesPerAbsence: semesterSettings.customTardiesPerAbsence }
              : {}),
            dismissedHolidays: Array.isArray(semesterSettings.dismissedHolidays)
              ? (semesterSettings.dismissedHolidays as unknown[]).filter(
                  (x): x is string => typeof x === "string"
                )
              : defaultSemester.dismissedHolidays,
            customHolidays: sanitizeCustomHolidays(semesterSettings.customHolidays),
          },
          courses,
        });
        loadedOnceRef.current = true;
        loadingRef.current = false;
        retryCountRef.current = 0;
        readyUidRef.current = user.id;
        setAccountId(user.id);
        curveSaves.reset(loadedCurves);
        recheckTierRef.current = prefs.gamificationRecheck === true;
        setHydrated(true);

        // One-time migration: backfill the canonical `calendar` pref for existing
        // users who only have a legacy value (DB `calendarType` or localStorage),
        // so server code can rely on it without waiting for a Settings change.
        if (!canonicalCal && (legacyCal || localCal)) {
          db.savePreferences({ calendar: resolvedCalendar }).catch((e) =>
            console.error("Haven: failed to migrate calendar preference", e)
          );
        }
      } catch (e) {
        console.error("Haven: failed to load cloud data", e);
        if (cancelled) return;
        loadingRef.current = false;
        if (!loadedOnceRef.current) {
          retryCountRef.current += 1;
          if (retryCountRef.current >= MAX_RETRIES) {
            setLoadFailed(true);
          } else {
            window.setTimeout(() => {
              if (!cancelled && !loadingRef.current) {
                loadingRef.current = true;
                void applyForUser(session);
              }
            }, 4000);
          }
        }
      }
    };

    const apply = (session: Session | null) => {
      loggedInRef.current = !!session;
      semesterIdRef.current = null;
      historicalSelectionRef.current = null;
      activeDataRef.current = null;
      activeProgressRef.current = null;
      setHistoricalSemesterId(null);
      setHistoricalEditing(false);
      setActiveSemesterId(null);
      setCurrentSemesterManualId(null);
      if (session) void applyForUser(session);
      else applyAnonymous();
    };

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;

      if (event === "SIGNED_OUT") {
        studyAwardEpoch.current++;
        pendingPreferenceSaves.current = new Set();
        clearStudyDestination();
        setAuthStatus("signedOut");
        currentUidRef.current = null;
        readyUidRef.current = null;
        setAccountId(null);
        setSemesterEndPromptDismissed(false);
        curveSaves.reset({});
        loggedInRef.current = false;
        semesterIdRef.current = null;
        historicalSelectionRef.current = null;
        activeDataRef.current = null;
        activeProgressRef.current = null;
        setHistoricalSemesterId(null);
        setHistoricalEditing(false);
        setActiveSemesterId(null);
        setCurrentSemesterManualId(null);
        loadedOnceRef.current = true;
        loadingRef.current = false;
        clearHavenLocalStorage();
        setData(initialData);
        setHydrated(true);
        return;
      }

      // No session at launch while the device still holds a sign-in: refreshing
      // the expired token failed on the network. Don't load the signed-out
      // state over the account; auth retries the refresh and fires
      // TOKEN_REFRESHED, which loads it (and the stuck-start-up watchdog above
      // reloads the app if that takes too long).
      if (event === "INITIAL_SESSION" && !session && hasStoredSession()) return;
      setAuthStatus(session ? "signedIn" : "signedOut");

      const uid = session?.user?.id ?? null;
      const prev = currentUidRef.current;
      if ((loadedOnceRef.current || loadingRef.current) && uid === prev) return;
      if (prev !== uid) {
        studyAwardEpoch.current++;
        pendingPreferenceSaves.current = new Set();
        // A different account, or signing in after being signed out: drop what
        // the store holds and show the loader until this account's own data has
        // loaded. `hydrated` used to stay true over the empty signed-out state
        // on a sign-in, so the dashboard counted the day's visit on it and
        // saved that over the account (streak, XP and check-ins back to the
        // start, 2026-09). applyForUser sets it again once the data is in.
        if (prev !== null) clearHavenLocalStorage();
        readyUidRef.current = null;
        setAccountId(null);
        curveSaves.reset({});
        setData(initialData);
        setHydrated(false);
      }
      currentUidRef.current = uid;
      loadingRef.current = true;
      setTimeout(() => {
        if (!cancelled) apply(session);
      }, 0);
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist to localStorage on change, once hydrated.
  //   • Signed IN: nothing — a signed-in account's data lives entirely in the
  //     cloud now (settings + section order in profiles.preferences; courses,
  //     grade components, planner, timetable, sessions and absences in their own
  //     tables). Writing nothing here is what stops any leak between accounts.
  //   • Signed OUT: the anonymous settings, so a visitor's choices survive a
  //     reload.
  useEffect(() => {
    if (!hydrated || loggedInRef.current) return;
    try {
      const toSave = {
        profileName: data.profileName,
        email: data.email,
        profilePhoto: data.profilePhoto,
        gpaGoal: data.gpaGoal,
        language: data.language,
        theme: data.theme,
        rewardMotionChoices: data.rewardMotionChoices,
        semester: data.semester,
        notifPrefs: data.notifPrefs,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch {
      // storage full / unavailable — ignore
    }
  }, [data, hydrated]);

  // Reflect the active theme onto <html> and mirror theme + language into the
  // pre-paint cache (see BOOT_CACHE_KEY / the boot script).
  //
  // CRITICAL: do NOTHING until `hydrated`. Before the real data loads, `data` is
  // still `initialData` (theme "haven", language "en"). The pre-paint boot script
  // has already applied the user's real theme/language to <html>; touching it
  // here with the defaults would clobber that and cause the exact flash we're
  // fixing. Once hydrated, `data` holds the real values, so we apply + cache them.
  useEffect(() => {
    if (!hydrated) return;
    document.documentElement.setAttribute("data-theme", visibleTheme);
    try {
      window.localStorage.setItem(
        BOOT_CACHE_KEY,
        JSON.stringify({ theme: visibleTheme, lang: data.language })
      );
    } catch {
      // storage full / unavailable — ignore
    }
  }, [visibleTheme, data.language, hydrated]);

  // Persist a per-account preference patch to the cloud. No-op when signed out
  // (anonymous prefs are written to localStorage by the persist effect above).
  const persistPref = useCallback((patch: db.Preferences) => {
    if (!loggedInRef.current) return;
    // Never before the account's own data has loaded (see readyUidRef).
    if (readyUidRef.current === null || readyUidRef.current !== currentUidRef.current) {
      console.warn("Haven: not saved, the account hasn't loaded yet", Object.keys(patch));
      return;
    }
    const save = db.savePreferences(patch);
    pendingPreferenceSaves.current.add(save);
    void save.then(() => pendingPreferenceSaves.current.delete(save), (e) => {
      pendingPreferenceSaves.current.delete(save);
      console.error("Haven: failed to save preferences", e);
    });
  }, []);

  // Progress that belongs to a semester is kept on that semester row. This
  // prevents a new term from inheriting the previous term's XP, badges, or
  // Pomodoro history. Cumulative cosmetics remain in profiles.preferences.
  const persistSemesterProgress = useCallback((patch: Record<string, unknown>) => {
    if (!loggedInRef.current || !semesterIdRef.current) return;
    semesterProgressRef.current = { ...semesterProgressRef.current, ...patch };
    const save = db.saveSemesterProgress(semesterIdRef.current, patch);
    pendingPreferenceSaves.current.add(save);
    void save.then(() => pendingPreferenceSaves.current.delete(save), (e) => {
      pendingPreferenceSaves.current.delete(save);
      console.error("Haven: failed to save semester progress", e);
    });
  }, []);

  // Change store fields and have the new values right away. A setData updater
  // can run later (on the next render, when another update is already queued),
  // so a value worked out inside one isn't there yet when the call returns:
  // saving or returning it wrote empty data to the account (it wiped a
  // student's university once). Setters that save, return or announce what
  // they computed work it out from dataRef, then commit it here, which keeps
  // dataRef current for the next call in the same tick.
  const commit = useCallback((patch: Partial<AppData>) => {
    if (accountDataChanging()) return;
    dataRef.current = { ...dataRef.current, ...patch };
    setData((d) => ({ ...d, ...patch }));
  }, []);

  // A preference kept under the same name in the account: set it and save it.
  const setPref = useCallback(
    <K extends keyof AppData>(key: K, value: AppData[K]) => {
      commit({ [key]: value } as Partial<AppData>);
      persistPref({ [key]: value });
    },
    [commit, persistPref]
  );

  const persistGamification = useCallback(
    (g: GamificationState) => persistSemesterProgress({ gamification: g as unknown as Record<string, unknown> }),
    [persistSemesterProgress]
  );

  const recordAppOpen = useCallback(() => {
    if (historicalSelectionRef.current) return { xpEarned: 0, streakBroke: false, streakCurrent: dataRef.current.gamification.streak.current };
    const d = dataRef.current;
    const today = toISODate(new Date());
    const holidays = new Set(classOffDays(d.semester, holidayCalendar(d.academic)));
    const r = updateStreak(d.gamification, today, holidays);
    if (r.state !== d.gamification) {
      commit({ gamification: r.state });
      persistGamification(r.state);
    }
    return { xpEarned: r.xpEarned, streakBroke: r.streakBroke, streakCurrent: activeStreak(r.state.streak.current, r.state.streak.lastActiveDate, today, holidays) };
  }, [commit, persistGamification]);

  const doCheckIn = useCallback(() => {
    if (historicalSelectionRef.current) return { xpEarned: 0, alreadyDone: true, newBadges: [] as string[], tierAdvanced: false };
    const d = dataRef.current;
    const r = gamCheckIn(d.gamification);
    if (r.alreadyDone) return { xpEarned: 0, alreadyDone: true, newBadges: [] as string[], tierAdvanced: false };
    db.logEvent("check_in"); // per-user activity tracking
    const br = checkBadges(r.state, badgeContext({ ...d, ...viewRef.current, displayXp: totalGamificationXp(r.state.xp, referralProfileRef.current?.earnedXp ?? 0) }));
    commit({ gamification: br.state });
    emitAchievement(br.newBadges, br.tierAdvanced, br.state.badgeTier + (br.tierAdvanced ? 1 : 0));
    persistGamification(br.state);
    return { xpEarned: r.xpEarned, alreadyDone: false, newBadges: br.newBadges, tierAdvanced: br.tierAdvanced };
  }, [commit, persistGamification]);

  const awardGamificationXP = useCallback(
    (amount: number, reason: string) => {
      if (historicalSelectionRef.current) return { newBadges: [] as string[], tierAdvanced: false };
      db.logEvent(reason, { xp: amount }); // per-user activity tracking (fire-and-forget)
      const d = dataRef.current;
      const next = awardXP(d.gamification, amount);
      const br = checkBadges(next, badgeContext({ ...d, ...viewRef.current, displayXp: totalGamificationXp(next.xp, referralProfileRef.current?.earnedXp ?? 0) }));
      commit({ gamification: br.state });
      emitAchievement(br.newBadges, br.tierAdvanced, next.badgeTier + (br.tierAdvanced ? 1 : 0));
      persistGamification(br.state);
      return { newBadges: br.newBadges, tierAdvanced: br.tierAdvanced };
    },
    [commit, persistGamification]
  );

  const refreshGamChallenges = useCallback(() => {
    if (historicalSelectionRef.current) return { xpEarned: 0, newlyCompleted: [] as string[] };
    const d = dataRef.current;
    const cCtx: ChallengeContext = {
      courses: d.courses,
      planner: d.planner,
      semester: d.semester,
      gamification: d.gamification,
      pomodoroStats: d.pomodoroStats,
      today: toISODate(new Date()),
      holidayDays: new Set(classOffDays(d.semester, holidayCalendar(d.academic))),
    };
    const r = refreshChallenges(d.gamification, cCtx);
    if (r.xpEarned === 0 && r.newlyCompleted.length === 0 && !r.weeklyReport && r.state === d.gamification) {
      return { xpEarned: 0, newlyCompleted: [] as string[] };
    }
    commit({ gamification: r.state });
    if (r.weeklyReport) {
      setTimeout(() => window.dispatchEvent(new CustomEvent("haven-weekly-report", { detail: r.weeklyReport })), 0);
    }
    persistGamification(r.state);
    return { xpEarned: r.xpEarned, newlyCompleted: r.newlyCompleted };
  }, [commit, persistGamification]);

  // Progress we restored (preferences.gamificationRecheck): work the badge tier
  // out again from the account's own data, the way the app would have over the
  // days the wipe erased. Once, quietly, then the request is cleared.
  useEffect(() => {
    if (!hydrated || historicalSelectionRef.current || !recheckTierRef.current) return;
    recheckTierRef.current = false;
    const d = dataRef.current;
    const ctx = badgeContext({ ...d, ...viewRef.current, displayXp: totalGamificationXp(d.gamification.xp, referralProfileRef.current?.earnedXp ?? 0) });
    let g = d.gamification;
    for (let i = 0; i < MAX_TIER; i++) {
      const r = checkBadges(g, ctx);
      g = r.state;
      if (!r.tierAdvanced) break;
    }
    if (g !== d.gamification) {
      commit({ gamification: g });
      persistGamification(g);
    }
    persistPref({ gamificationRecheck: false });
  }, [hydrated, commit, persistGamification, persistPref]);

  // Back on the app after a minute or more away: another device may have moved
  // the account's progress on. Take the server's when it's ahead, so what this
  // screen saves next builds on it (the database refuses a save that would
  // take a counter back).
  useEffect(() => {
    if (!hydrated) return;
    let hiddenAt = 0;
    const onChange = async () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const uid = readyUidRef.current;
      if (!hiddenAt || Date.now() - hiddenAt < 60_000 || !loggedInRef.current || !uid) return;
      hiddenAt = 0;
      let semester: db.DbSemester | null;
      try {
        semester = await db.getActiveSemester();
      } catch {
        return;
      }
      if (readyUidRef.current !== uid || semester?.id !== semesterIdRef.current) return;
      const d = dataRef.current;
      const patch: Partial<AppData> = {};
      const g = readGamification(semester.progress.gamification);
      if (gamificationAhead(g, d.gamification)) {
        patch.gamification = preserveEarnedBadges(d.gamification, g);
      }
      const p = readPomodoroStats(semester.progress.pomodoroStats);
      if (p.totalSessions > d.pomodoroStats.totalSessions) patch.pomodoroStats = p;
      if (Object.keys(patch).length) commit(patch);
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [hydrated, commit]);

  // --- Pomodoro ------------------------------------------------------------

  const setPomodoroSettings = useCallback(
    (patch: Partial<PomodoroSettings>) => {
      const merged: PomodoroSettings = { ...dataRef.current.pomodoroSettings, ...patch };
      commit({ pomodoroSettings: merged });
      persistPref({ pomodoroSettings: merged as unknown as Record<string, unknown> });
    },
    [commit, persistPref]
  );

  const studyAwardRequest = useRef<{ uid: string; epoch: number; promise: Promise<boolean> } | null>(null);
  const syncStudyAwards = useCallback((): Promise<boolean> => {
    if (historicalSelectionRef.current) return Promise.resolve(false);
    const uid = readyUidRef.current;
    if (!groupStudyAvailable() || !uid || uid !== currentUidRef.current) return Promise.resolve(false);
    const epoch = studyAwardEpoch.current;
    if (studyAwardRequest.current?.uid === uid && studyAwardRequest.current.epoch === epoch) return studyAwardRequest.current.promise;
    const sameAccount = () => studyAwardEpoch.current === epoch && readyUidRef.current === uid && currentUidRef.current === uid;
    const promise = (async () => {
      try {
        await Promise.all([...pendingPreferenceSaves.current]);
        const [awards, terms] = await Promise.all([pendingStudyAwards(), db.listSemesters()]);
        if (!sameAccount()) return false;
        const ownerOf = (awardedAt: number) => semesterForAward(awardedAt, terms);
        const activeId = semesterIdRef.current;
        let complete = true;
        for (const term of terms) {
          if (!sameAccount()) return false;
          const termAwards = awards.filter((award) => ownerOf(award.awardedAt) === term.id);
          if (!termAwards.length && term.id !== activeId) continue;
          const achievementTerm = {
            id: term.id, name: term.name,
            startDate: term.startDate ?? "", endDate: term.endDate ?? "",
          };
          let before = dataRef.current;
          const ok = await syncEarnedAwards({
            active: sameAccount,
            pending: async () => (await pendingStudyAwards()).filter((award) => ownerOf(award.awardedAt) === term.id),
            read: async () => {
              await Promise.all([...pendingPreferenceSaves.current]);
              if (!sameAccount()) throw new Error("account_changed");
              const latest = (await db.listSemesters()).find((item) => item.id === term.id);
              if (!latest) throw new Error("semester_missing");
              const progress = latest.progress;
              if (term.id === semesterIdRef.current) {
                const remoteStats = readPomodoroStats(progress.pomodoroStats);
                const remoteGame = readGamification(progress.gamification);
                if (remoteStats.totalSessions < dataRef.current.pomodoroStats.totalSessions ||
                    remoteGame.xp < dataRef.current.gamification.xp) throw new Error("local_progress_not_saved");
              }
              return progress;
            },
            project: (progress, earned) => {
              before = dataRef.current;
              const settings = progress.semesterSettings as Record<string, unknown> | undefined;
              const holidayTerm = term.id === semesterIdRef.current ? before.semester : {
                ...achievementTerm,
                dismissedHolidays: Array.isArray(settings?.dismissedHolidays)
                  ? settings.dismissedHolidays.filter((id): id is string => typeof id === "string")
                  : undefined,
                customHolidays: sanitizeCustomHolidays(settings?.customHolidays),
              };
              const holidays = new Set(classOffDays(holidayTerm, holidayCalendar(before.academic)));
              const stats = addStudyAwards(readPomodoroStats(progress.pomodoroStats, achievementTerm), earned, achievementTerm, holidays);
              const credited = awardXP(readGamification(progress.gamification), earned.length * XP_REWARDS.COMPLETE_POMODORO);
              const game = term.id === semesterIdRef.current
                ? checkBadges(credited, badgeContext({ ...dataRef.current, ...viewRef.current,
                    displayXp: totalGamificationXp(credited.xp, referralProfileRef.current?.earnedXp ?? 0) })).state
                : credited;
              return { pomodoroStats: stats, gamification: game };
            },
            apply: (ids, expected, projection) => applySemesterStudyAwardProjection(uid, term.id, ids, expected, projection),
            accept: (progress) => {
              if (term.id !== semesterIdRef.current) return;
              const remoteStats = readPomodoroStats(progress.pomodoroStats, achievementTerm);
              const remoteGame = readGamification(progress.gamification);
              const patch: Partial<AppData> = {};
              if (dataRef.current.pomodoroStats === before.pomodoroStats ||
                  remoteStats.totalSessions > dataRef.current.pomodoroStats.totalSessions) patch.pomodoroStats = remoteStats;
              if (dataRef.current.gamification === before.gamification ||
                  gamificationAhead(remoteGame, dataRef.current.gamification)) patch.gamification = preserveEarnedBadges(dataRef.current.gamification, remoteGame);
              semesterProgressRef.current = { ...semesterProgressRef.current,
                pomodoroStats: progress.pomodoroStats, gamification: progress.gamification };
              commit(patch);
              refreshGamChallenges();
            },
          });
          complete = complete && ok;
        }
        return complete && awards.every((award) => ownerOf(award.awardedAt) !== null);
      } catch {
        return false;
      }
    })();
    studyAwardRequest.current = { uid, epoch, promise };
    void promise.finally(() => { if (studyAwardRequest.current?.promise === promise) studyAwardRequest.current = null; });
    return promise;
  }, [commit, refreshGamChallenges]);

  // A focus session finished. Bump lifetime + today's counters, roll the daily
  // streak, add a lily pad, add the session to its task's focus, then hand off
  // to the XP/challenge systems.
  const recordPomodoroComplete = useCallback((courseId: string | null = null, task: string | null = null, earnedSemester?: AchievementSemester) => {
    if (historicalSelectionRef.current) return { xpEarned: 0, lilyPadCount: dataRef.current.pomodoroStats.lilyPadCount };
    {
      const d = dataRef.current;
      const today = toISODate(new Date());
      const focusMin = d.pomodoroSettings.focusMinutes;
      const prev = d.pomodoroStats;

      const recentDays = [...prev.recentDays];
      const idx = recentDays.findIndex((r) => r.date === today);
      if (idx >= 0) {
        recentDays[idx] = {
          ...recentDays[idx],
          completedSessions: recentDays[idx].completedSessions + 1,
          totalFocusMinutes: recentDays[idx].totalFocusMinutes + focusMin,
        };
      } else {
        recentDays.push({ date: today, completedSessions: 1, totalFocusMinutes: focusMin, abandonedSessions: 0 });
      }
      while (recentDays.length > POMODORO_HISTORY_LIMIT) recentDays.shift();

      const holidays = new Set(classOffDays(d.semester, holidayCalendar(d.academic)));
      const last = prev.lastSessionDate;
      const current = last === today && !holidays.has(today)
        ? Math.max(1, prev.currentDailyStreak)
        : advanceStreak(prev.currentDailyStreak, last, today, holidays);
      const lastSessionDate = holidays.has(today) || (last && last > today) ? last : today;

      const pads = [...prev.pads, { date: today, courseId, minutes: focusMin, ...(task ? { task } : {}) }];
      while (pads.length > POMODORO_PAD_LIMIT) pads.shift();

      const stats: PomodoroStats = {
        totalSessions: prev.totalSessions + 1,
        totalFocusMinutes: prev.totalFocusMinutes + focusMin,
        currentDailyStreak: current,
        longestDailyStreak: Math.max(prev.longestDailyStreak, current),
        lastSessionDate,
        recentDays,
        lilyPadCount: prev.lilyPadCount + 1,
        pads,
        achievementHistory: appendAchievement(prepareAchievementHistory(prev, earnedSemester ?? d.semester), earnedSemester ?? d.semester, today, focusMin, activeStreak(current, lastSessionDate, today, holidays)),
      };
      const patch: Partial<AppData> = { pomodoroStats: stats };
      if (task) {
        const was = d.taskFocus[task] ?? { minutes: 0, sessions: 0 };
        patch.taskFocus = { ...d.taskFocus, [task]: { ...was, minutes: was.minutes + focusMin, sessions: was.sessions + 1 } };
      }
      commit(patch);
      persistSemesterProgress({
        pomodoroStats: patch.pomodoroStats as unknown as Record<string, unknown>,
        ...(patch.taskFocus ? { taskFocus: patch.taskFocus as Record<string, unknown> } : {}),
      });
    }
    // Both read the stats just committed above.
    awardGamificationXP(XP_REWARDS.COMPLETE_POMODORO, "complete_pomodoro");
    refreshGamChallenges();
    return { xpEarned: XP_REWARDS.COMPLETE_POMODORO, lilyPadCount: dataRef.current.pomodoroStats.lilyPadCount };
  }, [commit, persistSemesterProgress, awardGamificationXP, refreshGamChallenges]);

  const setTaskFocus = useCallback(
    (key: string, patch: Partial<Pick<TaskFocus, "estimate" | "done" | "doneAt">>) => {
      const was = dataRef.current.taskFocus[key] ?? { minutes: 0, sessions: 0 };
      const next: TaskFocus = { ...was, ...patch };
      if (!next.estimate) delete next.estimate;
      if (!next.done) {
        delete next.done;
        delete next.doneAt;
      }
      const value = { ...dataRef.current.taskFocus, [key]: next };
      commit({ taskFocus: value });
      persistSemesterProgress({ taskFocus: value as unknown as Record<string, unknown> });
    },
    [commit, persistSemesterProgress]
  );

  // A focus session was given up. Record the abandon; the pond stays alive —
  // the withered pad regrows rather than permanently shrinking the pond, so
  // lilyPadCount is preserved (the scene plays the wither → regrow drama).
  const recordPomodoroAbandon = useCallback(() => {
    if (historicalSelectionRef.current) return;
    {
      const today = toISODate(new Date());
      const prev = dataRef.current.pomodoroStats;
      const recentDays = [...prev.recentDays];
      const idx = recentDays.findIndex((r) => r.date === today);
      if (idx >= 0) {
        recentDays[idx] = { ...recentDays[idx], abandonedSessions: recentDays[idx].abandonedSessions + 1 };
      } else {
        recentDays.push({ date: today, completedSessions: 0, totalFocusMinutes: 0, abandonedSessions: 1 });
      }
      while (recentDays.length > POMODORO_HISTORY_LIMIT) recentDays.shift();
      const stats: PomodoroStats = { ...prev, recentDays };
      commit({ pomodoroStats: stats });
      persistSemesterProgress({ pomodoroStats: stats as unknown as Record<string, unknown> });
    }
  }, [commit, persistSemesterProgress]);

  const setProfileName = useCallback(
    (name: string) => {
      setPref("profileName", name);
    },
    [setPref]
  );

  const setEmail = useCallback(
    (email: string) => setData((d) => ({ ...d, email })),
    []
  );

  const setProfilePhoto = useCallback(
    (photo: string | null) => {
      setPref("profilePhoto", photo);
    },
    [setPref]
  );

  const setGpaGoal = useCallback(
    (goal: number) => {
      setPref("gpaGoal", goal);
    },
    [setPref]
  );

  // --- Planner (cloud-backed notes + per-account autoEdits) -----------------

  const addPlannerNote = useCallback(async (note: Omit<PlannerNote, "id">): Promise<MutationResult> => {
    if (!loggedInRef.current) return NOT_SIGNED_IN;
    // Optimistic add: show the note immediately under a temporary id, then
    // reconcile with the row the cloud returns (or roll it back if the insert
    // fails). Previously this awaited the round-trip before the chip appeared —
    // a lag iPad users felt most. update/delete are already local-first.
    const tempId = `temp-${newId()}`;
    setData((d) => ({
      ...d,
      planner: {
        ...d.planner,
        notes: [
          ...d.planner.notes,
          {
            id: tempId,
            week: note.week,
            day: note.day,
            text: note.text,
            color: note.color ?? colorForTag(note.tag),
            tag: note.tag,
            done: note.done ?? false,
            dueTime: note.dueTime ?? null,
          },
        ],
      },
    }));
    try {
      const targetSemesterId = historicalSelectionRef.current;
      const row = await db.addPlannerItem({
        week: note.week,
        day: note.day ?? null,
        tag: note.tag ?? null,
        text: note.text,
        done: note.done ?? false,
        dueTime: note.dueTime ?? null,
        color: customColor(note.color, note.tag),
      }, targetSemesterId ?? undefined);
      // Swap the temp row for the real one in place (keeps its grid position).
      setData((d) => ({
        ...d,
        planner: {
          ...d.planner,
          notes: d.planner.notes.map((n) =>
            n.id === tempId
              ? {
                  id: row.id,
                  week: row.week,
                  day: row.day == null ? undefined : row.day,
                  text: row.text,
                  color: row.color ?? colorForTag(row.tag),
                  tag: row.tag ?? undefined,
                  done: row.done,
                  dueTime: row.dueTime,
                }
              : n
          ),
        },
      }));
      return { ok: true };
    } catch (e) {
      console.error("Haven: failed to add planner note", e);
      // Roll back the optimistic row so a failed save leaves nothing behind.
      setData((d) => ({
        ...d,
        planner: { ...d.planner, notes: d.planner.notes.filter((n) => n.id !== tempId) },
      }));
      return { ok: false, error: asError(e) };
    }
  }, []);

  const updatePlannerNote = useCallback((id: string, patch: Partial<PlannerNote>) => {
    // Keep the colour in sync with the tag (colour isn't stored in the cloud).
    const withColor: Partial<PlannerNote> =
      patch.tag !== undefined ? { ...patch, color: colorForTag(patch.tag) } : patch;
    // Detect a real "just completed" transition from the current snapshot BEFORE
    // mutating, so the XP + challenge refresh run AFTER setData (never inside the
    // updater — an impure updater double-fires under StrictMode and can miss the
    // refresh). Mirrors updateComponent's pattern.
    const prevNote = dataRef.current.planner.notes.find((n) => n.id === id);
    const justCompleted = patch.done === true && !!prevNote && !prevNote.done;
    setData((d) => ({
      ...d,
      planner: {
        ...d.planner,
        notes: d.planner.notes.map((n) => (n.id === id ? { ...n, ...withColor } : n)),
      },
    }));
    if (justCompleted) {
      awardGamificationXP(XP_REWARDS.COMPLETE_TASK, "complete_task");
      refreshGamChallenges();
    }
    if (loggedInRef.current) {
      const dbPatch: Parameters<typeof db.updatePlannerItem>[1] = {};
      if (patch.week !== undefined) dbPatch.week = patch.week;
      if (patch.day !== undefined) dbPatch.day = patch.day ?? null;
      if (patch.tag !== undefined) dbPatch.tag = patch.tag ?? null;
      if (patch.text !== undefined) dbPatch.text = patch.text;
      if (patch.done !== undefined) dbPatch.done = patch.done;
      if (patch.dueTime !== undefined) dbPatch.dueTime = patch.dueTime ?? null;
      // A retag resets to the tag's colour (stored as null); a colour-wheel pick
      // is stored as-is so it survives a reload.
      if (withColor.color !== undefined) {
        dbPatch.color = customColor(withColor.color, patch.tag !== undefined ? patch.tag : prevNote?.tag);
      }
      if (Object.keys(dbPatch).length) {
        db.updatePlannerItem(id, dbPatch).catch((e) =>
          console.error("Haven: failed to update planner note", e)
        );
      }
    }
  }, [awardGamificationXP, refreshGamChallenges]);

  const deletePlannerNote = useCallback((id: string) => {
    setData((d) => ({
      ...d,
      planner: { ...d.planner, notes: d.planner.notes.filter((n) => n.id !== id) },
    }));
    if (loggedInRef.current) {
      db.deletePlannerItem(id).catch((e) =>
        console.error("Haven: failed to delete planner note", e)
      );
    }
  }, []);

  // Local-only removal for the undo flow: pull the note from state and hand it
  // back so it can be restored, but DON'T touch the cloud yet. The real delete
  // (deletePlannerNote) runs only when the undo window closes.
  const softDeletePlannerNote = useCallback((id: string): PlannerNote | undefined => {
    const note = dataRef.current.planner.notes.find((n) => n.id === id);
    if (!note) return undefined;
    setData((d) => ({
      ...d,
      planner: { ...d.planner, notes: d.planner.notes.filter((n) => n.id !== id) },
    }));
    return note;
  }, []);

  const restorePlannerNote = useCallback((note: PlannerNote) => {
    setData((d) => ({
      ...d,
      planner: { ...d.planner, notes: [...d.planner.notes, note] },
    }));
  }, []);

  const setPlannerAutoEdit = useCallback(
    (id: string, patch: PlannerData["autoEdits"][string]) => {
      const cur = dataRef.current.planner.autoEdits ?? {};
      const nextAutoEdits: PlannerData["autoEdits"] = { ...cur, [id]: { ...(cur[id] ?? {}), ...patch } };
      // Only autoEdits is set here; the rest of the planner keeps any queued
      // updates, so this can't go through commit().
      dataRef.current = { ...dataRef.current, planner: { ...dataRef.current.planner, autoEdits: nextAutoEdits } };
      setData((d) => ({ ...d, planner: { ...d.planner, autoEdits: nextAutoEdits } }));
      persistSemesterProgress({ plannerAutoEdits: nextAutoEdits });
    },
    [persistSemesterProgress]
  );

  const markWhatsNewSeen = useCallback(async (version: number, page?: string): Promise<boolean> => {
    const uid = readyUidRef.current;
    const saved = await saveWhatsNewSeen(version, uid,
      () => readyUidRef.current === currentUidRef.current ? readyUidRef.current : null, db.savePreferences, page);
    if (!saved) return false;
    commit({ whatsNewSeen: { ...dataRef.current.whatsNewSeen, [whatsNewPrefKey(version, page)]: true } });
    return true;
  }, [commit]);

  const setPlannerWeekStrike = useCallback((key: string, strike: NonNullable<PlannerData["weekStrikes"]>[string]) => {
    if (!["none", "corners", "right", "left"].includes(strike)) return;
    const weekStrikes = { ...dataRef.current.planner.weekStrikes, [key]: strike };
    dataRef.current = { ...dataRef.current, planner: { ...dataRef.current.planner, weekStrikes } };
    setData((d) => ({ ...d, planner: { ...d.planner, weekStrikes } }));
    persistSemesterProgress({ plannerWeekStrikes: weekStrikes });
  }, [persistSemesterProgress]);

  const setPlannerWeekIcon = useCallback((key: string, icon: NonNullable<PlannerData["weekIcons"]>[string]) => {
    if (!["check", "x", "heart", "skull"].includes(icon)) return;
    const weekIcons = { ...dataRef.current.planner.weekIcons, [key]: icon };
    dataRef.current = { ...dataRef.current, planner: { ...dataRef.current.planner, weekIcons } };
    setData((d) => ({ ...d, planner: { ...d.planner, weekIcons } }));
    persistSemesterProgress({ plannerWeekIcons: weekIcons });
  }, [persistSemesterProgress]);

  const setPlannerWeekDone = useCallback((key: string, color: string | null) => {
    if (color !== null && !/^#[0-9a-f]{6}$/i.test(color)) return;
    const completedWeeks = { ...dataRef.current.planner.completedWeeks };
    if (color === null) delete completedWeeks[key];
    else completedWeeks[key] = color;
    dataRef.current = { ...dataRef.current, planner: { ...dataRef.current.planner, completedWeeks } };
    setData((d) => ({ ...d, planner: { ...d.planner, completedWeeks } }));
    persistSemesterProgress({ plannerCompletedWeeks: completedWeeks });
  }, [persistSemesterProgress]);

  const setLanguage = useCallback(
    (lang: "en" | "ar") => {
      setPref("language", lang);
    },
    [setPref]
  );

  const setTheme = useCallback(
    (theme: ThemeId) => {
      if (!canUseReferralReward(referralProfileRef.current, "theme", theme)) return;
      setData((d) => ({ ...d, theme }));
      persistPref({ theme });
    },
    [persistPref]
  );

  const setRewardMotion = useCallback((theme: RewardMotionTheme, motion: RewardMotionId) => {
    if (!isAllowedRewardMotion(theme, motion)) return;
    const choices = normalizeRewardMotions(dataRef.current.rewardMotionChoices);
    commit({ rewardMotionChoices: { ...choices, [theme]: motion } });
    // Independent top-level keys preserve another theme's choice during a merge.
    persistPref({ [`theme_motion_${theme}`]: motion });
  }, [commit, persistPref]);

  // Set the Tasks page section order and persist it to the cloud per account
  // (profiles.preferences.taskOrder). No localStorage — so it syncs across
  // devices and never leaks between accounts on a shared device.
  const setTaskOrder = useCallback(
    (order: string[]) => {
      commit({ taskOrder: order });
      persistSemesterProgress({ taskOrder: order });
    },
    [commit, persistSemesterProgress]
  );

  const setGpaMode = useCallback(
    (mode: GpaMode) => {
      const m: GpaMode = mode === "cumulative" ? "cumulative" : "semester";
      setPref("gpaMode", m);
    },
    [setPref]
  );

  const setCumulativeHours = useCallback(
    (hours: number) => {
      const h = nonNegativeFinite(hours);
      commit({ cumulativeHours: h });
      persistSemesterProgress({ cumulativeStartHours: h });
    },
    [commit, persistSemesterProgress]
  );

  const recordPriorGpaReviewShown = useCallback((reason: PriorGpaReviewReason) => {
    if (accountDataChanging() || historicalSelectionRef.current || !readyUidRef.current || !semesterIdRef.current) return;
    const d = dataRef.current, scheme = resolveScheme(d.academic);
    const actual = priorGpaReview(d.cumulativeGpa, d.cumulativeHours, scheme, d.cumulativeGpaSystem);
    if (reason !== "requested" && reason !== actual) return;
    gpaReviewTrackerRef.current!.shown(readyUidRef.current,
      priorGpaReviewKey(d.cumulativeGpaSystem, scheme, reason, semesterIdRef.current),
      { reason, scheme: scheme.id, max: scheme.max });
  }, []);

  const confirmPreviousGpa = useCallback((gpa: number, hours: number, requested = false, fields: "record" | "gpa" = "record") => {
    const d = dataRef.current, scheme = resolveScheme(d.academic);
    if (!validPriorGpa(gpa, scheme.max) || !Number.isFinite(hours) || hours < 0 || accountDataChanging()) return false;
    const reason = priorGpaReview(d.cumulativeGpa, d.cumulativeHours, scheme, d.cumulativeGpaSystem);
    const key = priorGpaReviewKey(d.cumulativeGpaSystem, scheme, reason ?? "requested", semesterIdRef.current ?? "");
    const edited = gpa !== d.cumulativeGpa || hours !== d.cumulativeHours;
    const system = captureGpaSystem(scheme, gpaReviewId());
    commit({ cumulativeGpa: gpa, ...(fields === "record" ? { cumulativeHours: hours } : {}), cumulativeGpaSystem: system });
    persistSemesterProgress({ cumulativeStartGpa: gpa, ...(fields === "record" ? { cumulativeStartHours: hours } : {}), cumulativeStartSystem: system });
    if (readyUidRef.current && !historicalSelectionRef.current && (reason || requested || gpaReviewTrackerRef.current!.hasShown(readyUidRef.current, key))) {
      gpaReviewTrackerRef.current!.completed(readyUidRef.current, key, edited, { scheme: scheme.id, max: scheme.max });
    }
    return true;
  }, [commit, persistSemesterProgress]);

  const setCumulativeGpa = useCallback((gpa: number) => {
    if (accountDataChanging()) return;
    const g = nonNegativeFinite(gpa), d = dataRef.current, scheme = resolveScheme(d.academic);
    if (validPriorGpa(g, scheme.max)) {
      // Entering a valid previous GPA is the same explicit acknowledgement as the modal.
      confirmPreviousGpa(g, d.cumulativeHours, false, "gpa");
      return;
    }
    commit({ cumulativeGpa: g });
    persistSemesterProgress({ cumulativeStartGpa: g });
  }, [commit, persistSemesterProgress, confirmPreviousGpa]);

  const confirmCumulativeForSemester = useCallback((gpa: number, hours: number) => {
    if (accountDataChanging()) return false;
    const scheme = resolveScheme(dataRef.current.academic);
    if (!validPriorGpa(gpa, scheme.max) || !Number.isFinite(hours) || hours < 0) return false;
    if (dataRef.current.cumulativeHours > 0 && gpaSystemChanged(scheme, dataRef.current.cumulativeGpaSystem)) return false;
    const confirmedGpa = gpa;
    const confirmedHours = hours;
    persistSemesterProgress({
      cumulativeEndGpa: confirmedGpa,
      cumulativeEndHours: confirmedHours,
      cumulativeEndSystem: captureGpaSystem(scheme, gpaReviewId()),
      cumulativeConfirmedAt: new Date().toISOString(),
    });
    return true;
  }, [persistSemesterProgress]);

  // WRITE helper for notifPrefs. Normalizes defensively (so a bad partial can
  // never land in the store or the cloud), updates state, and persists the WHOLE
  // notifPrefs object under profiles.preferences.notifPrefs (read-merge-write in
  // db.savePreferences leaves every other preference key untouched).
  const setNotifPrefs = useCallback(
    (next: NotifPrefs) => {
      const clean = normalizeNotifPrefs(next);
      setPref("notifPrefs", clean);
    },
    [setPref]
  );

  const setHaviName = useCallback(
    (name: string) => {
      setPref("haviName", name || "Havi");
    },
    [setPref]
  );

  const setHaviCosmetics = useCallback(
    (ids: string[]) => setPref("haviCosmetics", (ids || []).filter((id) => id && id !== "none" && canUseReferralReward(referralProfileRef.current, "outfit", id))),
    [setPref]
  );

  const setHaviCompanions = useCallback(
    (ids: CompanionKind[]) => setPref("haviCompanions", (ids || []).filter((id, i, a) => isCompanionKind(id) && a.indexOf(id) === i && canUseReferralReward(referralProfileRef.current, "companion", id))),
    [setPref]
  );

  const completeOnboarding = useCallback(() => {
    if (dataRef.current.onboardingSeen) return;
    const key = whatsNewPrefKey(WHATS_NEW_VERSION);
    // A first-time student starts with today's app, not its release history.
    commit({ onboardingSeen: true, whatsNewSeen: { ...dataRef.current.whatsNewSeen, [key]: true } });
    persistPref({ onboardingSeen: true, [key]: true });
  }, [commit, persistPref]);

  const confirmSetup = useCallback(
    (patch: Partial<SetupConfirmed>) => {
      const prev = dataRef.current.setupConfirmed;
      const next: SetupConfirmed = { ...prev, ...patch };
      commit({ setupConfirmed: next });
      if (!historicalSelectionRef.current && patch.semester && !prev.semester) void db.logEvent("setup_confirmed");
      persistSemesterProgress({ setupConfirmed: next as unknown as Record<string, unknown> });
    },
    [commit, persistSemesterProgress]
  );

  const setAttendanceEnabled = useCallback(
    (on: boolean) => {
      setPref("attendanceEnabled", on);
      void db.logEvent("attendance_tracking", { on });
    },
    [setPref]
  );

  // A rule the student takes on sets how every course counts absence (by hour
  // or by lecture). A course can still be switched on its own afterwards.
  const applyRuleMethod = useCallback((method: PersonalAttendanceRule["method"] | AttendancePolicy["method"]) => {
    const mode = method === "lectures" ? "lecture" : method === "hours" ? "hour" : null;
    if (!mode) return;
    const changed = dataRef.current.courses.filter((c) => (c.attendanceMode ?? "hour") !== mode).map((c) => c.id);
    if (!changed.length) return;
    setData((d) => ({
      ...d,
      courses: d.courses.map((c) => (changed.includes(c.id) ? { ...c, attendanceMode: mode } : c)),
    }));
    if (loggedInRef.current) {
      for (const id of changed) {
        db.updateCourse(id, { attendanceMode: mode }).catch((e) => console.error("Haven: failed to update course", e));
      }
    }
  }, []);

  const setPersonalAttendanceRule = useCallback(
    (rule: PersonalAttendanceRule | null) => {
      setData((d) => ({ ...d, personalAttendanceRule: rule }));
      persistSemesterProgress({ attendanceRule: rule as unknown as Record<string, unknown> | null });
      if (rule) {
        applyRuleMethod(rule.method);
        if (!historicalSelectionRef.current) void db.logEvent("attendance_rule_own", {
          limit: rule.maxUnexcused ?? rule.maxAbsence,
          excused_counts: rule.excusedCounts,
          method: rule.method,
        });
      }
    },
    [persistSemesterProgress, applyRuleMethod]
  );

  // "صح": the rule applies from now on, and the answer counts towards
  // approving it for the whole university.
  const ackAttendancePolicy = useCallback(
    (policy: AttendancePolicy) => {
      const ack = policyAckKey(policy);
      commit({ attendancePolicyAck: ack });
      persistSemesterProgress({ attendancePolicyAck: ack });
      applyRuleMethod(policy.method);
      if (historicalSelectionRef.current) return;
      void db.logEvent("attendance_rule_confirmed", {
        limit: policy.max_unexcused ?? policy.max_absence,
        method: policy.method,
        ...(isStudentAlternative(policy) ? { alternative: true } : {}),
      });
      void submitVote({
        subject: "attendance",
        universitySlug: policy.university_slug,
        // Picking the rule its students describe differs from the main one.
        agrees: !isStudentAlternative(policy),
        answer: {
          method: policy.method,
          max_absence: policy.max_absence,
          max_unexcused: policy.max_unexcused,
          excused_counts: policy.excused_counts,
        },
      }).catch(() => {
        /* the confirmation applies to the student either way */
      });
    },
    [commit, persistSemesterProgress, applyRuleMethod]
  );

  const setSemester = useCallback((patch: Partial<Semester>) => {
    setData((d) => ({ ...d, semester: { ...d.semester, ...patch } }));
    const previousSettings = semesterProgressRef.current.semesterSettings;
    persistSemesterProgress({ semesterSettings: {
      ...(previousSettings && typeof previousSettings === "object" && !Array.isArray(previousSettings)
        ? previousSettings as Record<string, unknown> : {}),
      ...patch,
    } });
    // Mirror row-owned fields to the selected semester. Historical edits update
    // that owned row without changing which semester is active for scheduling.
    const id = semesterIdRef.current;
    if (loggedInRef.current && id) {
      setSemesterOptions((items) => items.map((item) => item.id === id ? {
        ...item,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.weeks !== undefined ? { weeks: patch.weeks } : {}),
        ...(patch.finalsWeeks !== undefined ? { finalsWeeks: patch.finalsWeeks } : {}),
        ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
        ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
      } : item));
      const cloudPatch: Parameters<typeof db.updateSemester>[1] = {};
      if (patch.name !== undefined) cloudPatch.name = patch.name;
      if (patch.weeks !== undefined) cloudPatch.weeks = patch.weeks;
      if (patch.finalsWeeks !== undefined) cloudPatch.finalsWeeks = patch.finalsWeeks;
      if (patch.startDate !== undefined) cloudPatch.startDate = patch.startDate;
      if (patch.endDate !== undefined) cloudPatch.endDate = patch.endDate;
      if (Object.keys(cloudPatch).length) {
        db.updateSemester(id, cloudPatch).catch((e) =>
          console.error("Haven: failed to update semester", e)
        );
      }
    }
    // The remaining semester settings are per-account prefs (no cloud column of
    // their own) — persist them to profiles.preferences so they don't leak.
    const prefPatch: db.Preferences = {};
    if (patch.weeks !== undefined) prefPatch.weeks = patch.weeks;
    if (patch.finalsWeeks !== undefined) prefPatch.finalsWeeks = patch.finalsWeeks;
    if (patch.calendarType !== undefined) {
      // Persist BOTH keys: `calendarType` (legacy, read by this app) and the
      // canonical `calendar` (lowercase 'hijri' | 'gregorian') that server-side
      // Edge Functions read to format dates in the user's chosen calendar.
      prefPatch.calendarType = patch.calendarType;
      prefPatch.calendar = patch.calendarType;
    }
    if (patch.startDate !== undefined) prefPatch.startDate = patch.startDate;
    if (patch.endDate !== undefined) prefPatch.endDate = patch.endDate;
    if (patch.withdrawalLimit !== undefined) prefPatch.withdrawalLimit = patch.withdrawalLimit;
    if (patch.tardinessRuleId !== undefined) prefPatch.tardinessRuleId = patch.tardinessRuleId;
    if (patch.customTardinessThreshold !== undefined) prefPatch.customTardinessThreshold = patch.customTardinessThreshold;
    if (patch.customTardiesPerAbsence !== undefined) prefPatch.customTardiesPerAbsence = patch.customTardiesPerAbsence;
    // Holiday customisations live only in preferences (no cloud column). Use "in"
    // so clearing the last dismiss/custom entry persists the empty array (a plain
    // !== undefined check would drop an intentional reset back to no overrides).
    if ("dismissedHolidays" in patch) prefPatch.dismissedHolidays = patch.dismissedHolidays ?? [];
    if ("customHolidays" in patch) prefPatch.customHolidays = patch.customHolidays ?? [];
    if (!historicalSelectionRef.current && Object.keys(prefPatch).length) persistPref(prefPatch);
  }, [persistPref, persistSemesterProgress]);

  const saveClassOff = useCallback(
    (v: { tz: string; days: string[] }) => {
      if (historicalSelectionRef.current) return;
      persistPref({ classOff: v as unknown as Record<string, unknown> });
    },
    [persistPref]
  );

  // A new term takes the dates the student typed and never shares a day with
  // another term. "Switch now" makes it the current term; otherwise the current
  // term stays current and the new one can be opened for viewing from the list.
  const createSemester = useCallback(async (input: {
    name: string; startDate: string; endDate: string; switchNow: boolean;
  }) => {
    if (!loggedInRef.current) return;
    const name = input.name.trim();
    if (!name) throw new Error("Semester name is required.");
    if (semesterDatesProblem(input.startDate, input.endDate, semesterOptions))
      throw new Error("Semester dates are not valid.");
    if (input.switchNow && !canPinSemester({ id: "", startDate: input.startDate, endDate: input.endDate },
        semesterOptions, toISODate(new Date())))
      throw new Error("Another semester is running.");
    if (studyAwardRequest.current) await studyAwardRequest.current.promise;
    await Promise.allSettled([...pendingPreferenceSaves.current, ...pendingSemesterMutations.current]);
    const source = activeDataRef.current ?? dataRef.current;
    const sourceProgress = activeProgressRef.current ?? semesterProgressRef.current;
    const progress = nextSemesterProgress(
      sourceProgress, source.cumulativeGpa, source.cumulativeHours,
      source.academic, source.semester.calendarType
    );
    const created = await db.createSemester({
      name, progress, startDate: input.startDate, endDate: input.endDate,
      ...semesterWeeks(input.startDate, input.endDate),
    });
    const today = toISODate(new Date());
    try {
      if (input.switchNow) {
        if (!created.isActive) await db.activateSemester(created.id);
        // A term that has not begun is current by choice; one covering today follows its dates.
        if (input.startDate > today) await db.savePreferences({ currentSemesterManualId: created.id });
      } else if (activeSemesterId) {
        // Some deployed versions of the create function activate every new row:
        // the current term stays current.
        if (created.isActive && created.id !== activeSemesterId) {
          await db.activateSemester(activeSemesterId);
          if (input.startDate <= today) await db.savePreferences({ currentSemesterManualId: activeSemesterId });
        }
        // The next term exists now, so the end-of-term prompt has nothing left to ask.
        await db.saveSemesterProgress(activeSemesterId, { endPromptDismissed: true });
      }
    } catch (error) {
      // The row is saved already, so never invite a second create request: the
      // next load picks the current term by its dates, and "make current" fixes it.
      console.error("Haven: failed to set the current semester after creating one", error);
    }
    if (readyUidRef.current) sessionStorage.removeItem(historicalViewKey(readyUidRef.current));
    window.location.assign(input.switchNow ? "/dashboard" : "/profile/#semesters");
  }, [activeSemesterId, semesterOptions]);

  const setCurrentSemester = useCallback(async (id: string) => {
    const term = semesterOptions.find((item) => item.id === id);
    if (!readyUidRef.current || !term) throw new Error("Semester is not available.");
    // Never leave the running term without its reminders (see canPinSemester).
    if (!canPinSemester(term, semesterOptions, toISODate(new Date())))
      throw new Error("Another semester is running.");
    if (studyAwardRequest.current) await studyAwardRequest.current.promise;
    await Promise.allSettled([...pendingPreferenceSaves.current, ...pendingSemesterMutations.current]);
    await db.activateSemester(id);
    try {
      await db.savePreferences({ currentSemesterManualId: id });
    } catch (error) {
      if (activeSemesterId && activeSemesterId !== id) {
        await db.activateSemester(activeSemesterId).catch(() => {});
      }
      throw error;
    }
    sessionStorage.removeItem(historicalViewKey(readyUidRef.current));
    window.location.assign("/dashboard");
  }, [activeSemesterId, semesterOptions]);

  const useAutomaticCurrentSemester = useCallback(async () => {
    if (!readyUidRef.current) throw new Error("Account is not ready.");
    const dated = currentSemesterForDate(semesterOptions, toISODate(new Date()));
    if (!dated) throw new Error("No semester is available.");
    if (studyAwardRequest.current) await studyAwardRequest.current.promise;
    await Promise.allSettled([...pendingPreferenceSaves.current, ...pendingSemesterMutations.current]);
    await db.savePreferences({ currentSemesterManualId: null });
    try {
      if (dated.id !== activeSemesterId) await db.activateSemester(dated.id);
    } catch (error) {
      await db.savePreferences({ currentSemesterManualId }).catch(() => {});
      throw error;
    }
    sessionStorage.removeItem(historicalViewKey(readyUidRef.current));
    window.location.assign("/dashboard");
  }, [activeSemesterId, currentSemesterManualId, semesterOptions]);

  const openSemester = useCallback(async (id: string) => {
    const uid = readyUidRef.current;
    if (!uid || !loggedInRef.current) throw new Error("Account is not ready.");
    if (id === activeSemesterId) {
      if (historicalSelectionRef.current) window.location.assign("/dashboard");
      return;
    }
    await Promise.allSettled([...pendingPreferenceSaves.current, ...pendingSemesterMutations.current]);
    const archive = await db.getSemesterArchive(id);
    if (readyUidRef.current !== uid || currentUidRef.current !== uid) return;
    if (!activeDataRef.current) {
      activeDataRef.current = dataRef.current;
      activeProgressRef.current = semesterProgressRef.current;
    }
    const next = dataForSemesterArchive(activeDataRef.current, archive);
    historicalSelectionRef.current = id;
    semesterIdRef.current = id;
    semesterProgressRef.current = { ...archive.semester.progress };
    dataRef.current = next;
    curveSaves.reset(next.curves);
    setData(next);
    setHistoricalSemesterId(id);
    setHistoricalEditing(false);
    try { sessionStorage.setItem(historicalViewKey(uid), id); } catch { /* session-only persistence is optional */ }
  }, [activeSemesterId, curveSaves]);

  const returnToActiveSemester = useCallback(() => {
    if (!historicalSelectionRef.current) return;
    void (async () => {
      await Promise.allSettled([...pendingPreferenceSaves.current, ...pendingSemesterMutations.current]);
      if (readyUidRef.current) sessionStorage.removeItem(historicalViewKey(readyUidRef.current));
      window.location.assign("/dashboard");
    })();
  }, []);

  useEffect(() => {
    if (!hydrated || !accountId || !activeSemesterId || historicalSelectionRef.current) return;
    const saved = sessionStorage.getItem(historicalViewKey(accountId));
    if (!saved) return;
    if (saved === activeSemesterId) {
      sessionStorage.removeItem(historicalViewKey(accountId));
      return;
    }
    void openSemester(saved).catch(() => sessionStorage.removeItem(historicalViewKey(accountId)));
  }, [hydrated, accountId, activeSemesterId, openSemester]);

  const dismissSemesterEndPrompt = useCallback(async () => {
    const id = semesterIdRef.current;
    if (!loggedInRef.current || !id) return;
    await db.saveSemesterProgress(id, { endPromptDismissed: true });
    semesterProgressRef.current = { ...semesterProgressRef.current, endPromptDismissed: true };
    setSemesterEndPromptDismissed(true);
  }, []);

  const setAcademic = useCallback(
    (patch: Partial<AcademicInfo>, previousScheme?: GradeScheme) => {
      if (accountDataChanging()) return;
      // Worked out from dataRef, not inside the setData updater: when React ran
      // that updater later, the profile saved was the empty one, wiping the
      // student's university from their account.
      const cur = dataRef.current;
      const next = { ...cur.academic, ...patch };
      const legacy = legacyReferenceBeforeChange(cur.cumulativeHours, cur.cumulativeGpaSystem, previousScheme ?? resolveScheme(cur.academic), resolveScheme(next));
      // A different university: its official breaks no longer apply.
      const released =
        patch.universitySlug !== undefined && patch.universitySlug !== cur.academic.universitySlug
          ? releaseUniversityHolidays(cur.semester)
          : null;
      commit({ academic: next, ...(legacy ? { cumulativeGpaSystem: legacy } : {}) });
      if (!historicalSelectionRef.current) persistPref({ academic: next as unknown as Record<string, unknown> });
      persistSemesterProgress({ academic: next as unknown as Record<string, unknown>, ...(legacy ? { cumulativeStartSystem: legacy } : {}) });
      if (released) setSemester(released);
      if (historicalSelectionRef.current) return;
      // What the student chose, for the admin's view of their answers. A typed
      // university name is recorded once they stop typing.
      if (next.universitySlug !== cur.academic.universitySlug || next.universityName !== cur.academic.universityName) {
        if (universityLogTimer.current) clearTimeout(universityLogTimer.current);
        universityLogTimer.current = setTimeout(() => {
          const a = dataRef.current.academic;
          void db.logEvent("university_set", { slug: a.universitySlug, name: a.universityName });
        }, 4000);
      }
      if (next.gpaSchemeId !== cur.academic.gpaSchemeId) void db.logEvent("gpa_system_set", { scheme: next.gpaSchemeId ?? "auto" });
      if (patch.holidayCheck) void db.logEvent("holidays_confirmed", { calendar: patch.holidayCheck.calendar });
      // No حرمان limit is applied from the university list: the limit now comes
      // only from the university's VERIFIED rule (attendance_policies) or the
      // student's own answer — never an assumed 25%.
    },
    [commit, persistPref, persistSemesterProgress, setSemester]
  );

  const reportGradeTable = useCallback((event: GradeTableEvent, meta: Record<string, unknown>) => {
    if (historicalSelectionRef.current) return;
    void db.logEvent(event, meta);
  }, []);

  const setTermCheck = useCallback(
    (check: Omit<TermCheck, "term"> | null) => {
      const next: TermCheck | null = check ? { ...check, term: semesterIdRef.current ?? "" } : null;
      commit({ termCheck: next });
      persistSemesterProgress({ termCheck: next as unknown as Record<string, unknown> });
    },
    [commit, persistSemesterProgress]
  );

  const setPastTerms = useCallback(
    (terms: PastTerm[]) => {
      commit({ pastTerms: terms });
      persistSemesterProgress({ pastTerms: terms as unknown as Record<string, unknown> });
    },
    [commit, persistSemesterProgress]
  );

  const setCourseRepeat = useCallback(
    (courseId: string, earlier: RepeatInfo | null) => {
      const d = dataRef.current;
      const next: Record<string, RepeatInfo> = {};
      // Keep only courses that still exist, so deleted ones don't linger.
      for (const c of d.courses) if (d.repeats[c.id] && c.id !== courseId) next[c.id] = d.repeats[c.id];
      if (earlier) next[courseId] = earlier;
      if (!!earlier !== !!d.repeats[courseId]) {
        if (!historicalSelectionRef.current) void db.logEvent("course_repeat", { on: !!earlier, course: d.courses.find((c) => c.id === courseId)?.name });
      }
      commit({ repeats: next });
      persistSemesterProgress({ repeats: { term: semesterIdRef.current ?? "", courses: next } as unknown as Record<string, unknown> });
    },
    [commit, persistSemesterProgress]
  );

  const setCourseCurve = useCallback(
    async (courseId: string, curve: CourseCurve | null): Promise<MutationResult> => {
      // Refused before anything changes on screen, so a change that can't be
      // saved never looks applied.
      if (!loggedInRef.current) return NOT_SIGNED_IN;
      if (readyUidRef.current === null || readyUidRef.current !== currentUidRef.current) {
        return { ok: false, error: "the account hasn't loaded yet" };
      }
      const d = dataRef.current;
      // Shown at once, saved after any earlier save (not through persistPref, so
      // the caller can tell the student when it didn't reach the account).
      return curveSaves.write(nextCurves(d.curves, d.courses.map((c) => c.id), courseId, curve));
    },
    [curveSaves]
  );

  // Mark (or unmark) a course's limit as the student's own choice, dropping
  // ids of deleted courses on the way.
  const markOwnLimit = useCallback(
    (courseId: string, own: boolean) => {
      const d = dataRef.current;
      const live = new Set(d.courses.map((c) => c.id));
      live.add(courseId);
      const next = d.ownLimits.filter((id) => id !== courseId && live.has(id));
      if (own) next.push(courseId);
      if (next.length === d.ownLimits.length && next.every((id, i) => id === d.ownLimits[i])) return;
      commit({ ownLimits: next });
      persistSemesterProgress({ ownLimits: next });
    },
    [commit, persistSemesterProgress]
  );

  // Leave a course out of the GPA (or count it again), dropping ids of
  // deleted courses on the way.
  const setCourseGpaExcluded = useCallback(
    (courseId: string, excluded: boolean) => {
      const d = dataRef.current;
      const live = new Set(d.courses.map((c) => c.id));
      live.add(courseId);
      const next = d.gpaExcluded.filter((id) => id !== courseId && live.has(id));
      if (excluded) next.push(courseId);
      if (next.length === d.gpaExcluded.length && next.every((id, i) => id === d.gpaExcluded[i])) return;
      commit({ gpaExcluded: next });
      persistSemesterProgress({ gpaExcluded: next });
    },
    [commit, persistSemesterProgress]
  );

  const reportTermCheck = useCallback((event: TermCheckEvent, meta?: Record<string, unknown>) => {
    if (historicalSelectionRef.current) return;
    void db.logEvent(event, meta);
  }, []);

  const addCourse = useCallback(
    async (course: {
      name: string;
      creditHours: number;
      attendanceLimit?: number;
      repeat?: RepeatInfo | null;
      gpaExcluded?: boolean;
    }): Promise<MutationResult> => {
      if (!loggedInRef.current) return NOT_SIGNED_IN;
      try {
        const targetSemesterId = historicalSelectionRef.current;
        // Historical editing targets the selected, owner-checked semester.
        // Normal creation still resolves the current active semester in db.ts.
        const row = await db.addCourse({
          name: course.name,
          creditHours: course.creditHours,
          position: dataRef.current.courses.length,
          attendanceLimit: course.attendanceLimit,
          attendanceMode: ruleModeRef.current ?? undefined,
        }, targetSemesterId ?? undefined);
        setData((d) => ({
          ...d,
          courses: [
            ...d.courses,
            {
              id: row.id,
              name: row.name,
              creditHours: row.creditHours,
              attendanceLimit: row.attendanceLimit,
              attendanceMode: row.attendanceMode,
              sessions: [],
              missedLectures: 0,
              missedSessions: [],
              components: [],
            },
          ],
        }));
        if (course.repeat) setCourseRepeat(row.id, course.repeat);
        if ((course.attendanceLimit ?? 0) > 0) markOwnLimit(row.id, true);
        if (course.gpaExcluded) setCourseGpaExcluded(row.id, true);
        return { ok: true };
      } catch (e) {
        console.error("Haven: failed to add course", e);
        return { ok: false, error: asError(e) };
      }
    },
    [setCourseRepeat, markOwnLimit, setCourseGpaExcluded]
  );

  const updateCourse = useCallback(
    (id: string, patch: Partial<Omit<Course, "id" | "components">>) => {
      setData((d) => ({
        ...d,
        courses: d.courses.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      }));
      // A limit set here is the student's own; 0 clears it back to the term's rule.
      if (patch.attendanceLimit !== undefined) markOwnLimit(id, patch.attendanceLimit > 0);
      // Name / credits / the per-course withdrawal limit live in the cloud.
      if (
        loggedInRef.current &&
        (patch.name !== undefined ||
          patch.creditHours !== undefined ||
          patch.attendanceLimit !== undefined ||
          patch.attendanceMode !== undefined ||
          "perLecturePct" in patch ||
          patch.instructorName !== undefined ||
          patch.color !== undefined)
      ) {
        db.updateCourse(id, {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.creditHours !== undefined ? { creditHours: patch.creditHours } : {}),
          ...(patch.attendanceLimit !== undefined ? { attendanceLimit: patch.attendanceLimit } : {}),
          ...(patch.attendanceMode !== undefined ? { attendanceMode: patch.attendanceMode } : {}),
          ...("perLecturePct" in patch ? { perLecturePct: patch.perLecturePct ?? null } : {}),
          ...(patch.instructorName !== undefined ? { instructorName: patch.instructorName ?? null } : {}),
          ...(patch.color !== undefined ? { color: patch.color ?? null } : {}),
        }).catch((e) => console.error("Haven: failed to update course", e));
      }
    },
    [markOwnLimit]
  );

  const deleteCourse = useCallback((id: string) => {
    setData((d) => ({ ...d, courses: d.courses.filter((c) => c.id !== id) }));
    if (loggedInRef.current) {
      db.deleteCourse(id).catch((e) => console.error("Haven: failed to delete course", e));
    }
  }, []);

  const softDeleteCourse = useCallback((id: string): Course | undefined => {
    const deleted = dataRef.current.courses.find((c) => c.id === id);
    if (!deleted) return undefined;
    setData((d) => ({ ...d, courses: d.courses.filter((c) => c.id !== id) }));
    return deleted;
  }, []);

  const restoreCourse = useCallback((course: Course) => {
    setData((d) => ({ ...d, courses: [...d.courses, course] }));
  }, []);

  const addComponent = useCallback(
    async (courseId: string, component: Omit<GradeComponent, "id">): Promise<MutationResult> => {
      if (!loggedInRef.current) return NOT_SIGNED_IN;
      try {
        const row = await db.addGradeComponent(courseId, component);
        setData((d) => ({
          ...d,
          courses: d.courses.map((c) =>
            c.id === courseId ? { ...c, components: [...c.components, row] } : c
          ),
        }));
        return { ok: true };
      } catch (e) {
        console.error("Haven: failed to add grade component", e);
        return { ok: false, error: asError(e) };
      }
    },
    []
  );

  const updateComponent = useCallback(
    (
      courseId: string,
      componentId: string,
      patch: Partial<Omit<GradeComponent, "id">>
    ) => {
      setData((d) => ({
        ...d,
        courses: d.courses.map((c) =>
          c.id === courseId
            ? {
                ...c,
                components: c.components.map((comp) =>
                  comp.id === componentId ? { ...comp, ...patch } : comp
                ),
              }
            : c
        ),
      }));
      if (patch.score != null) {
        const course = dataRef.current.courses.find((c) => c.id === courseId);
        const prev = course?.components.find((c) => c.id === componentId);
        if (prev && prev.score == null) {
          awardGamificationXP(XP_REWARDS.LOG_MARKS, "log_marks");
          refreshGamChallenges();
        }
      }
      if (loggedInRef.current) {
        db.updateGradeComponent(componentId, patch).catch((e) =>
          console.error("Haven: failed to update grade component", e)
        );
      }
    },
    [awardGamificationXP]
  );

  const deleteComponent = useCallback((courseId: string, componentId: string) => {
    setData((d) => ({
      ...d,
      courses: d.courses.map((c) =>
        c.id === courseId
          ? { ...c, components: c.components.filter((comp) => comp.id !== componentId) }
          : c
      ),
    }));
    if (loggedInRef.current) {
      db.deleteGradeComponent(componentId).catch((e) =>
        console.error("Haven: failed to delete grade component", e)
      );
    }
  }, []);

  // Local-only removal for the undo flow (cloud delete is deferred to commit).
  const softDeleteComponent = useCallback(
    (courseId: string, componentId: string): GradeComponent | undefined => {
      const comp = dataRef.current.courses
        .find((c) => c.id === courseId)
        ?.components.find((k) => k.id === componentId);
      if (!comp) return undefined;
      setData((d) => ({
        ...d,
        courses: d.courses.map((c) =>
          c.id === courseId
            ? { ...c, components: c.components.filter((k) => k.id !== componentId) }
            : c
        ),
      }));
      return comp;
    },
    []
  );

  const restoreComponent = useCallback((courseId: string, component: GradeComponent) => {
    setData((d) => ({
      ...d,
      courses: d.courses.map((c) =>
        c.id === courseId ? { ...c, components: [...c.components, component] } : c
      ),
    }));
  }, []);

  // --- Attendance + timetable (cloud-backed) --------------------------------
  // A weekly session is an attendance_sessions row (day + duration, its own id).
  // Its optional timetable details (time / building / room / notes) live in a
  // SEPARATE timetable_entries row with its OWN id, tracked here as
  // session.timetableId and linked back by sessionId — the two rows never share
  // an id, so editing/deleting one never touches the other.

  // Persist a session's timetable-detail row: create / update / delete its own
  // row as needed, and keep session.timetableId in sync in state.
  const persistTimetable = useCallback((courseId: string, sessionId: string, s: CourseSession) => {
    const fields = {
      sessionId,
      courseId,
      day: s.day,
      time: s.time,
      endTime: s.endTime,
      building: s.building,
      room: s.room,
      notes: s.notes,
    };
    const patchTimetableId = (ttId: string | undefined) =>
      setData((d) => ({
        ...d,
        courses: d.courses.map((c) =>
          c.id === courseId
            ? {
                ...c,
                sessions: c.sessions.map((x) =>
                  x.id === sessionId ? { ...x, timetableId: ttId } : x
                ),
              }
            : c
        ),
      }));
    if (sessionHasDetails(s)) {
      if (s.timetableId) {
        db.updateTimetableEntry(s.timetableId, fields).catch((e) =>
          console.error("Haven: failed to update timetable details", e)
        );
      } else {
        db.addTimetableEntry(fields, historicalSelectionRef.current ?? undefined)
          .then((ttId) => patchTimetableId(ttId))
          .catch((e) => console.error("Haven: failed to save timetable details", e));
      }
    } else if (s.timetableId) {
      // Details cleared — remove the detail row (its own id only).
      const ttId = s.timetableId;
      db.deleteTimetableEntry(ttId).catch((e) =>
        console.error("Haven: failed to delete timetable details", e)
      );
      patchTimetableId(undefined);
    }
  }, []);

  const addSession = useCallback(
    async (courseId: string, session: Omit<CourseSession, "id">): Promise<MutationResult> => {
      if (!loggedInRef.current) return NOT_SIGNED_IN;
      try {
        const targetSemesterId = historicalSelectionRef.current;
        const row = await db.addAttendanceSession(courseId, {
          day: session.day,
          minutes: session.minutes,
        });
        let timetableId: string | undefined;
        if (sessionHasDetails(session)) {
          timetableId = await db.addTimetableEntry({
            sessionId: row.id,
            courseId,
            day: row.day,
            time: session.time,
            endTime: session.endTime,
            building: session.building,
            room: session.room,
            notes: session.notes,
          }, targetSemesterId ?? undefined);
        }
        const newSession: CourseSession = {
          id: row.id,
          day: row.day,
          minutes: row.minutes,
          ...(session.time ? { time: session.time } : {}),
          ...(session.endTime ? { endTime: session.endTime } : {}),
          ...(session.building ? { building: session.building } : {}),
          ...(session.room ? { room: session.room } : {}),
          notes: session.notes ?? [],
          ...(timetableId ? { timetableId } : {}),
        };
        setData((d) => ({
          ...d,
          courses: d.courses.map((c) =>
            c.id === courseId ? { ...c, sessions: [...c.sessions, newSession] } : c
          ),
        }));
        return { ok: true };
      } catch (e) {
        console.error("Haven: failed to add session", e);
        return { ok: false, error: asError(e) };
      }
    },
    []
  );

  const updateSession = useCallback(
    (courseId: string, sessionId: string, patch: Partial<Omit<CourseSession, "id">>) => {
      // Read the current session from the ref (deterministic — never rely on a
      // value captured inside a setData updater, which may not run synchronously)
      // and compute the merged result used for BOTH the UI and the DB writes.
      const cur = dataRef.current.courses
        .find((c) => c.id === courseId)
        ?.sessions.find((s) => s.id === sessionId);
      const updated: CourseSession | undefined = cur ? { ...cur, ...patch } : undefined;

      setData((d) => ({
        ...d,
        courses: d.courses.map((c) =>
          c.id === courseId
            ? {
                ...c,
                sessions: c.sessions.map((s) => (s.id === sessionId ? { ...s, ...patch } : s)),
              }
            : c
        ),
      }));

      if (!loggedInRef.current || !updated) return;
      if (patch.day !== undefined || patch.minutes !== undefined) {
        db.updateAttendanceSession(sessionId, {
          day: updated.day,
          minutes: updated.minutes,
        }).catch((e) => console.error("Haven: failed to update session", e));
      }
      const touchedDetails =
        patch.time !== undefined ||
        patch.endTime !== undefined ||
        patch.building !== undefined ||
        patch.room !== undefined ||
        patch.notes !== undefined;
      // Sync the detail row when details change, or when the day changes on a
      // session that already has details (so its timetable day stays aligned).
      if (touchedDetails || (patch.day !== undefined && sessionHasDetails(updated))) {
        persistTimetable(courseId, sessionId, updated);
      }
    },
    [persistTimetable]
  );

  const deleteSession = useCallback((courseId: string, sessionId: string) => {
    const cur = dataRef.current.courses
      .find((c) => c.id === courseId)
      ?.sessions.find((s) => s.id === sessionId);
    const timetableId = cur?.timetableId;
    setData((d) => ({
      ...d,
      courses: d.courses.map((c) =>
        c.id === courseId
          ? { ...c, sessions: c.sessions.filter((s) => s.id !== sessionId) }
          : c
      ),
    }));
    if (loggedInRef.current) {
      db.deleteAttendanceSession(sessionId).catch((e) =>
        console.error("Haven: failed to delete session", e)
      );
      // Only this session's OWN detail row (its own id) — never another's.
      if (timetableId) {
        db.deleteTimetableEntry(timetableId).catch((e) =>
          console.error("Haven: failed to delete timetable details", e)
        );
      }
    }
  }, []);

  // Local-only removal for the undo flow. The full snapshot (including its
  // timetableId) is returned so restore re-adds it intact; the cloud delete +
  // its timetable-detail cascade only run on commit (deleteSession).
  const softDeleteSession = useCallback(
    (courseId: string, sessionId: string): CourseSession | undefined => {
      const sess = dataRef.current.courses
        .find((c) => c.id === courseId)
        ?.sessions.find((s) => s.id === sessionId);
      if (!sess) return undefined;
      setData((d) => ({
        ...d,
        courses: d.courses.map((c) =>
          c.id === courseId
            ? { ...c, sessions: c.sessions.filter((s) => s.id !== sessionId) }
            : c
        ),
      }));
      return sess;
    },
    []
  );

  const restoreSession = useCallback((courseId: string, session: CourseSession) => {
    setData((d) => ({
      ...d,
      courses: d.courses.map((c) =>
        c.id === courseId ? { ...c, sessions: [...c.sessions, session] } : c
      ),
    }));
  }, []);

  const addMissedSession = useCallback(async (
    courseId: string,
    sessionId: string,
    extra?: { date?: string; excused?: boolean; tardiness?: number }
  ): Promise<MutationResult> => {
    if (!loggedInRef.current) return NOT_SIGNED_IN;
    const course = dataRef.current.courses.find((c) => c.id === courseId);
    const sess = course?.sessions.find((s) => s.id === sessionId);
    if (!sess) return { ok: false, error: "session not found" };
    try {
      const row = await db.addAbsence(courseId, {
        day: sess.day,
        minutes: sess.minutes,
        date: extra?.date,
        excused: extra?.excused,
        tardiness: extra?.tardiness,
      });
      setData((d) => ({
        ...d,
        courses: d.courses.map((c) =>
          c.id === courseId
            ? {
                ...c,
                missedSessions: [
                  ...c.missedSessions,
                  {
                    id: row.id,
                    sessionId,
                    day: row.day,
                    minutes: row.minutes,
                    date: row.date,
                    excused: row.excused,
                    tardiness: row.tardiness,
                  },
                ],
              }
            : c
        ),
      }));
      awardGamificationXP(XP_REWARDS.LOG_ATTENDANCE, "log_attendance");
      refreshGamChallenges();
      return { ok: true };
    } catch (e) {
      console.error("Haven: failed to log absence", e);
      return { ok: false, error: asError(e) };
    }
  }, [awardGamificationXP]);

  const updateMissedSession = useCallback(
    async (courseId: string, missedId: string, patch: { excused?: boolean; tardiness?: number | null; date?: string }): Promise<MutationResult> => {
      type Missed = Course["missedSessions"][number];
      const apply = (m: Missed, p: typeof patch): Missed => ({
        ...m,
        ...(p.excused !== undefined ? { excused: p.excused } : {}),
        // Only a tardiness patch touches tardiness (a date or excuse change
        // used to clear it).
        ...(p.tardiness !== undefined ? { tardiness: p.tardiness ?? undefined } : {}),
        // The weekday follows the date, as it does when loaded.
        ...(p.date ? { date: p.date, day: db.weekdayFromIso(p.date) } : {}),
      });
      const mapOne = (fn: (m: Missed) => Missed) =>
        setData((d) => ({
          ...d,
          courses: d.courses.map((c) =>
            c.id === courseId ? { ...c, missedSessions: c.missedSessions.map((m) => (m.id === missedId ? fn(m) : m)) } : c
          ),
        }));
      const before = dataRef.current.courses.find((c) => c.id === courseId)?.missedSessions.find((m) => m.id === missedId);
      mapOne((m) => apply(m, patch));
      if (!loggedInRef.current) return { ok: true };
      try {
        await db.updateAbsence(missedId, patch);
        return { ok: true };
      } catch (e) {
        console.error("Haven: failed to update absence", e);
        // Put back only the fields this patch changed, and only if nothing
        // newer has changed them since (another edit, another account).
        if (before) {
          const optimistic = apply(before, patch);
          mapOne((m) => ({
            ...m,
            ...(patch.excused !== undefined && m.excused === optimistic.excused ? { excused: before.excused } : {}),
            ...(patch.tardiness !== undefined && m.tardiness === optimistic.tardiness ? { tardiness: before.tardiness } : {}),
            ...(patch.date && m.date === optimistic.date ? { date: before.date, day: before.day } : {}),
          }));
        }
        return { ok: false, error: asError(e) };
      }
    },
    []
  );

  const removeMissedSession = useCallback((courseId: string, missedId: string) => {
    setData((d) => ({
      ...d,
      courses: d.courses.map((c) =>
        c.id === courseId
          ? { ...c, missedSessions: c.missedSessions.filter((m) => m.id !== missedId) }
          : c
      ),
    }));
    if (loggedInRef.current) {
      db.deleteAbsence(missedId).catch((e) =>
        console.error("Haven: failed to remove absence", e)
      );
    }
  }, []);

  const resetData = useCallback(async () => {
    const uid = readyUidRef.current;
    if (!uid || !loggedInRef.current) throw new Error("Account is not ready.");
    await changeAccountData(uid);
    window.location.assign("/settings/#data-recovery");
    window.location.reload();
  }, []);

  // Official end-of-term results replace the estimates everywhere courses are read.
  const coursesView = useMemo(() => {
    // Course cutoffs entered at another university are kept but not applied.
    const out = withCurves(
      withRepeats(withOfficial(data.courses, data.termCheck), data.repeats),
      data.curves,
      curveUniversity(data.academic)
    );
    const own = new Set(data.ownLimits);
    const excluded = new Set(data.gpaExcluded);
    if (!own.size && !excluded.size) return out;
    return out.map((c) => (own.has(c.id) || excluded.has(c.id)
      ? { ...c, ...(own.has(c.id) ? { ownLimit: true } : {}), ...(excluded.has(c.id) ? { gpaExcluded: true } : {}) }
      : c));
  }, [data.courses, data.termCheck, data.repeats, data.curves, data.academic, data.ownLimits, data.gpaExcluded]);

  // The university's absence rule (approved, or a suggestion waiting for
  // approval), fetched whenever the university changes. Until the student
  // confirms it — or without one — absence is logged but no percentage is shown.
  const [policyOptions, setPolicyOptions] = useState<AttendancePolicy[]>([]);
  const uniSlug = data.academic.universitySlug && data.academic.universitySlug !== "other" ? data.academic.universitySlug : null;
  useEffect(() => {
    if (!hydrated || !uniSlug) {
      setPolicyOptions([]);
      return;
    }
    let alive = true;
    void fetchUniversityPolicies(uniSlug).then((list) => {
      if (alive) setPolicyOptions(list);
    });
    return () => {
      alive = false;
    };
  }, [hydrated, uniSlug]);
  const universityPolicy = useMemo(
    () => policyInForce(policyOptions, data.attendancePolicyAck),
    [policyOptions, data.attendancePolicyAck]
  );

  // A calendar the admin published for the student's university (outside
  // Saudi Arabia, not in the code): once fetched it's registered with the
  // others, and this re-renders every screen so the holidays follow it.
  useEffect(() => {
    if (!hydrated || !typedUni) return;
    let alive = true;
    void loadPublishedCalendar(typedUni).then((key) => {
      if (alive) setCalendarLookup({ university: typedUni, key });
    });
    return () => {
      alive = false;
    };
  }, [hydrated, typedUni]);

  // The term as every screen reads it: with the absence rule attached, so each
  // attendanceInfo() call uses the same verified / personal / unknown rule.
  const semesterView = useMemo(
    () => ({
      ...data.semester,
      attendanceRule: termAttendanceRule(data.personalAttendanceRule, policyOptions, data.attendancePolicyAck),
    }),
    [data.semester, data.personalAttendanceRule, policyOptions, data.attendancePolicyAck]
  );
  ruleModeRef.current = ruleMode(semesterView);
  viewRef.current = { courses: coursesView, semester: semesterView };

  const value: StoreValue = {
    ...data,
    gamification: visibleGamification,
    pomodoroStats: visiblePomodoroStats,
    ...visibleRewards,
    referralProgram,
    displayXp,
    semester: semesterView,
    universityPolicy,
    policyOptions,
    publishedCalendar,
    holidayDays,
    holidayCalendarReady,
    setAttendanceEnabled,
    setPersonalAttendanceRule,
    ackAttendancePolicy,
    courses: coursesView,
    setTermCheck,
    reportTermCheck,
    setPastTerms,
    setCourseRepeat,
    setCourseGpaExcluded,
    setCourseCurve,
    hydrated,
    loadFailed,
    authStatus,
    accountId,
    semesterOptions,
    activeSemesterId,
    currentSemesterManualId,
    historicalSemesterId,
    historicalReadOnly: !!historicalSemesterId && !historicalEditing,
    openSemester,
    returnToActiveSemester,
    setHistoricalEditing,
    createSemester,
    setCurrentSemester,
    useAutomaticCurrentSemester,
    semesterEndPromptDismissed,
    dismissSemesterEndPrompt,
    markWhatsNewSeen,
    setProfileName,
    setEmail,
    setAcademic,
    reportGradeTable,
    setProfilePhoto,
    setGpaGoal,
    addPlannerNote: (note) => trackSemesterMutation(addPlannerNote(note)),
    updatePlannerNote,
    deletePlannerNote,
    softDeletePlannerNote,
    restorePlannerNote,
    setPlannerAutoEdit,
    setPlannerWeekDone,
    setPlannerWeekIcon,
    setPlannerWeekStrike,
    setLanguage,
    setTheme,
    setRewardMotion,
    setTaskOrder,
    setGpaMode,
    setCumulativeGpa,
    setCumulativeHours,
    confirmPreviousGpa,
    recordPriorGpaReviewShown,
    confirmCumulativeForSemester,
    setNotifPrefs,
    setHaviName,
    setHaviCosmetics,
    setHaviCompanions,
    completeOnboarding,
    confirmSetup,
    recordAppOpen,
    doCheckIn,
    awardGamificationXP,
    refreshGamChallenges,
    setPomodoroSettings,
    recordPomodoroComplete,
    syncStudyAwards,
    recordPomodoroAbandon,
    setTaskFocus,
    setSemester,
    saveClassOff,
    addCourse: (course) => trackSemesterMutation(addCourse(course)),
    updateCourse,
    deleteCourse,
    softDeleteCourse,
    restoreCourse,
    addComponent: (courseId, component) => trackSemesterMutation(addComponent(courseId, component)),
    updateComponent,
    deleteComponent,
    softDeleteComponent,
    restoreComponent,
    addSession: (courseId, session) => trackSemesterMutation(addSession(courseId, session)),
    updateSession,
    deleteSession,
    softDeleteSession,
    restoreSession,
    addMissedSession: (courseId, sessionId, extra) => trackSemesterMutation(addMissedSession(courseId, sessionId, extra)),
    updateMissedSession: (courseId, missedId, patch) => trackSemesterMutation(updateMissedSession(courseId, missedId, patch)),
    removeMissedSession,
    resetData,
  };

  // Keep every historical write behind a single guard, including callbacks
  // retained by a modal while the user switches between view and edit modes.
  const displayedValue = historicalSemesterId
    ? Object.assign({}, value, Object.fromEntries(historicalMutationKeys.map((key) => {
        const original = value[key] as (...args: unknown[]) => unknown;
        const selectedId = historicalSemesterId;
        return [key, (...args: unknown[]) =>
          historicalSelectionRef.current === selectedId && historicalEditingRef.current
            ? original(...args)
            : blockedHistoricalMutation(key)];
      }))) as StoreValue
    : value;

  return (
    <StoreContext.Provider value={displayedValue}>{children}</StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}

/** The active grade scheme, resolved once from the student's academic info and
 *  memoized. Consumers should read this instead of calling `resolveScheme`
 *  themselves so the (occasionally fuzzy) resolution runs once per change, not
 *  on every render. */
export function useScheme() {
  const { academic } = useStore();
  return useMemo(() => resolveScheme(academic), [academic]);
}
