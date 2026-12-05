import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writingOutline } from '../src/lib/notes/inkGeometry';
import { strokeInputPoints } from '../src/lib/notes/strokeInput';
import { DEFAULT_INK_TUNING } from '../src/lib/notes/notesPreferences';
import type { InkStroke } from '../src/lib/notes/types';

test('current renderer keeps live and saved outlines identical at zero, default and maximum stabilization', () => {
  for (const streamline of [0, .28, 1]) for (const tool of ['pen', 'pencil', 'highlighter'] as const) {
    const stroke: InkStroke = { id: 'synthetic', kind: 'stroke', tool, renderer: 6, color: '#243442', width: 2.5, pressure: true,
      tuning: { ...DEFAULT_INK_TUNING, streamline }, highlight: { stabilization: streamline, opacity: .24, straight: false },
      points: Array.from({ length: 100 }, (_, i) => ({ x: 400-i*3, y: 80+Math.sin(i/5)*15, p: .3+i/200, t: i*4 })) };
    const original = structuredClone(stroke);
    assert.deepEqual(writingOutline(stroke, false), writingOutline(stroke, true), `${tool} ${streamline}`);
    assert.deepEqual(stroke, original);
  }
});

test('rapid right-to-left samples bridge gaps at zero stabilization without losing endpoints', () => {
  const origin = { x: 500, y: 200, p: .5, t: 0 };
  const points = strokeInputPoints({ clientX: 380, clientY: 200, pressure: .5, timeStamp: 16 }, origin, (x, y) => ({ x, y }));
  assert.equal(points.at(-1)!.x, 380);
  const all = [origin, ...points];
  assert.ok(all.slice(1).every((point, i) => Math.hypot(point.x-all[i].x, point.y-all[i].y) <= 3.01));
  const stroke: InkStroke = { id: 'rapid', kind: 'stroke', tool: 'pen', renderer: 6, color: '#243442', width: 2.5, pressure: false,
    tuning: { ...DEFAULT_INK_TUNING, streamline: 0 }, points: all };
  assert.ok(writingOutline(stroke).length > 3);
  assert.deepEqual(writingOutline(stroke, false), writingOutline(stroke, true));
});
