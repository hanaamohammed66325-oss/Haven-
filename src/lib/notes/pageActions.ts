import type { InkPoint, InkStroke, NoteElement, NotePage, NoteTransform } from './types';
import { normalizeRotation, translateElements, type Point } from './ink';

export const noteContentFrame = (page: NotePage) => page.layout ?? { x: 0, y: 0, width: page.width, height: page.height };

/** Move all editable coordinates together; timestamps and point metadata survive. */
export function translateNotePage(page: NotePage, dx: number, dy: number): NotePage {
  if (!dx && !dy) return page;
  const move = (point: Point) => ({ ...point, x: point.x + dx, y: point.y + dy });
  return { ...page, elements: translateElements(page.elements, page.elements.map(item => item.id), dx, dy).map(item => item.kind === 'text' && item.sourceInk ? { ...item, sourceInk: translateElements(item.sourceInk, item.sourceInk.map(stroke => stroke.id), dx, dy) as InkStroke[] } : item),
    highlights: page.highlights?.map(item => ({ ...item, points: item.points.map(move), regions: item.regions?.map(points => points.map(move)) })) };
}

/** Extend the paper without scaling or cropping the imported content or handwriting. */
export function expandNotePage(page: NotePage, left: number, right: number, now = Date.now()): NotePage {
  if (![left, right].every(value => Number.isFinite(value) && value >= 0) || !Number.isFinite(page.width + left + right)) throw new Error('Invalid page expansion');
  if (!left && !right) return page;
  const frame = noteContentFrame(page);
  return { ...translateNotePage(page, left, 0), width: page.width + left + right,
    layout: { ...frame, x: frame.x + left, updatedAt: Math.max(now, (page.layout?.updatedAt ?? -1) + 1) } };
}

/** The writable space currently added beside the original content. */
export function notePageExpansion(page: NotePage): { left: number; right: number } {
  const frame = noteContentFrame(page);
  return { left: frame.x, right: Math.max(0, page.width - frame.x - frame.width) };
}

/** Set the side margins to exact values (0 and 0 removes the expansion). The content
 *  frame record stays with a newer stamp, so no other device can bring old margins back. */
export function setNotePageExpansion(page: NotePage, left: number, right: number, now = Date.now()): NotePage {
  if (![left, right].every(value => Number.isFinite(value) && value >= 0)) throw new Error('Invalid page expansion');
  const frame = noteContentFrame(page), current = notePageExpansion(page);
  if (current.left === left && current.right === right) return page;
  return { ...translateNotePage(page, left - frame.x, 0), width: frame.width + left + right,
    layout: { ...frame, x: left, updatedAt: Math.max(now, (page.layout?.updatedAt ?? -1) + 1) } };
}

/** Put an older device snapshot into the chosen layout before merging its edits. */
export function alignNotePageLayout(page: NotePage, target: NotePage): NotePage {
  let aligned = page;
  for (let turns = 0; turns < 4 && (aligned.rotation ?? 0) !== (target.rotation ?? 0); turns++) aligned = rotateNotePage(aligned, 'clockwise');
  const from = noteContentFrame(aligned), to = noteContentFrame(target);
  return { ...translateNotePage(aligned, to.x - from.x, to.y - from.y), width: target.width, height: target.height, rotation: target.rotation, layout: target.layout };
}


/** Rotate the editable page coordinates together with its PDF or paper background. */
export function rotateNotePage(page: NotePage, direction: 'clockwise' | 'counterclockwise'): NotePage {
  const clockwise = direction === 'clockwise';
  const angle = clockwise ? 90 : 270;
  const rotate = (point: Point): Point => clockwise
    ? { x: page.height - point.y, y: point.x }
    : { x: point.y, y: page.width - point.x };
  const rotateMatrix = (matrix: NoteTransform): NoteTransform => {
    const [a, b, c, d] = matrix;
    return [d, -c, -b, a];
  };
  const elements: NoteElement[] = page.elements.map(element => {
    if (element.kind === 'stroke') {
      const points: InkPoint[] = element.points.map(point => ({
        ...point, ...rotate(point),
        ...(point.angle === undefined ? {} : { angle: (point.angle + angle) % 360 }),
      }));
      const origin = element.transformOrigin ? rotate({ x: element.transformOrigin[0], y: element.transformOrigin[1] }) : null;
      return {
        ...element, points,
        ...(element.nibAngle === undefined ? {} : { nibAngle: (element.nibAngle + angle) % 360 }),
        ...(element.transform ? { transform: rotateMatrix(element.transform) } : {}),
        ...(origin ? { transformOrigin: [origin.x, origin.y] as [number, number] } : {}),
      };
    }
    const center = rotate({ x: element.x + element.w / 2, y: element.y + element.h / 2 });
    return {
      ...element, x: center.x - element.w / 2, y: center.y - element.h / 2,
      rotation: normalizeRotation((element.rotation ?? 0) + angle),
    };
  });
  return {
    ...page, width: page.height, height: page.width,
    rotation: ((page.rotation ?? 0) + angle) % 360 as NotePage['rotation'],
    ...(page.layout ? { layout: { x: clockwise ? page.height - page.layout.y - page.layout.height : page.layout.y, y: clockwise ? page.layout.x : page.width - page.layout.x - page.layout.width, width: page.layout.height, height: page.layout.width, updatedAt: Math.max(Date.now(), page.layout.updatedAt + 1) } } : {}),
    elements,
    highlights: page.highlights?.map(item => ({ ...item, points: item.points.map(rotate), regions: item.regions?.map(points => points.map(rotate)) })),
  };
}

/** Undo/redo is a new layout edit, including an explicit return to zero margins. */
export function restoreNotePageLayouts(pages: NotePage[], current: NotePage[], now = Date.now()): NotePage[] {
  const byId = new Map(current.map(page => [page.id, page]));
  return pages.map(page => {
    const previous = byId.get(page.id);
    if (!previous || (!page.layout && !previous.layout)) return page;
    const frame = noteContentFrame(page), before = noteContentFrame(previous);
    if (page.width === previous.width && page.height === previous.height && (page.rotation ?? 0) === (previous.rotation ?? 0) && frame.x === before.x && frame.y === before.y && frame.width === before.width && frame.height === before.height) return page;
    return { ...page, layout: { ...frame, updatedAt: Math.max(now, (previous.layout?.updatedAt ?? -1) + 1, (page.layout?.updatedAt ?? -1) + 1) } };
  });
}
