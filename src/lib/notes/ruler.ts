import type { InkPoint } from './types';

export type RulerKind = 'straight' | 'inch' | 'triangle' | 'triangle60' | 'protractor';
export interface RulerGuide { kind: RulerKind; x: number; y: number; size: number; angle: number }
type Point = { x: number; y: number };
export type RulerEdge = { kind: 'line'; a: Point; b: Point } | { kind: 'arc'; radius: number };
export type RulerConstraint = { guide: RulerGuide; edge: number; scale: number };

/** On-screen thickness of the long rulers; they keep a constant screen size like a real overlay tool. */
export const RULER_SCREEN_THICKNESS = 72;
/** Page units per centimetre: PDF pages are in points (72/in), drawn pages in CSS pixels (96/in). */
export function unitsPerCentimetre(pdfPage: boolean): number { return (pdfPage ? 72 : 96) / 2.54; }

export const isLongRuler = (kind: RulerKind) => kind === 'straight' || kind === 'inch';
export const isTriangle = (kind: RulerKind) => kind === 'triangle' || kind === 'triangle60';

export function fitRuler(guide: RulerGuide, width: number, height: number): RulerGuide {
  return { ...guide, x: Math.max(24, Math.min(width - 24, guide.x)), y: Math.max(24, Math.min(height - 24, guide.y)),
    size: Math.max(160, Math.min(width * 1.6, guide.size)), angle: (guide.angle % 360 + 360) % 360 };
}
/** Snap to the common drawing angles (every 15°) when close, so straight and right angles are easy to hit. */
export function snapRulerAngle(angle: number, threshold = 1.6): number {
  const nearest = Math.round(angle / 15) * 15;
  return Math.abs(angle - nearest) <= threshold ? nearest + 0 : angle;
}
export function transformRuler(guide: RulerGuide, before: readonly Point[], after: readonly Point[], allowScale = true): RulerGuide {
  if (before.length < 2 || after.length < 2) return { ...guide, x: guide.x + after[0].x - before[0].x, y: guide.y + after[0].y - before[0].y };
  const a = { x: (before[0].x + before[1].x) / 2, y: (before[0].y + before[1].y) / 2 }, b = { x: (after[0].x + after[1].x) / 2, y: (after[0].y + after[1].y) / 2 };
  const u = { x: before[1].x - before[0].x, y: before[1].y - before[0].y }, v = { x: after[1].x - after[0].x, y: after[1].y - after[0].y };
  const ratio = allowScale ? Math.hypot(v.x, v.y) / Math.max(1, Math.hypot(u.x, u.y)) : 1, angle = Math.atan2(v.y, v.x) - Math.atan2(u.y, u.x), dx = guide.x - a.x, dy = guide.y - a.y;
  return { ...guide, x: b.x + ratio * (dx * Math.cos(angle) - dy * Math.sin(angle)), y: b.y + ratio * (dx * Math.sin(angle) + dy * Math.cos(angle)),
    size: guide.size * ratio, angle: guide.angle + angle * 180 / Math.PI };
}

export function rulerLocal(point: Point, guide: RulerGuide): Point {
  const a = guide.angle * Math.PI / 180, x = point.x - guide.x, y = point.y - guide.y;
  return { x: x * Math.cos(a) + y * Math.sin(a), y: -x * Math.sin(a) + y * Math.cos(a) };
}
export function rulerWorld(point: Point, guide: RulerGuide): Point {
  const a = guide.angle * Math.PI / 180;
  return { x: guide.x + point.x * Math.cos(a) - point.y * Math.sin(a), y: guide.y + point.x * Math.sin(a) + point.y * Math.cos(a) };
}

