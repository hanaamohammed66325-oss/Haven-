import type { FountainInk, InkStroke } from './types';
import { isPencilTexture, pencilRings } from './pencilTexture';

type Point = { x: number; y: number };
const MAX_COORDINATES = 49_152;
export const MAX_OUTLINE_COORDINATES = MAX_COORDINATES * 8;
const relativeNativeRings = new WeakMap<number[], { anchor: Point; ring: number[] }>();

export function fountainRingsValid(value: unknown, limit = MAX_COORDINATES): value is number[][] {
  if (!Array.isArray(value) || !value.length || value.length > limit / 6) return false;
  let total = 0;
  for (const ring of value) {
    if (!Array.isArray(ring) || ring.length < 6 || ring.length > MAX_COORDINATES || ring.length % 2 !== 0) return false;
    total += ring.length;
    if (total > limit || !ring.every(coordinate => typeof coordinate === 'number' && Number.isFinite(coordinate))) return false;
  }
  return true;
}

export function swiftOutlineValid(value: unknown): value is number[][] {
  return fountainRingsValid(value, MAX_OUTLINE_COORDINATES);
}

export function fountainInkValid(ink: { rings?: unknown; continuation?: unknown }): boolean {
  if (!fountainRingsValid(ink.rings)) return false;
  if (ink.continuation === undefined) return true;
  return Array.isArray(ink.continuation) && ink.continuation.length <= 8 &&
    ink.continuation.every(chunk => fountainRingsValid(chunk));
}

function packRings(rings: number[][], keepContinuation = false): FountainInk {
  const chunks: number[][][] = [[]];
  let count = 0;
  for (const ring of rings) {
    if (count + ring.length > MAX_COORDINATES) {
      chunks.push([]);
      count = 0;
    }
    chunks[chunks.length - 1].push(ring);
    count += ring.length;
  }
  const [first, ...continuation] = chunks;
  return { version: 1, rings: first, ...(continuation.length || keepContinuation ? { continuation } : {}) };
}

export function nativeFountainInk(rings: unknown, origin: Point): FountainInk | undefined {
  if (!swiftOutlineValid(rings)) return undefined;
  return packRings(rings.map(ring => {
    const cached = relativeNativeRings.get(ring);
    if (cached?.anchor.x === origin.x && cached.anchor.y === origin.y) return cached.ring;
    const relative = ring.map((coordinate, index) => coordinate - (index % 2 ? origin.y : origin.x));
    relativeNativeRings.set(ring, { anchor: { x: origin.x, y: origin.y }, ring: relative });
    return relative;
  }));
}

export function *nativeInkRings(ink: FountainInk): Generator<number[]> {
  yield* ink.rings;
  for (const chunk of ink.continuation ?? []) yield* chunk;
}

export function scaleFountainInk(ink: FountainInk, scale: number): FountainInk {
  const scaleChunk = (chunk: number[][]) => chunk.map(ring => ring.map(value => value * scale));
  return { ...ink, rings: scaleChunk(ink.rings), ...(ink.continuation ? { continuation: ink.continuation.map(scaleChunk) } : {}) };
}

export function mergeFountainInk(current?: FountainInk, incoming?: FountainInk, base?: FountainInk): FountainInk | undefined {
  if (!current) return incoming ?? base;
  if (current.continuation !== undefined) return current;
  // A version 1 reader can edit the visible prefix and omit the rest. A
  // current editor writes an explicit empty continuation when it erases it.
  const continuation = incoming?.continuation ?? base?.continuation;
  return continuation === undefined ? current : { ...current, continuation };
}

const generatedPencilInk = new WeakMap<InkStroke, { count: number; last: InkStroke['points'][number]; ink: FountainInk }>();

