/**
 * The starting content of a shared planner made as a copy of an existing one:
 * the student's own planner, or a shared planner they belong to. The copy is
 * made once; afterwards it is an ordinary shared planner, independent of its
 * source. Course exams and assignments that the own planner shows
 * automatically become ordinary items at their dates (Hanaa, 2026-12-06), so
 * later course changes do not reach the copy.
 */
import { toISODate } from "@/lib/dates";
import { weeksFromDates } from "@/lib/grades";
import type { Course, PlannerData, PlannerNote, Semester } from "@/types";
import type { SharedSemester } from "@/lib/sharedPlanner";

/** One item as shared_planner_create stores it. */
export interface CopiedItem {
  week: number;
  day: number | null;
  text: string;
  tag: string | null;
  color: string;
  done: boolean;
  dueTime: string | null;
}

export type CopiedMarks = Partial<Record<"completedWeeks" | "weekIcons" | "weekStrikes", Record<string, string>>>;

export interface PlannerCopy {
  items: CopiedItem[];
  marks: CopiedMarks;
}

/** The server keeps at most this many items per new planner. */
export const COPY_ITEM_LIMIT = 3000;
const TEXT_LIMIT = 300;
const MARK_KINDS = ["completedWeeks", "weekIcons", "weekStrikes"] as const;

// The own planner's automatic course items: the same colours and tags it shows.
const typeColor = (type: string) =>
  type === "final" || type === "midterm" ? "#d9534f" : type === "quiz" ? "#e89b4a" : type === "project" ? "#8a6fb0" : "#477680";
const typeTag = (type: string) =>
  type === "final" || type === "midterm" ? "tagExam" : type === "quiz" ? "tagQuiz" : type === "assignment" || type === "project" ? "tagAssignment" : null;
const TAG_COLORS: Record<string, string> = {
  tagExam: "#d9534f", tagQuiz: "#e89b4a", tagAssignment: "#477680", tagDeadline: "#b8975a", tagHoliday: "#5fa98c",
};

const localDate = (iso: string) => new Date(`${iso}T00:00:00`);

/** The planner's week cards: the same span the own planner shows. */
function weekStarts(semester: Pick<Semester, "startDate" | "endDate"> & Partial<Semester>): Date[] {
  const start = localDate(semester.startDate);
  if (Number.isNaN(+start)) return [];
  const count = Math.max(1, Math.min(40, weeksFromDates(semester as Semester)));
  return Array.from({ length: count }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i * 7));
}

const noteItem = (n: PlannerNote): CopiedItem => ({
  week: n.week,
  day: n.day ?? null,
  text: n.text.slice(0, TEXT_LIMIT),
  tag: n.tag ?? null,
  color: n.color,
  done: !!n.done,
  dueTime: n.dueTime ?? null,
});

const valid = (item: CopiedItem, weeks: number) =>
  item.text.trim() !== "" && Number.isInteger(item.week) && item.week >= 1 && item.week <= weeks
  && (item.day === null || (Number.isInteger(item.day) && item.day >= 0 && item.day <= 6));

/** Week marks under the shared planner's keys ("week:<index>"). */
function copyMarks(planner: PlannerData, weeks: Date[], semester: Pick<Semester, "startDate" | "endDate">): CopiedMarks {
  const marks: CopiedMarks = {};
  for (const kind of MARK_KINDS) {
    const source = planner[kind] as Record<string, string> | undefined;
    if (!source) continue;
    const out: Record<string, string> = {};
    weeks.forEach((start, index) => {
      // The own planner also reads an older key made of the term's dates and the week's start.
      const value = source[`week:${index}`] ?? source[`${semester.startDate}:${semester.endDate}:${toISODate(start)}`];
      if (typeof value === "string" && value) out[`week:${index}`] = value;
    });
    if (Object.keys(out).length) marks[kind] = out;
  }
  return marks;
}

/** A copy of the student's own planner: notes, dated course items and week marks. */
export function copyOwnPlanner(args: { semester: Semester; courses: Course[]; planner: PlannerData; separator?: string }): PlannerCopy {
  const { semester, courses, planner } = args;
  const weeks = weekStarts(semester);
  const items: CopiedItem[] = planner.notes.map(noteItem);
  const ranges = weeks.map((start) => [toISODate(start), toISODate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6))]);
  for (const course of courses) {
    for (const component of course.components) {
      if (!component.date) continue;
      const edit = planner.autoEdits?.[component.id];
      if (edit?.hidden) continue;
      const index = ranges.findIndex(([from, to]) => component.date! >= from && component.date! <= to);
      if (index < 0) continue;
      const tag = edit?.tag ?? typeTag(component.type);
      items.push({
        week: index + 1,
        day: localDate(component.date).getDay(),
        text: `${component.name}${args.separator ?? " · "}${course.name}`.slice(0, TEXT_LIMIT),
        tag,
        color: (edit?.tag && TAG_COLORS[edit.tag]) || typeColor(component.type),
        done: !!edit?.done,
        dueTime: null,
      });
    }
  }
  return { items: items.filter((item) => valid(item, weeks.length)).slice(0, COPY_ITEM_LIMIT), marks: copyMarks(planner, weeks, semester) };
}

/** A copy of a shared planner: its items and week marks. */
export function copySharedPlanner(args: { semester: SharedSemester; planner: PlannerData }): PlannerCopy {
  const weeks = weekStarts(args.semester);
  const items = args.planner.notes.map(noteItem).filter((item) => valid(item, weeks.length)).slice(0, COPY_ITEM_LIMIT);
  return { items, marks: copyMarks(args.planner, weeks, args.semester) };
}
