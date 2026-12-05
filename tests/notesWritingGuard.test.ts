import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { preciseWritingInput, denoiseInkInput } from '../src/lib/notes/inkFilter';
import { writingOutline } from '../src/lib/notes/inkGeometry';
import { DEFAULT_INK_TUNING } from '../src/lib/notes/notesPreferences';
import { mergeCloudLibraries } from '../src/lib/notes/mergeCloudLibraries';
import { emptyLibrary, newNotebook, type InkPoint, type InkStroke } from '../src/lib/notes/types';
import { validateNotesLibrary } from '../src/lib/notes/storage';
import { resizeElements } from '../src/lib/notes/ink';
import { applyOps, diffNotebooks, rebaseHistory, validOp } from '../src/lib/notes/sharedOps';

const point = (x: number, y: number, t = 0): InkPoint => ({ x, y, t, p: .5, angle: 325 });
const stroke = (points: InkPoint[], streamline = 0): InkStroke => ({
  id: 'writing-guard', kind: 'stroke', tool: 'pen', color: '#111', width: .4, pressure: false,
  renderer: 6, inputModel: 'precise', inputRevision: 2, inputStep: 1, tuning: { ...DEFAULT_INK_TUNING, streamline }, points,
});

test('writing guard: shared notebook operations and collaborative undo preserve revised geometry', () => {
  const base = newNotebook('Writing', null);
  const mine = stroke([point(0, 0), point(1, .3, 4), point(2, 0, 8)]);
  const theirs = { ...stroke([point(4, 4), point(5, 5, 4)]), id: 'other-member' };
  const local = { ...base, pages: [{ ...base.pages[0], elements: [mine] }] };
  const ops = JSON.parse(JSON.stringify(diffNotebooks(base, local, 10)));
  assert.ok(ops.every(validOp));
  const received = applyOps(base, ops);
  assert.deepEqual(received.pages[0].elements[0], mine);
  const combined = applyOps(received, [{ t: 'el', page: received.pages[0].id, el: theirs, after: mine.id }]);
  const undone = rebaseHistory({ pages: base.pages, pageTrash: base.pageTrash }, received, combined);
  assert.deepEqual(undone.pages[0].elements, [theirs], 'undo removes my line while keeping the other member geometry');
  const saved = received.pages[0].elements[0] as InkStroke;
  assert.deepEqual(writingOutline(saved), writingOutline(mine));
});

test('writing guard: zero preserves small loops, sharp turns and RTL motion within a quarter pixel at every zoom', () => {
  for (const zoom of [.35, 1, 2.57, 8]) for (const hz of [60, 120, 240, 480]) for (const size of [.4, .8, 1.5, 3]) {
    const raw = [[0, 0], [-size, 0], [-size, size], [0, size], [0, 0]].map(([x, y], i) => point(x / zoom, y / zoom, i * 1000 / hz));
    const original = structuredClone(raw), filtered = preciseWritingInput(raw, 1 / zoom, 0);
    assert.equal(filtered.length, raw.length, 'no intentional sample may disappear');
    filtered.forEach((p, i) => {
      assert.ok(Math.hypot(p.x - raw[i].x, p.y - raw[i].y) * zoom <= .25000001, 'bounded cleanup must follow the hand');
      assert.equal(p.p, raw[i].p); assert.equal(p.t, raw[i].t); assert.equal(p.angle, raw[i].angle);
    });
    assert.ok(Math.max(...filtered.map(p => p.y)) > size / zoom * .5, 'the small loop must not collapse');
    assert.deepEqual(raw, original);
  }
  const loop = [point(0, 0), point(.4, 0, 4), point(.4, .4, 8), point(0, .4, 12), point(0, 0, 16)];
  assert.equal(denoiseInkInput(loop, 1).length, 2, 'the fixture reproduces the old loop loss');
});

test('writing guard: cleanup reduces subpixel noise without inventing samples or changing pressure', () => {
  const raw = Array.from({ length: 480 }, (_, i) => point(i * .4, 20 + Math.sin(i * 2.1) * .22, i * 1000 / 240));
  const clean = preciseWritingInput(raw, 1, 0);
  const rms = (points: InkPoint[]) => Math.sqrt(points.reduce((sum, p) => sum + (p.y - 20) ** 2, 0) / points.length);
  assert.ok(rms(clean) < rms(raw) * .8);
  assert.equal(clean.length, raw.length);
});

test('writing guard: live cleanup processes only appended samples, does not multiply long strokes, and matches cold replay', () => {
  for (const strength of [0, .28, 1]) {
    let reads = 0;
    const raw: InkPoint[] = [];
    const watched = new Proxy(raw, { get(target, key, receiver) { if (typeof key === 'string' && /^\d+$/.test(key)) reads++; return Reflect.get(target, key, receiver); } });
    for (let i = 0; i < 10000; i += 8) {
      for (let j = i; j < i + 8; j++) raw.push(point(400 - j * .15, 30 + 5 * Math.sin(j / 9), j * 1000 / 240));
      const before = reads;
      const out = preciseWritingInput(watched, 1, strength, .5, true);
      assert.equal(out.length, raw.length);
      assert.ok(reads - before < 40, 'appending eight points must not re-read the entire stroke');
    }
    const live = structuredClone(preciseWritingInput(watched, 1, strength, .5, true));
    assert.deepEqual(live, preciseWritingInput(raw, 1, strength, .5));
    const prefix = live.slice(0, 100);
    raw.push(point(-1110, 35, 50000));
    assert.deepEqual(preciseWritingInput(watched, 1, strength, .5, true).slice(0, 100), prefix, 'later input must never move earlier letters');
  }
});

