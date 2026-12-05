import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyOwnPlanner, copySharedPlanner, COPY_ITEM_LIMIT } from '../src/lib/plannerCopy';
import type { Course, PlannerData, Semester } from '../src/types';

// A term that starts on Sunday 2026-09-06 and runs five full weeks.
const semester = { startDate: '2026-09-06', endDate: '2026-10-10', weeks: 5, finalsWeeks: 0, calendarType: 'gregorian' } as unknown as Semester;
const course = (components: Partial<Course['components'][number]>[]) => ({
  id: 'c1', name: 'Physics', creditHours: 3,
  components: components.map((c, i) => ({ id: `k${i}`, name: `Item ${i}`, type: 'assignment', weight: 10, unit: 'percent', total: 100, score: null, date: null, ...c })),
}) as unknown as Course;
const empty: PlannerData = { notes: [], strokes: [], highlights: [], autoEdits: {} };

test('own planner: notes, dated course items and week marks become the shared planner content', () => {
  const planner: PlannerData = {
    ...empty,
    notes: [
      { id: 'n1', week: 2, day: 3, text: 'Study group', color: '#477680', done: true, dueTime: '18:30' },
      { id: 'n2', week: 1, text: 'Read chapter 1', color: '#b8975a', tag: 'tagDeadline' },
    ],
    autoEdits: { k1: { hidden: true }, k2: { tag: 'tagQuiz', done: true } },
    completedWeeks: { 'week:0': '#5fa98c', '2026-09-06:2026-10-10:2026-09-13': '#d9534f' },
    weekIcons: { 'week:2': 'heart' },
  };
  const courses = [course([
    { type: 'final', date: '2026-09-16', name: 'Final' },      // Wednesday of week 2
    { type: 'assignment', date: '2026-09-17', name: 'Hidden' }, // hidden in the own planner
    { type: 'midterm', date: '2026-09-20', name: 'Midterm' },   // Sunday of week 3, retagged and done
    { type: 'quiz', date: null, name: 'No date' },              // not on the planner
    { type: 'quiz', date: '2027-01-01', name: 'Outside' },      // outside the term
  ])];
  const copy = copyOwnPlanner({ semester, courses, planner });
  assert.deepEqual(copy.items, [
    { week: 2, day: 3, text: 'Study group', tag: null, color: '#477680', done: true, dueTime: '18:30' },
    { week: 1, day: null, text: 'Read chapter 1', tag: 'tagDeadline', color: '#b8975a', done: false, dueTime: null },
    { week: 2, day: 3, text: 'Final · Physics', tag: 'tagExam', color: '#d9534f', done: false, dueTime: null },
    { week: 3, day: 0, text: 'Midterm · Physics', tag: 'tagQuiz', color: '#e89b4a', done: true, dueTime: null },
  ]);
  // The older date-based key is read and stored under the shared planner's key.
  assert.deepEqual(copy.marks, { completedWeeks: { 'week:0': '#5fa98c', 'week:1': '#d9534f' }, weekIcons: { 'week:2': 'heart' } });
});

test('own planner: items outside the weeks are left out and the server limit is kept', () => {
  const notes = Array.from({ length: COPY_ITEM_LIMIT + 50 }, (_, i) => ({ id: `n${i}`, week: 1, day: 1, text: `Task ${i}`, color: '#477680' }));
  notes.push({ id: 'late', week: 9, day: 1, text: 'Past the term', color: '#477680' });
  notes.push({ id: 'blank', week: 1, day: 1, text: '   ', color: '#477680' });
  const copy = copyOwnPlanner({ semester, courses: [], planner: { ...empty, notes } });
  assert.equal(copy.items.length, COPY_ITEM_LIMIT);
  assert.ok(copy.items.every((item) => item.week === 1 && item.text.trim()));
  assert.deepEqual(copy.marks, {});
});

test('shared planner: its items and marks are copied as they are', () => {
  const planner: PlannerData = {
    ...empty,
    notes: [{ id: 'a', week: 4, day: 6, text: 'Lab report', color: '#8a6fb0', tag: 'tagAssignment', done: false, dueTime: null }],
    weekStrikes: { 'week:3': 'corners' },
  };
  const copy = copySharedPlanner({ semester: { ...semester, includeUniversityHolidays: false }, planner });
  assert.deepEqual(copy.items, [{ week: 4, day: 6, text: 'Lab report', tag: 'tagAssignment', color: '#8a6fb0', done: false, dueTime: null }]);
  assert.deepEqual(copy.marks, { weekStrikes: { 'week:3': 'corners' } });
});
