import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  beginNativeStroke, installNativePencil, nativeStrokeLive, onPencilGesture, pencilEventSamples, receiveNativeBatch,
  resetNativePencilForTests, setPencilPaletteRails, takeNativeSamples, watchPencilPaletteHover, type NativeSample,
} from "../src/lib/notes/nativePencil";
import { pencilPaletteLayout } from '../src/components/notes/pencilPaletteLayout';
import { strokeInputPoints } from "../src/lib/notes/strokeInput";
import { preciseWritingInput } from '../src/lib/notes/inkFilter';
import { writingOutline } from '../src/lib/notes/inkGeometry';
import { DEFAULT_INK_TUNING } from '../src/lib/notes/notesPreferences';
import type { InkStroke } from '../src/lib/notes/types';

type TestWindow = {
  __havenNativePencil?: boolean;
  visualViewport?: { scale: number; offsetLeft: number; offsetTop: number };
  havenPencil?: (g: string, sentAt?: number | null, location?: [number, number, number?, number?]) => void;
  havenPencilPaletteHover?: (id: number, location: [number, number] | null) => void;
  havenNative?: (b: unknown) => void;
  webkit?: { messageHandlers?: { havenPencilPalette?: { postMessage: (message: number | number[]) => void } } };
};
const g = globalThis as unknown as { window?: TestWindow };
const at = (x: number, y: number, t: number, force = 0) => [x, y, force, 1.2, 0.4, t] satisfies NativeSample;

beforeEach(() => {
  resetNativePencilForTests();
  g.window = { __havenNativePencil: true, visualViewport: { scale: 1, offsetLeft: 0, offsetTop: 0 } };
});

test("in a normal browser the bridge is inert", () => {
  g.window = {};
  receiveNativeBatch({ p: "b", s: [at(1, 1, 5000)] }, 10);
  assert.equal(beginNativeStroke(10), false);
  assert.equal(takeNativeSamples(10), null);
});

test("native samples keep sub-pixel positions and map to the page clock", () => {
  receiveNativeBatch({ p: "b", s: [at(10.25, 20.75, 5000)] }, 100);
  assert.equal(beginNativeStroke(101), true);
  receiveNativeBatch({ p: "m", s: [at(10.5, 21.125, 5004), at(10.875, 21.5, 5008)] }, 109);
  const samples = takeNativeSamples(110)!;
  assert.deepEqual(samples.map(s => [s.clientX, s.clientY]), [[10.25, 20.75], [10.5, 21.125], [10.875, 21.5]]);
  assert.deepEqual(samples.map(s => s.timeStamp), [100, 104, 108]);
  assert.deepEqual(takeNativeSamples(111), [], "a live stroke with nothing new waits for the frame");
});

test("measured UIKit roll survives coalescing and the precise endpoint", () => {
  receiveNativeBatch({ p: "b", s: [[...at(10, 20, 5000), -1.5]] }, 100);
  receiveNativeBatch({ p: "m", s: [[...at(11, 21, 5004), 0]] }, 104);
  const endpoint = pencilEventSamples({ clientX: 11, clientY: 21, pressure: 0.1,
    timeStamp: 104, pointerType: 'pen', type: 'pointermove' }, 99, 104);
  assert.equal(endpoint.nativeRollAngle, 0);
  assert.equal(endpoint.getCoalescedEvents?.()[0]?.nativeRollAngle, -1.5);
  receiveNativeBatch({ p: "m", s: [at(12, 21, 5008), [...at(13, 21, 5012), Infinity]] }, 112);
  assert.deepEqual(takeNativeSamples(113)?.map(s => s.nativeRollAngle), [undefined, undefined]);
});

test("visual viewport zoom and offset are undone", () => {
  g.window!.visualViewport = { scale: 2, offsetLeft: 30, offsetTop: 40 };
  receiveNativeBatch({ p: "b", s: [at(100, 50, 1)] }, 1);
  const [first] = takeNativeSamples(2)!;
  assert.equal(first.clientX, 80);
  assert.equal(first.clientY, 65);
});

