export const PENCIL_TEXTURE_NAMES = {
  grass: ['Grass Texture', 'نسيج العشب'],
  dandelion: ['Dandelion', 'الهندباء'],
  ivy: ['Ivy 1', 'اللبلاب ١'],
  bush: ['Bush Brush', 'الشجيرات'],
  jungle: ['Jungle 2', 'الأدغال ٢'],
} as const;

export type PencilTexture = keyof typeof PENCIL_TEXTURE_NAMES;

export function isPencilTexture(value: unknown): value is PencilTexture {
  return typeof value === 'string' && Object.hasOwn(PENCIL_TEXTURE_NAMES, value);
}

type Stamp = { spacing: number; contours: number[][]; variation: number[][] };
type Point = { x: number; y: number };

// Each row describes a repeating mark from the reference: scale, lateral
// displacement (in tip widths), and rotation (radians). Distance drives the
// variation so the same path stays stable when Pencil event batching changes.
const grain = [[.92, 0, -.05], [1, .02, .08], [.76, -.02, -.12], [1.08, 0, .02], [.83, .01, .16], [.97, -.01, -.06]];

function fleck(x: number, y: number, rx: number, ry: number): number[] {
  return [-.92, -.32, -.49, -.8, .29, -.98, .88, -.53, 1, .28, .53, .88, -.28, .94, -.84, .6]
    .map((value, index) => index % 2 ? y + ry * value : x + rx * value);
}

const tips: Record<PencilTexture, Stamp> = {
  grass: { spacing: .32, variation: grain, contours: [
    [-.22, .04, .19, .03, .21, .095, -.24, .10],
    [-.13, .09, -.43, -.24, -.23, -.10, -.04, .085],
    [-.03, .084, -.13, -.32, -.027, -.18, .054, .083],
    [.06, .08, .26, -.18, .17, .081],
    [.12, .08, .30, .17, .19, .14, .049, .09],
  ] },
  dandelion: { spacing: 1.65, variation: [
    [.35, .17, -.18], [.78, -.10, .19], [.55, .18, -.45], [1.16, -.06, .20],
    [.49, -.18, .04], [.81, .05, -.22], [.30, -.12, .25], [.96, .13, -.10],
  ], contours: [
    fleck(0, .02, .21, .18), fleck(-.09, -.10, .10, .10), fleck(.12, -.084, .13, .072),
    fleck(-.31, .044, .052, .037), fleck(.29, .145, .055, .04),
    fleck(.062, -.29, .033, .040),
  ] },
  ivy: { spacing: 1.34, variation: [
    [.47, .16, .15], [.72, -.03, -.59], [.56, .11, .37], [1.19, -.08, .26],
    [.70, .16, -.28], [.88, -.19, -.50], [.55, .05, .08], [1.04, -.08, .55],
  ], contours: [
    [-.32, -.13, -.28, -.26, -.14, -.30, 0, -.21, .054, -.021, -.23, .04],
    [-.04, -.22, .10, -.32, .24, -.28, .33, -.15, .25, .025, -.018, .064],
    [-.30, -.12, .31, -.125, .23, .092, .015, .31, -.17, .17],
  ] },
  bush: { spacing: .35, variation: grain, contours: [
    fleck(-.17, .055, .211, .085), fleck(.083, .009, .226, .104), fleck(.2, .076, .128, .066),
    fleck(-.15, -.074, .131, .093), fleck(.02, -.117, .080, .070),
    fleck(.153, -.104, .083, .074), fleck(-.25, -.14, .038, .036),
    fleck(.252, -.039, .046, .043),
  ] },
  jungle: { spacing: .39, variation: grain, contours: [
    [-.36, -.05, -.22, -.20, .14, -.24, .39, -.10, .43, .08, .22, .21, -.20, .25, -.41, .11],
    [-.28, .07, -.56, -.30, -.39, -.26, -.16, -.04],
    [-.12, -.08, -.32, -.48, -.18, -.43, .06, -.13],
    [.06, -.10, .15, -.49, .29, -.38, .21, -.03],
    [-.24, .09, -.14, .36, -.29, .44, -.40, .30, -.39, .15],
    [-.02, .07, .12, .31, .01, .46, -.17, .20],
    [.17, .045, .46, .31, .29, .36, .09, .22],
  ] },
};

for (const { contours } of Object.values(tips)) {
  for (const contour of contours) {
    let area = 0;
    for (let index = 0; index < contour.length; index += 2) {
      const next = (index + 2) % contour.length;
      area += contour[index] * contour[next + 1] - contour[next] * contour[index + 1];
    }
    if (area < 0) {
      const vertices = Array.from({ length: contour.length / 2 }, (_, i) => contour.slice(i * 2, i * 2 + 2));
      contour.splice(0, contour.length, ...vertices.reverse().flat());
    }
  }
}

export function pencilStamp(texture: PencilTexture) {
  return tips[texture];
}

export function pencilRings(points: Point[], width: number, texture: PencilTexture): number[][] {
  const first = points[0];
  if (!first) return [];
  const { spacing, contours, variation } = tips[texture];
  const step = Math.max(.1, width * spacing);
  const rings: number[][] = [];
  let stampIndex = 0;
  const stamp = (x: number, y: number, ux: number, uy: number) => {
    const [scale, shift, turn] = variation[stampIndex++ % variation.length];
    const c = Math.cos(turn), s = Math.sin(turn);
    const cos = ux * c - uy * s, sin = uy * c + ux * s;
    x -= uy * width * shift;
    y += ux * width * shift;
    const size = width * scale;
    for (const contour of contours) {
      const ring: number[] = [];
      for (let i = 0; i < contour.length; i += 2) {
        ring.push(x - first.x + size * (contour[i] * cos - contour[i + 1] * sin),
          y - first.y + width * (contour[i] * sin + contour[i + 1] * cos));
      }
      rings.push(ring);
    }
  };
  let next = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const cos = (b.x - a.x) / length, sin = (b.y - a.y) / length;
    for (; next <= length; next += step) stamp(a.x + cos * next, a.y + sin * next, cos, sin);
    next -= length;
  }
  if (!rings.length) stamp(first.x, first.y, 1, 0);
  return rings;
}
