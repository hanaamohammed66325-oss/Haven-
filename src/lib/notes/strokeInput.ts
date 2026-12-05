import type { InkPoint } from './types';
// Re-exported so input surfaces depend on one module for sampling and its revision.
export { CURRENT_INPUT_REVISION } from './inkFilter';

type Position = { x: number; y: number };
export type PointerSample = Pick<PointerEvent, 'clientX' | 'clientY' | 'pressure' | 'timeStamp'> & Partial<Pick<PointerEvent, 'twist' | 'tiltX' | 'tiltY' | 'azimuthAngle' | 'altitudeAngle'>> & { nativeRollAngle?: number };

/** Temporary ink ahead of the newest real sample, drawn for one frame only and
 * never saved (Apple: discard predicted touches when the next event arrives).
 * iPad Safari supplies predicted Pencil events only on some strokes (measured
 * 2026-11-13: lead 7-11 ms), so the same short horizon is extrapolated from the
 * last real samples when the browser sends none. */
export const PREDICTION_MS = 10;
export function predictedInkPoints(
  event: { getPredictedEvents?: () => PointerSample[] },
  points: readonly InkPoint[],
  position: (clientX: number, clientY: number) => Position,
  maxDistance: number,
): InkPoint[] {
  const last = points[points.length - 1];
  if (!last || !(maxDistance > 0)) return [];
  const clamp = (x: number, y: number) => {
    const dx = x - last.x, dy = y - last.y, length = Math.hypot(dx, dy);
    return length > maxDistance ? { x: last.x + dx * maxDistance / length, y: last.y + dy * maxDistance / length } : { x, y };
  };
  const supplied = event.getPredictedEvents?.() ?? [];
  if (supplied.length) {
    const output: InkPoint[] = [];
    for (const sample of supplied) {
      if (!Number.isFinite(sample.clientX) || !Number.isFinite(sample.clientY)) continue;
      const { x, y } = position(sample.clientX, sample.clientY);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const t = Number.isFinite(sample.timeStamp) ? sample.timeStamp : last.t;
      if (t <= last.t || t - last.t > PREDICTION_MS * 1.5) continue;
      output.push({ ...last, ...clamp(x, y), t });
    }
    if (output.length) return output;
  }
  // Velocity across the last ~16 ms of real samples (several 0.5-point grid steps).
  let index = points.length - 1;
  while (index > 0 && last.t - points[index - 1].t <= 16) index--;
  const from = points[Math.max(0, index - 1)], elapsed = last.t - from.t;
  if (!(elapsed > 2)) return [];
  const lead = Math.min(PREDICTION_MS, elapsed);
  const target = clamp(last.x + (last.x - from.x) * lead / elapsed, last.y + (last.y - from.y) * lead / elapsed);
  return Math.hypot(target.x - last.x, target.y - last.y) > 1e-6 ? [{ ...last, ...target, t: last.t + lead }] : [];
}

/** Convert one pointer event and its coalesced history to ordered page points. */
export function strokeInputPoints(
  event: PointerSample & { getCoalescedEvents?: () => PointerSample[] },
  previous: InkPoint | undefined,
  position: (clientX: number, clientY: number) => Position,
  response = 0,
): InkPoint[] {
  const samples = event.getCoalescedEvents?.() ?? [];
  const input = samples.length ? [...samples, event] : [event];
  const output: InkPoint[] = [];
  let last = previous;
  for (const sample of input) {
    // Overlapping coalesced history must not replay old positions as new ink.
    if (last && Number.isFinite(sample.timeStamp) && sample.timeStamp < last.t) continue;
    if (!Number.isFinite(sample.clientX) || !Number.isFinite(sample.clientY)) continue;
    const { x, y } = position(sample.clientX, sample.clientY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const distance = last ? Math.hypot(x - last.x, y - last.y) : 0;
    const rawPressure = sample.pressure > 0 && Number.isFinite(sample.pressure)
      ? Math.max(.02, Math.min(1, sample.pressure)) : last?.p ?? .5;
    const hasAzimuth = typeof sample.azimuthAngle === 'number' && Number.isFinite(sample.azimuthAngle)
      && (sample.azimuthAngle !== 0 || typeof sample.altitudeAngle === 'number' && sample.altitudeAngle < Math.PI / 2 - .01);
    const rawAngle = hasAzimuth ? (sample.azimuthAngle! * 180 / Math.PI + 360) % 360
      : sample.tiltX || sample.tiltY ? (Math.atan2(sample.tiltY ?? 0, sample.tiltX ?? 0) * 180 / Math.PI + 360) % 360
        : typeof sample.twist === 'number' && Number.isFinite(sample.twist) ? sample.twist : undefined;
    const angle = rawAngle ?? last?.angle;
    const time = Math.max(last?.t ?? 0, Number.isFinite(sample.timeStamp) ? sample.timeStamp : last?.t ?? 0);
    if (last && distance < .04 && (time <= last.t || Math.abs(rawPressure - last.p) < .001 && angle === last.angle)) continue;
    // The response follows elapsed time, rather than the event sampling rate.
    const responseMs = 6 * (1 - .8 * Math.max(0, Math.min(1, response)));
    const blend = last ? 1 - Math.exp(-Math.max(1, time - last.t) / responseMs) : 1;
    const pressure = last ? last.p + (rawPressure - last.p) * blend : rawPressure;
    const steps = last ? Math.min(64, Math.max(1, Math.ceil(distance / 3))) : 1;
    for (let step = 1; step <= steps; step++) {
      const factor = step / steps;
      const next: InkPoint = last
        ? { x: last.x + (x - last.x) * factor, y: last.y + (y - last.y) * factor,
            p: last.p + (pressure - last.p) * factor, t: last.t + (time - last.t) * factor,
            ...(angle === undefined ? {} : { angle: last.angle === undefined ? angle : (last.angle + (((angle - last.angle + 540) % 360) - 180) * factor + 360) % 360 }) }
        : { x, y, p: pressure, t: time, ...(angle === undefined ? {} : { angle }) };
      output.push(next);
    }
    last = output[output.length - 1];
  }
  return output;
}
