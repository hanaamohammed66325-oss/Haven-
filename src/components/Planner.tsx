"use client";
import { InteractionButton } from "@/components/motion/Interaction";
import { PopoverPanel } from "@/components/motion/PopoverPanel";
import { GLIDE } from "@/components/motion/springs";

import { animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import { GripVertical } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { X, Check, ChevronLeft, ChevronRight, Slash, GraduationCap, ClipboardList } from "@/components/motion/icons";
import { useStore, type MutationResult } from "@/store";
import { useT } from "@/i18n";
import { useUndo } from "./UndoManager";
import { Modal } from "./Modal";
import { Card } from "./Card";
import { TimeField } from "./TimeField";
import { addDays, formatShortDate, formatTime, hijriParts, toISODate } from "@/lib/dates";
import { weeksFromDates } from "@/lib/grades";
import { resolveHolidaysForSemester, holidayDates } from "@/lib/holidays";
import { REMINDER_TAGS } from "@/lib/reminders";
import { detectPlannerKind, kindToTag } from "@/lib/plannerKind";
import type { PlannerNote, PlannerAutoEdit, PlannerWeekIcon, PlannerWeekStrike, CalendarType, Course, PlannerData, Semester } from "@/types";
import type { SharedSemester } from "@/lib/sharedPlanner";
import type { PdfChip, PdfWeek } from "@/lib/plannerPdf";
import type { TranslationKey } from "@/i18n/translations/en";
import { holidayCalendar } from "@/lib/universityCountry";
import { EditingMarks, editorMarkColor, type EditingByTarget } from "./workspaceHub/EditingMarks";

import { DayAddInput, PlannerDayGrid, PlannerDayRow, PlannerNoteChip } from "./PlannerDayParts";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

/** default colour for a task the student types into a day */
const DEFAULT_NOTE_COLOR = "#477680";

interface AutoItem {
  id: string;
  name: string;
  course: string;
  type: string;
  /** weekday (0=Sun..6=Sat) derived from the item's due date */
  day: number;
}

/** Local-midnight Date for an ISO date, so getDay() is timezone-stable. */
const isoToLocalDate = (iso: string) => new Date(`${iso}T00:00:00`);

interface Week {
  index: number;
  start: Date | null;
  end: Date | null;
}

const TAGS: { key: TranslationKey; color: string }[] = [
  { key: "tagExam", color: "#d9534f" },
  { key: "tagQuiz", color: "#e89b4a" },
  { key: "tagAssignment", color: "#477680" },
  { key: "tagDeadline", color: "#b8975a" },
  { key: "tagHoliday", color: "#5fa98c" },
];
const tagColorOf = (key?: string) => TAGS.find((t) => t.key === key)?.color;

/** Tag keys that lightly shade the day / week they sit in: holiday, exam, quiz.
 *  (Deadline and assignment deliberately don't shade.) Ordered so stacked
 *  bands stay stable regardless of the order items were added. */
const SHADE_TAG_ORDER = ["tagHoliday", "tagExam", "tagQuiz", "tagAssignment", "tagDeadline"] as const;

/** A light, translucent background image shading a day cell or a whole week for
 *  the tagged notes it contains (every type chip, so each colour visibly tints). One type → a flat wash; several
 *  → equal hard-edged bands so every colour stays visible instead of one
 *  overriding the rest. Returns undefined when there's nothing to shade. */
function shadeImage(notes: PlannerNote[]): string | undefined {
  // Which shade-eligible whole-week notes are present, in a stable order. Each
  // tint uses the note's ACTUAL colour (which the user may have customised via
  // the colour wheel) rather than the tag's fixed colour, so recolouring a note
  // updates the week/day shade too.
  const shaded = SHADE_TAG_ORDER
    .map((k) => notes.find((n) => n.tag === k))
    .filter((n): n is PlannerNote => !!n);
  if (!shaded.length) return undefined;
  const tint = (c: string) => `${c}24`; // ~14% alpha — light version
  if (shaded.length === 1) {
    const c = tint(shaded[0].color);
    return `linear-gradient(0deg, ${c} 0%, ${c} 100%)`;
  }
  const n = shaded.length;
  const stops = shaded
    .map((note, i) => `${tint(note.color)} ${((i / n) * 100).toFixed(2)}% ${(((i + 1) / n) * 100).toFixed(2)}%`)
    .join(", ");
  return `linear-gradient(180deg, ${stops})`;
}

const EXAM_TYPES = ["quiz", "midterm", "final"];
const typeColor = (t: string) =>
  t === "final" || t === "midterm" ? "#d9534f" : t === "quiz" ? "#e89b4a" : t === "project" ? "#8a6fb0" : "#477680";

/**
 * The "Adding to Week N · [scope]" indicator + the five type chips
 * (Exam/Quiz/Assignment/Deadline/Holiday). Shared by both placements so the
 * add-note logic lives in exactly one place:
 *  - `vertical=false`: the mobile top bar (horizontal, wraps).
 *  - `vertical=true`: the ≥lg sticky sidebar (stacked, full-width chips).
 */
function PlannerToolbar({
  vertical,
  targetLabel,
  activeWeek,
  onAddTag,
  anchor = false,
}: {
  vertical: boolean;
  targetLabel: string;
  activeWeek: number;
  onAddTag: (tag: { key: TranslationKey; color: string }) => void;
  /** emit the guided-tour data-tour anchors (only on the one visible instance) */
  anchor?: boolean;
}) {
  const { t } = useT();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; bounds: ReturnType<typeof limits> } | null>(null);
  const x = useMotionValue(0), y = useMotionValue(0);
  const reduced = useReducedMotion();
  const [dragging, setDragging] = useState(false);
  const limits = () => {
    const node = panel.current!;
    const rect = node.getBoundingClientRect();
    const area = node.closest("[data-workspace-scroller]")?.getBoundingClientRect();
    const left = Math.max(0, area?.left ?? 0) + 4;
    const top = Math.max(0, area?.top ?? 0) + 4;
    const right = Math.min(window.innerWidth, area?.right ?? window.innerWidth) - 4;
    const bottom = Math.min(window.innerHeight, area?.bottom ?? window.innerHeight) - 4;
    return {
      minX: left - rect.left + x.get(), maxX: right - rect.right + x.get(),
      minY: top - rect.top + y.get(), maxY: bottom - rect.bottom + y.get(),
    };
  };
  const move = (left: number, top: number, settle = false, bounds = limits()) => {
    const nextX = Math.max(bounds.minX, Math.min(Math.max(bounds.minX, bounds.maxX), left));
    const nextY = Math.max(bounds.minY, Math.min(Math.max(bounds.minY, bounds.maxY), top));
    if (settle && !reduced) { void animate(x, nextX, GLIDE); void animate(y, nextY, GLIDE); }
    else { x.set(nextX); y.set(nextY); }
  };
  const startDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    x.stop(); y.stop();
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: x.get(), top: y.get(), bounds: limits() };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (start?.id === event.pointerId) move(start.left + event.clientX - start.x, start.top + event.clientY - start.y, false, start.bounds);
  };
  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (event.type === "pointercancel") { move(start.left, start.top, true); return; }
    const bounds = start.bounds;
    const snap = (position: number, min: number, max: number) =>
      Math.abs(position - min) < 10 ? min : Math.abs(position - max) < 10 ? max : position;
    move(snap(x.get(), bounds.minX, bounds.maxX), snap(y.get(), bounds.minY, bounds.maxY), true, bounds);
  };
  const moveWithKeys = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
    if (delta) { event.preventDefault(); move(x.get() + delta[0], y.get() + delta[1], true); }
    if (event.key === "Home") { event.preventDefault(); move(0, 0, true); }
  };
  useEffect(() => {
    const area = panel.current?.closest("[data-workspace-scroller]");
    if (!area) return;
    const observer = new ResizeObserver(() => { x.jump(0); y.jump(0); });
    observer.observe(area);
    return () => observer.disconnect();
  }, [x, y]);
  return (
    <motion.div
      ref={panel}
      style={{ x, y }}
      {...(anchor ? { "data-tour": "planner-toolbar" } : {})}
      className={`surface-card rounded-2xl flex gap-1.5 ${
        vertical ? "flex-col items-stretch p-2.5" : "flex-wrap items-center p-3"
      } ${dragging ? "shadow-xl" : ""}`}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--color-muted)" }}>
        <button type="button" aria-label={t("plannerMoveTags")} title={t("plannerMoveTags")}
          className="grid size-8 shrink-0 touch-none cursor-grab place-items-center rounded-lg active:cursor-grabbing"
          onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
          onLostPointerCapture={endDrag} onKeyDown={moveWithKeys}><GripVertical size={16} aria-hidden="true" /></button>
        <span className="min-w-0 [overflow-wrap:anywhere]">{t("plannerActiveTarget", { n: activeWeek + 1, target: targetLabel })}</span>
      </div>
      {TAGS.map((tg) => (
        <InteractionButton
          key={tg.key}
          {...(anchor && tg.key === "tagDeadline" ? { "data-tour": "planner-tag" } : {})}
          onClick={() => onAddTag(tg)}
          className={`inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
            vertical ? "w-full justify-start px-2 py-1.5" : "px-2.5 py-1.5"
          }`}
          style={{ background: `${tg.color}1A`, color: tg.color }}
        >
          <span className="h-2 w-2 rounded-full shrink-0" style={{ background: tg.color }} />
          {t(tg.key)}
        </InteractionButton>
      ))}
    </motion.div>
  );
}

