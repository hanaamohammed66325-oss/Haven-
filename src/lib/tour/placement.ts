// Where Havi and his note sit for a target: beside it when there is room, else
// above or below it, never over the strip. On phones the note is docked to the
// bottom edge, or the top if the target is there.

export interface Box { left: number; top: number; right: number; bottom: number }
export interface Placement { x: number; y: number }

const GAP = 14;
const EDGE = 12;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.max(lo, v)));

export function placeGuide(view: { width: number; height: number; top: number }, unit: { width: number; height: number }, target: Box | null, compact: boolean): Placement {
  const maxX = view.width - unit.width - EDGE;
  const minY = view.top + EDGE;
  const maxY = view.height - unit.height - EDGE;

  if (compact) {
    const x = clamp((view.width - unit.width) / 2, EDGE, maxX);
    if (!target) return { x, y: maxY };
    return { x, y: target.bottom > maxY - GAP && target.top - unit.height - GAP >= minY ? minY : maxY };
  }
  if (!target) return { x: clamp((view.width - unit.width) / 2, EDGE, maxX), y: clamp((view.height - unit.height) / 2, minY, maxY) };

  const midY = clamp((target.top + target.bottom) / 2 - unit.height / 2, minY, maxY);
  if (view.width - target.right >= unit.width + GAP + EDGE) return { x: target.right + GAP, y: midY };
  if (target.left >= unit.width + GAP + EDGE) return { x: target.left - GAP - unit.width, y: midY };

  const x = clamp((target.left + target.right) / 2 - unit.width / 2, EDGE, maxX);
  if (target.bottom + GAP + unit.height <= view.height - EDGE) return { x, y: target.bottom + GAP };
  if (target.top - GAP - unit.height >= minY) return { x, y: target.top - GAP - unit.height };
  return { x, y: maxY };
}

/** The arrow: from Havi's edge to the nearest point on the target. */
export function arrowFor(havi: Box, target: Box | null) {
  if (!target) return null;
  const hx = (havi.left + havi.right) / 2, hy = (havi.top + havi.bottom) / 2;
  const ex = clamp(hx, target.left, target.right), ey = clamp(hy, target.top, target.bottom);
  const dx = ex - hx, dy = ey - hy, len = Math.hypot(dx, dy);
  if (len < (havi.right - havi.left) / 2 + 10) return null; // he is already beside it
  const ux = dx / len, uy = dy / len, r = (havi.right - havi.left) / 2 - 2;
  return { x1: hx + ux * r, y1: hy + uy * r, x2: ex - ux * 4, y2: ey - uy * 4 };
}
