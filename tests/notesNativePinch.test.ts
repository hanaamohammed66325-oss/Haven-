import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

test('native pinch survives browser pointer capture release and commits its final scale', () => {
  const source = readFileSync(new URL('../src/components/notes/useNotebookNavigation.ts', import.meta.url), 'utf8');
  const listeners = new Map<string, Function[]>();
  const frames = new Map<number, Function>();
  let frameId = 0, cleanup: (() => void) | undefined;
  const gestures: { active: boolean; cancelled: boolean }[] = [], scales: number[] = [];
  const root = {
    scrollLeft: 0, scrollTop: 0, scrollWidth: 1200, clientWidth: 800, scrollHeight: 1600, clientHeight: 900,
    addEventListener(name: string, fn: Function) { listeners.set(name, [...(listeners.get(name) ?? []), fn]); },
    removeEventListener(name: string, fn: Function) { listeners.set(name, (listeners.get(name) ?? []).filter(item => item !== fn)); },
    hasPointerCapture: () => false,
  };
  const exports: Record<string, any> = {};
  const context = vm.createContext({ exports, performance, setTimeout, clearTimeout,
    Element: class {},
    requestAnimationFrame: (fn: Function) => { frames.set(++frameId, fn); return frameId; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    window: { addEventListener() {}, removeEventListener() {} },
    require(name: string) {
      if (name === 'react') return { useRef: (value: unknown) => ({ current: value }), useCallback: (fn: Function) => fn, useEffect: (fn: () => (() => void)) => { cleanup = fn(); } };
      if (name.includes('touchNavigation')) return { isUnambiguousPalm: () => false, canPinch: (contacts: unknown[], pen: boolean) => contacts.length === 2 && !pen };
      if (name.includes('renderScheduler')) return { noteRenderScheduler: { activity() {} } };
      throw Error(name);
    },
  });
  vm.runInContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  exports.useNotebookNavigation({ current: root }, (factor: number) => scales.push(factor), false, null, true,
    (active: boolean, cancelled = false) => gestures.push({ active, cancelled }));
  const dispatch = (name: string, fields: object) => { for (const fn of [...(listeners.get(name) ?? [])]) fn({ cancelable: true, preventDefault() {}, ...fields }); };
  const point = (x: number) => ({ clientX: x, clientY: 300, radiusX: 4, radiusY: 4 });
  try {
    dispatch('touchstart', { touches: [point(200), point(280)] });
    dispatch('lostpointercapture', { pointerType: 'touch', pointerId: 1, target: root });
    assert.deepEqual(gestures, [{ active: true, cancelled: false }]);
    dispatch('touchmove', { touches: [point(160), point(320)] });
    dispatch('touchend', { type: 'touchend', touches: [] });
    assert.deepEqual(scales, [2]);
    assert.deepEqual(gestures, [{ active: true, cancelled: false }, { active: false, cancelled: false }]);
  } finally { cleanup?.(); }
});
