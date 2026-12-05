import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import ts from 'typescript';
import * as placement from '../src/lib/haviCompanionPlacement';
import * as art from '../src/lib/haviCompanionArt';
import * as motion from '../src/lib/haviCompanionMotion';
import * as continuity from '../src/lib/haviCompanionContinuity';
import * as behavior from '../src/lib/haviCompanionBehavior';

type Kind = 'fox' | 'tiger';
type Listener = (event: any) => void;

class Events {
  listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, detail?: unknown) {
    for (const listener of this.listeners.get(type) || []) listener({ detail, stopPropagation() {} });
  }
}

class Element extends Events {
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  tabIndex = -1;
  isConnected = true;
  offsetParent: unknown = {};
  tag: string;
  rect: { left: number; top: number; width: number; height: number };
  constructor(tag: string, rect = { left: 100, top: 200, width: 500, height: 200 }) {
    super(); this.tag = tag; this.rect = rect;
  }
  getBoundingClientRect() {
    return { ...this.rect, right: this.rect.left + this.rect.width, bottom: this.rect.top + this.rect.height };
  }
  closest() { return null; }
  contains(target: unknown) { return target === this; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  blur() {}
}

class Canvas extends Element {
  width = 0;
  height = 0;
  drawn: Record<string, any> | null = null;
  context: any;
  constructor() {
    super('canvas');
    this.context = { canvas: this, clearRect() {}, fillRect() {}, save() {}, restore() {}, translate() {}, scale() {} };
  }
  getContext() { return this.context; }
}

const source = readFileSync(new URL('../src/components/HaviCompanion.jsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'HaviCompanion.jsx',
}).outputText;

/** Run the real component effect and helpers, replacing only browser/React scheduling. */
function mount(kind: Kind) {
  let now = 0, nextRaf = 0;
  const previousComputedStyle = (globalThis as any).getComputedStyle;
  const computedStyle = () => ({ backgroundColor: '#ffffff', borderRadius: '12px', borderWidth: '1px', boxShadow: 'none' });
  (globalThis as any).getComputedStyle = computedStyle;
  const callbacks = new Map<number, (now: number) => void>();
  const effects: Array<() => (() => void)> = [];
  const elements: Element[] = [];
  const card = new Element('article');
  const window = new Events() as Events & { havi: unknown };
  window.havi = { bounds: () => null, currentCard: () => null };
  const media = Object.assign(new Events(), { matches: false });
  const main = { querySelectorAll: () => [card] };
  const document = Object.assign(new Events(), {
    hidden: false, activeElement: null,
    querySelector: (selector: string) => selector === 'main' ? main : null,
    querySelectorAll: () => [],
  });
  const jsx = (tag: string, props: any) => {
    if (typeof tag !== 'string') return null;
    const element = tag === 'canvas' ? new Canvas() : new Element(tag);
    Object.assign(element.style, props.style);
    if (props.ref) props.ref.current = element;
    if (props['data-havi-companion']) element.dataset.haviCompanion = props['data-havi-companion'];
    elements.push(element);
    return element;
  };
  const imports: Record<string, any> = {
    react: { useRef: () => ({ current: null }), useEffect: (effect: () => (() => void)) => effects.push(effect) },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: Symbol('Fragment') },
    '@/lib/haviCompanionPlacement': placement,
    '@/lib/haviCompanionArt': {
      ...art,
      paintCompanion(ctx: any, kind: Kind, scale: number, pad: number, height: number, frame: any) {
        ctx.canvas.drawn = { ...frame };
        return art.paintCompanion(ctx, kind, scale, pad, height, frame);
      },
    },
    '@/lib/haviCompanionMotion': motion,
    '@/lib/haviCompanionContinuity': continuity,
    '@/lib/haviCompanionBehavior': behavior,
  };
  const module = { exports: {} as { default: (props: any) => unknown } };
  const deterministicMath = Object.create(Math);
  deterministicMath.random = () => .1;
  new Script(compiled, { filename: 'HaviCompanion.jsx' }).runInNewContext({
    module, exports: module.exports,
    require: (name: string) => {
      assert.ok(name in imports, `Unexpected component import: ${name}`);
      return imports[name];
    },
    window, document, Element, Math: deterministicMath,
    location: { pathname: '/dashboard/' }, innerWidth: 1000, innerHeight: 800,
    performance: { now: () => now }, matchMedia: () => media,
    getComputedStyle: computedStyle,
    requestAnimationFrame: (callback: (now: number) => void) => {
      const id = ++nextRaf; callbacks.set(id, callback); return id;
    },
    cancelAnimationFrame: (id: number) => callbacks.delete(id),
  });
  module.exports.default({ kind, corner: kind === 'fox' ? 'left' : 'right', size: kind === 'fox' ? 44 : 48 });
  const cleanups = effects.map(effect => effect());
  const box = elements.find(element => element.dataset.haviCompanion === kind)!;
  const canvas = elements.find(element => element instanceof Canvas) as Canvas;
  const scale = Math.max(3, Math.round((kind === 'fox' ? 44 : 48) / art.COMPANION_W[kind]));
  const ground = Math.max(2, Math.round(scale * .7));
  return {
    card, box, canvas, window, ground,
    until(end: number) {
      while (now < end) {
        now = Math.min(end, now + 16);
        const frame = [...callbacks.values()]; callbacks.clear();
        for (const callback of frame) callback(now);
      }
    },
    sleep() { window.emit('havi:activity', { activity: 'sleep' }); },
    wake() { window.emit('havi:activity', { activity: 'watch' }); },
    poke() { window.emit('havi:poke'); },
    relativeLeft() { return parseFloat(box.style.left) - card.rect.left; },
    assertSleepingOnEdge() {
      assert.equal(box.style.opacity, '1', 'the sleeping pet is visible after the card returns');
      assert.ok(Math.abs(Number(box.dataset.haviTop) + canvas.height - card.rect.top - ground) <= 1,
        `feet must stay on the card edge; actual=${Number(box.dataset.haviTop) + canvas.height}, expected=${card.rect.top + ground}`);
      assert.equal(canvas.drawn?.pose, 'curl', 'folding completes rather than freezing in a partial standing/sniff pose');
    },
    dispose() {
      for (const cleanup of cleanups) cleanup();
      if (previousComputedStyle === undefined) delete (globalThis as any).getComputedStyle;
      else (globalThis as any).getComputedStyle = previousComputedStyle;
    },
  };
}

