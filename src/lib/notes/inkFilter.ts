import type { InkPoint } from './types';

const alpha = (seconds: number, cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * seconds));

/** Time-aware, speed-adaptive stabilization. Original samples stay untouched. */
export function stabilizeInk(points: readonly InkPoint[], strength: number, response = 0): InkPoint[] {
  if (points.length < 2 || strength <= 0) return points.map(point => ({ ...point }));
  const amount = Math.max(0, Math.min(1, strength));
  const quickness = Math.max(0, Math.min(1, response));
  const minCutoff = (1.6 + 24 * (1 - amount) ** 2) * (1 + 2 * quickness);
  const speedGain = (.035 + .045 * (1 - amount)) * (1 + 4 * quickness);
  const output: InkPoint[] = [{ ...points[0] }];
  let speed = 0;
  for (let i = 1; i < points.length; i++) {
    const input = points[i], before = points[i - 1], last = output[i - 1];
    const dt = Math.max(1 / 1000, Math.min(.1, (input.t - before.t) / 1000 || 1 / 240));
    const rawSpeed = Math.hypot(input.x - before.x, input.y - before.y) / dt;
    speed += alpha(dt, 5) * (rawSpeed - speed);
    const blend = alpha(dt, minCutoff + speedGain * speed);
    output.push({ ...input, x: last.x + blend * (input.x - last.x), y: last.y + blend * (input.y - last.y) });
  }
  return output;
}

/** Renderer4: estimate signed velocity before its magnitude, so tremor cannot
 * masquerade as fast intentional motion and disable high stabilization. */
export function stabilizeWriting(points: readonly InkPoint[], strength: number, response = 0): InkPoint[] {
  const amount = Math.max(0, Math.min(1, strength));
  if (points.length < 2 || !amount) return points.map(point => ({ ...point }));
  const quickness = Math.max(0, Math.min(1, response));
  const output: InkPoint[] = [{ ...points[0] }];
  let vx = 0, vy = 0;
  for (let i = 1; i < points.length; i++) {
    const input = points[i], before = points[i - 1], last = output[i - 1];
    const dt = Math.max(.001, Math.min(.1, (input.t - before.t) / 1000 || 1 / 240));
    const derivativeBlend = alpha(dt, 2);
    vx += derivativeBlend * ((input.x - before.x) / dt - vx);
    vy += derivativeBlend * ((input.y - before.y) / dt - vy);
    // Response reduces lag within the selected stabilization strength; it
    // cannot turn the maximum setting into an almost unfiltered signal.
    const cutoff = (4 + 96 * (1 - amount) ** 3 + Math.min(18, Math.hypot(vx, vy) * .008 * (1 - .8 * amount))) * (1 + .35 * quickness);
    const blend = alpha(dt, cutoff);
    output.push({ ...input, x: last.x + blend * (input.x - last.x), y: last.y + blend * (input.y - last.y) });
  }
  // Bring the trailing tip to the actual sample without changing the original
  // points or leaving a gap where the next stroke/shape begins.
  const end = points[points.length - 1], tail = output[output.length - 1];
  const dx = end.x - tail.x, dy = end.y - tail.y;
  for (let i = output.length - 1; i > 0; i--) {
    const age = end.t - points[i].t;
    if (age >= 32) break;
    const t = Math.max(0, 1 - age / 32), weight = t * t * (3 - 2 * t);
    output[i].x += dx * weight; output[i].y += dy * weight;
  }
  output[output.length - 1] = { ...end };
  return output;
}

/** Renderer5 keeps the live tip filtered. Endpoint recovery belongs to pen-up,
 * never to every intermediate frame (which otherwise restores all tip jitter). */
export function stabilizeWritingTip(points: readonly InkPoint[], strength: number, response = 0, complete = true): InkPoint[] {
  const amount = Math.max(0, Math.min(1, strength));
  if (points.length < 2 || !amount) return points.map(point => ({ ...point }));
  const output: InkPoint[] = [{ ...points[0] }];
  let vx = 0, vy = 0;
  for (let i = 1; i < points.length; i++) {
    const point = points[i], before = points[i - 1], last = output[i - 1];
    const dt = Math.max(.001, Math.min(.1, (point.t - before.t) / 1000 || 1 / 240));
    const derivative = alpha(dt, 2);
    vx += derivative * ((point.x - before.x) / dt - vx);
    vy += derivative * ((point.y - before.y) / dt - vy);
    const cutoff = (2.8 + 110 * (1 - amount) ** 3 + Math.min(16, Math.hypot(vx, vy) * .006 * (1 - .85 * amount))) * (1 + .25 * Math.max(0, Math.min(1, response)));
    const blend = alpha(dt, cutoff);
    output.push({ ...point, x: last.x + blend * (point.x - last.x), y: last.y + blend * (point.y - last.y) });
  }
  if (complete) {
    // Complete a short trailing segment, without moving earlier filtered ink.
    const tip = output[output.length - 1], end = points[points.length - 1];
    const distance = Math.hypot(end.x - tip.x, end.y - tip.y);
    const steps = Math.min(12, Math.max(1, Math.ceil(distance / 2)));
    for (let step = 1; step <= steps; step++) output.push({ ...end, x: tip.x + (end.x - tip.x) * step / steps, y: tip.y + (end.y - tip.y) * step / steps });
  }
  return output;
}