/** Where the planner reads and writes: the student's own planner (the store, by
 *  default) or a shared planner. The grid looks and behaves the same for both. */
export interface PlannerSource {
  semester: SharedSemester;
  academic: { universitySlug?: string | null; universityName?: string | null };
  courses: Course[];
  planner: PlannerData;
  /** viewers see the planner but cannot change it */
  readOnly?: boolean;
  editing?: EditingByTarget;
  showEditing?: (target: string) => void;
  addPlannerNote: (note: Omit<PlannerNote, "id">) => Promise<MutationResult>;
  updatePlannerNote: (id: string, patch: Partial<PlannerNote>) => void;
  deletePlannerNote: (id: string) => void;
  softDeletePlannerNote: (id: string) => PlannerNote | undefined;
  restorePlannerNote: (note: PlannerNote) => void;
  setPlannerAutoEdit: (id: string, patch: PlannerAutoEdit) => void;
  setPlannerWeekDone: (key: string, color: string | null) => void;
  setPlannerWeekIcon: (key: string, icon: PlannerWeekIcon) => void;
  setPlannerWeekStrike: (key: string, strike: PlannerWeekStrike) => void;
}

export function Planner({ source, pdfRef }: {
  source?: PlannerSource;
  /** filled with a reader of the weeks as shown, for the PDF export */
  pdfRef?: { current: (() => PdfWeek[]) | null };
} = {}) {
  const { t, lang } = useT();
  const store = useStore();
  const { hydrated } = store;
  const {
    semester,
    academic,
    courses,
    planner,
    addPlannerNote,
    updatePlannerNote,
    deletePlannerNote,
    softDeletePlannerNote,
    restorePlannerNote,
    setPlannerAutoEdit,
    setPlannerWeekDone,
    setPlannerWeekIcon,
    setPlannerWeekStrike,
  } = source ?? store;
  const readOnly = !!source?.readOnly;
  const { undoableDelete } = useUndo();

  const [activeWeek, setActiveWeek] = useState(0);
  const [activeDay, setActiveDay] = useState<number | null>(null); // null = whole week

  // Week cards = the actual start/end date range, so the count always matches
  // what the user set in Settings and updates immediately when either date
  // changes — not the separately-stored weeks/finalsWeeks settings (those
  // still drive attendance math and the Settings hint text, but are an
  // independent, manually-set field that can drift from the real date span).
  const weekCount = Math.max(1, Math.min(40, weeksFromDates(semester as Semester))); // reads only the dates (and the weeks fallback)

  const weeks = useMemo<Week[]>(() => {
    // Local midnight, not `new Date("YYYY-MM-DD")` — the bare form parses as
    // UTC and reads back as the previous day at negative UTC offsets, shifting
    // every week card one day early outside the Gulf.
    const start = isoToLocalDate(semester.startDate);
    const valid = !Number.isNaN(+start);
    const dayMs = 864e5;
    return Array.from({ length: weekCount }, (_, i) => {
      if (!valid) return { index: i, start: null, end: null };
      const ws = new Date(+start + i * 7 * dayMs);
      return { index: i, start: ws, end: new Date(+ws + 6 * dayMs) };
    });
  }, [semester.startDate, weekCount]);

  const [todayIso, setTodayIso] = useState(() => toISODate(new Date()));
  useEffect(() => {
    const refresh = () => setTodayIso(toISODate(new Date()));
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);

  // The week today's date falls in — Havi "writes" on this one (data-havi-role).
  // -1 when the semester hasn't started / has ended, so no week gets tagged.
  const currentWeekIndex = useMemo(() => {
    return weeks.findIndex(
      (w) => w.start && w.end && todayIso >= toISODate(w.start) && todayIso <= toISODate(w.end)
    );
  }, [weeks, todayIso]);

  // The current-week card mounts once weeks render — nudge Havi to place on it.
  useEffect(() => {
    const id = window.setTimeout(() => window.havi?.refresh(), 120);
    return () => window.clearTimeout(id);
  }, [currentWeekIndex, weekCount]);

  // Smart touch: exams/assignments shown in their matching week AND on their
  // exact weekday (from the item's due date), not the whole-week row.
  const autoByWeek = useMemo(() => {
    const map: Record<number, AutoItem[]> = {};
    weeks.forEach((w) => (map[w.index] = []));
    courses.forEach((c) =>
      c.components.forEach((comp) => {
        if (!comp.date) return;
        const w = weeks.find(
          (wk) => wk.start && wk.end && comp.date! >= toISODate(wk.start) && comp.date! <= toISODate(wk.end)
        );
        if (w) {
          const day = isoToLocalDate(comp.date).getDay(); // 0=Sun..6=Sat
          map[w.index].push({ id: comp.id, name: comp.name, course: c.name, type: comp.type, day });
        }
      })
    );
    return map;
  }, [courses, weeks]);

  // Virtual holiday notes — injected into planner weeks so holidays render
  // with the existing tagHoliday green shading. Not persisted; generated
  // from the resolved holidays each render — for every day the weeks show
  // (the last week can run past the term's end), weekends included: a holiday
  // on a Friday is still that day's holiday (Qatar National Day, 18 Dec 2026).
  const holidayNotesByWeek = useMemo(() => {
    const map: Record<number, PlannerNote[]> = {};
    const first = weeks[0]?.start;
    const last = weeks[weeks.length - 1]?.end;
    if (source?.semester.includeUniversityHolidays === false || !semester?.startDate || !semester?.endDate || !first || !last) return map;
    const from = toISODate(first) < semester.startDate ? toISODate(first) : semester.startDate;
    const to = toISODate(last) > semester.endDate ? toISODate(last) : semester.endDate;
    const holidays = resolveHolidaysForSemester(from, to, {
      dismissed: semester.dismissedHolidays,
      calendar: holidayCalendar(academic),
      customHolidays: semester.customHolidays,
    });
    const dateToWeek = new Map<string, number>();
    for (const wk of weeks) {
      if (!wk.start || !wk.end) continue;
      let d = new Date(wk.start);
      const wEnd = wk.end;
      while (d <= wEnd) {
        dateToWeek.set(toISODate(d), wk.index);
        d = addDays(d, 1);
      }
    }

    for (const h of holidays) {
      const dates = holidayDates(h);
      const byWeek: Record<number, { day: number; dateStr: string }[]> = {};
      for (const dateStr of dates) {
        const d = new Date(`${dateStr}T00:00:00`);
        const dow = d.getDay();
        const wi = dateToWeek.get(dateStr);
        if (wi != null) {
          (byWeek[wi] ??= []).push({ day: dow, dateStr });
        }
      }
      for (const [wi, entries] of Object.entries(byWeek)) {
        const idx = Number(wi);
        const arr = (map[idx] ??= []);
        const covered = new Set(entries.map((e) => e.day));
        const all = (days: number[]) => days.every((x) => covered.has(x));
        if (all([0, 1, 2, 3, 4]) || all([1, 2, 3, 4, 5])) {
          // Every study day covered (Sun–Thu, or Mon–Fri where the weekend is
          // Sat–Sun) → a single whole-week badge
          arr.push({
            id: `holiday-${h.id}-week-${idx}`,
            week: idx + 1,
            day: undefined,
            text: lang === "ar" ? h.nameAr : h.nameEn,
            color: "#5fa98c",
            tag: "tagHoliday",
            done: false,
          });
        } else {
          for (const entry of entries) {
            arr.push({
              id: `holiday-${h.id}-${entry.dateStr}`,
              week: idx + 1,
              day: entry.day,
              text: lang === "ar" ? h.nameAr : h.nameEn,
              color: "#5fa98c",
              tag: "tagHoliday",
              done: false,
            });
          }
        }
      }
    }
    return map;
  }, [
    semester?.startDate,
    semester?.endDate,
    semester?.dismissedHolidays,
    semester?.customHolidays,
    academic,
    weeks,
    lang,
    source?.semester.includeUniversityHolidays,
  ]);

  // ---- mutations (cloud-backed via the store) ----
  // NOTE: `week` here is the 1-based displayed week number ("Week 11" → 11),
  // the same identifier stored in planner_items.week_number and matched against
  // each week cell on read (see the grid below: n.week === w.index + 1). Keep
  // write and read on this identifier so notes reappear in the exact week.
  const addNote = (week: number, day: number | undefined, text: string, color: string, tag?: string) => {
    const txt = text.trim();
    if (!txt) return Promise.resolve({ ok: true as const });
    // Free-typed notes (no chip tapped): read the words and, when they clearly
    // name a kind ("تسليم مشروع", "اختبار الفيزياء"), auto-apply the matching tag
    // + colour so the note is understood and reminded correctly. An explicitly
    // tapped chip already carries its tag and is left untouched.
    let finalTag = tag;
    let finalColor = color;
    if (!finalTag) {
      const kind = detectPlannerKind(txt);
      if (kind) {
        finalTag = kindToTag(kind);
        finalColor = tagColorOf(finalTag) ?? color;
      }
    }
    // Return the store result so the inline input can restore the typed text if
    // the cloud save fails, instead of clearing it and silently losing the note.
    return addPlannerNote({ week, day, text: txt, color: finalColor, tag: finalTag, done: false });
  };
  const updateNote = (id: string, patch: Partial<PlannerNote>) => updatePlannerNote(id, patch);
  const deleteNote = (id: string) => {
    const removed = softDeletePlannerNote(id);
    if (!removed) return;
    const name = removed.text.length > 30 ? `${removed.text.slice(0, 30)}…` : removed.text;
    undoableDelete({
      message: t("itemDeleted", { name }),
      onUndo: () => restorePlannerNote(removed),
      onCommit: () => deletePlannerNote(id),
    });
  };
  const toggleNoteDone = (id: string) => {
    const n = planner.notes.find((x) => x.id === id);
    updatePlannerNote(id, { done: !n?.done });
  };
  const setAutoEdit = (id: string, patch: PlannerAutoEdit) => setPlannerAutoEdit(id, patch);

  const setTarget = (week: number, day: number | null) => {
    setActiveWeek(week);
    setActiveDay(day);
  };

  if (!hydrated) return <div className="h-40" />;

  const cal: CalendarType = semester.calendarType;
  const range = (w: Week) =>
    w.start && w.end
      ? `${formatShortDate(toISODate(w.start), lang, cal)} – ${formatShortDate(toISODate(w.end), lang, cal)}`
      : "";
  // Compact day-of-month number for a date, in the active calendar (Hijri aware).
  const dayNumber = (iso: string) => {
    const d = isoToLocalDate(iso);
    if (Number.isNaN(+d)) return "";
    return cal === "hijri" ? String(hijriParts(d).day) : String(d.getDate());
  };
  // Calendar date shown against each weekday row (0=Sun..6=Sat) of a week,
  // derived from the week's start date + the offset to that weekday.
  const dayDatesFor = (w: Week): (string | null)[] => {
    if (!w.start) return WEEKDAYS.map(() => null);
    const base = isoToLocalDate(toISODate(w.start));
    const baseDow = base.getDay();
    return WEEKDAYS.map((d) => dayNumber(toISODate(addDays(base, (d - baseDow + 7) % 7))));
  };
  const targetLabel = activeDay == null ? t("plannerWholeWeek") : t(`day${activeDay}` as TranslationKey);

  // Render day rows in the order the week actually flows in time: start on the
  // weekday the semester begins (every week begins on that same weekday, since
  // weeks are start + 7·i), then wrap around. e.g. a Thu start → Thu…Wed, a
  // Sun start → Sun…Sat. Storage stays 0=Sun..6=Sat; only display order shifts,
  // so `t(day${d})`, dayDates[d], and item.day filtering are all unaffected.
  // Local midnight (see the weeks memo above) so getDay() reports the weekday
  // the student actually starts on, not the UTC-shifted one.
  const semesterStart = isoToLocalDate(semester.startDate);
  const semesterStartDow = Number.isNaN(+semesterStart) ? 0 : semesterStart.getDay();
  const orderedDays = Array.from({ length: 7 }, (_, i) => (semesterStartDow + i) % 7);

  // The PDF export reads the weeks exactly as the grid shows them.
  const weekNotes = (w: Week) => [...planner.notes.filter((n) => n.week === w.index + 1), ...(holidayNotesByWeek[w.index] ?? [])];
  const noteChip = (n: PlannerNote): PdfChip => ({
    text: n.dueTime && n.tag && REMINDER_TAGS.has(n.tag) && n.day != null ? `${n.text} · ${formatTime(n.dueTime, lang)}` : n.text,
    color: n.color,
    done: !!n.done,
  });
  const markOf = <T extends string>(rec: Record<string, T> | undefined, w: Week): T | undefined =>
    rec?.[`week:${w.index}`] ?? rec?.[`${semester.startDate}:${semester.endDate}:${w.start ? toISODate(w.start) : w.index}`];
  // Assigned during render (after the hydrated early return, so no hook here);
  // the reader is only called later, from the export button.
  if (pdfRef) pdfRef.current = () => weeks.map((w) => {
      const notes = weekNotes(w);
      const autos = (autoByWeek[w.index] ?? []).filter((a) => !planner.autoEdits?.[a.id]?.hidden);
      const dates = dayDatesFor(w);
      return {
        index: w.index,
        label: t("weekLabel", { n: w.index + 1 }),
        range: range(w),
        general: notes.filter((n) => n.day == null).map(noteChip),
        days: orderedDays.map((d) => ({
          label: `${t(`day${d}` as TranslationKey)}${dates[d] ? ` ${dates[d]}` : ""}`,
          chips: [
            ...autos.filter((a) => a.day === d).map((a): PdfChip => {
              const tag = planner.autoEdits?.[a.id]?.tag;
              return { text: `${a.name} · ${a.course}`, color: (tag && tagColorOf(tag)) || typeColor(a.type), done: !!planner.autoEdits?.[a.id]?.done, auto: true };
            }),
            ...notes.filter((n) => n.day === d).map(noteChip),
          ],
        })),
        doneColor: !!w.end && todayIso > toISODate(w.end) ? markOf(planner.completedWeeks, w) : undefined,
      };
    });

  const addTag = (tg: { key: TranslationKey; color: string }) =>
    addNote(activeWeek + 1, activeDay ?? undefined, t(tg.key), tg.color, tg.key);

  return (
    // ≥lg: two columns — week grid, then the toolbar as a sticky sidebar on the
    // side OPPOSITE the main nav. The main nav always sits at the inline-start
    // edge (it's flex/grid-first in DOM order, which is dir-aware), so putting
    // this toolbar SECOND here places it at inline-end automatically — right
    // in LTR, left in RTL — with no hardcoded side. Below lg it collapses back
    // to a single column with the toolbar pinned to the top instead.
    // A viewer's copy is the same grid made inert (no typing, tapping or editing).
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_160px] lg:items-start lg:gap-4" inert={readOnly}>
      <div className="min-w-0">
        {/* Mobile/tablet toolbar — sticky under the app's mobile top bar so it
            stays visible while scrolling; hidden at lg+ where the sidebar
            variant (below) takes over. */}
        <div className="lg:hidden sticky top-2 z-20 mb-4">
          <PlannerToolbar vertical={false} anchor targetLabel={targetLabel} activeWeek={activeWeek} onAddTag={addTag} />
        </div>

        {/* Week grid. 3 columns waits until 2xl (not xl) — at lg/xl the sticky
            toolbar sidebar already claims 224px+gap, so splitting into 3 right
            at xl left each card too narrow; staying at 2 (wider) columns
            through that range gives cards more room on typical desktop/laptop
            widths, matching the tighter card padding below. */}
        <div className="grid gap-5 sm:grid-cols-2 2xl:grid-cols-3">
          {weeks.map((w) => (
            <WeekCard
              key={w.index}
              weekNumber={w.index + 1}
              editing={source?.editing}
              showEditing={source?.showEditing}
              label={t("weekLabel", { n: w.index + 1 })}
              range={range(w)}
              weekStrike={markOf(planner.weekStrikes, w) ?? "none"}
              onWeekStrike={(strike) => setPlannerWeekStrike(`week:${w.index}`, strike)}
              weekIcon={markOf(planner.weekIcons, w) ?? "check"}
              onWeekIcon={(icon) => setPlannerWeekIcon(`week:${w.index}`, icon)}
              canComplete={!!w.end && todayIso > toISODate(w.end)}
              doneColor={markOf(planner.completedWeeks, w)}
              onWeekDone={(color) => setPlannerWeekDone(`week:${w.index}`, color)}
              notes={[
                ...planner.notes.filter((n) => n.week === w.index + 1),
                ...(holidayNotesByWeek[w.index] ?? []),
              ]}
              autoItems={autoByWeek[w.index] ?? []}
              dayDates={dayDatesFor(w)}
              orderedDays={orderedDays}
              autoEdits={planner.autoEdits ?? {}}
              isActiveWeek={activeWeek === w.index}
              isCurrentWeek={currentWeekIndex === w.index}
              activeDay={activeWeek === w.index ? activeDay : undefined}
              onSetTarget={(day) => setTarget(w.index, day)}
              onAdd={(day, text) => addNote(w.index + 1, day ?? undefined, text, DEFAULT_NOTE_COLOR)}
              onUpdate={updateNote}
              onDelete={deleteNote}
              onToggleDone={toggleNoteDone}
              onToggleAutoDone={(id) => setAutoEdit(id, { done: !(planner.autoEdits?.[id]?.done) })}
              onHideAuto={(id) => setAutoEdit(id, { hidden: true })}
              onRetagAuto={(id, tag) => setAutoEdit(id, { tag })}
            />
          ))}
        </div>
      </div>

      {/* Desktop/tablet sidebar toolbar — sticky, opposite the main nav */}
      <aside className="hidden lg:block lg:sticky lg:top-6 lg:z-20">
        <PlannerToolbar vertical anchor targetLabel={targetLabel} activeWeek={activeWeek} onAddTag={addTag} />
      </aside>
    </div>
  );
}

