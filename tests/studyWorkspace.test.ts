import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { clampSplit, splitAtPointer, isNotesPath, isSessionPath } from '../src/lib/workspace/layout.ts';
import * as engine from '../src/lib/pomodoro/timerEngine.ts';

const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('split bounds preserve usable panes at tablet, wide and narrow extents', () => {
  assert.equal(clampSplit(50, 1000, 'columns'), 50);
  assert.equal(clampSplit(-100, 1000, 'columns'), 26);
  assert.equal(clampSplit(1000, 1000, 'columns'), 74);
  assert.equal(clampSplit(NaN, 1000, 'rows'), 50);
  assert.equal(clampSplit(2, 400, 'columns'), 45);
  assert.equal(clampSplit(99, 600, 'rows'), 100 - 170 / 600 * 100);
  assert.equal(splitAtPointer(600, 100, 1000, 'columns'), 50);
  assert.equal(splitAtPointer(9999, 100, 1000, 'columns'), 74);
});

test('workspace route detection respects boundaries and public Notes gate is explicit', () => {
  assert.equal(isNotesPath('/notes/'), true);
  assert.equal(isNotesPath('/notes/saved'), true);
  assert.equal(isNotesPath('/notes-preview/'), false);
  assert.equal(isSessionPath('/study/'), true);
  assert.equal(isSessionPath('/pomodoro/'), true);
  assert.equal(isSessionPath('/study-demo/'), false);
  const host = source('src/components/workspace/StudyWorkspace.tsx');
  assert.ok(host.includes('NOTES_ENABLED && (visitedNotes || notesRoute || divided)'));
  assert.equal((host.match(/<NotesWorkspace\s*\/>/g) ?? []).length, 1);
  assert.ok(!host.includes('<iframe'));
});