export function strokeNativeInk(stroke: InkStroke): FountainInk | undefined {
  if (stroke.tool === 'pencil') {
    if (stroke.pencilOutline) return stroke.pencilOutline;
    const texture = stroke.tuning?.pencilTexture;
    if (!isPencilTexture(texture) || !stroke.points.length) return;
    const last = stroke.points[stroke.points.length - 1];
    const cached = generatedPencilInk.get(stroke);
    if (cached?.count === stroke.points.length && cached.last === last) return cached.ink;
    const ink = { version: 1 as const, rings: pencilRings(stroke.points, stroke.width, texture) };
    generatedPencilInk.set(stroke, { count: stroke.points.length, last, ink });
    return ink;
  }
  return stroke.tool === 'highlighter' ? stroke.nativeInk : stroke.fountainInk;
}

export function nativeInkField(stroke: InkStroke, ink: FountainInk): Pick<InkStroke, 'nativeInk' | 'fountainInk' | 'pencilOutline'> {
  if (stroke.tool === 'pencil') return { pencilOutline: ink };
  return stroke.tool === 'highlighter' ? { nativeInk: ink } : { fountainInk: ink };
}

export function *fountainPolygons(stroke: InkStroke): Generator<Point[]> {
  const origin = stroke.points[0];
  const ink = strokeNativeInk(stroke);
  if (!origin || !ink) return;
  for (const ring of nativeInkRings(ink)) {
    const points: Point[] = [];
    for (let index = 0; index < ring.length; index += 2)
      points.push({ x: origin.x + ring[index], y: origin.y + ring[index + 1] });
    yield points;
  }
}

type FountainDrawingContext = CanvasRenderingContext2D & {
  recordFountainRing?: (ring: number[], origin: Point) => void;
};

export function drawFountainInk(ctx: FountainDrawingContext, stroke: InkStroke) {
  ctx.beginPath();
  const origin = stroke.points[0];
  const ink = strokeNativeInk(stroke);
  if (ctx.recordFountainRing && origin && ink) {
    for (const ring of nativeInkRings(ink)) ctx.recordFountainRing(ring, origin);
  } else {
    for (const [first, ...rest] of fountainPolygons(stroke)) {
      ctx.moveTo(first.x, first.y);
      for (const point of rest) ctx.lineTo(point.x, point.y);
      ctx.closePath();
    }
  }
  ctx.fill();
}

type RingBounds = { left: number; top: number; right: number; bottom: number };
const ringBounds = new WeakMap<number[], RingBounds>();

export function nativeRingBounds(ring: number[]): RingBounds {
  const cached = ringBounds.get(ring);
  if (cached) return cached;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let index = 0; index < ring.length; index += 2) {
    const x = ring[index], y = ring[index + 1];
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  const bounds = { left, top, right, bottom };
  ringBounds.set(ring, bounds);
  return bounds;
}

