import * as selectionHelpers from '../src/lib/notes/selection';
import * as rulerHelpers from '../src/lib/notes/ruler';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { inventory, verifySourceSnapshot } from './notesSourceGuard.cjs';
import { verifyCompiledNotesConfiguration } from './notesCompiledConfig.cjs';
import vm from 'node:vm';
import ts from 'typescript';
import { framePan } from '../src/components/notes/useNotebookNavigation';
import * as touchPolicy from '../src/lib/notes/touchNavigation';
import * as noteTypes from '../src/lib/notes/types';
import * as shapes from '../src/lib/notes/shapes';
import * as strokeInput from '../src/lib/notes/strokeInput';
import * as nativePencil from '../src/lib/notes/nativePencil';
import * as nativeFountain from '../src/lib/notes/nativeFountain';
import * as fountainInk from '../src/lib/notes/fountainInk';
import * as inkGestures from '../src/lib/notes/inkGestures';

test('writing regression: isolated checks reject missing agent changes, new source files and patched build assets', () => {
  const temporary = resolve('tmp'); mkdirSync(temporary, { recursive: true });
  const root = mkdtempSync(join(temporary, 'ink-source-guard-')), fixture = join(root, 'tmp/build');
  const put = (base: string, name: string, contents: string) => { const file = join(base, name); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, contents); };
  try {
    for (const base of [root, fixture]) { put(base, 'src/ink.tsx', 'export const ink = 1;'); put(base, 'src/member.css', '.avatar{width:30px}'); }
    const asset = '.next-ink-check/_next/static/chunks/ink.js'; put(fixture, asset, 'ink();');
    const receipt = join(root, 'receipt.json');
    writeFileSync(receipt, JSON.stringify({ fixture: 'tmp/build', sources: inventory(root), excluded: {}, artifacts: inventory(fixture, '.next-ink-check/_next/static') }));
    assert.deepEqual(verifySourceSnapshot(receipt, root), { sources: 2, artifacts: 1 });
    put(fixture, 'src/member.css', '.avatar{flex:1}');
    assert.throws(() => verifySourceSnapshot(receipt, root), /omits or replaces current work/);
    put(fixture, 'src/member.css', '.avatar{width:30px}'); put(fixture, asset, 'oldInk();');
    assert.throws(() => verifySourceSnapshot(receipt, root), /Built asset changed/);
    put(fixture, asset, 'ink();'); put(root, 'src/new-consumer.tsx', 'export const consumer = 1;');
    assert.throws(() => verifySourceSnapshot(receipt, root), /Source changed after/);
    const compiled = (enabled: boolean) => `self.webpackChunk_N_E.push([[1],{1:(m,e,r)=>{r.d(e,{url:()=>u,enabled:()=>s});const u="https://haven-edge.hanaamohammed66325.workers.dev",s=${enabled};}}]);`;
    put(fixture, asset, compiled(true));
    assert.ok(verifyCompiledNotesConfiguration(join(fixture, '.next-ink-check')).syncEnabled);
    put(fixture, asset, compiled(false));
    assert.throws(() => verifyCompiledNotesConfiguration(join(fixture, '.next-ink-check')), /sync must stay enabled/);
  } finally {
    assert.ok(resolve(root).startsWith(temporary + sep));
    rmSync(root, { recursive: true, force: true });
  }
});

test('writing regression: cached editor regions cannot render plain objects as React children', () => {
  const source = readFileSync(new URL('../src/components/notes/NotebookEditor.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('NotebookEditor.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const assertChild = (expression: ts.Expression): void => {
    assert.ok(!ts.isObjectLiteralExpression(expression), `invalid React child at line ${ast.getLineAndCharacterOfPosition(expression.getStart(ast)).line + 1}`);
    if (ts.isBinaryExpression(expression) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(expression.operatorToken.kind)) { assertChild(expression.left); assertChild(expression.right); }
    if (ts.isConditionalExpression(expression)) { assertChild(expression.whenTrue); assertChild(expression.whenFalse); }
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)) assertChild(expression.expression);
    if (ts.isArrayLiteralExpression(expression)) for (const item of expression.elements) if (!ts.isSpreadElement(item)) assertChild(item);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) assertChild(node.expression);
    ts.forEachChild(node, visit);
  }; visit(ast);
  assert.throws(() => {
    const broken = ts.createSourceFile('broken.tsx', 'const node = <>{true && {documentTabs}}</>;', ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const find = (node: ts.Node): void => {
      if (ts.isJsxExpression(node) && node.expression) assertChild(node.expression);
      ts.forEachChild(node, find);
    }; find(broken);
  }, /invalid React child/);
});

