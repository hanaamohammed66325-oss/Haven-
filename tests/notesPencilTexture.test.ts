import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeInkField, strokeNativeInk } from '../src/lib/notes/fountainInk';
import { pencilRings, pencilStamp, PENCIL_TEXTURE_NAMES, type PencilTexture } from '../src/lib/notes/pencilTexture';
import type { InkStroke } from '../src/lib/notes/types';

const textures = Object.keys(PENCIL_TEXTURE_NAMES) as PencilTexture[];
const start = { x: 180, y: 100 };
const end = { x: 60, y: 100 };

test('textured Pencil stamps are distinct and insensitive to extra coalesced points on the same segment', () => {
  const signatures = textures.map(texture => {
    const sparse = pencilRings([start, end], 6, texture);
    const dense = pencilRings([start, { x: 135, y: 100 }, { x: 97, y: 100 }, end], 6, texture);
    const round = (rings: number[][]) => rings.map(ring => ring.map(coordinate => Math.round(coordinate * 1e6)));
    assert.deepEqual(round(sparse), round(dense), texture);
    assert.ok(sparse.length > 10, texture);
    const tap = pencilRings([start], 6, texture);
    assert.equal(tap.length, pencilStamp(texture).contours.length);
    for (const contour of pencilStamp(texture).contours) {
      const area = contour.reduce((sum, x, index) => index % 2 ? sum :
        sum + x * contour[(index + 3) % contour.length] - contour[(index + 2) % contour.length] * contour[index + 1], 0);
      assert.ok(area > 0, texture + ' contour winding');
    }
    return JSON.stringify(round(tap));
  });
  assert.equal(new Set(signatures).size, 5);
});

test('Pencil stores the native outline without changing old graphite strokes', () => {
  const legacy: InkStroke = { id: 'legacy', kind: 'stroke', tool: 'pencil', color: '#000000', width: 2,
    pressure: false, points: [{ ...start, p: .5, t: 1 }] };
  assert.equal(strokeNativeInk(legacy), undefined);
  const ink = { version: 1 as const, rings: [[0, 0, 2, 0, 2, 2]] };
  const saved = { ...legacy, ...nativeInkField(legacy, ink) };
  assert.deepEqual(saved.pencilOutline, ink);
  assert.equal(saved.nativeInk, undefined);
  assert.equal(strokeNativeInk(saved), ink);
});
