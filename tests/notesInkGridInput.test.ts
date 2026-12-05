import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CURRENT_INPUT_REVISION, reconstructPencilInput } from '../src/lib/notes/inkFilter';
import { writingOutline } from '../src/lib/notes/inkGeometry';
import { predictedInkPoints, PREDICTION_MS } from '../src/lib/notes/strokeInput';
import { DEFAULT_INK_TUNING } from '../src/lib/notes/notesPreferences';
import { mergeCloudLibraries } from '../src/lib/notes/mergeCloudLibraries';
import { emptyLibrary, newNotebook, type InkPoint, type InkStroke } from '../src/lib/notes/types';
import { validateNotesLibrary } from '../src/lib/notes/storage';

// Measured on Hanaa's iPad in Safari (2026-11-13, public/pencil-test.html):
// every Pencil coordinate lies on the 0.5-point device grid (smallest step
// 0.500 pt), 230-365 samples/s, 4 coalesced samples per event, no pressure.
const HZ = 240;
const tuning = { ...DEFAULT_INK_TUNING, streamline: 0 };
const pen = (points: InkPoint[], zoom: number, revision: 2 | 3 = CURRENT_INPUT_REVISION, width = 3.6): InkStroke => ({
  id: 'grid', kind: 'stroke', tool: 'pen', color: '#111', width, pressure: false, renderer: 6, nibAngle: 325,
  inputModel: 'precise', inputRevision: revision, inputStep: 1 / zoom, tuning, points,
});
/** A straight line written at `speed` points/s, delivered on Safari's 0.5-point grid. */
function gridLine(zoom: number, degrees: number, speed: number, grid = .5, length = 300): InkPoint[] {
  const a = degrees * Math.PI / 180, count = Math.round(length / speed * HZ), points: InkPoint[] = [];
  for (let i = 0; i <= count; i++) {
    const d = i * speed / HZ;
    let x = 100 + d * Math.cos(a), y = 100 + d * Math.sin(a);
    if (grid) { x = Math.round(x / grid) * grid; y = Math.round(y / grid) * grid; }
    points.push({ x: x / zoom, y: y / zoom, p: .5, t: i * 1000 / HZ, angle: 325 });
  }
  return points;
}
/** Range of one outline edge around the ideal centre line, in screen points (middle 70%). */
function edgeRange(outline: number[][], zoom: number, degrees: number, length = 300): number {
  const a = degrees * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), side: number[] = [];
  for (const [px, py] of outline) {
    const x = px * zoom - 100, y = py * zoom - 100, along = x * ca + y * sa, across = -x * sa + y * ca;
    if (along > length * .15 && along < length * .85 && across > 0) side.push(across);
  }
  assert.ok(side.length > 10, 'edge sampled');
  return Math.max(...side) - Math.min(...side);
}

test('grid input: slow writing on the 0.5-point Safari grid keeps straight, even edges', () => {
  for (const zoom of [1, 2, 4.52]) for (const degrees of [3, 8, 20, 70]) for (const speed of [25, 40, 150]) {
    const range = edgeRange(writingOutline(pen(gridLine(zoom, degrees, speed), zoom, 3, 3.6 * 4.52 / zoom)), zoom, degrees);
    assert.ok(range < 1, `zoom ${zoom}, ${degrees} deg, ${speed} pt/s: edge range ${range.toFixed(2)} pt`);
  }
});

test('grid input: the revision 2 failure that reached the iPad is reproduced and fixed', () => {
  const zoom = 4.52, points = gridLine(zoom, 8, 40);
  const before = edgeRange(writingOutline(pen(points, zoom, 2)), zoom, 8);
  const after = edgeRange(writingOutline(pen(points, zoom, 3)), zoom, 8);
  assert.ok(before > 5, `revision 2 shows the recorded jagged edge (${before.toFixed(2)} pt)`);
  assert.ok(after < before / 10, `revision 3 removes it (${after.toFixed(2)} pt)`);
});

test('grid input: clean input, the start and the live tip are exact', () => {
  const clean = gridLine(1, 20, 150, 0);
  assert.ok(edgeRange(writingOutline(pen(clean, 1)), 1, 20) < .05);
  const raw = gridLine(2, 30, 60);
  const rebuilt = reconstructPencilInput(raw, .5);
  assert.deepEqual([rebuilt[0].x, rebuilt[0].y], [raw[0].x, raw[0].y]);
  for (let n = 3; n < raw.length; n += 37) {
    const live = reconstructPencilInput(raw.slice(0, n), .5), tip = live[live.length - 1];
    assert.deepEqual([tip.x, tip.y, tip.t], [raw[n - 1].x, raw[n - 1].y, raw[n - 1].t], 'no trailing gap behind the Pencil');
  }
  const copy = structuredClone(raw); reconstructPencilInput(raw, .5);
  assert.deepEqual(raw, copy, 'raw samples are never modified');
});