test('writing regression: PDF text selection does no document work for pen lifts on a 33-page document', () => {
  const source = readFileSync(new URL('../src/components/notes/TextSelectionLayer.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('TextSelectionLayer.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'keepSelectionSteady')!;
  const compiled = ts.transpileModule(declaration.getText(ast) + '\nglobalThis.install = keepSelectionSteady;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const document = new EventTarget(); let reads = 0, resets = 0;
  Object.assign(document, { getSelection: () => { reads++; return { toString: () => '' }; } });
  const context: any = { document, AbortController }; vm.runInNewContext(compiled, context);
  const cleanups = Array.from({ length: 33 }, () => {
    const layer = new EventTarget(), end: any = { parentNode: layer };
    Object.assign(layer, { lastChild: end, append: () => { throw new Error('unnecessary end marker move'); }, setAttribute: () => {}, removeAttribute: () => { resets++; } });
    return context.install(layer, end);
  });
  const dispatch = (type: string, pointerType: string) => {
    const event = new Event(type); Object.defineProperty(event, 'pointerType', { value: pointerType }); document.dispatchEvent(event);
  };
  for (let i = 0; i < 40; i++) { dispatch('pointerdown', 'pen'); dispatch('pointerup', 'pen'); }
  assert.equal(reads, 0); assert.equal(resets, 0);
  for (const pointer of ['touch', 'mouse']) {
    const before: number = reads; dispatch('pointerdown', pointer); dispatch('pointerup', pointer);
    assert.equal(reads - before, 33, `${pointer} still follows the native selection cleanup`);
  }
  cleanups.forEach(cleanup => cleanup()); const before = reads; dispatch('pointerup', 'mouse'); assert.equal(reads, before);
});

test('writing regression: cached toolbar callbacks use committed values and preserve event arguments', () => {
  const source = readFileSync(new URL('../src/components/notes/NotebookEditor.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('NotebookEditor.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && ['createLiveToolbar', 'toolbarHandler'].includes(node.name?.text ?? ''));
  assert.equal(declarations.length, 2);
  const compiled = ts.transpileModule(declarations.map(node => node.getText(ast)).join('\n') + '\nglobalThis.api = {createLiveToolbar, toolbarHandler};', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const context: any = {}; vm.runInNewContext(compiled, context);
  const calls: string[] = [];
  const first = { label: 'first', click: (event: string) => calls.push(`first:${event}`) };
  const next = { label: 'next', click: (event: string) => calls.push(`next:${event}`) };
  const cache = context.api.createLiveToolbar(first);
  const callback = context.api.toolbarHandler(() => cache.values.current.click);
  assert.equal(cache.render(next, () => cache.values.current.label), 'next');
  callback('before commit');
  assert.equal(cache.values.current, first, 'rendering must not publish uncommitted state to old handlers');
  assert.throws(() => cache.render(next, () => { throw new Error('aborted render'); }), /aborted render/);
  assert.equal(cache.values.current, first);
  cache.commit(next); callback('after commit');
  assert.deepEqual(calls, ['first:before commit', 'next:after commit']);
  assert.equal(cache.render(first, () => cache.render(next, () => cache.values.current.label)), 'next');
  assert.equal(cache.values.current, next, 'nested render restores the committed model');
});

test('writing regression: closed Notes dialogs do no body work and preserve their body through the existing exit animation', () => {
  const source = readFileSync(new URL('../src/components/workspace/StudyWorkspace.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('StudyWorkspace.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'NotesPaneModal')!;
  const compiled = ts.transpileModule(declaration.getText(ast), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {} as { NotesPaneModal: (props: any) => any };
  const refs: { current: any }[] = []; let hook = 0, visible = true, work = 0;
  const jsx = (type: unknown, props: any) => ({ type, props });
  vm.runInNewContext(compiled, { exports, require: () => ({ jsx, jsxs: jsx }), useRef: (initial: any) => refs[hook++] ?? (refs[hook - 1] = { current: initial }), useStudyWorkspace: () => ({ notesVisible: visible }), Modal: 'modal' });
  const render = (props: any) => { hook = 0; return exports.NotesPaneModal(props); };
  const children = () => { work++; return { revision: work }; };
  assert.equal(render({ open: false, children }), null);
  assert.equal(work, 0);
  const opened = render({ open: true, children });
  assert.equal(work, 1); assert.equal(opened.props.open, true);
  const closed = render({ open: false, children });
  assert.equal(work, 1); assert.equal(closed.props.children, opened.props.children, 'closing keeps the last body for MotionModal exit');
  assert.equal(render({ open: false, children }), closed, 'closed animation layer is reused without rerendering its Motion tree');
  visible = false; render({ open: true, children }); assert.equal(work, 1);
  visible = true; render({ open: true, children }); assert.equal(work, 2);
});

test('writing regression: every Notes modal consumer builds its content lazily', () => {
  let count = 0;
  const root = new URL('../src/', import.meta.url);
  for (const file of readdirSync(root, { recursive: true }).filter(file => /\.(tsx|jsx)$/.test(String(file)))) {
    const source = readFileSync(new URL(String(file).replaceAll('\\', '/'), root), 'utf8');
    if (!source.includes('NotesPaneModal')) continue;
    const ast = ts.createSourceFile(String(file), source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const names = new Set<string>();
    for (const statement of ast.statements) if (ts.isImportDeclaration(statement) && statement.moduleSpecifier.getText(ast).includes('StudyWorkspace')) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) if ((binding.propertyName?.text ?? binding.name.text) === 'NotesPaneModal') names.add(binding.name.text);
      if (bindings && ts.isNamespaceImport(bindings)) names.add(`${bindings.name.text}.NotesPaneModal`);
    }
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node) && names.has(node.openingElement.tagName.getText(ast))) {
        const children = node.children.filter(child => !ts.isJsxText(child) || child.getText(ast).trim());
        assert.equal(children.length, 1, `${file}: one deferred body`);
        assert.ok(ts.isJsxExpression(children[0]) && children[0].expression && ts.isArrowFunction(children[0].expression), `${file}: a closed modal must not construct its children`);
        count++;
      }
      ts.forEachChild(node, visit);
    }; visit(ast);
  }
  assert.ok(count >= 30, 'discover every consumer, including Claude\'s new shared notebook dialog');
});

test('writing regression: PDF work waits through short pen lifts and always releases on editor cleanup', () => {
  const source=readFileSync(new URL('../src/components/notes/NotebookEditor.tsx',import.meta.url),'utf8');
  const ast=ts.createSourceFile('NotebookEditor.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const selected:ts.Node[]=[];let cleanupNode:ts.Node|undefined;
  const names=new Set(['inkActivity','inkReleaseTimer','beginInk','endInk']);
  const visit=(node:ts.Node)=>{
    if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>names.has(d.name.getText(ast))))selected.push(node);
    if(ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(ast)==='useEffect'&&node.getText(ast).includes('inkReleaseTimer.current')&&node.getText(ast).includes('pinchActivity.current'))cleanupNode=node;
    ts.forEachChild(node,visit);
  };visit(ast);assert.equal(selected.length,4);assert.ok(cleanupNode);
  const code=ts.transpileModule(selected.map(n=>n.getText(ast)).join('\n')+'\n'+cleanupNode!.getText(ast)+'\nexports.begin=beginInk;exports.end=endInk;', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={} as {begin:()=>void;end:()=>void};const timers=new Map<number,()=>void>(),owners=new Set<object>();let next=0,cleanup=()=>{},begins=0,ends=0;
  vm.runInNewContext(code,{exports,useRef:(current:unknown)=>({current}),useEffect:(run:()=>()=>void)=>{cleanup=run();},pinchActivity:{current:{}},
    handwriting:{begin:()=>begins++,end:()=>ends++},noteRenderScheduler:{activity:(owner:object,on:boolean)=>on?owners.add(owner):owners.delete(owner)},
    setTimeout:(run:()=>void,ms:number)=>{assert.ok(ms>=100&&ms<=250);timers.set(++next,run);return next;},clearTimeout:(id:number)=>timers.delete(id)});
  exports.begin();exports.end();assert.equal(owners.size,1);assert.equal(timers.size,1);
  exports.begin();assert.equal(timers.size,0,'the next letter cancels the pending PDF resume');
  exports.end();const resume=[...timers.values()][0];timers.clear();resume();assert.equal(owners.size,0);
  exports.begin();exports.end();cleanup();assert.equal(timers.size,0);assert.equal(owners.size,0);
  assert.equal(begins,3);assert.equal(ends,3);
});

test('writing regression: memoized page handlers keep page identity and read fresh editor actions', () => {
  const source=readFileSync(new URL('../src/components/notes/NotebookEditor.tsx',import.meta.url),'utf8');
  const ast=ts.createSourceFile('NotebookEditor.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const names=new Set(['currentPageHandlers','pageHandlers','pageCallbacks','pageCallbacksFor']),nodes:ts.Node[]=[];
  const visit=(node:ts.Node)=>{if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>names.has(d.name.getText(ast))))nodes.push(node);ts.forEachChild(node,visit);};visit(ast);
  assert.equal(nodes.length,4);
  const code=ts.transpileModule(nodes.map(n=>n.getText(ast)).join('\n')+'\nexports.forPage=pageCallbacksFor;exports.latest=pageHandlers;', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const calls:unknown[][]=[],exports={} as {forPage:(id:string)=>any;latest:{current:any}};
  const context={exports,Map,useRef:(current:unknown)=>({current}),active:true,locked:false,currentId:{current:'a'},lastWritingTool:{current:'pen'},
    changeInkElements:(...args:unknown[])=>calls.push(['old',...args]),appendNativeStroke:(...args:unknown[])=>calls.push(['native-old',...args]),
    requestText:(...args:unknown[])=>calls.push(['text-old',...args]),beginInk(){},endInk(){},selectTool(){},eraserSettings:{autoDeselect:false},setPageId(){},setSelected(){},setPasteAt(){},setRulerGuide(){}};
  vm.runInNewContext(code,context);
  const a=exports.forPage('a'),b=exports.forPage('b');assert.equal(exports.forPage('a'),a);assert.notEqual(a,b);
  a.onChange(['ink-a']);b.onChange(['ink-b']);assert.deepEqual([...calls],[['old','a',['ink-a']],['old','b',['ink-b']]]);
  b.onNativeStroke('native-ink-b');assert.deepEqual(calls.at(-1),['native-old','b','native-ink-b']);
  exports.latest.current={...exports.latest.current,changeInkElements:(...args:unknown[])=>calls.push(['new',...args]),appendNativeStroke:(...args:unknown[])=>calls.push(['native-new',...args]),requestText:(...args:unknown[])=>calls.push(['text-new',...args])};
  a.onChange(['latest']);a.onTextRequest({x:1,y:2},'label');assert.deepEqual(calls.slice(-2),[['new','a',['latest']],['text-new','a',{x:1,y:2},'label']]);
  a.onNativeStroke('latest-native-ink');assert.deepEqual(calls.at(-1),['native-new','a','latest-native-ink']);
  context.locked=true;assert.equal(exports.forPage('a').onPasteRequest,undefined);
  context.locked=false;context.active=false;assert.equal(exports.forPage('a').onPasteRequest,undefined);
});
import * as realInk from '../src/lib/notes/ink';
import { createNoteRenderScheduler } from '../src/lib/notes/renderScheduler';
import { DEFAULT_ERASER_SETTINGS, DEFAULT_HIGHLIGHTER_TUNING, DEFAULT_INK_TUNING, DEFAULT_SHAPE_HOLD } from '../src/lib/notes/notesPreferences';

function frames() {
  let next = 0;
  const pending = new Map<number, FrameRequestCallback>();
  return {
    request: (callback: FrameRequestCallback) => { pending.set(++next, callback); return next; },
    cancel: (id: number) => { pending.delete(id); },
    tick: (time = 0) => { const work = [...pending.values()]; pending.clear(); work.forEach(callback => callback(time)); },
    size: () => pending.size,
  };
}

function scrollTarget() {
  let x = 1000, y = 1000, writes = 0;
  return {
    get scrollLeft() { return x; }, set scrollLeft(value) { x = value; writes++; },
    get scrollTop() { return y; }, set scrollTop(value) { y = value; writes++; },
    writes: () => writes,
  };
}

// Run the production hooks with a deterministic effect/frame host. No browser
// storage, account, page data, network, or installed test renderer is involved.
function hookHost(path: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  let cursor = 0;
  const slots: { value?: unknown; deps?: unknown[]; cleanup?: () => void }[] = [];
  const effects: (() => void)[] = [];
  const changed = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((value, i) => value !== b[i]);
  const react = {
    useRef(value: unknown) { const slot = slots[cursor++] ??= {}; return slot.value ??= { current: value }; },
    useCallback(value: unknown, deps: unknown[]) { const slot = slots[cursor++] ??= {}; if (changed(slot.deps, deps)) { slot.value = value; slot.deps = deps; } return slot.value; },
    useEffect(effect: () => (() => void) | void, deps: unknown[]) {
      const slot = slots[cursor++] ??= {};
      if (changed(slot.deps, deps)) { slot.deps = deps; effects.push(() => { slot.cleanup?.(); slot.cleanup = effect() || undefined; }); }
    },
    useImperativeHandle(ref: { current: unknown } | undefined, create: () => unknown, deps: unknown[]) {
      react.useEffect(() => { if (ref) ref.current = create(); return () => { if (ref) ref.current = null; }; }, deps);
    },
  };
  const exports = {} as Record<string, (...args: any[]) => any>;
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(source, {
    exports, require(name: string) { if (name === 'react') return react; if (name === '@/lib/notes/ruler') return rulerHelpers; if (name === '@/lib/notes/renderScheduler') return { noteRenderScheduler: createNoteRenderScheduler() }; if (name === './InkVectorLayer') return { InkVectorLayer: 'svg' }; if (name === './InkHover') return { InkHover: 'ink-hover' }; if (name === '@/lib/notes/selection') return selectionHelpers; if (name === '@/lib/notes/nativeFountain') return nativeFountain; if (name === '@/lib/notes/fountainInk') return fountainInk; if (name in imports) return imports[name]; throw new Error(`Unexpected dependency: ${name}`); },
    setTimeout, clearTimeout, performance, ...globals,
  });
  return {
    render(name: string, ...args: unknown[]) { cursor = 0; const result = exports[name](...args); while (effects.length) effects.shift()!(); return result; },
    dispose() { slots.forEach(slot => slot.cleanup?.()); },
  };
}

test('pan batches high-rate input into display frames and retains every fractional delta', () => {
  const clock = frames(), root = scrollTarget(), pan = framePan(root, clock.request, clock.cancel);
  for (let frame = 0; frame < 120; frame++) {
    for (let sample = 0; sample < 8; sample++) pan.move(.125, -.25);
    assert.equal(clock.size(), 1);
    clock.tick(frame * 1000 / 120);
  }
  assert.equal(root.writes(), 240, 'two axis writes per frame, rather than per input event');
  assert.equal(root.scrollLeft, 880);
  assert.equal(root.scrollTop, 1240);
  pan.move(3, 4); pan.flush();
  assert.equal(root.scrollLeft, 877); assert.equal(root.scrollTop, 1236);
  assert.equal(clock.size(), 0);
  pan.move(50, 60); pan.discard(); clock.tick();
  assert.equal(root.scrollLeft, 877); assert.equal(root.scrollTop, 1236);
});

function nativeNavigation(direction: 'vertical' | 'horizontal' = 'vertical', enabled = true) {
  const listeners = new Map<string, Set<Function>>(), options = new Map<Function, any>(), clock = frames();
  class Element { matches() { return false; } closest() { return null; } }
  const root = Object.assign(scrollTarget(), {
    scrollWidth: 3000, clientWidth: 500, scrollHeight: 4000, clientHeight: 700,
    addEventListener(name: string, fn: Function, config: unknown) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(fn); options.set(fn, config); },
    removeEventListener(name: string, fn: Function) { listeners.get(name)?.delete(fn); options.delete(fn); },
    hasPointerCapture: () => false, setPointerCapture() {}, releasePointerCapture() {},
  });
  const host = hookHost('../src/components/notes/useNotebookNavigation.ts', { 'react-dom': { flushSync: (fn: Function) => fn() }, '@/lib/notes/touchNavigation': touchPolicy }, {
    Element, requestAnimationFrame: clock.request, cancelAnimationFrame: clock.cancel, window: { addEventListener() {}, removeEventListener() {} },
  });
  const zoom: number[] = [], progress: number[] = [], gestures: [boolean, boolean][] = [];
  let commits = 0, cancellations = 0;
  const navigation = host.render('useNotebookNavigation', { current: root }, (factor: number) => zoom.push(factor), false,
    enabled ? { direction, onProgress: (value: number) => progress.push(value), onCommit: () => { commits++; } } : null, true, (active: boolean, cancelled = false) => gestures.push([active,cancelled]));
  navigation.registerTouchCancellation(() => { cancellations++; });
  const touch = (type: string, points: number[][]) => {
    let prevented = false;
    const event = { type, touches: points.map(([x, y]) => ({ clientX: x, clientY: y, radiusX: 4, radiusY: 4 })), cancelable: true, preventDefault() { prevented = true; } };
    for (const fn of [...listeners.get(type) ?? []]) fn(event);
    return prevented;
  };
  const pointer = (type: string, pointerType = 'touch') => { for (const fn of listeners.get(type) ?? []) fn({ type, pointerId: 1, pointerType, width: 8, height: 8, target: new Element(), preventDefault() { throw Error('normal native navigation must not be prevented'); } }); };
  return { root, clock, host, touch, pointer, zoom, progress, commits: () => commits, cancellations: () => cancellations,
    gestures, moveListeners: () => [...listeners.get('touchmove') ?? []].map(fn => options.get(fn)) };
}

test('normal finger scrolling is browser-owned and has no nonpassive move listener or JavaScript scroll writes', () => {
  const fixture = nativeNavigation(), { root, touch, pointer, clock, host } = fixture;
  const before = root.writes();
  pointer('pointerdown'); assert.equal(touch('touchstart', [[100, 300]]), false);
  pointer('pointercancel'); // Safari cancels PointerEvents when native scrolling starts.
  for (let i = 1; i <= 40; i++) assert.equal(touch('touchmove', [[100, 300 - i * 4]]), false);
  touch('touchend', []); clock.tick(1000);
  assert.equal(root.writes(), before, 'the browser can keep flinging independently of the main thread');
  assert.ok(fixture.moveListeners().every(options => options.passive));
  assert.equal(fixture.commits(), 0, 'a fling away from the end cannot append pages');
  host.dispose();
});

test('end-pull starts on the page, survives native pointer cancellation, and appends exactly once on release in both directions', () => {
  for (const direction of ['vertical', 'horizontal'] as const) {
    const fixture = nativeNavigation(direction), { root, touch, pointer, host } = fixture;
    if (direction === 'vertical') root.scrollTop = 3250; else root.scrollLeft = 2450;
    touch('touchstart', [[250, 300]]); pointer('pointercancel');
    if (direction === 'vertical') root.scrollTop = 3300; else root.scrollLeft = 2500;
    touch('touchmove', [direction === 'vertical' ? [250, 140] : [90, 300]]);
    assert.equal(fixture.progress.at(-1), 110, 'only deliberate distance beyond the end counts');
    assert.equal(fixture.commits(), 0);
    touch('touchend', []); touch('touchend', []);
    assert.equal(fixture.commits(), 1); assert.equal(fixture.progress.at(-1), 0);
    host.dispose();
  }
});

test('end-pull rejects cancellation, sideways swipes, pinch, short pulls and disabled/locked configuration', () => {
  for (const scenario of ['cancel', 'sideways', 'pinch', 'short', 'disabled']) {
    const fixture = nativeNavigation('vertical', scenario !== 'disabled'), { root, touch, host } = fixture;
    root.scrollTop = 3300; touch('touchstart', [[200, 300]]);
    if (scenario === 'pinch') touch('touchstart', [[200, 300], [300, 300]]);
    touch('touchmove', [scenario === 'sideways' ? [500, 180] : scenario === 'short' ? [200, 250] : [200, 180]]);
    touch(scenario === 'cancel' ? 'touchcancel' : 'touchend', []);
    assert.equal(fixture.commits(), 0, scenario); host.dispose();
  }
});

test('a deliberate native pinch cancels editing, zooms once per frame, and restores passive scrolling', () => {
  const fixture = nativeNavigation(), { touch, clock, host } = fixture;
  touch('touchstart', [[100, 200]]);
  assert.equal(touch('touchstart', [[100, 200], [200, 200]]), true);
  assert.equal(fixture.cancellations(), 1);
  assert.ok(fixture.moveListeners().some(options => !options.passive));
  touch('touchmove', [[100, 200], [220, 200]]); touch('touchmove', [[100, 200], [250, 200]]);
  clock.tick(16);
  assert.equal(fixture.zoom.length, 1); assert.ok(Math.abs(fixture.zoom[0] - 1.5) < 1e-8);
  touch('touchend', []);
  assert.deepEqual(fixture.gestures, [[true,false],[false,false]], 'one visual gesture owns all movement frames and settles once');
  assert.ok(fixture.moveListeners().every(options => options.passive));
  touch('touchstart', [[100, 200], [200, 200]]);
  fixture.pointer('pointerdown', 'pen');
  assert.deepEqual(fixture.gestures.at(-1), [false,false], 'a Pencil interruption settles the last valid visual scale');
  assert.ok(fixture.moveListeners().every(options => options.passive), 'a pen interrupting a pinch must also release the blocking move listener');
  host.dispose();
});

test('lifting one pinch finger settles the scale, the remaining finger pans, and Pencil cannot roll it back', () => {
  const fixture = nativeNavigation(), { touch, clock, root, host } = fixture;
  touch('touchstart', [[100, 200], [200, 200]]);
  touch('touchmove', [[50, 200], [250, 200]]); clock.tick(16);
  assert.equal(fixture.zoom.at(-1), 2);
  touch('touchend', [[50, 200]]);
  assert.deepEqual(fixture.gestures, [[true,false],[false,false]]);
  const before = root.scrollTop;
  assert.equal(touch('touchmove', [[50, 140]]), true);
  clock.tick(32); assert.equal(root.scrollTop, before + 60);
  fixture.pointer('pointerdown', 'pen');
  assert.deepEqual(fixture.gestures, [[true,false],[false,false]], 'no cancelling transition follows the committed pinch');
  assert.ok(fixture.moveListeners().every(options => options.passive));
  host.dispose();
});

test('manual navigation fallback coasts with time-based deceleration and stops on new input', () => {
  for (const hz of [60, 120]) {
    const root = scrollTarget(), clock = frames(), pan = framePan(root, clock.request, clock.cancel, true);
    pan.begin();
    for (let i = 1; i <= 8; i++) { pan.move(0, -16, i * 16); clock.tick(i * 16); }
    const released = root.scrollTop;
    pan.release(128);
    let previous = root.scrollTop, firstStep = 0, lastStep = 0;
    for (let i = 1; i <= hz; i++) {
      clock.tick(128 + i * 1000 / hz);
      const step = root.scrollTop - previous;
      if (i === 1) firstStep = step;
      lastStep = step; previous = root.scrollTop;
    }
    assert.ok(root.scrollTop > released + 200, 'release must continue the fling');
    assert.ok(lastStep < firstStep * .08, 'motion slows rather than stopping abruptly');
    pan.begin(); const stopped = root.scrollTop; clock.tick(3000);
    assert.equal(root.scrollTop, stopped); pan.discard();
  }
});

test('PDF preparation serializes page rasters, prioritizes visible work and skips pages that left the window', async () => {
  const source = readFileSync(new URL('../src/components/notes/PageSurface.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('PageSurface.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const nodes = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'queuePageRaster'
    || ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => ['rasterJobs', 'rasterRunner'].includes(declaration.name.getText(ast))));
  const compiled = ts.transpileModule(nodes.map(node => node.getText(ast)).join('\n') + '\nglobalThis.queue = queuePageRaster;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const context = vm.createContext({ noteRenderScheduler: createNoteRenderScheduler() }); vm.runInContext(compiled, context);
  const queue = context.queue as (run: () => Promise<void>, priority: () => boolean, current: () => boolean) => Promise<void>;
  let release!: () => void, active = 0, peak = 0;
  const gate = new Promise<void>(resolve => { release = resolve; }), order: string[] = [];
  const first = queue(async () => { active++; peak = Math.max(peak, active); order.push('first'); await gate; active--; }, () => false, () => true);
  await Promise.resolve(); // Let the first raster start before enqueueing the later work.
  const neighbor = queue(async () => { active++; peak = Math.max(peak, active); order.push('neighbor'); active--; }, () => false, () => true);
  const visible = queue(async () => { active++; peak = Math.max(peak, active); order.push('visible'); active--; }, () => true, () => true);
  const stale = queue(async () => { throw Error('stale page must never allocate or render'); }, () => true, () => false);
  assert.deepEqual(order, ['first']); release(); await Promise.all([first, neighbor, visible, stale]);
  assert.deepEqual(order, ['first', 'visible', 'neighbor']); assert.equal(peak, 1);
  await assert.rejects(queue(async () => { throw Error('invalid PDF'); }, () => true, () => true), /invalid PDF/);
  await queue(async () => { order.push('recovery'); }, () => true, () => true);
  assert.equal(order.at(-1), 'recovery', 'a failed page must not wedge the rendering queue');
});

test('thumbnail cache bounds decoded storage, replaces changed page snapshots and releases evicted canvases',()=>{
  const ast=ts.createSourceFile('PageSurface.tsx',readFileSync(new URL('../src/components/notes/PageSurface.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const nodes=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='rememberThumbnail'||ts.isVariableStatement(node)&&node.declarationList.declarations.some(declaration=>['thumbnailCache','thumbnailBytes'].includes(declaration.name.getText(ast))));
  const context=vm.createContext({});
  vm.runInContext(ts.transpileModule(nodes.map(node=>node.getText(ast)).join('\n')+'\nglobalThis.store=rememberThumbnail;globalThis.cache=thumbnailCache;globalThis.bytes=()=>thumbnailBytes;', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
  const page={id:'page'},first={width:200,height:300},second={width:200,height:300};
  context.store('account-a/page/200',page,first);context.store('account-a/page/200',{id:'page'},second);
  assert.equal(first.width,0);assert.equal(first.height,0);assert.equal(context.cache.get('account-a/page/200').canvas,second);
  for(let i=0;i<130;i++)context.store(`account-b/${i}/200`,{id:`p${i}`},{width:200,height:300});
  assert.ok(context.bytes()<=8*1024*1024);assert.ok(context.cache.size<=100);assert.equal(second.width,0);
});

test('the end indicator ignores Safari synthetic clicks after touch, while mouse and keyboard remain accessible', () => {
  const source = readFileSync(new URL('../src/components/notes/NotebookEditor.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('NotebookEditor.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let attributes: ts.JsxAttributes | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.attributes.properties.some(prop => ts.isJsxAttribute(prop) && prop.name.getText(ast) === 'data-note-pull-page')) attributes = node.attributes;
    ts.forEachChild(node, visit);
  };
  visit(ast); assert.ok(attributes);
  let clicks = 0;
  const context = vm.createContext({ suppressPullClick: { current: false }, addPageAt() { clicks++; } });
  for (const name of ['onTouchStart', 'onPointerDown', 'onClick']) {
    const attribute = attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(ast) === name) as ts.JsxAttribute;
    assert.ok(attribute?.initializer && ts.isJsxExpression(attribute.initializer));
    vm.runInContext(ts.transpileModule(`globalThis.${name} = ${attribute.initializer.expression!.getText(ast)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  }
  context.onPointerDown({ pointerType: 'touch' }); context.onTouchStart();
  context.onClick({ detail: 1, nativeEvent: {} });
  assert.equal(clicks, 0, 'older Safari can emit a MouseEvent without pointerType after a touch pull');
  context.onPointerDown({ pointerType: 'mouse' }); context.onClick({ detail: 1, nativeEvent: { pointerType: 'mouse' } });
  assert.equal(clicks, 1);
  context.onTouchStart(); context.onClick({ detail: 0, nativeEvent: {} });
  assert.equal(clicks, 2, 'keyboard activation stays available');
});

test('production touch navigation batches gap and canvas pans, flushes before pinch, and cancels pending movement', () => {
  class Element { matches() { return false; } closest() { return null; } }
  const root = Object.assign(scrollTarget(), {
    addEventListener(name: string, fn: Function) { listeners.set(name, fn); }, removeEventListener(name: string) { listeners.delete(name); },
    hasPointerCapture: () => false, setPointerCapture() {}, releasePointerCapture() {},
  });
  const listeners = new Map<string, Function>(), clock = frames(), zoom: number[] = [];
  const host = hookHost('../src/components/notes/useNotebookNavigation.ts', {
    'react-dom': { flushSync: (fn: Function) => fn() }, '@/lib/notes/touchNavigation': touchPolicy,
  }, { Element, requestAnimationFrame: clock.request, cancelAnimationFrame: clock.cancel, window: { addEventListener() {}, removeEventListener() {} } });
  const navigation = host.render('useNotebookNavigation', { current: root }, (factor: number) => zoom.push(factor), false, null, false);
  let cancelled = 0;
  navigation.registerTouchCancellation(() => { cancelled++; });
  const emit = (type: string, id: number, x: number, y: number) => listeners.get(type)!({
    type, pointerId: id, pointerType: 'touch', width: 8, height: 8, clientX: x, clientY: y,
    target: new Element(), preventDefault() {}, stopPropagation() {},
  });
  emit('pointerdown', 1, 100, 300);
  for (let i = 1; i <= 50; i++) emit('pointermove', 1, 100, 300 - i);
  assert.equal(root.writes(), 0);
  clock.tick(); assert.equal(root.scrollTop, 1050); assert.equal(root.writes(), 1);
  emit('pointermove', 1, 100, 240);
  emit('pointerup', 1, 100, 240);
  assert.equal(root.scrollTop, 1060, 'release retains the final queued delta');
  navigation.panBy(2, 3); navigation.panBy(4, 5); clock.tick();
  assert.equal(root.scrollLeft, 994); assert.equal(root.scrollTop, 1052, 'canvas-owned pans use the same batch');
  emit('pointerdown', 1, 100, 240);
  emit('pointermove', 1, 100, 230);
  emit('pointerdown', 2, 200, 230);
  assert.equal(root.scrollTop, 1062, 'pan is applied before the pinch anchor is taken');
  assert.equal(cancelled, 1);
  emit('pointermove', 2, 220, 230);
  emit('pointermove', 2, 250, 230);
  clock.tick(); assert.equal(zoom.length, 1); assert.ok(Math.abs(zoom[0] - 1.5) < 1e-8);
  emit('pointerup', 2, 250, 230);
  emit('pointermove', 1, 100, 220);
  emit('pointercancel', 1, 100, 220);
  clock.tick(); assert.equal(root.scrollTop, 1062, 'cancelled navigation must not move later');
  navigation.panBy(0, 100); host.dispose(); clock.tick();
  assert.equal(root.scrollTop, 1062, 'unmount cancels all queued movement');
});

test('unchanged page renders do not clear full-size ink overlays, but selection and content changes still repaint', () => {
  let clears = 0;
  const canvasByRef = new Map<object, any>();
  const ctx = new Proxy({}, { get: () => () => {} });
  const jsx = (type: string, props: any) => {
    if (type === 'canvas' && props.ref) {
      if (!canvasByRef.has(props.ref)) canvasByRef.set(props.ref, {
        width: 0, height: 0, style: {}, addEventListener() {}, removeEventListener() {},
        getContext: () => new Proxy(ctx, { get(target, key) { return key === 'clearRect' ? () => { clears++; } : Reflect.get(target, key); } }),
      });
      props.ref.current = canvasByRef.get(props.ref);
    }
    return { type, props };
  };
  const ink = new Proxy({
    selectionBounds: (_elements: unknown, ids: string[]) => ids.length ? { x: 10, y: 10, w: 30, h: 20 } : null,
    resizeCornerPoint: () => ({ x: 0, y: 0 }),
  }, { get(target, key) { return Reflect.get(target, key) ?? (() => {}); } });
  const host = hookHost('../src/components/notes/InkCanvas.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx }, '@/lib/notes/types': noteTypes, '@/lib/notes/shapes': shapes,
    '@/lib/notes/strokeInput': strokeInput, '@/lib/notes/nativePencil': nativePencil, '@/lib/notes/ink': ink, '@/lib/notes/inkGestures': inkGestures,
  }, { window: { devicePixelRatio: 2 } });
  const page = noteTypes.newNotebook('isolated fixture').pages[0], noop = () => {};
  const props = {
    page, tool: 'pen', color: '#111', width: 2.5, pressure: true, tuning: DEFAULT_INK_TUNING,
    highlighterTuning: DEFAULT_HIGHLIGHTER_TUNING, shapeHold: DEFAULT_SHAPE_HOLD.pen,
    eraserSettings: DEFAULT_ERASER_SETTINGS, fillColor: '#111', fillOpacity: 0, cornerRadius: 0,
    allowTouch: false, palmRejection: false, scale: 1, rasterScale: 1, images: {}, selectionIds: [], aspectLocked: true,
    onChange: noop, onSelect: noop, onTextRequest: noop, onPan: noop, onEraserUsed: noop,
    registerTouchCancellation: () => noop,
  };
  host.render('InkCanvas', props);
  const initial = clears;
  assert.equal([...canvasByRef.values()][1].width, 1, 'idle interaction layers must not allocate a full-page bitmap');
  for (let i = 0; i < 50; i++) host.render('InkCanvas', { ...props, selectionIds: [] });
  assert.equal(clears, initial, 'new empty array identities must not trigger canvas clears');
  host.render('InkCanvas', { ...props, selectionIds: ['ink'] });
  assert.equal(clears, initial + 1, 'selecting still paints handles');
  assert.ok([...canvasByRef.values()][1].width > 1, 'selection handles acquire a sharp interaction layer on demand');
  host.render('InkCanvas', { ...props, selectionIds: ['ink'] });
  assert.equal(clears, initial + 1, 'the same selected IDs also avoid repaint');
  host.render('InkCanvas', props);
  assert.equal(clears, initial + 2, 'deselecting clears the old handles');
  assert.equal([...canvasByRef.values()][1].width, 1, 'deselecting releases the idle full-page layer');
  host.render('InkCanvas', { ...props, page: { ...page, elements: [...page.elements] } });
  assert.equal(clears, initial + 3, 'changed content still updates decorations');
  host.dispose();
  assert.ok([...canvasByRef.values()].every(canvas => canvas.width === 0 && canvas.height === 0), 'unmounted pages release canvas backing stores immediately');
});

test('a production canvas scratch gesture commits one deletion and preserves the original for Undo', () => {
  const clock = frames(), page = noteTypes.newNotebook('isolated scratch fixture').pages[0];
  page.elements = [{ id: 'target', kind: 'stroke', tool: 'line', color: '#111', pressure: false, width: 3,
    points: [{ x: 250, y: 180, p: .5, t: 0 }, { x: 250, y: 230, p: .5, t: 5 }] }];
  const original = structuredClone(page.elements), commits: unknown[] = [], noop = () => {};
  let input: any;
  const ctx = new Proxy({ globalAlpha: 1 }, { get(target, key) { return Reflect.get(target, key) ?? noop; } });
  const jsx = (type: string, props: any) => {
    if (type === 'canvas' && props.ref) {
      props.ref.current ??= { width: 0, height: 0, style: {}, addEventListener: noop, removeEventListener: noop,
        getContext: () => ctx, setPointerCapture: noop, hasPointerCapture: () => false,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: page.width, height: page.height }) };
      if (props['data-note-ink']) input = props;
    }
    return { type, props };
  };
  const host = hookHost('../src/components/notes/InkCanvas.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx }, '@/lib/notes/types': noteTypes, '@/lib/notes/shapes': shapes,
    '@/lib/notes/strokeInput': strokeInput, '@/lib/notes/nativePencil': nativePencil, '@/lib/notes/ink': realInk, '@/lib/notes/inkGestures': inkGestures,
  }, { window: { devicePixelRatio: 1 }, requestAnimationFrame: clock.request, cancelAnimationFrame: clock.cancel });
  host.render('InkCanvas', {
    page, tool: 'pen', color: '#111', width: 2.5, pressure: true, tuning: DEFAULT_INK_TUNING,
    highlighterTuning: DEFAULT_HIGHLIGHTER_TUNING, shapeHold: { enabled: false, delayMs: 1000 },
    eraserSettings: DEFAULT_ERASER_SETTINGS, fillColor: '#111', fillOpacity: 0, cornerRadius: 0,
    allowTouch: false, palmRejection: false, scale: 1, rasterScale: 1, images: {}, selectionIds: [], aspectLocked: true,
    onChange: (elements: unknown) => commits.push(elements), onSelect: noop, onTextRequest: noop, onPan: noop,
    onEraserUsed: noop, registerTouchCancellation: () => noop,
  });
  let time = 0;
  const event = (x: number, y: number, up = false) => ({ currentTarget: input.ref.current, preventDefault: noop,
    nativeEvent: { preventDefault: noop, pointerId: 9, pointerType: 'pen', button: 0, buttons: up ? 0 : 1, clientX: x, clientY: y, pressure: up ? 0 : .5, timeStamp: time += 5 } });
  input.onPointerDown(event(210,200));
  for (const [from,to,y] of [[210,310,200],[310,210,202],[210,310,204],[310,210,206]]) {
    for (let i = 1; i <= 20; i++) input.onPointerMove(event(from+(to-from)*i/20,y));
  }
  input.onPointerUp(event(210,206,true)); clock.tick();
  assert.equal(commits.length, 1, 'one gesture must produce one undoable edit');
  assert.equal((commits[0] as unknown[]).length, 0, 'the strike is consumed rather than added as ink');
  assert.deepEqual(page.elements, original, 'the editor history snapshot must remain intact');
  host.dispose();
});

test('writing guard: sampled pen ink survives missing button state, cancellation and saving without a blank handoff', () => {
  for (const finish of ['up', 'cancel', 'lost'] as const) for (const surface of ['raster', 'unavailable', 'contextLost'] as const) for (const samples of [12, 240]) {
    const clock = frames(), page = noteTypes.newNotebook('writing continuity guard').pages[0], noop = () => {};
    let input: any, liveVisible = false, rasterVisible = false, savedVisible = false, duringSave = false;
    const commits: noteTypes.NoteElement[][] = [];
    const ctx = new Proxy({ globalAlpha: 1, isContextLost: () => surface === 'contextLost' }, { get(target, key) { return Reflect.get(target, key) ?? noop; } });
    const jsx = (type: string, props: any) => {
      if (type === 'svg') props.ref.current = {
        paint(elements: noteTypes.NoteElement[]) { if (props.live) liveVisible = elements.length > 0; else savedVisible = elements.length > 0; },
        clear() { if (props.live) liveVisible = false; },
      };
      if (type === 'canvas' && props.ref) {
        props.ref.current ??= { width: 0, height: 0, style: props['data-note-live-preview'] ? new Proxy({}, { set(target, key, value) { if (key === 'opacity') rasterVisible = value === '1'; return Reflect.set(target, key, value); } }) : {}, addEventListener: noop, removeEventListener: noop,
          getContext: () => props['data-note-live-preview'] && surface === 'unavailable' ? null : ctx, setPointerCapture: noop, hasPointerCapture: () => false,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: page.width, height: page.height }) };
        if (props['data-note-ink']) input = props;
      }
      return { type, props };
    };
    const host = hookHost('../src/components/notes/InkCanvas.tsx', {
      'react/jsx-runtime': { jsx, jsxs: jsx }, '@/lib/notes/types': noteTypes, '@/lib/notes/shapes': shapes,
      '@/lib/notes/strokeInput': strokeInput, '@/lib/notes/nativePencil': nativePencil, '@/lib/notes/ink': realInk, '@/lib/notes/inkGestures': inkGestures,
    }, { window: { devicePixelRatio: 1 }, requestAnimationFrame: clock.request, cancelAnimationFrame: clock.cancel });
    host.render('InkCanvas', {
      page, tool: 'pen', color: '#111', width: 2.5, pressure: true, tuning: { ...DEFAULT_INK_TUNING, streamline: 0 },
      highlighterTuning: DEFAULT_HIGHLIGHTER_TUNING, shapeHold: { enabled: false, delayMs: 1000 },
      eraserSettings: { ...DEFAULT_ERASER_SETTINGS, scratchEnabled: false }, fillColor: '#111', fillOpacity: 0, cornerRadius: 0,
      allowTouch: false, palmRejection: false, scale: 1, rasterScale: 1, images: {}, selectionIds: [], aspectLocked: true,
      onChange(elements: noteTypes.NoteElement[]) { duringSave = liveVisible || rasterVisible; commits.push(elements); },
      onSelect: noop, onTextRequest: noop, onPan: noop, onEraserUsed: noop, registerTouchCancellation: () => noop,
    });
    const event = (x: number, y: number, t: number, buttons: number) => ({ nativeEvent: {
      preventDefault: noop, pointerType: 'pen', pointerId: 9, button: 0, buttons, clientX: x, clientY: y, pressure: .5, timeStamp: t,
    } });
    input.onPointerDown(event(200, 200, 1, 1));
    for (let i = 1; i <= samples; i++) input.onPointerMove(event(200 - i * 2, 200 + Math.sin(i) * 10, i * 4, 0));
    assert.equal(clock.size(), 1, 'high-rate input schedules only one paint per display frame');
    clock.tick();
    assert.equal(rasterVisible, samples >= 192 && surface === 'raster', 'short strokes avoid allocations; long strokes retain lost/missing-context vector fallback');
    if (finish === 'up') input.onPointerUp(event(176, 195, 60, 0));
    else if (finish === 'cancel') input.onPointerCancel(event(176, 195, 60, 0));
    else input.onLostPointerCapture(event(176, 195, 60, 0));
    assert.equal(commits.length, 1, finish);
    const saved = commits[0][0] as noteTypes.InkStroke;
    assert.ok(saved.points.length >= samples + 1, 'active pen samples must not be mistaken for hover');
    assert.ok(saved.points.some(p => p.x < 180));
    assert.equal(saved.inputModel, 'precise');
    assert.ok(duringSave, 'live stroke stays visible during a synchronous save');
    assert.ok(savedVisible); assert.equal(liveVisible, false, 'live ink clears only after saved paint');
    assert.equal(rasterVisible, false);
    clock.tick();
    assert.equal(commits.length, 1, 'a late queued frame must not commit twice');
    host.dispose();
  }
});

test('editor tracks mixed-size pages without layout reads during scrolling and refreshes geometry after zoom', () => {
  const source = readFileSync(new URL('../src/components/notes/NotebookEditor.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('NotebookEditor.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let scrollEffect: ts.CallExpression | undefined, mountEffect: ts.CallExpression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect') {
      if (node.arguments[0]?.getText(ast).includes('const syncActivePage =')) scrollEffect = node;
      if (node.arguments[0]?.getText(ast).includes('new IntersectionObserver')) mountEffect = node;
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert.ok(scrollEffect); assert.ok(mountEffect);
  // Execute the production effects, isolated from unrelated account/UI effects.
  const compile = (node: ts.Node) => ts.transpileModule(node.getText(ast), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const direction of ['vertical', 'horizontal']) {
    let reads = 0, zoom = 1, observerCount = 0, mounted = new Set<string>();
    const clock = frames(), listeners = new Map<string, Function>();
    const root = {
      scrollTop: 0, scrollLeft: 0, clientWidth: 500, clientHeight: 500,
      getBoundingClientRect: () => { reads++; return { left: 25, top: 75, width: 500, height: 500 }; },
      addEventListener(name: string, fn: Function) { listeners.set(name, fn); }, removeEventListener(name: string) { listeners.delete(name); },
    };
    const pages = [{ id: 'a', start: 0, length: 400 }, { id: 'b', start: 428, length: 800 }, { id: 'c', start: 1256, length: 600 }];
    const nodes = new Map(pages.map(page => [page.id, {
      dataset: { notePageId: page.id }, getBoundingClientRect() {
        reads++;
        const start = page.start * zoom - (direction === 'horizontal' ? root.scrollLeft : root.scrollTop);
        return direction === 'horizontal'
          ? { left: 25 + start, right: 25 + start + page.length * zoom }
          : { top: 75 + start, bottom: 75 + start + page.length * zoom };
      },
    }]));
    const currentId = { current: 'a' };
    const effects: { deps: unknown[]; cleanup?: () => void }[] = [];
    let cursor = 0;
    const context = vm.createContext({
      pendingNavigation: { current: null }, pinchVisual: { current: null }, viewport: { current: root }, pageNodes: { current: nodes }, visiblePageIds: { current: new Set() }, currentId,
      live: { current: { pages } }, pageId: 'a', pageLayoutKey: 'mixed', fit: 1, zoom, scrollDirection: direction,
      requestAnimationFrame: clock.request, cancelAnimationFrame: clock.cancel,
      setScrolling() {}, setTimeout, clearTimeout,
      setSelected() {}, setPageId(id: string) { currentId.current = id; },
      setMountedPageIds(update: (old: Set<string>) => Set<string>) { mounted = update(mounted); },
      IntersectionObserver: class {
        constructor(_callback: unknown, _options: unknown) { observerCount++; }
        observe() {} disconnect() {}
      },
      useEffect(effect: () => (() => void) | void, deps: unknown[]) {
        const index = cursor++, old = effects[index];
        if (!old || deps.some((value, i) => value !== old.deps[i])) { old?.cleanup?.(); effects[index] = { deps, cleanup: effect() || undefined }; }
      },
    });
    const install = () => { cursor = 0; vm.runInContext(compile(mountEffect!), context); vm.runInContext(compile(scrollEffect!), context); };
    install(); clock.tick(); const initialReads = reads;
    // Scroll may run before IntersectionObserver delivers its next visible set.
    context.visiblePageIds.current = new Set(['a']);
    for (let i = 0; i < 40; i++) {
      if (direction === 'horizontal') root.scrollLeft = 480 + i; else root.scrollTop = 480 + i;
      listeners.get('scroll')!(); clock.tick();
    }
    assert.equal(currentId.current, 'b');
    assert.equal(reads, initialReads, 'no page rectangle measurements belong in the scroll frame');
    context.pageId = 'b'; install();
    assert.equal(observerCount, 1, 'active-page changes must not restart virtualization');
    zoom = 2; context.zoom = 2; install(); clock.tick();
    assert.equal(currentId.current, 'a', 'zoom invalidates cached geometry before active-page detection');
    assert.equal(reads, initialReads * 2);
    effects.forEach(effect => effect.cleanup?.());
  }
});
