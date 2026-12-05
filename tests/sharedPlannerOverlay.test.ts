import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlayLocalPlanner, type LocalPlannerChanges } from '../src/lib/sharedPlannerOverlay';
import type { PlannerData, PlannerNote } from '../src/types';

const note = (id: string, text: string): PlannerNote => ({ id, week: 1, day: 0, text, color: '#477680' });
const planner = (notes: PlannerNote[], marks: Partial<PlannerData> = {}): PlannerData =>
  ({ notes, strokes: [], highlights: [], autoEdits: {}, completedWeeks: {}, weekIcons: {}, weekStrikes: {}, ...marks });
const local = (changes: Partial<Record<keyof LocalPlannerChanges, string[]>> = {}): LocalPlannerChanges => ({
  items: new Set(changes.items), marks: new Set(changes.marks), hidden: new Set(changes.hidden), shownAsTemp: new Set(changes.shownAsTemp),
});
const texts = (data: PlannerData) => data.notes.map((n) => `${n.id}=${n.text}`);

test("another member's edits show while this member is typing in a different item", () => {
  const screen = planner([note('a', 'mine, still typing'), note('b', 'old')]);
  const server = planner([note('a', 'mine'), note('b', 'theirs')]);
  assert.deepEqual(texts(overlayLocalPlanner(server, screen, local({ items: ['a'] }))), ['a=mine, still typing', 'b=theirs']);
});

test('items nobody here touched follow the server: additions and deletions by others', () => {
  const screen = planner([note('a', 'x'), note('gone', 'deleted by another member')]);
  const server = planner([note('a', 'x'), note('new', 'added by another member')]);
  assert.deepEqual(texts(overlayLocalPlanner(server, screen, local())), ['a=x', 'new=added by another member']);
});

test('an item deleted here is not brought back by a server copy that still has it', () => {
  const screen = planner([note('b', 'b')]);
  const server = planner([note('a', 'deleting'), note('b', 'b'), note('c', 'undo window open')]);
  assert.deepEqual(texts(overlayLocalPlanner(server, screen, local({ items: ['a'], hidden: ['c'] }))), ['b=b']);
});

test('a new item shows once: under its temporary id until the page switches to the server id', () => {
  const screen = planner([note('a', 'a'), note('temp-1', 'new')]);
  const server = planner([note('a', 'a'), note('real-1', 'new')]);
  assert.deepEqual(texts(overlayLocalPlanner(server, screen, local({ shownAsTemp: ['real-1'] }))), ['a=a', 'temp-1=new']);
  const beforeCreated = planner([note('a', 'a')]);
  assert.deepEqual(texts(overlayLocalPlanner(beforeCreated, screen, local())), ['a=a', 'temp-1=new']);
});

test('an item saved here after the fetch began keeps its screen copy even when the server copy lacks it', () => {
  const screen = planner([note('real-1', 'just created')]);
  assert.deepEqual(texts(overlayLocalPlanner(planner([]), screen, local({ items: ['real-1'] }))), ['real-1=just created']);
});

test('week marks changed here win (set or cleared); the rest follow the server', () => {
  const screen = planner([], { completedWeeks: { k1: '#111111' }, weekIcons: {} });
  const server = planner([], { completedWeeks: { k2: '#222222' }, weekIcons: { k3: 'star' as never } });
  const next = overlayLocalPlanner(server, screen, local({ marks: ['completedWeeks:k1', 'weekIcons:k3'] }));
  assert.deepEqual(next.completedWeeks, { k1: '#111111', k2: '#222222' });
  assert.deepEqual(next.weekIcons, {});
  assert.deepEqual(next.weekStrikes, {});
});