const STRAIGHT_RUN = .04, MAX_SEGMENT_STEPS = 24;

/** Input geometry used for every newly drawn pen, pencil and highlighter stroke. */
export const CURRENT_INPUT_REVISION = 3 as const;
/** Measured on iPad Safari (2026-11-13): Pencil coordinates arrive on the
 * 0.5-point device grid at 230-365 samples/s. Directions taken between
 * neighbouring samples then swing with every grid step and the outline edges
 * jump by most of the stroke radius. Revision 3 takes direction only across at
 * least three grid steps. */
const RECONSTRUCT_SPACING = 1.5;

/** Revision 3: rebuilds the pen path from grid-quantized samples. Samples closer
 * than 1.5 screen points to the previous kept sample cannot carry a reliable
 * direction and are skipped; kept samples get a light [1,2,1] average. The first
 * and the newest sample stay exact, so the live tip never trails the Pencil.
 * Raw samples are never modified; saved, live and exported ink share this path. */
export function reconstructPencilInput(points: readonly InkPoint[], inputStep: number): InkPoint[] {
  if (points.length < 3) return points.map(point => ({ ...point }));
  const spacing = RECONSTRUCT_SPACING * (inputStep > 0 ? inputStep : 1);
  const anchors: InkPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i], last = anchors[anchors.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) >= spacing) anchors.push(point);
  }
  anchors.push(points[points.length - 1]);
  return anchors.map((point, index) => {
    if (index === 0 || index === anchors.length - 1) return { ...point };
    const before = anchors[index - 1], after = anchors[index + 1];
    return { ...point, x: (before.x + 2 * point.x + after.x) / 4, y: (before.y + 2 * point.y + after.y) / 4 };
  });
}

type PreciseState = {
  count: number; first?: InkPoint; last?: InkPoint; step: number; strength: number; response: number; revision: number;
  noise?: InkPoint; vx: number; vy: number; output: InkPoint[];
};
const preciseCache = new WeakMap<readonly InkPoint[], PreciseState>();

/** Causal input cleanup: quarter-pixel protection for turns and tiny loops;
 * revision 2 can clean half a pixel across confirmed straight travel, without
 * trailing the nib. Older saved revisions retain their original geometry.
 * Every sample survives; no distance threshold can erase small loops or corners.
 * Live input is append-only, so only newly arrived samples need filtering. The
 * saved/export path rebuilds from raw samples and has exactly the same geometry. */
