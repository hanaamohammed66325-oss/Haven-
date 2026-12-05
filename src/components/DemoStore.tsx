"use client";
import { gpaReviewId, captureGpaSystem, legacyReferenceBeforeChange } from "@/lib/gpaSystem";
import { resolveScheme } from "@/lib/gradeSchemes";
import { validPriorGpa } from "@/lib/gpaInputs";

import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { StoreContext, type StoreValue } from "@/store";
import type {
  AppData,
  Course,
  CourseSession,
  GradeComponent,
  MissedEntry,
  PlannerData,
  PlannerNote,
  Semester,
} from "@/types";
import { isCompanionKind } from "@/types";
import { DEFAULT_NOTIF_PREFS } from "@/lib/notifPrefs";
import { DEFAULT_REWARD_MOTIONS, isAllowedRewardMotion, normalizeRewardMotions } from "@/lib/rewardMotions";
import { addMinutesToTime } from "@/lib/format";
import { withOfficial } from "@/lib/termCheck";
import { withRepeats } from "@/lib/repeats";
import { curveUniversity, nextCurves, withCurves } from "@/lib/curves";
import { EMPTY_REFERRAL_PROGRAM, type ReferralProgram } from "@/lib/referrals";
import { canUseReferralReward, filterReferralPreferences } from "@/lib/referralRewards";
import { totalGamificationXp } from "@/lib/gamification";
import { NoCollapse } from "./Collapsible";
import { toISODate } from "@/lib/dates";
import { classOffDays } from "@/lib/holidays";
import { holidayCalendar } from "@/lib/universityCountry";

// A fully self-contained, interactive copy of the store used ONLY by the demo
// modal. It renders the REAL app pages, but every mutation stays in local React
// state — nothing is ever written to the user's cloud data. Seeded with a rich,
// realistic mid-semester snapshot so a new visitor sees what a fully-used Haven
// looks like: several courses with grade items, upcoming exams/tasks, weekly
// timetable classes, logged absences, and planner notes.

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** ISO date `days` from today (negative = past), so upcoming items really are
 *  upcoming against the visitor's real clock. */