test('grid input: small letters and loops keep their shape at 100%', () => {
  for (const radius of [3, 5, 9]) {
    const points: InkPoint[] = [];
    const count = Math.round(2 * Math.PI * radius / 40 * HZ);
    for (let i = 0; i <= count; i++) {
      const a = i / count * 2 * Math.PI;
      points.push({ x: Math.round((50 + radius * Math.cos(a)) * 2) / 2, y: Math.round((50 + radius * Math.sin(a)) * 2) / 2, p: .5, t: i * 1000 / HZ, angle: 325 });
    }
    const centre = reconstructPencilInput(points, 1);
    const distances = centre.map(p => Math.hypot(p.x - 50, p.y - 50));
    for (const d of distances) assert.ok(Math.abs(d - radius) < .75, `loop radius ${radius}: point at ${d.toFixed(2)}`);
    assert.ok(centre.length >= 10, `loop radius ${radius} keeps ${centre.length} points`);
  }
});

test('grid input: live and saved outlines agree, and older revisions keep their geometry', () => {
  const points = gridLine(2, 12, 50);
  const ink = pen(points, 2);
  assert.deepEqual(writingOutline(ink, false), writingOutline(ink, true));
  const older = pen(points, 2, 2);
  const before = JSON.stringify(writingOutline(older));
  writingOutline(ink);
  assert.equal(JSON.stringify(writingOutline(older)), before);
  assert.notEqual(JSON.stringify(writingOutline(ink)), before);
});

test('grid input: revision 3 survives validation and an older device omitting it', () => {
  const notebook = newNotebook('grid fixture');
  notebook.pages[0].elements = [pen(gridLine(1, 10, 80, .5, 30), 1)];
  const library = { ...emptyLibrary(), notebooks: [notebook] };
  assert.doesNotThrow(() => validateNotesLibrary(library));
  const older = structuredClone(library);
  delete (older.notebooks[0].pages[0].elements[0] as InkStroke).inputRevision;
  older.notebooks[0].updatedAt += 1000;
  for (const [a, b] of [[library, older], [older, library]]) {
    const kept = mergeCloudLibraries(a, b).notebooks[0].pages[0].elements[0] as InkStroke;
    assert.equal(kept.inputRevision, 3);
  }
  const bad = structuredClone(library);
  (bad.notebooks[0].pages[0].elements[0] as any).inputRevision = 4;
  assert.throws(() => validateNotesLibrary(bad));
});

test('prediction: browser-supplied samples are used within the horizon, otherwise a short extrapolation', () => {
  const identity = (x: number, y: number) => ({ x, y });
  const points: InkPoint[] = Array.from({ length: 12 }, (_, i) => ({ x: i, y: 0, p: .5, t: i * 4, angle: 325 }));
  const frozen = structuredClone(points);
  const supplied = predictedInkPoints({ getPredictedEvents: () => [
    { clientX: 12, clientY: 0, pressure: 0, timeStamp: 48 }, { clientX: 14, clientY: 0, pressure: 0, timeStamp: 52 },
    { clientX: 30, clientY: 0, pressure: 0, timeStamp: 90 },
  ] }, points, identity, 8);
  assert.deepEqual(supplied.map(p => p.x), [12, 14], 'samples beyond the horizon are ignored');
  const extrapolated = predictedInkPoints({ getPredictedEvents: () => [] }, points, identity, 8);
  assert.equal(extrapolated.length, 1);
  assert.ok(Math.abs(extrapolated[0].x - (11 + PREDICTION_MS / 4)) < 1e-9 && extrapolated[0].y === 0);
  const fast = points.map((p, i) => ({ ...p, x: i * 20 }));
  assert.equal(predictedInkPoints({}, fast, identity, 8)[0].x, 220 + 8, 'the tail is limited to 8 points');
  const still = points.map(p => ({ ...p, x: 5 }));
  assert.deepEqual(predictedInkPoints({}, still, identity, 8), [], 'a resting Pencil gets no tail');
  assert.deepEqual(points, frozen, 'prediction never edits the real samples');
});