for (const kind of ['fox', 'tiger'] as const) {
  test(`${kind}: sleep from mount preserves the full reveal and entry side, then wakes normally`, () => {
    const pet = mount(kind);
    try {
      pet.sleep();
      pet.until(600);
      assert.equal(pet.box.dataset.haviMotion, 'emerge', 'sleep cannot bypass the initial card-edge reveal');
      const entryLeft = pet.relativeLeft();
      pet.until(1300);
      assert.equal(pet.box.dataset.haviMotion, 'emerge', 'the reveal continues through its second stage');
      pet.until(2400);
      pet.assertSleepingOnEdge();
      assert.ok(Math.abs(pet.relativeLeft() - entryLeft) <= 2, 'sleep keeps the entry side rather than moving to the lane midpoint');
      const sleepingLeft = pet.relativeLeft();
      pet.wake();
      pet.until(3400);
      assert.equal(pet.box.dataset.haviMotion, 'walk', 'the paused behavior clock resumes after sleep');
      assert.notEqual(pet.canvas.drawn?.pose, 'curl');
      assert.ok(Math.abs(pet.relativeLeft() - sleepingLeft) > 4, 'the awake animal can continue its walking behavior');
    } finally { pet.dispose(); }
  });

  test(`${kind}: a partial reveal completes after a sleeping offscreen return`, () => {
    const pet = mount(kind);
    try {
      pet.until(600);
      assert.equal(pet.box.dataset.haviMotion, 'emerge');
      const entryLeft = pet.relativeLeft();
      pet.card.rect.top = -120;
      pet.until(800);
      assert.equal(pet.box.style.opacity, '0');
      pet.sleep();
      pet.card.rect.top = 240;
      pet.until(3600);
      pet.assertSleepingOnEdge();
      assert.ok(Math.abs(pet.relativeLeft() - entryLeft) <= 2,
        'sleeping during the reveal preserves the chosen entry side');
    } finally { pet.dispose(); }
  });

  test(`${kind}: a sleeping pet follows its card through scroll and repeated Havi pokes`, () => {
    const pet = mount(kind);
    try {
      pet.sleep();
      pet.until(2400);
      pet.assertSleepingOnEdge();
      const before = pet.relativeLeft();
      pet.card.rect.top = -120;
      pet.until(2600);
      assert.equal(pet.box.style.opacity, '0');
      pet.card.rect.top = 300; pet.card.rect.left += 30;
      pet.until(2616);
      assert.equal(pet.box.dataset.haviMotion, 'nap', 'the first downward return is sleep, not a false airborne walk');
      pet.assertSleepingOnEdge();
      assert.ok(Math.abs(pet.relativeLeft() - before) <= 2, 'the first returned frame retains the same perch');
      pet.until(3800);
      pet.assertSleepingOnEdge();
      assert.ok(Math.abs(pet.relativeLeft() - before) <= 2, 'scroll/layout changes keep the card-relative perch');
      for (const start of [3800, 4500, 5200]) {
        pet.poke();
        pet.until(start + 160);
        assert.equal(pet.box.dataset.haviMotion, 'poke');
        pet.until(start + 650);
        pet.assertSleepingOnEdge();
        assert.ok(Math.abs(pet.relativeLeft() - before) <= 2, 'Havi pokes do not move the sleeping perch');
      }
    } finally { pet.dispose(); }
  });
}