/** Small inline editor used to rename a note and/or change its tag colour. */
function TagEditor({
  text,
  allowRename,
  onText,
  onPick,
  onDone,
  onDelete,
  showTime = false,
  time = null,
  onTime,
  allowCustomColor = false,
  color,
  onColor,
}: {
  text: string;
  allowRename: boolean;
  onText: (v: string) => void;
  onPick: (tag: string, color: string) => void;
  onDone: () => void;
  onDelete: () => void;
  /** show an optional deadline time input (deadline-type chip on a specific day) */
  showTime?: boolean;
  time?: string | null;
  onTime?: (v: string | null) => void;
  /** show a colour wheel for a free custom colour (planner notes only) */
  allowCustomColor?: boolean;
  /** current note colour, used as the wheel's starting value */
  color?: string;
  /** change ONLY the colour, keeping the note's tag/type intact */
  onColor?: (color: string) => void;
}) {
  const { t } = useT();
  return (
    <div
      // basis-full: take a whole line within the cell's flex-wrap flow so the
      // panel is anchored directly under the tapped chip and never shares a row
      // with — or visually overlaps — neighbouring day cells on iPad's narrow
      // columns. relative + z-index keeps it above sibling chips. The editor is
      // rendered inline (no fixed/absolute positioning), so it follows the cell
      // through scroll and keyboard shifts without any viewport maths.
      className="basis-full relative z-10 rounded-xl border p-2 flex flex-col gap-2"
      style={{ borderColor: "var(--color-primary)", background: "var(--color-surface)", minWidth: 180, maxWidth: "min(240px, 100%)" }}
      onClick={(e) => e.stopPropagation()}
    >
      {allowRename ? (
        <input
          autoFocus
          defaultValue={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") onDone(); }}
          className="rounded-lg border px-2 py-1 text-xs outline-none"
          style={{ borderColor: "var(--color-border)", background: "var(--color-surface)", color: "var(--color-ink)" }}
        />
      ) : (
        <div className="text-xs font-medium truncate" style={{ color: "var(--color-ink)" }}>{text}</div>
      )}
      {showTime && (
        <div data-tour="planner-time" className="flex flex-col gap-1.5">
          <span className="text-[11px]" style={{ color: "var(--color-muted)" }}>{t("plannerTimeLabel")}</span>
          <TimeField value={time ?? null} onChange={(v) => onTime?.(v)} />
        </div>
      )}
      <div className="flex items-center gap-1.5">
        {TAGS.map((tg) => (
          <InteractionButton
            key={tg.key}
            type="button"
            onClick={() => onPick(tg.key, tg.color)}
            aria-label={t(tg.key)}
            title={t(tg.key)}
            className="h-5 w-5 rounded-full transition-transform hover:scale-110"
            style={{ background: tg.color, boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.1)" }}
          />
        ))}
        {allowCustomColor && (
          <label
            title={t("plannerCustomColor")}
            aria-label={t("plannerCustomColor")}
            className="relative h-5 w-5 rounded-full cursor-pointer transition-transform hover:scale-110 shrink-0"
            style={{
              background: "conic-gradient(#d9534f, #e89b4a, #f2d94e, #5fa98c, #477680, #8a6fb0, #d9534f)",
              boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.15)",
            }}
          >
            <input
              type="color"
              data-tour="planner-color"
              defaultValue={color ?? DEFAULT_NOTE_COLOR}
              onChange={(e) => onColor?.(e.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
        )}
      </div>
      <div className="flex items-center justify-between">
        <InteractionButton type="button" onClick={onDelete} className="text-[11px] font-medium" style={{ color: "var(--color-danger)" }}>
          {t("delete")}
        </InteractionButton>
        <InteractionButton type="button" data-tour="planner-save" onClick={onDone} className="text-[11px] font-medium" style={{ color: "var(--color-primary)" }}>
          {t("save")}
        </InteractionButton>
      </div>
    </div>
  );
}

function WeekMarker({ icon, size = 22 }: { icon: PlannerWeekIcon; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icon === "check" && <path d="m6 12 4 4 8-8" />}
    {icon === "x" && <path d="m8 8 8 8m0-8-8 8" />}
    {icon === "heart" && <path fill="currentColor" stroke="none" d="M12 20S3 14 3 8a4.5 4.5 0 0 1 9-1 4.5 4.5 0 0 1 9 1c0 6-9 12-9 12Z" />}
    {icon === "skull" && <>
      <path fill="currentColor" stroke="none" d="M6 3h12v3h3v9h-3v6H6v-6H3V6h3Z" />
      <path stroke="var(--color-surface)" strokeWidth={3} strokeLinecap="butt" d="M6 10h3m6 0h3m-8 7v4m4-4v4" />
    </>}
  </svg>;
}

function WeekCard({
  weekNumber,
  editing,
  showEditing,
  weekStrike,
  onWeekStrike,
  weekIcon,
  onWeekIcon,
  canComplete,
  doneColor,
  onWeekDone,
  label,
  range,
  notes,
  autoItems,
  dayDates,
  orderedDays,
  autoEdits,
  isActiveWeek,
  isCurrentWeek,
  activeDay,
  onSetTarget,
  onAdd,
  onUpdate,
  onDelete,
  onToggleDone,
  onToggleAutoDone,
  onHideAuto,
  onRetagAuto,
}: {
  weekNumber: number;
  editing?: EditingByTarget;
  showEditing?: (target: string) => void;
  weekStrike: PlannerWeekStrike;
  onWeekStrike: (strike: PlannerWeekStrike) => void;
  weekIcon: PlannerWeekIcon;
  onWeekIcon: (icon: PlannerWeekIcon) => void;
  canComplete: boolean;
  doneColor?: string;
  onWeekDone: (color: string | null) => void;
  label: string;
  range: string;
  notes: PlannerNote[];
  autoItems: AutoItem[];
  dayDates: (string | null)[];
  /** weekday indices (0=Sun..6=Sat) in the order this semester's weeks flow */
  orderedDays: number[];
  autoEdits: Record<string, PlannerAutoEdit>;
  isActiveWeek: boolean;
  isCurrentWeek: boolean;
  activeDay: number | null | undefined;
  onSetTarget: (day: number | null) => void;
  onAdd: (day: number | null, text: string) => void;
  onUpdate: (id: string, patch: Partial<PlannerNote>) => void;
  onDelete: (id: string) => void;
  onToggleDone: (id: string) => void;
  onToggleAutoDone: (id: string) => void;
  onHideAuto: (id: string) => void;
  onRetagAuto: (id: string, tag: string) => void;
}) {
  const { t } = useT();
  const [controlsOpen, setControlsOpen] = useState(false);
  const [strikePickerOpen, setStrikePickerOpen] = useState(false);
  const strikeLabels = { none: "plannerStrikeNone", corners: "plannerStrikeCorners", right: "plannerStrikeRight", left: "plannerStrikeLeft" } as const;
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const iconOptions = ["check", "x", "heart", "skull"] as const;
  const iconLabels = { check: "plannerIconCheck", x: "plannerIconX", heart: "plannerIconHeart", skull: "plannerIconSkull" } as const;
  const [chosenColor, setChosenColor] = useState("#5fa98c");
  const [editNoteId, setEditNoteId] = useState<string | null>(null);
  const [editAutoId, setEditAutoId] = useState<string | null>(null);

  const general = notes.filter((n) => n.day == null);
  const visibleAuto = autoItems.filter((a) => !autoEdits[a.id]?.hidden);
  const wholeWeekActive = isActiveWeek && activeDay == null;

  // Whole-week shading: a holiday/exam/quiz added to the whole week tints the
  // whole card (translucent overlay layered over the card's own surface).
  const weekShade = shadeImage(general);
  const completed = canComplete && !!doneColor;

  const activeRing = { outline: "1px dashed var(--color-primary)", outlineOffset: 2, borderRadius: 8 };

  const renderNote = (n: PlannerNote) => {
    // Virtual holiday notes are read-only — no edit, delete, or done toggle.
    if (n.id.startsWith("holiday-")) {
      return (
        <span
          key={n.id}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs max-w-full"
          style={{ background: `${n.color}1A`, border: "1px solid transparent" }}
        >
          <span
            className="h-2 w-2 rounded-full shrink-0"
            style={{ background: n.color }}
          />
          <span className="truncate" style={{ color: n.color, fontWeight: 500 }}>
            {n.text}
          </span>
        </span>
      );
    }
    // A deadline-type chip on a specific day can carry an optional time.
    const canHaveTime = !!(n.tag && REMINDER_TAGS.has(n.tag) && n.day != null);
    if (editNoteId === n.id) {
      // Every note — tagged or not, whole-week (day == null) or dated — edits
      // through the same panel so colours + Delete + Save are always present.
      // (Previously tagless notes fell back to a bare input with no actions, so
      // whole-week notes couldn't be recoloured, deleted, or saved.) The Time
      // picker still only appears for a deadline chip on a specific day.
      return (
        <TagEditor
          key={n.id}
          text={n.text}
          allowRename
          onText={(v) => onUpdate(n.id, { text: v.trim() || n.text })}
          onPick={(tag, color) => onUpdate(n.id, { tag, color })}
          onDone={() => setEditNoteId(null)}
          onDelete={() => { onDelete(n.id); setEditNoteId(null); }}
          showTime={canHaveTime}
          time={n.dueTime ?? null}
          onTime={(v) => onUpdate(n.id, { dueTime: v })}
          allowCustomColor
          color={n.color}
          onColor={(color) => onUpdate(n.id, { color })}
        />
      );
    }
    return <PlannerNoteChip key={n.id} note={n} editors={editing?.[n.id]} canHaveTime={canHaveTime}
      onToggleDone={() => onToggleDone(n.id)} onEdit={() => { setEditNoteId(n.id); showEditing?.(n.id); }}
      onDelete={() => onDelete(n.id)} />;
  };

  const renderAuto = (a: AutoItem) => {
    const override = autoEdits[a.id]?.tag;
    const color = (override && tagColorOf(override)) || typeColor(a.type);
    const autoDone = !!autoEdits[a.id]?.done;
    if (editAutoId === a.id) {
      return (
        <TagEditor
          key={a.id}
          text={a.name}
          allowRename={false}
          onText={() => {}}
          onPick={(tag) => onRetagAuto(a.id, tag)}
          onDone={() => setEditAutoId(null)}
          onDelete={() => { onHideAuto(a.id); setEditAutoId(null); }}
        />
      );
    }
    return (
      <span
        key={a.id}
        className="group/auto inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs max-w-full min-w-0"
        style={{ background: `${color}14`, border: `1px dashed ${color}66` }}
        title={`${a.name} · ${a.course}`}
      >
        <InteractionButton
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggleAutoDone(a.id); }}
          aria-label={t("plannerToggleDone")}
          aria-pressed={autoDone}
          className="h-3.5 w-3.5 rounded-full shrink-0 inline-flex items-center justify-center transition-colors"
          style={autoDone ? { background: color, border: `1px solid ${color}` } : { border: `1.5px solid ${color}` }}
        >
          {autoDone && <Check size={9} color="#fff" strokeWidth={3} />}
        </InteractionButton>
        {EXAM_TYPES.includes(a.type) ? (
          <GraduationCap size={11} className="shrink-0" style={{ color }} />
        ) : (
          <ClipboardList size={11} className="shrink-0" style={{ color }} />
        )}
        <span
          onClick={(e) => { e.stopPropagation(); setEditAutoId(a.id); }}
          className="cursor-pointer truncate min-w-0"
          style={{ color: "var(--color-ink)", textDecoration: autoDone ? "line-through" : "none", opacity: autoDone ? 0.5 : 1 }}
        >
          {a.name}
        </span>
        {/* Shrinks + truncates (full text stays in the chip's title) so a long
            course name can't push the chip past its day cell. */}
        <span className="text-[10px] truncate min-w-0 shrink-[2]" style={{ color: "var(--color-muted)", opacity: autoDone ? 0.5 : 1 }}>· {a.course}</span>
        <InteractionButton
          type="button"
          onClick={(e) => { e.stopPropagation(); onHideAuto(a.id); }}
          // See the note chip's X above: kept untappable on touch so an auto
          // item never vanishes from a stray tap — only via the edit panel.
          className="opacity-0 pointer-events-none group-hover/auto:opacity-100 group-hover/auto:pointer-events-auto transition-opacity shrink-0"
          aria-label={t("plannerRemoveFromView")}
        >
          <X size={11} style={{ color: "var(--color-muted)" }} />
        </InteractionButton>
      </span>
    );
  };

  return (
    <Card
      padding="p-6"
      className="relative min-h-[160px]"
      style={{
        outline: isActiveWeek ? "2px solid var(--color-brass)" : "none",
        outlineOffset: 2,
        backgroundImage: completed ?  `linear-gradient(${doneColor}30, ${doneColor}30)` : weekShade,
      }}
      {...(isCurrentWeek ? { "data-havi-role": "current-week" } : {})}
    >
      <InteractionButton onClick={() => onSetTarget(null)} className="block w-full text-start mb-4 pe-10">
        <div className="font-display text-base" style={{ color: "var(--color-ink)" }}>{label}</div>
        {range && <div className="text-xs mt-0.5" style={{ color: "var(--color-muted)" }}>{range}</div>}
      </InteractionButton>

      {canComplete && <div className="absolute end-3 top-1/2 -translate-y-1/2 z-10 flex items-center gap-1">
        <InteractionButton type="button" aria-expanded={controlsOpen} aria-label={t(controlsOpen ? "plannerHideControls" : "plannerShowControls")}
          title={t(controlsOpen ? "plannerHideControls" : "plannerShowControls")} onClick={() => setControlsOpen((open) => !open)}
          className="flex h-7 w-5 items-center justify-center"
          style={{ color: "var(--color-muted)", background: "transparent" }}>
          {controlsOpen ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
        </InteractionButton>
        <PopoverPanel open={controlsOpen} className="flex flex-col items-center gap-3">
        <InteractionButton type="button" aria-pressed={completed}
          aria-label={t(completed ? "plannerUndoWeekDone" : "plannerMarkWeekDone")}
          title={t(completed ? "plannerUndoWeekDone" : "plannerMarkWeekDone")}
          onClick={() => onWeekDone(completed ? null : chosenColor)}
          className="flex h-8 w-8 items-center justify-center rounded-full border"
          style={{ color: "var(--color-ink)", borderColor: "var(--color-border)", background: "var(--color-surface)" }}>
          {completed ? <X size={14} /> : <Check size={14} />}
        </InteractionButton>
        <label className="relative block h-6 w-6 rounded-full overflow-hidden border cursor-pointer"
          title={t("plannerWeekColor")}
          style={{ background: doneColor ?? chosenColor, borderColor: "var(--color-border)" }}>
          <input type="color" aria-label={t("plannerWeekColor")} value={doneColor ?? chosenColor}
            className="absolute inset-0 h-full w-full opacity-0 cursor-pointer" onInput={(e) => {
              setChosenColor(e.currentTarget.value);
              if (completed) onWeekDone(e.currentTarget.value);
            }} />
        </label>
        <InteractionButton type="button" aria-label={t("plannerChooseIcon")} title={t("plannerChooseIcon")}
          onClick={() => setIconPickerOpen(true)}
          className="flex h-8 w-8 items-center justify-center rounded-full border"
          style={{ background: "var(--color-surface)", color: doneColor ?? chosenColor, borderColor: "var(--color-border)" }}>
          <WeekMarker icon={weekIcon} size={15} />
        </InteractionButton>
        <InteractionButton type="button" aria-label={t("plannerChooseStrike")} title={t("plannerChooseStrike")} onClick={() => setStrikePickerOpen(true)}
          className="flex h-8 w-8 items-center justify-center rounded-full border"
          style={{ background: "var(--color-surface)", color: "var(--color-muted)", borderColor: "var(--color-border)" }}><Slash size={15} /></InteractionButton>
        </PopoverPanel>
      </div>}
      <Modal open={strikePickerOpen && canComplete} onClose={() => setStrikePickerOpen(false)} title={t("plannerChooseStrike")}>
        <div className="grid grid-cols-2 gap-3">
          {(["none", "corners", "right", "left"] as const).map((strike) => <InteractionButton key={strike} type="button"
            aria-pressed={weekStrike === strike} onClick={() => { onWeekStrike(strike); setStrikePickerOpen(false); }}
            className="rounded-xl border p-3 text-xs" style={{ borderColor: weekStrike === strike ? "var(--color-primary)" : "var(--color-border)", color: "var(--color-ink)" }}>
            <svg viewBox="0 0 100 80" className="h-16 w-full mb-2" fill="none" stroke="currentColor" strokeWidth="1">
              <rect x="1" y="1" width="98" height="78" rx="10" opacity="0.3" />
              {strike === "corners" && <path d="M1 1 50 40M99 1 50 40M1 79 50 40M99 79 50 40" opacity="0.5" />}
              {strike === "right" && <path d="M99 1 1 79" opacity="0.5" />}
              {strike === "left" && <path d="M1 1 99 79" opacity="0.5" />}
              <circle cx="50" cy="40" r="8" fill="var(--color-surface)" />
            </svg>{t(strikeLabels[strike])}
          </InteractionButton>)}
        </div>
      </Modal>
      <Modal open={iconPickerOpen && canComplete} onClose={() => setIconPickerOpen(false)} title={t("plannerChooseIcon")}>
        <div className="flex justify-center gap-3">
          {iconOptions.map((icon) => {
            return <InteractionButton key={icon} type="button" aria-label={t(iconLabels[icon])} title={t(iconLabels[icon])}
              aria-pressed={weekIcon === icon} onClick={() => { onWeekIcon(icon); setIconPickerOpen(false); }}
              className="flex h-12 w-12 items-center justify-center rounded-full border"
              style={{ color: doneColor ?? chosenColor, borderColor: weekIcon === icon ? "var(--color-primary)" : "var(--color-border)", background: "var(--color-surface)" }}>
              <WeekMarker icon={icon} />
            </InteractionButton>;
          })}
        </div>
      </Modal>
      {completed && weekStrike !== "none" && <svg className="absolute inset-0 h-full w-full pointer-events-none rounded-3xl" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={weekStrike === "corners" ? "M0 0 50 50M100 0 50 50M0 100 50 50M100 100 50 50" : weekStrike === "right" ? "M100 0 0 100" : "M0 0 100 100"}
          fill="none" stroke={doneColor} strokeWidth="1.2" vectorEffect="non-scaling-stroke" opacity="0.45" />
      </svg>}
      {completed && <div className="absolute inset-0 flex items-center justify-center pointer-events-none" role="img" aria-label={t("plannerWeekDone")}>
        <span className="flex h-10 w-10 items-center justify-center rounded-full border"
          style={{ background: `color-mix(in srgb, var(--color-surface) 90%, ${doneColor})`, borderColor: `color-mix(in srgb, ${doneColor} 25%, transparent)`, color: doneColor }}>
          <span style={{ opacity: 0.7 }}><WeekMarker icon={weekIcon} /></span>
        </span>
      </div>}
      {/* Dim completed content without filtering the whole scrolling subtree.
          Fractional blur can leave compositing artifacts in iPad WebViews. */}
      <div className={`${canComplete ? (controlsOpen ? "pe-12" : "pe-4") : ""} transition-opacity duration-200`}
        inert={completed} style={{ opacity: completed ? 0.75 : 1 }}>

      {/* Whole week: general (undated) notes + whole-week add. Dated items now
          land on their exact day row below, never here. */}
      <div className="mb-3">
        <InteractionButton
          type="button"
          onClick={() => onSetTarget(null)}
          className="block text-[10px] font-semibold uppercase tracking-wide mb-1.5"
          style={{ color: wholeWeekActive ? "var(--color-primary)" : "var(--color-muted)" }}
        >
          {t("plannerWholeWeek")}
        </InteractionButton>
        <div className="flex flex-wrap items-center gap-1.5 p-0.5" style={{ ...(wholeWeekActive ? activeRing : undefined),
          outline: editing?.[`week:${weekNumber}`]?.[0] ? `1px solid ${editorMarkColor(editing[`week:${weekNumber}`][0])}` : undefined }}>
          <EditingMarks editors={editing?.[`week:${weekNumber}`]} />
          {general.map(renderNote)}
          <DayAddInput placeholder={t("plannerDayAdd")} onFocus={() => { onSetTarget(null); showEditing?.(`week:${weekNumber}`); }}
            onTyping={() => showEditing?.(`week:${weekNumber}`)} onAdd={(text) => onAdd(null, text)} />
        </div>
      </div>

      {/* Days of the week — each shows its calendar date + any items due that day */}
      <PlannerDayGrid>
        {orderedDays.map((d) => {
          const dayNotes = notes.filter((n) => n.day === d);
          const dayAuto = visibleAuto.filter((a) => a.day === d);
          const dayActive = isActiveWeek && activeDay === d;
          const date = dayDates[d];
          // Per-day shading: a holiday/exam/quiz on this day tints its cell.
          const dayShade = shadeImage(dayNotes);
          const target = `day:${weekNumber}:${d}`;
          const editors = editing?.[target];
          return <PlannerDayRow key={d} day={d} date={date} active={dayActive} backgroundImage={dayShade} editors={editors}
            activeStyle={activeRing} onSelect={() => onSetTarget(d)} onFocus={() => { onSetTarget(d); showEditing?.(target); }}
            onTyping={() => showEditing?.(target)} onAdd={(text) => onAdd(d, text)}>
            {dayAuto.map(renderAuto)}
            {dayNotes.map(renderNote)}
          </PlannerDayRow>;
        })}
      </PlannerDayGrid>
      </div>
    </Card>
  );
}