test('writing guard: live/saved/export outlines agree at all stabilization levels and old ink remains on its legacy path', () => {
  const points = Array.from({ length: 160 }, (_, i) => point(200 - i * .9, 80 + 6 * Math.sin(i / 7), i * 4));
  for (const strength of [0, .28, 1]) for (const tool of ['pen', 'pencil', 'highlighter'] as const) {
    const ink = { ...stroke(points, strength), tool, highlight: tool === 'highlighter' ? { stabilization: strength, opacity: .24, straight: false } : undefined };
    const original = structuredClone(ink);
    assert.deepEqual(writingOutline(ink, false), writingOutline(ink, true));
    assert.deepEqual(ink, original);
    const legacy = { ...ink, inputModel: undefined };
    const before = writingOutline(legacy);
    writingOutline(ink, false);
    assert.deepEqual(writingOutline(legacy), before);
    assert.notDeepEqual(writingOutline(ink), before);
  }
});

test('writing guard: model survives validation, resizing and an older device omitting it in either merge direction', () => {
  const notebook = newNotebook('writing guard fixture');
  notebook.pages[0].elements = [stroke([point(20, 20), point(24, 23, 4), point(30, 20, 8)])];
  const library = { ...emptyLibrary(), notebooks: [notebook] };
  assert.doesNotThrow(() => validateNotesLibrary(library));
  const older = structuredClone(library);
  delete (older.notebooks[0].pages[0].elements[0] as InkStroke).inputModel;
  delete (older.notebooks[0].pages[0].elements[0] as InkStroke).inputRevision;
  older.notebooks[0].updatedAt += 1000;
  for (const [a, b] of [[library, older], [older, library]]) {
    const kept = mergeCloudLibraries(a, b).notebooks[0].pages[0].elements[0] as InkStroke;
    assert.equal(kept.inputModel, 'precise');
    assert.equal(kept.inputRevision, 2, 'an older device cannot remove the geometry revision');
    assert.deepEqual(kept.points, (notebook.pages[0].elements[0] as InkStroke).points);
  }
  assert.equal((resizeElements(notebook.pages[0].elements, ['writing-guard'], 2)[0] as InkStroke).inputModel, 'precise');
  const bad = structuredClone(library);
  (bad.notebooks[0].pages[0].elements[0] as any).inputModel = 'unknown';
  assert.throws(() => validateNotesLibrary(bad));
});

test('video regression: fast one-pixel quantization is cleaned at zero without losing small corners or adding tip lag', () => {
  for (const zoom of [.35, 1, 2.34, 3.35, 4.39, 5, 8]) {
    for (const speed of [.4, 1, 3]) {
      const raw = Array.from({ length: 480 }, (_, i) => point(i * speed / zoom, (i % 2 ? .5 : -.5) / zoom, i * 1000 / 240));
      const old = preciseWritingInput(raw, 1 / zoom, 0);
      const clean = preciseWritingInput(raw, 1 / zoom, 0, 0, false, 2);
      const rms = (p: InkPoint[]) => Math.sqrt(p.reduce((s, p) => s + (p.y * zoom) ** 2, 0) / p.length);
      assert.ok(rms(clean) < .12, `one-pixel noise remains visible at zoom ${zoom}: ${rms(clean)}`);
      assert.ok(rms(clean) < rms(old), 'the recorded regression must improve on the rejected precise model');
      clean.forEach((p, i) => {
        assert.ok(Math.hypot(p.x - raw[i].x, p.y - raw[i].y) * zoom <= .50000001);
        if(i>1)assert.ok(Math.abs(p.x-raw[i].x)*zoom<1e-10,'cleanup cannot lag behind straight writing');
      });
    }
    for (const size of [.4, .8, 1.5, 3]) {
      const raw = [[0,0],[-size,0],[-size,size],[0,size],[0,0]].map(([x,y],i)=>point(x/zoom,y/zoom,i*1000/240));
      const clean = preciseWritingInput(raw, 1 / zoom, 0, 0, false, 2);
      assert.equal(clean.length, raw.length);
      clean.forEach((p,i)=>assert.ok(Math.hypot(p.x-raw[i].x,p.y-raw[i].y)*zoom<=.25000001));
      assert.ok(Math.max(...clean.map(p=>p.y))*zoom>size*.5);
    }
  }
});

test('video regression: revised live cleanup is incremental and agrees with saved replay at every stabilization level', () => {
  for (const amount of [0, .28, 1]) {
    const points: InkPoint[] = [];
    for (let i = 0; i < 400; i += 4) {
      for(let j=i;j<i+4;j++)points.push(point(j*.7,20+Math.sin(j/5),j*1000/240));
      assert.deepEqual(preciseWritingInput(points, 1, amount, 1, true, 2), preciseWritingInput([...points], 1, amount, 1, false, 2));
    }
  }
});

test('writing guard: the legacy zero-stabilization outline keeps its exact reference fingerprint', () => {
  const raw = Array.from({ length: 160 }, (_, i) => point(200 - i * .9, 80 + 6 * Math.sin(i / 7), i * 4));
  const old = { ...stroke(raw), inputModel: undefined };
  assert.equal(createHash('sha256').update(JSON.stringify(writingOutline(old))).digest('hex'), '5c1b73acfd72a9214387a69829831b2436fb1d20624c275db74752430e0272b1');
});