test("leftovers from an earlier stroke never leak into the next one", () => {
  receiveNativeBatch({ p: "b", s: [at(1, 1, 0)] }, 0);
  receiveNativeBatch({ p: "e", s: [at(2, 2, 4)] }, 5);
  assert.equal(nativeStrokeLive(6), false);
  assert.equal(beginNativeStroke(7), false, "the next stroke starts without the old samples");
  assert.equal(takeNativeSamples(8), null);
});

test("a frame that goes quiet hands the stroke back to browser samples", () => {
  receiveNativeBatch({ p: "b", s: [at(1, 1, 0)] }, 0);
  assert.equal(beginNativeStroke(10), true);
  takeNativeSamples(20);
  assert.equal(takeNativeSamples(400), null);
  assert.equal(nativeStrokeLive(400), false);
});

test("missing force is reported as no pressure, so ink keeps its usual fallback", () => {
  receiveNativeBatch({ p: "b", s: [at(0, 0, 0), at(3, 0, 4, 0.6)] }, 4);
  const samples = takeNativeSamples(5)!;
  assert.deepEqual(samples.map(s => s.pressure), [0, 0.6]);
  const last = samples[samples.length - 1];
  const points = strokeInputPoints({ ...last, getCoalescedEvents: () => samples.slice(0, -1) }, undefined, (x, y) => ({ x, y }));
  assert.equal(points[0].p, 0.5);
  assert.ok(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test("squeeze and double-tap reach listeners; other messages are ignored", () => {
  const seen: string[] = [];
  const stop = onPencilGesture(gesture => seen.push(gesture));
  installNativePencil();
  g.window!.havenPencil?.("squeeze");
  g.window!.havenPencil?.("doubleTap");
  g.window!.havenPencil?.("eraseEverything");
  stop();
  g.window!.havenPencil?.("squeeze");
  assert.deepEqual(seen, ["squeeze", "doubleTap"]);
});

test('graphite keeps coalesced input while the separate native packet is late', () => {
  receiveNativeBatch({ p: 'b', s: [at(18, 8, 5000, .25)] }, 100);
  const event = (clientX: number, clientY: number, timeStamp: number, pressure = .5) =>
    ({ clientX, clientY, pressure, timeStamp, pointerType: 'pen', type: 'pointermove' });
  const initial = pencilEventSamples(event(18, 8, 100), undefined, 100);
  const corner = event(16, 9, 104);
  const next = { ...event(14, 12, 108), getCoalescedEvents: () => [corner] };
  assert.equal(pencilEventSamples(next, initial.timeStamp, 108), next);
  receiveNativeBatch({ p: 'm', s: [at(16, 9, 5004), at(14, 12, 5008)] }, 110);
  const continuing = event(12, 13, 112);
  assert.equal(pencilEventSamples(continuing, next.timeStamp, 112), continuing);
  receiveNativeBatch({ p: 'm', s: [at(10.25, 12.75, 5016, .75)] }, 116);
  const precise = pencilEventSamples(event(10, 13, 116), 112, 116);
  assert.deepEqual([precise.clientX, precise.clientY, precise.pressure, precise.altitudeAngle, precise.azimuthAngle],
    [10.25, 12.75, .75, 1.2, .4]);
  const draw = (input: Parameters<typeof strokeInputPoints>[0], previous?: Parameters<typeof strokeInputPoints>[1]) =>
    strokeInputPoints(input, previous, (x, y) => ({ x, y }));
  const first = draw(initial);
  const digits = draw(next, first.at(-1));
  assert.deepEqual(digits.map(({ x, y }) => [x, y]), [[16, 9], [15, 10.5], [14, 12]]);
  const endpoint = draw(continuing, digits.at(-1)).at(-1)!;
  assert.deepEqual([endpoint.x, endpoint.y], [12, 13]);
});

test('writing guard: native and browser samples share the same cleanup and live/saved ink geometry', () => {
  const native = Array.from({ length: 240 }, (_, i) => at(200 - i * .3, 70 + 6 * Math.sin(i / 10), 5000 + i * 1000 / 240, .5));
  receiveNativeBatch({ p: 'b', s: [native[0]] }, 100);
  receiveNativeBatch({ p: 'm', s: native.slice(1) }, 1100);
  const samples = takeNativeSamples(1100)!;
  const last = samples.at(-1)!;
  const received = strokeInputPoints({ ...last, getCoalescedEvents: () => samples.slice(0, -1) }, undefined, (x, y) => ({ x, y }));
  const browser = native.map(([clientX, clientY, pressure, altitudeAngle, azimuthAngle, timeStamp]) =>
    ({ clientX, clientY, pressure, altitudeAngle, azimuthAngle, timeStamp: timeStamp - 4900 }));
  const browserPoints = strokeInputPoints({ ...browser.at(-1)!, getCoalescedEvents: () => browser.slice(0, -1) }, undefined, (x, y) => ({ x, y }));
  assert.deepEqual(received, browserPoints, 'both inputs meet at strokeInputPoints');
  for (const streamline of [0, .28, 1]) {
    assert.deepEqual(preciseWritingInput(received, 1, streamline), preciseWritingInput(browserPoints, 1, streamline));
    const ink: InkStroke = { id: 'shared-input', kind: 'stroke', renderer: 6, inputModel: 'precise', inputRevision: 2, inputStep: 1, tool: 'pen', width: 2.5, color: '#111', pressure: true, tuning: { ...DEFAULT_INK_TUNING, streamline }, points: received };
    assert.deepEqual(writingOutline(ink, false), writingOutline({ ...ink, points: browserPoints }, true));
  }
});

test('Pencil squeeze carries the hover point in client coordinates and accepts the old host payload', () => {
  g.window!.visualViewport = { scale: 2, offsetLeft: 10, offsetTop: 15 };
  const points: unknown[] = [];
  const stop = onPencilGesture((_, anchor) => points.push(anchor));
  g.window!.havenPencil?.('squeeze', null, [80, 120]);
  g.window!.havenPencil?.('squeeze', null, [80, 120, -.8, .7]);
  g.window!.havenPencil?.('squeeze', null, [80, 120, Infinity, .7]);
  g.window!.havenPencil?.('squeeze');
  g.window!.havenPencil?.('squeeze', null, [10, Infinity]);
  stop();
  assert.deepEqual(points, [{ clientX: 50, clientY: 75 }, { clientX: 50, clientY: 75, azimuth: -.8, altitude: .7 },
    { clientX: 50, clientY: 75 }, undefined, undefined]);
});

test('the native palette hover subscription rejects stale poses and maps both coordinate directions', () => {
  const win = g.window!;
  const messages: (number | number[])[] = [], received: unknown[] = [];
  win.visualViewport = { scale: 2, offsetLeft: 10, offsetTop: 15 };
  win.webkit = { messageHandlers: { havenPencilPalette: { postMessage: message => messages.push(message) } } };
  const close = watchPencilPaletteHover(point => received.push(point))!;
  const tracking = messages[0] as number;
  win.havenPencilPaletteHover?.(tracking - 1, [40, 60]);
  win.havenPencilPaletteHover?.(tracking, [80, 120]);
  win.havenPencilPaletteHover?.(tracking, null);
  setPencilPaletteRails(50, 75, 0, 100, 2, 155, 1.5);
  close();
  assert.deepEqual(received, [{ clientX: 50, clientY: 75 }, null]);
  assert.deepEqual(messages, [tracking, [tracking, 80, 120, 0, 200, 2, 310, 1.5, 52], 0]);
  assert.equal(win.havenPencilPaletteHover, undefined);
});

test('both fixed palette rails fit the visible editor near each edge and corner', () => {
  for (const width of [230, 280, 390, 507, 694, 820, 1180, 1366]) for (const height of [250, 460, 834]) {
    const safe = { left: 10, top: 10, right: width - 10, bottom: height - 10 };
    for (const clientX of [0, width / 2, width]) for (const clientY of [0, height / 2, height]) {
      for (const azimuth of [-Math.PI, -1.3, .8, Math.PI]) {
        const { x, y, extent, capacity, radius, span, secondaryRadius, secondarySpan } =
          pencilPaletteLayout({ clientX, clientY, azimuth, altitude: .5 }, safe);
        assert.ok([x + extent.left - safe.left, safe.right - x - extent.right,
          y + extent.top - safe.top, safe.bottom - y - extent.bottom].every(gap => gap > -.01),
        JSON.stringify({ width, height, clientX, clientY, azimuth, x, y, extent }));
        assert.ok(capacity >= 3 && capacity <= 7);
        assert.ok(secondaryRadius * secondarySpan < radius * span);
      }
    }
  }
});