export function preciseWritingInput(points: readonly InkPoint[], inputStep: number, strength: number, response = 0, incremental = false, revision = 1): InkPoint[] {
  const step = inputStep > 0 ? inputStep : 1;
  const amount = Math.max(0, Math.min(1, strength)), quickness = Math.max(0, Math.min(1, response));
  let state = incremental ? preciseCache.get(points) : undefined;
  if (!state || state.count > points.length || state.first !== points[0] || state.last !== points[state.count - 1]
    || state.step !== step || state.strength !== amount || state.response !== quickness || state.revision !== revision) {
    state = { count: 0, step, strength: amount, response: quickness, revision, vx: 0, vy: 0, output: [] };
  }
  for (let i = state.count; i < points.length; i++) {
    const point = points[i], before = points[Math.max(0, i - 1)];
    if (!i) { state.noise = point; state.output.push({ ...point }); continue; }
    const dt = Math.max(.001, Math.min(.1, (point.t - before.t) / 1000 || 1 / 240));
    const speed = Math.hypot(point.x - before.x, point.y - before.y) / dt;
    // Speed must not switch noise cleanup off during fast writing. The spatial
    // bound below still limits lag to a quarter screen pixel and preserves turns.
    const blend = alpha(dt, revision === 2 ? 12 : 24 + .25 * speed / step);
    const prior = state.noise!;
    let x = prior.x + blend * (point.x - prior.x), y = prior.y + blend * (point.y - prior.y);
    let limit = step * .25;
    if (revision === 2 && i > 1) {
      // Clean across the direction of travel, without dragging the nib behind
      // fast motion. A two-sample chord rejects alternating coordinate noise.
      const from = points[i - 2], dx = point.x - from.x, dy = point.y - from.y;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared > step * step * .01) {
        const along = ((x - point.x) * dx + (y - point.y) * dy) / lengthSquared;
        x -= along * dx; y -= along * dy;
        if (i > 2) {
          const earlier = points[i - 3], px = before.x - earlier.x, py = before.y - earlier.y;
          const priorLength = Math.hypot(px, py), length = Math.sqrt(lengthSquared);
          // Consistent two-sample chords identify straight travel despite
          // alternating one-pixel noise. Only across that direction may cleanup
          // reach half a screen pixel; turns and tiny loops keep the quarter bound.
          if (length >= step * .5 && priorLength >= step * .5 && (dx * px + dy * py) / (length * priorLength) > .98) limit = step * .5;
        }
      }
    }
    // Never let noise cleanup grow a trailing gap or flatten a small letter.
    const lag = Math.hypot(x - point.x, y - point.y);
    if (lag > limit) { x = point.x + (x - point.x) * limit / lag; y = point.y + (y - point.y) * limit / lag; }
    const noise = { ...point, x, y };
    if (amount) {
      const derivative = alpha(dt, 2), last = state.output[i - 1];
      state.vx += derivative * ((noise.x - prior.x) / dt - state.vx);
      state.vy += derivative * ((noise.y - prior.y) / dt - state.vy);
      const cutoff = (2.8 + 110 * (1 - amount) ** 3 + Math.min(16, Math.hypot(state.vx, state.vy) * .006 * (1 - .85 * amount))) * (1 + .25 * quickness);
      const stabilized = alpha(dt, cutoff);
      state.output.push({ ...noise, x: last.x + stabilized * (noise.x - last.x), y: last.y + stabilized * (noise.y - last.y) });
    } else state.output.push(noise);
    state.noise = noise;
  }
  state.count = points.length; state.first = points[0]; state.last = points[points.length - 1];
  if (incremental) preciseCache.set(points, state);
  else preciseCache.delete(points);
  return state.output;
}

/** Removes pointer-input noise at every stabilization setting: samples closer than
 * one input step cannot define a direction, so they would turn into false corners
 * in the outline. Hand movement larger than the step stays, and only the newest
 * samples can still move as more input arrives. */
export function denoiseInkInput(points: readonly InkPoint[], inputStep: number): InkPoint[] {
  if (points.length < 3 || !(inputStep > 0)) return points.map(point => ({ ...point }));
  const anchors: InkPoint[] = [points[0]];
  const separation = (a: InkPoint, b: InkPoint) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const point of points) if (separation(point, anchors[anchors.length - 1]) >= inputStep) anchors.push(point);
  const end = points[points.length - 1];
  if (anchors[anchors.length - 1] !== end) {
    if (anchors.length > 1 && separation(end, anchors[anchors.length - 1]) < inputStep / 2) anchors[anchors.length - 1] = end;
    else anchors.push(end);
  }
  const weights = [1, 2, 3, 2, 1];
  const smooth = anchors.map((point, index) => {
    if (index === 0 || index === anchors.length - 1) return point;
    let x = 0, y = 0;
    weights.forEach((weight, offset) => {
      const near = anchors[Math.max(0, Math.min(anchors.length - 1, index + offset - 2))];
      x += near.x * weight; y += near.y * weight;
    });
    return { ...point, x: x / 9, y: y / 9 };
  });
  const output: InkPoint[] = [];
  const spline = (a: number, b: number, c: number, d: number, t: number) =>
    .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  for (let index = 0; index < smooth.length - 1; index++) {
    const before = smooth[Math.max(0, index - 1)], from = smooth[index], to = smooth[index + 1], after = smooth[Math.min(smooth.length - 1, index + 2)];
    // Curves get the extra points; a straight run needs none, and a fast long segment has a limit.
    const turn = Math.abs((to.x - from.x) * (after.y - to.y) - (to.y - from.y) * (after.x - to.x)) + Math.abs((from.x - before.x) * (to.y - from.y) - (from.y - before.y) * (to.x - from.x));
    const straight = turn <= STRAIGHT_RUN * inputStep * inputStep;
    const steps = straight ? 1 : Math.max(1, Math.min(MAX_SEGMENT_STEPS, Math.ceil(separation(from, to) / (inputStep / 2))));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      output.push({ ...from, x: spline(before.x, from.x, to.x, after.x, t), y: spline(before.y, from.y, to.y, after.y, t), p: from.p + (to.p - from.p) * t, t: from.t + (to.t - from.t) * t });
    }
  }
  output.push({ ...smooth[smooth.length - 1] });
  return output;
}
