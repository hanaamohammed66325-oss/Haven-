import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitRuler, transformRuler, rulerConstraint, rulerPoint, rulerWorld, rulerMeasure, rulerTicks, snapRulerAngle, unitsPerCentimetre, rulerGeometry, RULER_SCREEN_THICKNESS, type RulerGuide } from '../src/lib/notes/ruler';

const ruler: RulerGuide = { kind: 'straight', x: 300, y: 400, size: 300, angle: 30 };
test('a page-width ruler remains movable and two-finger scale/rotation uses the contact midpoint', () => {
  const guide: RulerGuide = { kind: 'straight', x: 397, y: 400, size: 794, angle: 0 };
  assert.equal(fitRuler({ ...guide, x: 430 }, 794, 1123).x, 430);
  const transformed = transformRuler(guide, [{ x: 297, y: 400 }, { x: 497, y: 400 }], [{ x: 397, y: 250 }, { x: 397, y: 550 }]);
  assert.equal(transformed.x, 397); assert.equal(transformed.y, 400); assert.equal(transformed.size, 1191); assert.equal(transformed.angle, 90);
});
test('rotated ruler locks an edge, preserves pressure/timestamps and clamps to endpoints', () => {
  const point = { ...rulerWorld({ x: -50, y: 6 }, ruler), p: .72, t: 42 };
  const constraint = rulerConstraint(point, ruler, 10)!;
  assert.ok(constraint);
  const projected = rulerPoint(point, constraint), expected = rulerWorld({ x: -50, y: 0 }, ruler);
  assert.ok(Math.hypot(projected.x - expected.x, projected.y - expected.y) < 1e-8);
  assert.equal(projected.p, .72); assert.equal(projected.t, 42);
  const square: RulerGuide = { ...ruler, kind: 'triangle' }, base = rulerConstraint(rulerWorld({ x: 0, y: 3 }, square), square, 10)!;
  const endpoint = rulerPoint(rulerWorld({ x: 1000, y: 0 }, square), base);
  assert.ok(Math.hypot(endpoint.x - rulerWorld({ x: 150, y: 0 }, square).x, endpoint.y - rulerWorld({ x: 150, y: 0 }, square).y) < 1e-8);
  assert.equal(rulerConstraint({ x: 0, y: 0 }, ruler, 10), undefined);
});
test('triangle locks a diagonal without switching edges during drawing', () => {
  const guide: RulerGuide = { ...ruler, kind: 'triangle', angle: 0 };
  const constraint = rulerConstraint({ x: 300, y: 249 }, guide, 10)!;
  assert.equal(constraint.edge, 2);
  assert.equal(rulerPoint({ x: 450, y: 450 }, constraint).y, 400);
});
test('protractor arc stays circular and the baseline stays straight', () => {
  const guide: RulerGuide = { ...ruler, kind: 'protractor', angle: 0 };
  const arc = rulerConstraint({ x: 300, y: 245 }, guide, 10)!;
  assert.equal(arc.edge, 1);
  const point = rulerPoint({ x: 360, y: 300 }, arc);
  assert.ok(Math.abs(Math.hypot(point.x - guide.x, point.y - guide.y) - 150) < 1e-8);
  assert.equal(rulerConstraint({ x: 300, y: 402 }, guide, 10)!.edge, 0);
});
test('long rulers measure real centimetres on drawn and PDF pages and draw on both edges', () => {
  assert.ok(Math.abs(unitsPerCentimetre(false) * 21 - 793.7) < .1, 'A4 drawn page is 21 cm wide');
  assert.ok(Math.abs(unitsPerCentimetre(true) * 21 - 595.3) < .1, 'A4 PDF page in points is 21 cm wide');
  const guide: RulerGuide = { kind: 'straight', x: 400, y: 500, size: 794, angle: 0 };
  const top = rulerConstraint({ x: 600, y: 497 }, guide, 10, 2)!, bottom = rulerConstraint({ x: 600, y: 500 + RULER_SCREEN_THICKNESS / 2 + 2 }, guide, 10, 2)!;
  assert.equal(top.edge, 0); assert.equal(bottom.edge, 1);
  const measured = rulerMeasure(top, { x: 400, y: 500 }, { x: 400 + unitsPerCentimetre(false) * 10, y: 500 });
  assert.equal(measured.kind, 'length'); assert.ok(Math.abs(measured.value / unitsPerCentimetre(false) - 10) < 1e-9);
  assert.ok(rulerGeometry(guide, .5).half > 3000, 'long ruler spans beyond the page when zoomed out');
});
test('graduations adapt to zoom: millimetres when close, wider labels when far', () => {
  assert.deepEqual(rulerTicks(unitsPerCentimetre(false) * 1, false), { minor: .1, mid: .5, major: 1 });
  assert.deepEqual(rulerTicks(unitsPerCentimetre(false) * .6, false), { minor: .5, mid: 1, major: 2 });
  assert.deepEqual(rulerTicks(unitsPerCentimetre(false) * 2, false), { minor: .1, mid: .5, major: 1 });
  assert.equal(rulerTicks(unitsPerCentimetre(false) * .1, false).major, 10);
  assert.equal(rulerTicks(96 * 2, true).minor, 1 / 16);
});
test('rotation settles on common angles and long rulers keep their length under two fingers', () => {
  assert.equal(snapRulerAngle(44.2), 45); assert.equal(snapRulerAngle(37), 37); assert.equal(snapRulerAngle(-1), 0);
  const guide: RulerGuide = { kind: 'straight', x: 397, y: 400, size: 794, angle: 0 };
  assert.equal(transformRuler(guide, [{ x: 297, y: 400 }, { x: 497, y: 400 }], [{ x: 197, y: 400 }, { x: 597, y: 400 }], false).size, 794);
});
test('the 30/60 set square has a 30 degree hypotenuse and the protractor reports swept degrees', () => {
  const square: RulerGuide = { kind: 'triangle60', x: 300, y: 400, size: 300, angle: 0 };
  const [, , hyp] = rulerGeometry(square, 1).edges;
  assert.ok(hyp.kind === 'line' && Math.abs(Math.atan2(hyp.b.y - hyp.a.y, hyp.b.x - hyp.a.x) * 180 / Math.PI - 30) < 1e-9);
  const protractor: RulerGuide = { kind: 'protractor', x: 300, y: 400, size: 300, angle: 0 };
  const arc = rulerConstraint({ x: 450, y: 399 }, protractor, 10)!;
  const swept = rulerMeasure(arc, { x: 450, y: 400 }, { x: 300, y: 250 });
  assert.equal(swept.kind, 'angle'); assert.ok(Math.abs(swept.value - 90) < 1e-9);
});
