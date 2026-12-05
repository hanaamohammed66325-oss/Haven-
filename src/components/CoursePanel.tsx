"use client";
import { InteractionButton } from "@/components/motion/Interaction";

import { useEffect, useState } from "react";
import { Plus, Trash2, Target, Pencil, Sparkles } from "@/components/motion/icons";
import { Card } from "./Card";
import { GradeBadge } from "./GradeBadge";
import { AttendanceSection } from "./AttendanceSection";
import { WeeklySessions } from "./WeeklySessions";
import { AddItemModal } from "./AddItemModal";
import { AddCourseModal } from "./AddCourseModal";
import { CourseCurveSection } from "./CourseCurveSection";
import { BoundedNumberInput } from "./BoundedNumberInput";
import { useStore, useScheme } from "@/store";
import { useT } from "@/i18n";
import { useUndo } from "./UndoManager";
import {
  courseCurrentPct,
  weightsTotal,
  weightsComplete,
  finalAdvice,
  pendingFinal,
} from "@/lib/grades";
import { creditHoursLabel, isolate } from "@/lib/format";
import { courseCutoffs, courseScheme } from "@/lib/curves";
import type { Course, GradeComponent } from "@/types";
import type { CourseReviewField } from "./GpaMismatchReview";

export function CoursePanel({ course, onDeleteCourse, reviewField, onReviewClose }: {
  course: Course;
  onDeleteCourse?: (id: string) => void;
  reviewField?: CourseReviewField;
  onReviewClose?: () => void;
}) {
  const { t, lang } = useT();
  const { attendanceEnabled, addComponent, updateComponent, deleteComponent, softDeleteComponent, restoreComponent, deleteCourse, updateCourse, setCourseRepeat, setCourseGpaExcluded } = useStore();
  const baseScheme = useScheme();
  // The course's own cutoffs when it's graded on the cohort average.
  const scheme = courseScheme(course, baseScheme);
  const curve = course.official ? null : courseCutoffs(course, baseScheme);
  const { undoableDelete } = useUndo();
  const [addingItem, setAddingItem] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingItem, setEditingItem] = useState<GradeComponent | null>(null);
  const [autoFilling, setAutoFilling] = useState(false);
  useEffect(() => { if (reviewField) setEditing(true); }, [reviewField]);
  useEffect(() => {
    if (!editing || !reviewField) return;
    const focusField = () => {
      const credits = document.querySelector<HTMLInputElement>('[role="dialog"] [data-tour="course-credits"]');
      const dialog = credits?.closest('[role="dialog"]');
      if (!dialog) return false;
      const label = reviewField === "notCounted" ? t("pt_exclude") : t("rep_toggle");
      const target = reviewField === "courseHours" ? credits : Array.from(dialog.querySelectorAll("label"))
        .find((item) => item.textContent?.trim() === label)?.querySelector<HTMLInputElement>("input");
      if (!target) return false;
      target.focus();
      return true;
    };
    if (focusField()) return;
    const observer = new MutationObserver(() => { if (focusField()) observer.disconnect(); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [editing, reviewField, t]);

  const pct = courseCurrentPct(course);
  const used = weightsTotal(course);
  const left = Math.max(0, 100 - used);
  // Once the official result is in, there is no final left to plan for.
  const advice = course.official ? null : finalAdvice(course, scheme);
  // Only the final is left but the weights don't add up to 100%: any mark
  // asked for would be a guess, so ask to complete the weights instead.
  const finalNeedsWeights = !course.official && !advice && pendingFinal(course) != null && !weightsComplete(course);

  // Share of the FULL course (out of 100) that is actually graded — drives the
  // "provisional" note. Measured against 100, not just the weight defined so
  // far, so a lone graded quiz reads as provisional even before the rest of the
  // syllabus is entered (the grade itself is the best-case ceiling).
  const gradedPct = course.components
    .filter((c) => c.score != null && c.total > 0)
    .reduce((s, c) => s + (Number(c.weight) || 0), 0);

  const border = { borderColor: "var(--color-border)" };

  // Add three standard, fully-editable grade components in one click. Only
  // offered on an empty course, so a second click can't silently duplicate them
  // (and the in-flight guard blocks rapid double-clicks). All values are just
  // defaults — the student edits names/percentages/totals and fills scores later.
  const hasComponents = course.components.length > 0;
  const autofill = async () => {
    if (autoFilling || hasComponents) return;
    setAutoFilling(true);
    const defaults: Omit<GradeComponent, "id">[] = [
      { name: t("autofillQuiz"), type: "quiz", weight: 10, unit: "percent", total: 10, score: null, date: null },
      { name: t("autofillMidterm"), type: "midterm", weight: 20, unit: "percent", total: 20, score: null, date: null },
      { name: t("autofillFinal"), type: "final", weight: 40, unit: "percent", total: 40, score: null, date: null },
    ];
    try {
      // Sequential so they persist (and reload) in Quiz → Midterm → Final order.
      for (const c of defaults) {
        await addComponent(course.id, c);
      }
    } finally {
      setAutoFilling(false);
    }
  };

  // Celebrate when a saved score lands within 3 points of full (ratio >= 0.9).
  // Havi ignores anything below the threshold, so this can fire on every save.
  // Pass courseId so v5 targets THIS course's card, not the first one.
  const celebrateFor = (score: number | null | undefined, total: number) => {
    if (score != null && total > 0) {
      window.havi?.celebrate({ score, max: total, courseId: course.id });
    }
  };

  return (
    <Card
      padding="p-0"
      className="overflow-hidden"
      data-havi-role="course"
      data-havi-course-id={course.id}
      data-tour="course-panel"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 p-5 sm:p-8 border-b" style={border}>
        <div className="min-w-0">
          <h2 className="font-display text-xl truncate" style={{ color: "var(--color-ink)" }}>
            {course.name}
          </h2>
          <div className="flex items-center gap-2 mt-2.5 text-[13px]" style={{ color: "var(--color-muted)" }}>
            <span>{creditHoursLabel(course.creditHours, lang)}</span>
            {course.repeat && (
              <>
                <span>·</span>
                <span>{t("rep_tag")}</span>
              </>
            )}
            {course.gpaExcluded && (
              <>
                <span>·</span>
                <span>{t("pt_excludedBadge")}</span>
              </>
            )}
            <span>·</span>
            {/* Weights that don't add up to 100% are a warning, never a block. */}
            <span style={used > 100 ? { color: "var(--color-danger)" } : undefined}>
              {used > 100
                ? t("weightsOver", { used: round(used) })
                : used < 100
                  ? t("weightsUnassigned", { used: round(used), left: round(left) })
                  : t("weightsComplete", { used: round(used) })}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <GradeBadge scheme={scheme} pct={pct} size="lg" showDefaultNote gradedPct={gradedPct} showProvisional official={course.official} curve={curve?.status} />
          <InteractionButton
            onClick={() => setEditing(true)}
            className="rounded-lg p-2 transition-colors hover:bg-black/5"
            aria-label={t("editCourse")}
          >
            <Pencil size={16} style={{ color: "var(--color-muted)" }} />
          </InteractionButton>
          <InteractionButton
            onClick={() => (onDeleteCourse ?? deleteCourse)(course.id)}
            className="rounded-lg p-2 transition-colors hover:bg-black/5"
            aria-label={t("delete")}
          >
            <Trash2 size={16} style={{ color: "var(--color-muted)" }} />
          </InteractionButton>
        </div>
      </div>

      {/* Components */}
      <div className="p-5 sm:p-8">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 mb-6">
          <h3 className="haven-label" style={{ color: "var(--color-ink)" }}>{t("componentsHeading")}</h3>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <InteractionButton
              onClick={autofill}
              disabled={autoFilling || hasComponents}
              title={hasComponents ? t("autofillUsed") : undefined}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              style={{ borderColor: "var(--color-border)", color: "var(--color-muted)" }}
            >
              <Sparkles size={15} />
              {t("autofill")}
            </InteractionButton>
            <InteractionButton
              data-tour="add-component"
              onClick={() => setAddingItem(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
              style={{ background: "var(--color-primary-soft)", color: "var(--color-primary)" }}
            >
              <Plus size={15} />
              {t("addItem")}
            </InteractionButton>
          </div>
        </div>

        {course.components.length === 0 ? (
          <p className="text-sm py-4 text-center" style={{ color: "var(--color-muted)" }}>{t("noComponents")}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {course.components.map((comp) => (
              <ComponentRow
                key={comp.id}
                comp={comp}
                onScore={(score) => {
                  updateComponent(course.id, comp.id, { score });
                  celebrateFor(score, comp.total);
                }}
                onEdit={() => setEditingItem(comp)}
                onDelete={() => {
                  const removed = softDeleteComponent(course.id, comp.id);
                  if (!removed) return;
                  undoableDelete({
                    message: t("itemDeleted", { name: removed.name }),
                    onUndo: () => restoreComponent(course.id, removed),
                    onCommit: () => deleteComponent(course.id, comp.id),
                  });
                }}
              />
            ))}
          </div>
        )}

        <CourseCurveSection course={course} scheme={baseScheme} />

        {/* Final advice */}
        {advice && (
          <div
            data-tour="course-final"
            className="mt-6 rounded-xl p-6 flex gap-3"
            style={{ background: "var(--color-primary-soft)" }}
          >
            <Target size={18} className="shrink-0 mt-0.5" style={{ color: "var(--color-primary)" }} />
            <div className="text-sm" style={{ color: "var(--color-ink)" }}>
              <div className="font-semibold mb-1">{t("finalTitle")}</div>
              <ul className="space-y-1" style={{ color: "var(--color-muted)" }}>
                {advice.ceiling ? (
                  <li>{t("finalCeiling", { letter: isolate(advice.ceiling.letter), raw: advice.ceiling.raw, total: advice.finalTotal })}</li>
                ) : (
                  <li>{t("finalCeilingNone")}</li>
                )}
                {advice.passesAtZero ? (
                  <li>{t("finalSecured", { letter: isolate(advice.securedLetter) })}</li>
                ) : (
                  <li>{t("finalAvoidF", { raw: advice.avoidFraw, total: advice.finalTotal })}</li>
                )}
                {curve && curve.status !== "entered" && <li>{t("curve_finalApprox")}</li>}
              </ul>
            </div>
          </div>
        )}

        {finalNeedsWeights && (
          <div
            className="mt-6 rounded-xl p-6 flex gap-3"
            style={{ background: "var(--color-primary-soft)" }}
          >
            <Target size={18} className="shrink-0 mt-0.5" style={{ color: "var(--color-primary)" }} />
            <div className="text-sm min-w-0" style={{ color: "var(--color-ink)" }}>
              <div className="font-semibold mb-1">{t("finalTitle")}</div>
              <p style={{ color: "var(--color-muted)" }}>{t("finalWeightsIncomplete", { used: round(used) })}</p>
            </div>
          </div>
        )}
      </div>

      {/* Weekly sessions: timetable and lecture reminders use them too, so
          they show even with attendance tracking off. */}
      <WeeklySessions course={course} />

      {/* Attendance */}
      {attendanceEnabled && <AttendanceSection course={course} />}

      <AddItemModal
        open={addingItem}
        onClose={() => setAddingItem(false)}
        // Return the promise so the modal awaits the save, only closes on
        // success, and shows an error (staying open) on failure. Celebrate only
        // once the row is really in the store.
        onSubmit={async (c) => {
          const res = await addComponent(course.id, c);
          if (res.ok) celebrateFor(c.score, c.total);
          return res;
        }}
      />

      <AddItemModal
        open={editingItem != null}
        onClose={() => setEditingItem(null)}
        onSubmit={(c) => {
          if (editingItem) updateComponent(course.id, editingItem.id, c);
          celebrateFor(c.score, c.total);
        }}
        initial={editingItem ?? undefined}
      />

      <AddCourseModal
        open={editing}
        onClose={() => { setEditing(false); if (reviewField) onReviewClose?.(); }}
        onSubmit={({ repeat, gpaExcluded, ...data }) => {
          updateCourse(course.id, data);
          setCourseRepeat(course.id, repeat);
          setCourseGpaExcluded(course.id, gpaExcluded);
        }}
        initial={{
          name: course.name,
          creditHours: course.creditHours,
          attendanceLimit: course.attendanceLimit,
          ownLimit: course.ownLimit,
          repeat: course.repeat,
          gpaExcluded: course.gpaExcluded,
        }}
      />
    </Card>
  );
}

function ComponentRow({
  comp,
  onScore,
  onEdit,
  onDelete,
}: {
  comp: GradeComponent;
  onScore: (score: number | null) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useT();
  return (
    <div
      className="flex items-center gap-3 rounded-xl border px-3 py-2.5"
      style={{ borderColor: "var(--color-border)" }}
    >
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium truncate" style={{ color: "var(--color-ink)" }}>{comp.name}</div>
        <div className="text-xs" style={{ color: "var(--color-muted)" }}>
          {t(`type_${comp.type}` as const)} · {comp.weight}
          {comp.unit === "percent" ? t("unitPercent") : ` ${t("unitPoints")}`}
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <BoundedNumberInput
          value={comp.score}
          max={comp.total}
          onCommit={onScore}
          ariaLabel={t("itemScore")}
          className="w-14 rounded-lg border px-2 py-1 text-sm text-center outline-none transition-colors focus:border-[var(--color-primary)]"
          style={{ borderColor: "var(--color-border)" }}
        />
        <span className="text-sm" style={{ color: "var(--color-muted)" }}>/ {comp.total}</span>
      </div>
      <InteractionButton onClick={onEdit} className="rounded-lg p-1.5 transition-colors hover:bg-black/5 shrink-0" aria-label={t("editItem")}>
        <Pencil size={14} style={{ color: "var(--color-muted)" }} />
      </InteractionButton>
      <InteractionButton onClick={onDelete} className="rounded-lg p-1.5 transition-colors hover:bg-black/5 shrink-0" aria-label={t("delete")}>
        <Trash2 size={14} style={{ color: "var(--color-muted)" }} />
      </InteractionButton>
    </div>
  );
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