test('group lifetime is mounted outside the Notes exclusion; one root return surface replaces sidebar copies', () => {
  const shell = source('src/components/AppShell.tsx');
  const lifetime = shell.indexOf('<StudyReturnLifecycle />');
  assert.ok(lifetime > shell.indexOf('</main>'));
  assert.ok(!shell.slice(shell.lastIndexOf('</main>'), lifetime).includes('&&'));
  assert.equal((shell.match(/<StudyReturnLifecycle\s*\/>/g) ?? []).length, 1);
  assert.match(shell, /<PomodoroSessionProvider key=\{accountId/);
  assert.match(source('src/components/Sidebar.tsx'), /!workspaceReturn && <StudyReturnBar/);
});

test('split entry is a small opt-in study control, with no entry when unavailable or already split', () => {
  const text = source('src/components/workspace/StudyWorkspace.tsx');
  const ast = ts.createSourceFile('StudyWorkspace.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const button = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'WorkspaceSplitButton');
  assert.ok(button);
  for (const enabled of [false, true]) for (const state of ['outside', 'single', 'split']) {
    const exports: any = {}; let toggles = 0;
    vm.runInNewContext(ts.transpileModule(button.getText(ast), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
      exports, require: () => ({ jsx: (type: unknown, props: unknown) => ({ type, props }) }),
      useStudyWorkspace: () => state === 'outside' ? null : { split: state === 'split', toggleSplit: () => toggles++ },
      useT: () => ({ t: () => 'Split screen' }), NOTES_ENABLED: enabled, styles: { iconButton: 'small-entry' }, Columns2: 'ColumnsIcon',
    });
    const result = exports.WorkspaceSplitButton({});
    if (!enabled || state !== 'single') assert.equal(result, null);
    else { assert.equal(result.type, 'button'); assert.equal(result.props['aria-label'], 'Split screen'); result.props.onClick(); assert.equal(toggles, 1); }
  }
  assert.ok(text.includes('{NOTES_ENABLED && divided && <button'));
  assert.ok(text.includes('data-compact={!divided || undefined}'));
});

/** Exercise the actual hook with isolated stores, deterministic clock and React hook lifetimes. */
function runtime(options: { autoStartBreaks?: boolean; autoStartFocus?: boolean } = {}) {
  let now = 10_000, cursor = 0, dirty = false;
  const slots: any[] = [], effects: any[] = [];
  const callbacks = new Map<number, () => void>();
  const events = new Map<string, Set<() => void>>();
  const quiescers = new Set<() => void>();
  let intervalId = 0, awards = 0, abandoned = 0, active = false, earned: any;
  const notifications: string[] = [];
  const store = { courses: [], planner: { notes: [] }, semester: { id: 'term-a' }, taskFocus: {},
    pomodoroSettings: { focusMinutes: 1, shortBreakMinutes: 1, longBreakMinutes: 2, sessionsBeforeLong: 4, soundEnabled: true, autoStartBreaks: false, autoStartFocus: false, ...options },
    recordPomodoroComplete(_course: unknown, _task: unknown, semester: unknown) { awards++; earned = semester; },
    recordPomodoroAbandon() { abandoned++; }, setTaskFocus() {}, updatePlannerNote() {} };
  const add = (name: string, fn: () => void) => { if (!events.has(name)) events.set(name, new Set()); events.get(name)!.add(fn); };
  const remove = (name: string, fn: () => void) => events.get(name)?.delete(fn);
  const same = (a: any[], b: any[]) => a?.length === b?.length && a.every((value, i) => Object.is(value, b[i]));
  const hooks = {
    useState(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value: any) => { const next = typeof value === 'function' ? value(slots[i]) : value; if (!Object.is(next, slots[i])) { slots[i] = next; dirty = true; } }]; },
    useRef(initial: any) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useMemo(fn: () => any, deps: any[]) { const i = cursor++; if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useCallback(fn: any, deps: any[]) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn: () => any, deps: any[]) { const i = cursor++; if (!slots[i] || !same(slots[i].deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
    createContext() { return {}; }, useContext() { return null; },
  };
  const output: any = {};
  let audioArms = 0;
  const audio = { player: { arm: () => { audioArms++; }, notify: (kind: string) => notifications.push(kind), pause() {} }, state: {} };
  const imports: Record<string, unknown> = {
    react: hooks, 'react/jsx-runtime': { jsx: (type: any, props: any) => ({ type, props }) },
    '@/store': { useStore: () => store }, '@/i18n': { useT: () => ({ t: (key: string) => key }) },
    './useStudyAudio': { useStudyAudio: () => audio }, '@/lib/study/solo': { setSoloStudyActive: (value: boolean) => { active = value; } },
    '@/lib/pomodoro/timerEngine': engine, '@/lib/pomodoro/focusTasks': { focusTasks: () => [], isTaskKey: () => false, plannerIdOf: (key: string) => key },
    '@/lib/grades': { semesterProgress: () => ({ currentWeek: 1 }) }, '@/lib/dates': { toISODate: () => '2026-10-27' },
    '@/lib/accountReset': { onAccountDataQuiesce(fn: () => void) { quiescers.add(fn); return () => quiescers.delete(fn); } },
  };
  const script = ts.transpileModule(source('src/components/pomodoro/PomodoroSessionProvider.tsx') + '\nexport { useSessionRuntime };', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(script, { exports: output, require: (key: string) => { assert.ok(key in imports, key); return imports[key]; },
    Date: class extends Date { static now() { return now; } },
    window: { setInterval(fn: () => void) { callbacks.set(++intervalId, fn); return intervalId; }, clearInterval: (id: number) => callbacks.delete(id), addEventListener: add, removeEventListener: remove },
    document: { hidden: false, addEventListener: add, removeEventListener: remove },
  });
  let value: any;
  const render = () => { let passes = 0; do { dirty = false; cursor = 0; value = output.useSessionRuntime(); while (effects.length) effects.shift()(); assert.ok(++passes < 20, 'hook settled'); } while (dirty); return value; };
  render();
  return { get value() { return value; }, store,
    get awards() { return awards; }, get abandoned() { return abandoned; }, get earned() { return earned; }, get active() { return active; }, get audioArms() { return audioArms; }, notifications,
    render, advance(ms: number) { now += ms; }, tick() { [...callbacks.values()].forEach(fn => fn()); render(); },
    event(name: string) { [...events.get(name) ?? []].forEach(fn => fn()); render(); },
    quiesce() { [...quiescers].forEach(fn => fn()); render(); },
    dispose() { for (const slot of slots) slot?.cleanup?.(); }, get intervals() { return callbacks.size; }, get eventListeners() { return [...events.values()].reduce((sum, set) => sum + set.size, 0); },
  };
}

test('solo deadline and task survive visual consumer changes; rapid repeated start cannot reset time', () => {
  const session = runtime();
  session.value.setFocusKey('course-a'); session.render();
  session.value.onStart(); session.render();
  assert.equal(session.active, true);
  session.advance(15_000); session.tick();
  session.value.onStart(); session.render();
  assert.equal(session.value.timer.secondsRemaining, 45);
  const old = session.value;
  session.render(); // The page consumer can go away and return; the shell hook stays mounted.
  assert.equal(session.value.audio.player, old.audio.player);
  assert.equal(session.value.focusKey, 'course-a');
  session.advance(20_000); session.tick();
  assert.equal(session.value.timer.secondsRemaining, 25);
  assert.equal(session.intervals, 1);
  session.dispose();
  assert.equal(session.intervals, 0); assert.equal(session.eventListeners, 0); assert.equal(session.active, false);
});

test('account reset stops the deadline before background callbacks can earn progress', () => {
  const session = runtime({ autoStartBreaks: true, autoStartFocus: true });
  session.value.onStart(); session.render(); session.advance(59_000);
  session.quiesce(); session.advance(120_000); session.tick(); session.event('focus');
  assert.equal(session.awards, 0); assert.equal(session.abandoned, 0);
  assert.equal(session.active, false); assert.equal(session.intervals, 0);
  assert.equal(session.value.timer.phase, 'idle'); session.dispose();
});

test('pause uses the absolute deadline between ticks, and resumes without counting background pause time', () => {
  const session = runtime();
  session.value.onStart(); session.render(); session.advance(10_200);
  session.value.onPause(); session.render();
  assert.equal(session.value.timer.secondsRemaining, 50);
  assert.equal(session.value.timer.phase, 'paused');
  assert.equal(session.intervals, 0);
  session.advance(300_000); session.value.onResume(); session.render();
  session.advance(1_000); session.tick();
  assert.equal(session.value.timer.secondsRemaining, 49);
  assert.equal(session.audioArms, 2);
  session.dispose();
});

test('completion is claimed once across timer/visibility/focus and keeps the start semester', () => {
  const session = runtime();
  session.value.onStart(); session.render();
  session.store.semester = { id: 'term-b' }; session.render();
  session.advance(60_000); session.tick(); session.event('visibilitychange'); session.event('focus');
  assert.equal(session.awards, 1); assert.equal(session.earned.id, 'term-a');
  assert.equal(session.value.timer.phase, 'paused'); assert.equal(session.value.timer.pausedPhase, 'shortBreak');
  assert.deepEqual(session.notifications, ['study']);
  session.dispose();
});

test('automatic break and next-session transitions use one interval and never duplicate rewards', () => {
  const session = runtime({ autoStartBreaks: true, autoStartFocus: true });
  session.value.onStart(); session.render(); session.advance(60_000); session.tick();
  assert.equal(session.value.timer.phase, 'shortBreak'); assert.equal(session.awards, 1);
  session.event('focus'); assert.equal(session.awards, 1);
  session.advance(60_000); session.tick();
  assert.equal(session.value.timer.phase, 'focus'); assert.equal(session.intervals, 1);
  assert.deepEqual(session.notifications, ['study', 'break']);
  assert.equal(session.audioArms, 1);
  session.value.onAbandon(); session.render();
  assert.equal(session.abandoned, 1); assert.equal(session.active, false); assert.equal(session.intervals, 0);
  session.dispose();
});
