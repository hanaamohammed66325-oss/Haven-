import type { PencilAnchor } from '@/lib/notes/nativePencil';

type Bounds = { left: number; top: number; right: number; bottom: number };
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const angleDelta = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
export const polar = (radius: number, angle: number) => ({ x: radius * Math.cos(angle), y: radius * Math.sin(angle) });

function arcBounds(direction: number, radius: number, span: number): Bounds {
  const start = direction - span / 2, end = direction + span / 2;
  const angles = [start, end];
  const quadrant = Math.PI / 2;
  for (let angle = Math.ceil(start / quadrant) * quadrant; angle < end; angle += quadrant) angles.push(angle);
  const points = angles.map(angle => polar(radius, angle));
  // Includes the 44-point targets, rail stroke, and shadow on all sides.
  const padding = 30;
  return {
    left: Math.min(...points.map(point => point.x)) - padding,
    right: Math.max(...points.map(point => point.x)) + padding,
    top: Math.min(...points.map(point => point.y)) - padding,
    bottom: Math.max(...points.map(point => point.y)) + padding,
  };
}

export function pencilPaletteLayout(anchor: PencilAnchor, safe: Bounds) {
  const size = Math.min(safe.right - safe.left, safe.bottom - safe.top);
  const radius = clamp(Math.floor((size - 56) / 2.3), 54, 126);
  const span = Math.PI * (radius < 80 ? 144 : 132) / 180;
  const secondaryRadius = radius + 55;
  const secondarySpan = Math.min(Math.PI * 98 / 180, span * radius * .96 / secondaryRadius);
  const capacity = (r: number, sweep: number) => Math.min(7, Math.floor(sweep / (2 * Math.asin(48 / (2 * r)))) + 1);
  const up = -Math.PI / 2;
  const preferred = anchor.azimuth !== undefined && anchor.altitude !== undefined
    ? up + angleDelta(up, anchor.azimuth + Math.PI) * Math.cos(anchor.altitude) : up;

  // Choose the facing that keeps both rails visible with the smallest tip displacement.
  const candidates = Array.from({ length: 16 }, (_, index) => {
    const direction = preferred + index * Math.PI / 8;
    const main = arcBounds(direction, radius, span);
    const secondary = arcBounds(direction, secondaryRadius, secondarySpan);
    const extent = {
      left: Math.min(main.left, secondary.left), right: Math.max(main.right, secondary.right),
      top: Math.min(main.top, secondary.top), bottom: Math.max(main.bottom, secondary.bottom),
    };
    const minX = safe.left - extent.left, maxX = safe.right - extent.right;
    const minY = safe.top - extent.top, maxY = safe.bottom - extent.bottom;
    const x = minX <= maxX ? clamp(anchor.clientX, minX, maxX) : (minX + maxX) / 2;
    const y = minY <= maxY ? clamp(anchor.clientY, minY, maxY) : (minY + maxY) / 2;
    const excess = Math.max(0, minX - maxX) + Math.max(0, minY - maxY);
    const distance = Math.hypot(x - anchor.clientX, y - anchor.clientY);
    const cost = distance + 12 * Math.abs(angleDelta(preferred, direction));
    return { x, y, extent, direction, cost, excess };
  });
  const { x, y, extent, direction } = candidates.reduce((best, candidate) =>
    candidate.excess < best.excess || (candidate.excess === best.excess && candidate.cost < best.cost) ? candidate : best);
  return { x, y, extent, direction, radius, span, secondaryRadius, secondarySpan,
    capacity: capacity(radius, span), secondaryCapacity: capacity(secondaryRadius, secondarySpan) };
}

export function arcPath(radius: number, direction: number, span: number) {
  const start = polar(radius, direction - span / 2), end = polar(radius, direction + span / 2);
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 0 1 ${end.x} ${end.y}`;
}

export function isInPencilPaletteHoverCorridor(layout: ReturnType<typeof pencilPaletteLayout>, clientX: number, clientY: number) {
  const x = clientX - layout.x, y = clientY - layout.y;
  const distance = Math.hypot(x, y);
  const tolerance = 16;
  if (distance < layout.radius - tolerance || distance > layout.secondaryRadius + tolerance) return false;
  const outward = clamp((distance - layout.radius) / (layout.secondaryRadius - layout.radius), 0, 1);
  const span = layout.span + (layout.secondarySpan - layout.span) * outward;
  const angle = Math.abs(angleDelta(layout.direction, Math.atan2(y, x)));
  return angle <= span / 2 + Math.atan2(tolerance, distance);
}
