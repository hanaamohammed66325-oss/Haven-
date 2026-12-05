"use client";
import { InteractionButton } from "@/components/motion/Interaction";

import { Suspense, useState, useEffect, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, BookOpen } from "@/components/motion/icons";
import { useStore } from "@/store";
import { useT, usePageTitle } from "@/i18n";
import { useUndo } from "@/components/UndoManager";
import { Card } from "@/components/Card";
import { CoursePanel } from "@/components/CoursePanel";
import { AddCourseModal } from "@/components/AddCourseModal";
import { PremiumGate } from "@/components/PremiumGate";
import { useSubscription } from "@/lib/subscription";
import { canAddCourse } from "@/lib/premium";
import { courseReviewFields, type CourseReviewField } from "@/components/GpaMismatchReview";

type CourseReviewEdit = { id: string; field: CourseReviewField };

function CourseReviewLink({ onOpen }: { onOpen: (request: CourseReviewEdit) => void }) {
  const params = useSearchParams();
  const id = params.get("gpaCourse");
  const field = courseReviewFields.find((item) => item === params.get("gpaField"));
  useEffect(() => {
    if (!id || !field) return;
    onOpen({ id, field });
    const url = new URL(window.location.href);
    url.searchParams.delete("gpaCourse");
    url.searchParams.delete("gpaField");
    window.history.replaceState(window.history.state, "", url);
  }, [id, field, onOpen]);
  return null;
}

export default function CoursesPage() {
  const { t } = useT();
  usePageTitle("nav_courses");
  const { hydrated, courses, addCourse, deleteCourse, softDeleteCourse, restoreCourse, historicalReadOnly } = useStore();
  const { undoableDelete } = useUndo();
  const { sub, profile } = useSubscription();
  const [adding, setAdding] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);
  const [reviewEdit, setReviewEdit] = useState<CourseReviewEdit | null>(null);

  // Soft-delete + a shared undo toast: the course leaves the list at once, but
  // the cloud delete only lands after the undo window closes.
  const handleDeleteCourse = useCallback((id: string) => {
    const removed = softDeleteCourse(id);
    if (!removed) return;
    undoableDelete({
      message: t("courseDeleted", { name: removed.name }),
      onUndo: () => restoreCourse(removed),
      onCommit: () => deleteCourse(removed.id),
    });
  }, [softDeleteCourse, restoreCourse, deleteCourse, undoableDelete, t]);

  const canAdd = canAddCourse(profile, sub, courses.length);

  useEffect(() => {
    if (!hydrated) return;
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (!hash) return;
    const el = document.getElementById(hash);
    if (!el) return;
    const id = window.setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("haven-target");
      window.setTimeout(() => el.classList.remove("haven-target"), 1600);
    }, 80);
    return () => window.clearTimeout(id);
  }, [hydrated]);

  if (!hydrated) return <div className="h-40" />;

  return (
    <div className="haven-fade-in">
      {!historicalReadOnly && <Suspense fallback={null}><CourseReviewLink onOpen={setReviewEdit} /></Suspense>}
      <div className="flex flex-col items-start gap-4 md:flex-row md:items-center md:justify-between mb-2">
        <h1 className="font-display text-[34px] leading-tight" style={{ color: "var(--color-ink)" }}>
          {t("nav_courses")}
        </h1>
        <InteractionButton
          data-tour="add-course"
          onClick={() => (canAdd ? setAdding(true) : setGateOpen(true))}
          className="haven-btn shrink-0 inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-medium"
        >
          <Plus size={17} />
          {t("addCourse")}
        </InteractionButton>
      </div>
      <p className="text-[15px] mb-12" style={{ color: "var(--color-muted)" }}>
        {t("coursesSubtitle")}
      </p>

      {courses.length === 0 ? (
        <Card className="flex flex-col items-center justify-center text-center py-16">
          <div
            className="flex items-center justify-center rounded-2xl mb-4"
            style={{ width: 56, height: 56, background: "var(--color-primary-soft)", color: "var(--color-primary)" }}
          >
            <BookOpen size={24} />
          </div>
          <h3 className="font-display text-xl mb-2" style={{ color: "var(--color-ink)" }}>{t("emptyTitle")}</h3>
          <p className="max-w-sm text-[15px]" style={{ color: "var(--color-muted)" }}>{t("emptyHint")}</p>
        </Card>
      ) : (
        <div className="flex flex-col gap-8">
          {courses.map((c, i) => (
            <div key={c.id} id={c.id} className="haven-fade-up scroll-mt-8" style={{ animationDelay: `${0.06 + i * 0.07}s` }}>
              <CoursePanel course={c} onDeleteCourse={handleDeleteCourse}
                reviewField={reviewEdit?.id === c.id && !historicalReadOnly ? reviewEdit.field : undefined}
                onReviewClose={() => setReviewEdit(null)} />
            </div>
          ))}
        </div>
      )}

      <AddCourseModal
        open={adding}
        onClose={() => setAdding(false)}
        onSubmit={addCourse}
      />

      <PremiumGate open={gateOpen} onClose={() => setGateOpen(false)} feature="course" />
    </div>
  );
}