function dividePolygon(polygon: Point[], signedDistance: (point: Point) => number): [Point[], Point[]] {
  const inside: Point[] = [], outside: Point[] = [];
  let start = polygon[polygon.length - 1], from = signedDistance(start);
  for (const end of polygon) {
    const to = signedDistance(end);
    if ((from < 0) !== (to < 0)) {
      const fraction = from / (from - to);
      const intersection = { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
      inside.push(intersection);
      outside.push(intersection);
    }
    (to < 0 ? inside : outside).push(end);
    start = end;
    from = to;
  }
  return [inside, outside];
}

const eraserSides = 24;
const eraserNormals = Array.from({ length: eraserSides }, (_, index) => {
  const angle = 2 * Math.PI * index / eraserSides;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

const eraserInset = Math.cos(Math.PI / eraserSides);
function sweptEraserPlanes(start: Point, end: Point, inradius: number) {
  const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy);
  const normals = length > 0
    ? [...eraserNormals, { x: -dy / length, y: dx / length }, { x: dy / length, y: -dx / length }]
    : eraserNormals;
  return normals.map(normal => ({
    ...normal, limit: Math.max(start.x * normal.x + start.y * normal.y, end.x * normal.x + end.y * normal.y) + inradius,
  }));
}

/** Use the same swept area for the active SVG mask and the saved geometry. */
export function nativeErasePreviewPath(start: Point, end: Point, radius: number): string {
  const left = Math.min(start.x, end.x) - radius, right = Math.max(start.x, end.x) + radius;
  const top = Math.min(start.y, end.y) - radius, bottom = Math.max(start.y, end.y) + radius;
  let polygon: Point[] = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
  for (const { x, y, limit } of sweptEraserPlanes(start, end, radius * eraserInset)) {
    [polygon] = dividePolygon(polygon, point => point.x * x + point.y * y - limit);
  }
  return polygon.map(({x,y}, index) => `${index ? 'L' : 'M'}${x} ${y}`).join('') + 'Z';
}

/** Subtract the entire swept eraser between two measurements in one pass. */
export function eraseFountainInk(stroke: InkStroke, center: Point, radius: number,
  world: ((point: Point) => Point) | undefined, start = center, whole = false): InkStroke[] {
  const origin = stroke.points[0];
  const ink = strokeNativeInk(stroke);
  if (!origin || !ink || radius <= 0) return [stroke];
  const inradius = radius * eraserInset;
  const dx = center.x - start.x, dy = center.y - start.y, length = Math.hypot(dx, dy);
  const planes = sweptEraserPlanes(start, center, inradius);
  const left = Math.min(start.x, center.x) - radius, right = Math.max(start.x, center.x) + radius;
  const top = Math.min(start.y, center.y) - radius, bottom = Math.max(start.y, center.y) + radius;
  const radiusSquared = inradius * inradius, lengthSquared = length * length;
  const insideSweep = (point: Point) => {
    const x = point.x - start.x, y = point.y - start.y;
    const fraction = lengthSquared > 0 ? Math.max(0, Math.min(1, (x * dx + y * dy) / lengthSquared)) : 0;
    return (x - fraction * dx) ** 2 + (y - fraction * dy) ** 2 < radiusSquared;
  };
  const rings: number[][] = [];
  let changed = false;
  for (const ring of nativeInkRings(ink)) {
    if (!world) {
      const box = nativeRingBounds(ring);
      if (origin.x + box.right < left || origin.x + box.left > right ||
          origin.y + box.bottom < top || origin.y + box.top > bottom) {
        rings.push(ring);
        continue;
      }
    }
    const original: Point[] = [];
    for (let index = 0; index < ring.length; index += 2) {
      original.push({ x: origin.x + ring[index], y: origin.y + ring[index + 1] });
    }
    const projected = world ? original.map(world) : original;
    if (world && (projected.every(point => point.x < left) || projected.every(point => point.x > right) ||
        projected.every(point => point.y < top) || projected.every(point => point.y > bottom))) {
      rings.push(ring);
      continue;
    }
    if (whole && projected.some(insideSweep)) return [];
    if (projected.every(insideSweep)) {
      changed = true;
      continue;
    }
    let remaining = original;
    const pieces: Point[][] = [];
    for (const [index, { x, y, limit }] of planes.entries()) {
      const [inside, outside] = dividePolygon(remaining, point => {
        const translated = world ? world(point) : point;
        return translated.x * x + translated.y * y - limit;
      });
      if (inside.length < 3) break;
      if (outside.length >= 3) pieces.push(outside);
      remaining = inside;
      if (index !== planes.length - 1) continue;
      if (whole) return [];
      changed = true;
      for (const piece of pieces) rings.push(piece.flatMap(point => [point.x - origin.x, point.y - origin.y]));
      remaining = [];
    }
    if (remaining.length) rings.push(ring);
  }
  if (!changed) return [stroke];
  if (!rings.length) return [];
  return swiftOutlineValid(rings) ? [{ ...stroke, ...nativeInkField(stroke, packRings(rings, ink.continuation !== undefined)) }] : [stroke];
}