/** Everything about a guide's shape in its own coordinates (origin = pivot, y down). */
export function rulerGeometry(guide: RulerGuide, scale: number, pageWidth = 794, pageHeight = 1123) {
  const h = guide.size / 2;
  if (isLongRuler(guide.kind)) {
    const thickness = RULER_SCREEN_THICKNESS / scale, half = Math.max(Math.hypot(pageWidth, pageHeight) * 1.6, 2400 / scale);
    return { thickness, half, outline: `M${-half} 0 H${half} V${thickness} H${-half} Z`, hole: '',
      edges: [{ kind: 'line', a: { x: -half, y: 0 }, b: { x: half, y: 0 } }, { kind: 'line', a: { x: -half, y: thickness }, b: { x: half, y: thickness } }] as RulerEdge[] };
  }
  if (isTriangle(guide.kind)) {
    const base = guide.size, rise = guide.kind === 'triangle' ? base : base * Math.tan(Math.PI / 6);
    const c = { x: -h, y: 0 }, e = { x: h, y: 0 }, t = { x: -h, y: -rise };
    // The cut-out is the same triangle shrunk about the incentre, leaving an even frame.
    const r = (base + rise - Math.hypot(base, rise)) / 2, centre = { x: c.x + r, y: c.y - r }, k = Math.max(.15, 1 - Math.min(r * .62, 70 / scale + base * .04) / r);
    const inner = [c, e, t].map(v => ({ x: centre.x + k * (v.x - centre.x), y: centre.y + k * (v.y - centre.y) }));
    return { thickness: 0, half: h, rise, outline: `M${c.x} ${c.y} H${e.x} L${t.x} ${t.y} Z`, hole: `M${inner[0].x} ${inner[0].y} L${inner[1].x} ${inner[1].y} L${inner[2].x} ${inner[2].y} Z`, cutOut: inner,
      // The cut-out's sides guide ink too, like the inner edge of a real set square.
      edges: [{ kind: 'line', a: c, b: e }, { kind: 'line', a: c, b: t }, { kind: 'line', a: t, b: e },
        { kind: 'line', a: inner[0], b: inner[1] }, { kind: 'line', a: inner[0], b: inner[2] }, { kind: 'line', a: inner[2], b: inner[1] }] as RulerEdge[] };
  }
  const strip = h * .2, pad = h * .06, inner = h * .5;
  return { thickness: strip, half: h, outline: `M${-h - pad} ${strip} V0 H${-h} A${h} ${h} 0 0 1 ${h} 0 H${h + pad} V${strip} Z`,
    hole: `M${-inner} ${-h * .05} A${inner} ${inner} 0 0 1 ${inner} ${-h * .05} Z`,
    edges: [{ kind: 'line', a: { x: -h - pad, y: 0 }, b: { x: h + pad, y: 0 } }, { kind: 'arc', radius: h }, { kind: 'line', a: { x: -h - pad, y: strip }, b: { x: h + pad, y: strip } }] as RulerEdge[] };
}
/** Whether a page point lies inside a set square's cut-out, where ink is drawn rather than the tool moved. */
export function inRulerCutOut(guide: RulerGuide, scale: number, point: Point): boolean {
  const cut = (rulerGeometry(guide, scale) as { cutOut?: Point[] }).cutOut;
  if (!cut) return false;
  const p = rulerLocal(point, guide), side = (a: Point, b: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const s1 = side(cut[0], cut[1]), s2 = side(cut[1], cut[2]), s3 = side(cut[2], cut[0]);
  return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
}
export function rulerEdges(guide: RulerGuide, scale = 1): RulerEdge[] { return rulerGeometry(guide, scale).edges; }
export function isArcConstraint(constraint?: RulerConstraint): boolean {
  return !!constraint && rulerEdges(constraint.guide, constraint.scale)[constraint.edge]?.kind === 'arc';
}

function project(point: Point, edge: RulerEdge): Point {
  if (edge.kind === 'arc') {
    const angle = Math.max(-Math.PI, Math.min(0, Math.atan2(Math.min(0, point.y), point.x)));
    return { x: Math.cos(angle) * edge.radius, y: Math.sin(angle) * edge.radius };
  }
  const { a, b } = edge, dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
  return { x: a.x + t * dx, y: a.y + t * dy };
}
/** Lock the nearest edge at pointer down; never jump between edges mid-stroke. */
export function rulerConstraint(point: Point, guide: RulerGuide | null | undefined, tolerance: number, scale = 1): RulerConstraint | undefined {
  if (!guide) return;
  const local = rulerLocal(point, guide), edges = rulerEdges(guide, scale);
  let nearest: RulerConstraint | undefined, distance = tolerance;
  edges.forEach((edge, index) => {
    const target = project(local, edge), gap = Math.hypot(local.x - target.x, local.y - target.y);
    if (gap <= distance) { nearest = { guide: { ...guide }, edge: index, scale }; distance = gap; }
  });
  return nearest;
}
export function rulerPoint<T extends Point>(point: T, constraint: RulerConstraint): T {
  const edge = rulerEdges(constraint.guide, constraint.scale)[constraint.edge];
  return { ...point, ...rulerWorld(project(rulerLocal(point, constraint.guide), edge), constraint.guide) };
}
export function rulerPoints(points: InkPoint[], constraint?: RulerConstraint): InkPoint[] {
  return constraint ? points.map(point => rulerPoint(point, constraint)) : points;
}

/** What a guided stroke measures: a length in page units along a straight edge, or degrees along the arc. */
export function rulerMeasure(constraint: RulerConstraint, from: Point, to: Point): { kind: 'length'; value: number } | { kind: 'angle'; value: number } {
  if (isArcConstraint(constraint)) {
    const a = rulerLocal(from, constraint.guide), b = rulerLocal(to, constraint.guide);
    return { kind: 'angle', value: Math.abs(Math.atan2(b.y, b.x) - Math.atan2(a.y, a.x)) * 180 / Math.PI };
  }
  return { kind: 'length', value: Math.hypot(to.x - from.x, to.y - from.y) };
}

export type RulerTicks = { minor: number; mid: number; major: number };
const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500];
/**
 * Graduation steps (in the ruler's own unit) for the current zoom: labels stay
 * readable when zoomed out and millimetres / sixteenths appear when zoomed in.
 */
export function rulerTicks(unitPx: number, imperial: boolean): RulerTicks {
  const major = nice.find(step => step * unitPx >= 32) ?? 1000;
  const fractions = imperial ? [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1] : [.1, .5, 1];
  const minor = [...fractions, ...nice].find(step => step * unitPx >= 3.5 && step <= major && Math.abs(major / step - Math.round(major / step)) < 1e-6) ?? major;
  const mid = major / 2 >= minor && Math.abs(major / 2 / minor - Math.round(major / 2 / minor)) < 1e-6 ? major / 2 : major;
  return { minor, mid, major };
}
export function formatRulerNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
