// Arabic names for the demo semester, for a first-time student who has no data yet.

import type { AppData } from "@/types";

const AR: Record<string, string> = {
  "Calculus I": "تفاضل وتكامل ١", "Physics II": "فيزياء ٢", Programming: "برمجة", English: "لغة إنجليزية", Statistics: "إحصاء",
  "Quiz 1": "اختبار قصير ١", "Quiz 2": "اختبار قصير ٢", Midterm: "اختبار نصفي", "Final Exam": "اختبار نهائي", Assignments: "واجبات",
  "Lab Report": "تقرير المختبر", "Project 1": "مشروع ١", "Project 2": "مشروع ٢", "Essay 1": "مقال ١", Presentation: "عرض تقديمي", Homework: "واجب",
  "Review chapter 4": "مراجعة الفصل الرابع", "Submit lab report": "تسليم تقرير المختبر", "Group study — library": "مذاكرة جماعية في المكتبة",
  "Presentation prep": "التحضير للعرض", "Physics past papers": "نماذج فيزياء سابقة", "Submit CS project": "تسليم مشروع البرمجة", "Statistics quiz": "اختبار إحصاء قصير",
  "Demo Semester": "فصل تجريبي", "Computer Science": "علوم الحاسب",
};

export function localizeDemo(data: AppData, language: string): AppData {
  if (language !== "ar") return data;
  const ar = (s: string) => AR[s] ?? s;
  return {
    ...data,
    semester: { ...data.semester, name: ar(data.semester.name) },
    academic: { ...data.academic, major: ar(data.academic.major) },
    courses: data.courses.map((c) => ({ ...c, name: ar(c.name), components: c.components.map((x) => ({ ...x, name: ar(x.name) })) })),
    planner: { ...data.planner, notes: data.planner.notes.map((n) => ({ ...n, text: ar(n.text) })) },
  };
}
