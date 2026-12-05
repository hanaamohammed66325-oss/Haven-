import type { NoteElement, NoteImage } from './types';

/** Ownership is directional: selecting paper includes its writing, not vice versa. */
export function stickySelection(elements: readonly NoteElement[], ids: readonly string[]): string[] {
  const selected = new Set(ids);
  for (const item of elements) if (item.stickyNoteId && selected.has(item.stickyNoteId)) selected.add(item.id);
  return [...selected];
}

function insidePaper(point: { x: number; y: number }, paper: NoteImage): boolean {
  const cx = paper.x + paper.w / 2, cy = paper.y + paper.h / 2;
  const angle = -(paper.rotation ?? 0) * Math.PI / 180;
  const dx = point.x - cx, dy = point.y - cy;
  const x = dx * Math.cos(angle) - dy * Math.sin(angle), y = dx * Math.sin(angle) + dy * Math.cos(angle);
  const [a, b, c, d] = paper.transform ?? [1, 0, 0, 1], determinant = a * d - b * c;
  if (!(determinant > 0)) return false;
  const u = (d * x - c * y) / determinant + paper.w / 2;
  const v = (a * y - b * x) / determinant + paper.h / 2;
  // The frame/pin is decorative, not a target for automatic ownership.
  return u >= paper.w * .08 && u <= paper.w * .92 && v >= paper.h * .12 && v <= paper.h * .92;
}

/** Called only when elements are committed, never in the pointer sampling loop. */
export function attachNewStickyWriting(before: readonly NoteElement[], after: NoteElement[], now = Date.now()): NoteElement[] {
  const prior = new Map(before.map(item => [item.id, item]));
  after = after.map(item => {
    const old = prior.get(item.id);
    return old && item.stickyNoteId === undefined && old.stickyNoteId !== undefined ? { ...item, stickyNoteId: old.stickyNoteId, attachmentUpdatedAt: old.attachmentUpdatedAt } : item;
  });
  const papers = after.filter((item): item is NoteImage => item.kind === 'image' && item.stickyNote === true);
  if (!papers.length) return after;
  const existing = new Set(before.map(item => item.id));
  let changed = false;
  const result = after.map(item => {
    if (existing.has(item.id) || item.stickyNoteId !== undefined || item.kind === 'image') return item;
    const point = item.kind === 'stroke' ? item.points[0] : { x: item.x + Math.min(item.w / 2, 16), y: item.y + Math.min(item.h / 2, 16) };
    if (!point) return item;
    const paper = papers.findLast(candidate => insidePaper(point, candidate));
    if (!paper) return item;
    changed = true;
    return { ...item, stickyNoteId: paper.id, attachmentUpdatedAt: now };
  });
  return changed ? result : after;
}

/** Duplication must never point back to the original paper. */
export function remapStickyOwners<T extends NoteElement>(elements: readonly T[], copies: T[]): T[] {
  const ids = new Map(elements.map((item, i) => [item.id, copies[i].id]));
  return copies.map(item => ({ ...item,
    ...(item.stickyNoteId ? { stickyNoteId: ids.get(item.stickyNoteId) ?? null } : {}),
    ...(item.kind === 'text' && item.sourceInk ? { sourceInk: item.sourceInk.map(stroke => ({ ...stroke, ...(stroke.stickyNoteId ? { stickyNoteId: ids.get(stroke.stickyNoteId) ?? null } : {}) })) } : {}),
  }));
}

/** Existing writing is attached only by an explicit user action. */
export function attachExistingStickyWriting(elements: NoteElement[], paperId: string, now = Date.now()): NoteElement[] {
  const paper = elements.find((item): item is NoteImage => item.id === paperId && item.kind === 'image');
  if (!paper) return elements;
  return elements.map(item => {
    if (item.id === paperId) return { ...paper, stickyNote: true };
    if (item.kind === 'image' || item.stickyNoteId) return item;
    const point = item.kind === 'stroke' ? item.points[0] : { x: item.x + Math.min(item.w / 2, 16), y: item.y + Math.min(item.h / 2, 16) };
    return point && insidePaper(point, paper) ? { ...item, stickyNoteId: paper.id, attachmentUpdatedAt: now } : item;
  });
}