function dayOffset(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

const session = (day: number, minutes: number, time: string, building: string, room: string): CourseSession => ({
  id: uid(),
  day,
  minutes,
  time,
  endTime: addMinutesToTime(time, minutes),
  building,
  room,
  notes: [],
});

const absence = (day: number, minutes: number): MissedEntry => ({ id: uid(), day, minutes });

function demoCourses(): Course[] {
  return [
    {
      id: uid(),
      name: "Calculus I",
      creditHours: 4,
      sessions: [session(0, 120, "08:00", "B24", "105"), session(2, 120, "08:00", "B24", "105")],
      missedLectures: 0,
      missedSessions: [absence(0, 120), absence(2, 120)],
      components: [
        { id: uid(), name: "Quiz 1", type: "quiz", weight: 10, unit: "percent", total: 10, score: 9, date: dayOffset(-24) },
        { id: uid(), name: "Midterm", type: "midterm", weight: 30, unit: "percent", total: 40, score: 35, date: dayOffset(-12) },
        { id: uid(), name: "Assignments", type: "assignment", weight: 20, unit: "percent", total: 20, score: 18, date: null },
        { id: uid(), name: "Quiz 2", type: "quiz", weight: 10, unit: "percent", total: 10, score: null, date: dayOffset(3) },
        { id: uid(), name: "Final Exam", type: "final", weight: 30, unit: "percent", total: 60, score: null, date: dayOffset(18) },
      ],
    },
    {
      id: uid(),
      name: "Physics II",
      creditHours: 3,
      sessions: [session(0, 60, "10:00", "B12", "7"), session(1, 60, "10:00", "B12", "7"), session(3, 90, "11:00", "B12", "7")],
      missedLectures: 0,
      missedSessions: [absence(0, 60), absence(1, 60), absence(3, 90), absence(0, 60)],
      components: [
        { id: uid(), name: "Quiz 1", type: "quiz", weight: 10, unit: "percent", total: 10, score: 7, date: dayOffset(-26) },
        { id: uid(), name: "Midterm", type: "midterm", weight: 30, unit: "percent", total: 30, score: 24, date: dayOffset(-15) },
        { id: uid(), name: "Lab Report", type: "assignment", weight: 15, unit: "percent", total: 15, score: null, date: dayOffset(5) },
        { id: uid(), name: "Final Exam", type: "final", weight: 35, unit: "percent", total: 50, score: null, date: dayOffset(21) },
      ],
    },
    {
      id: uid(),
      name: "Programming",
      creditHours: 3,
      sessions: [session(0, 120, "09:00", "CS", "Lab 1"), session(4, 60, "13:00", "CS", "Lab 1")],
      missedLectures: 0,
      missedSessions: [],
      components: [
        { id: uid(), name: "Project 1", type: "project", weight: 25, unit: "percent", total: 25, score: 24, date: dayOffset(-20) },
        { id: uid(), name: "Midterm", type: "midterm", weight: 25, unit: "percent", total: 25, score: 23, date: dayOffset(-9) },
        { id: uid(), name: "Project 2", type: "project", weight: 20, unit: "percent", total: 20, score: null, date: dayOffset(7) },
        { id: uid(), name: "Final Exam", type: "final", weight: 30, unit: "percent", total: 40, score: null, date: dayOffset(24) },
      ],
    },
    {
      id: uid(),
      name: "English",
      creditHours: 2,
      sessions: [session(1, 120, "13:00", "A3", "2"), session(3, 60, "13:00", "A3", "2")],
      missedLectures: 0,
      missedSessions: [absence(1, 120), absence(3, 60), absence(1, 120)],
      components: [
        { id: uid(), name: "Essay 1", type: "assignment", weight: 20, unit: "percent", total: 20, score: 16, date: dayOffset(-22) },
        { id: uid(), name: "Midterm", type: "midterm", weight: 30, unit: "percent", total: 30, score: 22, date: dayOffset(-11) },
        { id: uid(), name: "Presentation", type: "project", weight: 20, unit: "percent", total: 20, score: null, date: dayOffset(2) },
        { id: uid(), name: "Final Exam", type: "final", weight: 30, unit: "percent", total: 40, score: null, date: dayOffset(27) },
      ],
    },
    {
      id: uid(),
      name: "Statistics",
      creditHours: 3,
      sessions: [session(2, 90, "12:00", "B7", "14"), session(4, 90, "10:00", "B7", "14")],
      missedLectures: 0,
      missedSessions: [absence(2, 90)],
      components: [
        { id: uid(), name: "Quiz 1", type: "quiz", weight: 15, unit: "percent", total: 15, score: 14, date: dayOffset(-18) },
        { id: uid(), name: "Midterm", type: "midterm", weight: 30, unit: "percent", total: 30, score: 27, date: dayOffset(-6) },
        { id: uid(), name: "Homework", type: "assignment", weight: 15, unit: "percent", total: 15, score: null, date: dayOffset(4) },
        { id: uid(), name: "Final Exam", type: "final", weight: 40, unit: "percent", total: 50, score: null, date: dayOffset(23) },
      ],
    },
  ];
}

const noteColors: Record<string, string> = {
  tagExam: "#d9534f",
  tagQuiz: "#e89b4a",
  tagAssignment: "#477680",
  tagDeadline: "#b8975a",
  tagHoliday: "#5fa98c",
};

function demoPlanner(): PlannerData {
  const note = (
    week: number,
    day: number | undefined,
    text: string,
    tag?: string,
    done = false,
    dueTime: string | null = null
  ): PlannerNote => ({
    id: uid(),
    week,
    day,
    text,
    tag,
    color: (tag && noteColors[tag]) || "#477680",
    done,
    dueTime,
  });

  // Place a chip on a real near-future date by mapping the offset back to its
  // (1-based week, weekday) — so it lands in the Planner AND shows up as an
  // upcoming deadline on the dashboard, exactly like a user-added one.
  const start = new Date(`${demoSemester.startDate}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const soon = (offsetDays: number, text: string, tag: string, dueTime: string | null = null): PlannerNote => {
    const target = new Date(today);
    target.setDate(target.getDate() + offsetDays);
    const daysSince = Math.round((+target - +start) / 86400000);
    const week = Math.floor(daysSince / 7) + 1;
    return note(week, target.getDay(), text, tag, false, dueTime);
  };

  return {
    notes: [
      note(1, 0, "Review chapter 4", "tagQuiz"),
      note(1, 2, "Submit lab report", "tagAssignment"),
      note(1, undefined, "Group study — library", undefined),
      note(2, 3, "Presentation prep", "tagDeadline"),
      note(2, 1, "Physics past papers", "tagExam", true),
      // Near-future deadlines (one timed) — these surface in Upcoming.
      soon(2, "Submit CS project", "tagDeadline", "20:00"),
      soon(1, "Statistics quiz", "tagQuiz", "09:30"),
    ],
    strokes: [],
    highlights: [],
    autoEdits: {},
  };
}

const demoSemester: Semester = {
  name: "Demo Semester",
  startDate: dayOffset(-63), // ~9 weeks ago
  endDate: dayOffset(42), // ~6 weeks ahead
  calendarType: "gregorian",
  gradingSystem: "saudi5",
  weeks: 13,
  finalsWeeks: 2,
  withdrawalLimit: 25,
};

export function buildInitialData(): AppData {
  const courses = demoCourses();
  // A pond that already looks lived-in: several lily pads, each coloured by the
  // subject it was earned on (so the tour's lake is full and colourful, not bare).
  const pads = courses
    .flatMap((c) => [c.id, c.id, c.id]) // ~3 sessions per subject → a fuller lake
    .slice(0, 14)
    .map((courseId, i) => ({ date: dayOffset(-i), courseId, minutes: 25 }));
  return {
    profileName: "Sara",
    email: "sara@example.com",
    academic: { universitySlug: "king-saud", universityName: "جامعة الملك سعود", major: "Computer Science", level: "4" },
    profilePhoto: null,
    gpaGoal: 4.75,
    language: "en",
    theme: "haven",
    rewardMotionChoices: DEFAULT_REWARD_MOTIONS,
    semester: demoSemester,
    courses,
    planner: demoPlanner(),
    taskOrder: [],
    reminderDays: 2,
    gpaMode: "semester",
    cumulativeGpa: 4.62,
    cumulativeHours: 52,
    notifPrefs: DEFAULT_NOTIF_PREFS,
    haviName: "Havi",
    haviCosmetics: [],
    haviCompanions: [],
    onboardingSeen: true,
    attendanceEnabled: true,
    personalAttendanceRule: null,
    attendancePolicyAck: null,
    ownLimits: [],
    gpaExcluded: [],
    setupConfirmed: { semester: true },
    gamification: { streak: { current: 3, longest: 7, lastActiveDate: null }, xp: 45, badges: ["first-checkin"], badgeTier: 1, totalCheckIns: 3, checkedInToday: null, challenges: { daily: { date: "", items: [] }, weekly: { weekStart: "", items: [] } }, weeklySnapshot: null, lastWeeklyReport: null },
    pomodoroSettings: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, sessionsBeforeLong: 4, soundEnabled: true, autoStartBreaks: false, autoStartFocus: false },
    termCheck: null,
    pastTerms: [],
    repeats: {},
    curves: {},
    pomodoroStats: { totalSessions: pads.length, totalFocusMinutes: pads.length * 25, longestDailyStreak: 4, currentDailyStreak: 2, lastSessionDate: dayOffset(0), recentDays: [], lilyPadCount: pads.length, pads },
    taskFocus: {},
  };
}

export function DemoStoreProvider({ children, initial, referral = EMPTY_REFERRAL_PROGRAM, pinned, decorated = false }: {
  children: ReactNode;
  initial?: Partial<AppData>;
  referral?: ReferralProgram;
  /** Read-only values taken as they are (the tour keeps the student's policy, calendar and semesters). */
  pinned?: Partial<StoreValue>;
  /** `initial.courses` already went through official/repeat/curve decoration. */
  decorated?: boolean;
}) {
  const [data, setData] = useState<AppData>(() => ({ ...buildInitialData(), ...initial }));
  useEffect(() => {
    if (!referral.profile) return;
    setData(previous => {
      const clean = filterReferralPreferences(previous, referral.profile);
      if (previous.theme === clean.theme && JSON.stringify(previous.haviCosmetics) === JSON.stringify(clean.haviCosmetics) && JSON.stringify(previous.haviCompanions) === JSON.stringify(clean.haviCompanions)) return previous;
      return { ...previous, ...clean };
    });
  }, [referral.profile]);

  const patch = useCallback((p: Partial<AppData>) => setData((d) => ({ ...d, ...p })), []);
  const mapCourses = useCallback(
    (fn: (c: Course) => Course) => setData((d) => ({ ...d, courses: d.courses.map(fn) })),
    []
  );

  const value = useMemo<StoreValue>(() => {
    const inCourse = (id: string, fn: (c: Course) => Course) => (c: Course) => (c.id === id ? fn(c) : c);

    const demo: StoreValue = {
      ...data,
      ...filterReferralPreferences(data, referral.profile),
      referralProgram: referral,
      displayXp: totalGamificationXp(data.gamification.xp, referral.profile?.earnedXp ?? 0),
      accountId: referral.accountId,
      courses: (decorated ? data.courses : withCurves(
        withRepeats(withOfficial(data.courses, data.termCheck), data.repeats),
        data.curves,
        curveUniversity(data.academic)
      )).map((c) => (data.gpaExcluded?.includes(c.id) ? { ...c, gpaExcluded: true } : c)),
      hydrated: true,
      loadFailed: false,
      authStatus: "signedIn",
      activeSemesterId: data.semester.id ?? "demo",
    currentSemesterManualId: null,
      historicalSemesterId: null,
      historicalReadOnly: false,
      openSemester: async () => {},
    setCurrentSemester: async () => {},
    useAutomaticCurrentSemester: async () => {},
      returnToActiveSemester: () => {},
      setHistoricalEditing: () => {},
      semesterOptions: [{
        id: data.semester.id ?? "demo",
        name: data.semester.name,
        weeks: data.semester.weeks,
        finalsWeeks: data.semester.finalsWeeks,
        startDate: data.semester.startDate,
        endDate: data.semester.endDate,
        progress: {},
        isActive: true,
      }],
      createSemester: async () => {},
      semesterEndPromptDismissed: false,
      dismissSemesterEndPrompt: async () => {},

      setPomodoroSettings: (p) => patch({ pomodoroSettings: { ...data.pomodoroSettings, ...p } }),
      recordPomodoroComplete: () => ({ xpEarned: 0, lilyPadCount: data.pomodoroStats.lilyPadCount }),
      syncStudyAwards: async () => true,
      recordPomodoroAbandon: () => {},
      setTaskFocus: () => {},

      setProfileName: (name) => patch({ profileName: name }),
      setEmail: (email) => patch({ email }),
      saveClassOff: () => {},
      setAcademic: (p, previousScheme) => setData((d) => {
        const academic = { ...d.academic, ...p };
        const legacy = legacyReferenceBeforeChange(d.cumulativeHours, d.cumulativeGpaSystem, previousScheme ?? resolveScheme(d.academic), resolveScheme(academic));
        return { ...d, academic, ...(legacy ? { cumulativeGpaSystem: legacy } : {}) };
      }),
      reportGradeTable: () => {},
      setTermCheck: (check) => patch({ termCheck: check ? { ...check, term: "demo" } : null }),
      reportTermCheck: () => {},
      setPastTerms: (pastTerms) => patch({ pastTerms }),
      setCourseRepeat: (id, earlier) => {
        const repeats = { ...data.repeats };
        if (earlier) repeats[id] = earlier;
        else delete repeats[id];
        patch({ repeats });
      },
      setCourseGpaExcluded: (id, excluded) => {
        const rest = (data.gpaExcluded ?? []).filter((x) => x !== id);
        patch({ gpaExcluded: excluded ? [...rest, id] : rest });
      },
      setCourseCurve: (id, curve) => {
        patch({ curves: nextCurves(data.curves, data.courses.map((c) => c.id), id, curve) });
        return Promise.resolve({ ok: true as const });
      },
      setProfilePhoto: (profilePhoto) => patch({ profilePhoto }),
      setGpaGoal: (gpaGoal) => patch({ gpaGoal }),

      // Demo store is local-only, so adds never fail — return success so the
      // callers' await + close-on-success contract works the same as the real store.
      addPlannerNote: (note) => {
        setData((d) => ({
          ...d,
          planner: {
            ...d.planner,
            notes: [...d.planner.notes, { ...note, id: uid() }],
          },
        }));
        return Promise.resolve({ ok: true as const });
      },
      updatePlannerNote: (id, np) =>
        setData((d) => ({
          ...d,
          planner: {
            ...d.planner,
            notes: d.planner.notes.map((n) =>
              n.id === id
                ? { ...n, ...np, ...(np.tag !== undefined ? { color: (np.tag && noteColors[np.tag]) || "#477680" } : {}) }
                : n
            ),
          },
        })),
      deletePlannerNote: (id) =>
        setData((d) => ({ ...d, planner: { ...d.planner, notes: d.planner.notes.filter((n) => n.id !== id) } })),
      softDeletePlannerNote: (id) => {
        const note = data.planner.notes.find((n) => n.id === id);
        if (note) setData((d) => ({ ...d, planner: { ...d.planner, notes: d.planner.notes.filter((n) => n.id !== id) } }));
        return note;
      },
      restorePlannerNote: (note) =>
        setData((d) => ({ ...d, planner: { ...d.planner, notes: [...d.planner.notes, note] } })),
      setPlannerAutoEdit: (id, ap) =>
        setData((d) => ({
          ...d,
          planner: {
            ...d.planner,
            autoEdits: { ...(d.planner.autoEdits ?? {}), [id]: { ...(d.planner.autoEdits?.[id] ?? {}), ...ap } },
          },
        })),

      markWhatsNewSeen: async (version, page) => { setData((d) => ({ ...d, whatsNewSeen: { ...d.whatsNewSeen, [`whatsNewSeen_v${version}${page ? `_${page}` : ""}`]: true } })); return true; },
      setPlannerWeekStrike: (key, strike) => setData((d) => ({ ...d, planner: { ...d.planner, weekStrikes: { ...d.planner.weekStrikes, [key]: strike } } })),
      setPlannerWeekIcon: (key, icon) => setData((d) => ({ ...d, planner: { ...d.planner, weekIcons: { ...d.planner.weekIcons, [key]: icon } } })),
      setPlannerWeekDone: (key, color) => setData((d) => {
        const completedWeeks = { ...d.planner.completedWeeks };
        if (color === null) delete completedWeeks[key];
        else completedWeeks[key] = color;
        return { ...d, planner: { ...d.planner, completedWeeks } };
      }),
      setLanguage: (language) => patch({ language }),
      setTheme: (theme) => { if (canUseReferralReward(referral.profile, "theme", theme)) patch({ theme }); },
      setRewardMotion: (theme, motion) => {
        if (isAllowedRewardMotion(theme, motion)) setData((d) => ({ ...d, rewardMotionChoices: { ...normalizeRewardMotions(d.rewardMotionChoices), [theme]: motion } }));
      },
      setTaskOrder: (taskOrder) => patch({ taskOrder }),
      setGpaMode: (gpaMode) => patch({ gpaMode }),
      setCumulativeGpa: (cumulativeGpa) => {
        const scheme = resolveScheme(data.academic);
        patch({ cumulativeGpa, ...(validPriorGpa(cumulativeGpa, scheme.max) ? { cumulativeGpaSystem: captureGpaSystem(scheme, gpaReviewId()) } : {}) });
      },
      setCumulativeHours: (cumulativeHours) => patch({ cumulativeHours }),
      confirmPreviousGpa: (gpa, hours) => {
        const scheme = resolveScheme(data.academic);
        if (!validPriorGpa(gpa, scheme.max) || !Number.isFinite(hours) || hours < 0) return false;
        patch({ cumulativeGpa: gpa, cumulativeHours: hours, cumulativeGpaSystem: captureGpaSystem(scheme, gpaReviewId()) });
        return true;
      },
      recordPriorGpaReviewShown: () => {},
      confirmCumulativeForSemester: () => true,
      setNotifPrefs: (notifPrefs) => patch({ notifPrefs }),
      setSemester: (sp) => setData((d) => ({ ...d, semester: { ...d.semester, ...sp } })),

      addCourse: (course) => {
        const id = uid();
        setData((d) => ({
          ...d,
          ...(course.gpaExcluded ? { gpaExcluded: [...(d.gpaExcluded ?? []), id] } : {}),
          courses: [
            ...d.courses,
            {
              id,
              name: course.name,
              creditHours: course.creditHours,
              attendanceLimit: course.attendanceLimit,
              sessions: [],
              missedLectures: 0,
              missedSessions: [],
              components: [],
            },
          ],
        }));
        return Promise.resolve({ ok: true as const });
      },
      updateCourse: (id, cp) => mapCourses(inCourse(id, (c) => ({ ...c, ...cp }))),
      deleteCourse: (id) => setData((d) => ({ ...d, courses: d.courses.filter((c) => c.id !== id) })),

      addComponent: (courseId, comp) => {
        mapCourses(inCourse(courseId, (c) => ({ ...c, components: [...c.components, { ...comp, id: uid() } as GradeComponent] })));
        return Promise.resolve({ ok: true as const });
      },
      updateComponent: (courseId, componentId, cp) =>
        mapCourses(
          inCourse(courseId, (c) => ({
            ...c,
            components: c.components.map((x) => (x.id === componentId ? { ...x, ...cp } : x)),
          }))
        ),
      deleteComponent: (courseId, componentId) =>
        mapCourses(inCourse(courseId, (c) => ({ ...c, components: c.components.filter((x) => x.id !== componentId) }))),
      softDeleteComponent: (courseId, componentId) => {
        const comp = data.courses.find((c) => c.id === courseId)?.components.find((x) => x.id === componentId);
        if (comp) mapCourses(inCourse(courseId, (c) => ({ ...c, components: c.components.filter((x) => x.id !== componentId) })));
        return comp;
      },
      restoreComponent: (courseId, component) =>
        mapCourses(inCourse(courseId, (c) => ({ ...c, components: [...c.components, component] }))),

      addSession: (courseId, s) => {
        mapCourses(inCourse(courseId, (c) => ({ ...c, sessions: [...c.sessions, { ...s, id: uid(), notes: s.notes ?? [] }] })));
        return Promise.resolve({ ok: true as const });
      },
      updateSession: (courseId, sessionId, sp) =>
        mapCourses(
          inCourse(courseId, (c) => ({
            ...c,
            sessions: c.sessions.map((s) => (s.id === sessionId ? { ...s, ...sp } : s)),
          }))
        ),
      deleteSession: (courseId, sessionId) =>
        mapCourses(inCourse(courseId, (c) => ({ ...c, sessions: c.sessions.filter((s) => s.id !== sessionId) }))),
      softDeleteSession: (courseId, sessionId) => {
        const sess = data.courses.find((c) => c.id === courseId)?.sessions.find((s) => s.id === sessionId);
        if (sess) mapCourses(inCourse(courseId, (c) => ({ ...c, sessions: c.sessions.filter((s) => s.id !== sessionId) })));
        return sess;
      },
      restoreSession: (courseId, session) =>
        mapCourses(inCourse(courseId, (c) => ({ ...c, sessions: [...c.sessions, session] }))),

      addMissedSession: (courseId, sessionId, extra) => {
        mapCourses(
          inCourse(courseId, (c) => {
            const s = c.sessions.find((x) => x.id === sessionId);
            if (!s) return c;
            return { ...c, missedSessions: [...c.missedSessions, { id: uid(), sessionId, day: s.day, minutes: s.minutes, date: toISODate(new Date()), ...extra }] };
          })
        );
        return Promise.resolve({ ok: true as const });
      },
      updateMissedSession: (courseId, missedId, p) => {
        mapCourses(inCourse(courseId, (c) => ({
          ...c,
          missedSessions: c.missedSessions.map((m) =>
            m.id === missedId
              ? {
                  ...m,
                  ...p,
                  tardiness: p.tardiness === null ? undefined : (p.tardiness ?? m.tardiness),
                  ...(p.date ? { day: new Date(`${p.date}T12:00:00`).getDay() } : {}),
                }
              : m
          ),
        })));
        return Promise.resolve({ ok: true as const });
      },
      removeMissedSession: (courseId, missedId) =>
        mapCourses(inCourse(courseId, (c) => ({ ...c, missedSessions: c.missedSessions.filter((m) => m.id !== missedId) }))),

      setHaviName: (name) => patch({ haviName: name || "Havi" }),
      setHaviCosmetics: (ids) => patch({ haviCosmetics: (ids || []).filter((id) => id && id !== "none" && canUseReferralReward(referral.profile, "outfit", id)) }),
      setHaviCompanions: (ids) => patch({ haviCompanions: (ids || []).filter((id) => isCompanionKind(id) && canUseReferralReward(referral.profile, "companion", id)) }),
      completeOnboarding: () => {},
      confirmSetup: (patch) => setData((d) => ({ ...d, setupConfirmed: { ...d.setupConfirmed, ...patch } })),
      universityPolicy: null,
      policyOptions: [],
      publishedCalendar: null,
      holidayCalendarReady: true,
      holidayDays: new Set(classOffDays(data.semester, holidayCalendar(data.academic))),
      setAttendanceEnabled: () => {},
      setPersonalAttendanceRule: () => {},
      ackAttendancePolicy: () => {},
      recordAppOpen: () => ({ xpEarned: 0, streakBroke: false, streakCurrent: 0 }),
      doCheckIn: () => ({ xpEarned: 0, alreadyDone: true, newBadges: [], tierAdvanced: false }),
      awardGamificationXP: () => ({ newBadges: [], tierAdvanced: false }),
      refreshGamChallenges: () => ({ xpEarned: 0, newlyCompleted: [] }),
      softDeleteCourse: (id) => {
        const found = data.courses.find((c) => c.id === id);
        if (found) setData((d) => ({ ...d, courses: d.courses.filter((c) => c.id !== id) }));
        return found;
      },
      restoreCourse: (course) => setData((d) => ({ ...d, courses: [...d.courses, course] })),

      resetData: async () => {},
    };
    return pinned ? { ...demo, ...pinned } : demo;
  }, [data, patch, mapCourses, referral, pinned, decorated]);

  // The demo / tour always shows cards open, whatever this device folded.
  return (
    <NoCollapse.Provider value={true}>
      <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
    </NoCollapse.Provider>
  );
}
