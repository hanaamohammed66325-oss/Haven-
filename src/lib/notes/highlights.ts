import type { Notebook, NotePage, CourseHighlightCollection } from './types';
import { newId } from './types';

export type HighlightStyle = 'chalk' | 'brush' | 'soft';
export const HIGHLIGHT_STYLES: HighlightStyle[] = ['chalk', 'brush', 'soft'];
export interface StudyHighlight {
  collectionId?: string | null;
  groupId?: string | null;
  id: string;
  category: string;
  color: string;
  style?: HighlightStyle;
  title: string;
  points: { x: number; y: number }[];
  regions?: { x: number; y: number }[][];
  order: number;
  collectionOrder: number;
  updatedAt: number;
  deletedAt?: number;
}

export type HighlightMetadata = Pick<StudyHighlight, 'category' | 'title' | 'color' | 'style' | 'collectionId' | 'groupId'>;

export const HIGHLIGHT_COLORS = ['#477680', '#b8975a', '#a87483', '#8582a4', '#68947f', '#b88762'];
export function highlightEntries(notebooks: readonly Notebook[], collections: readonly CourseHighlightCollection[] = []) {
  const links = new Map(collections.filter(collection => !collection.deletedAt).flatMap(collection => (collection.items ?? []).filter(link => !link.deletedAt).flatMap(link => {
    const group = collection.groups.find(group => group.id === link.groupId && !group.deletedAt);
    return group ? [[link.id, { collection, group }] as const] : [];
  })));
  return notebooks.filter(note => !note.deletedAt).flatMap(notebook => notebook.pages.flatMap((page, pageIndex) =>
    (page.highlights ?? []).filter(item => !item.deletedAt).map(highlight => {
      const link = links.get(JSON.stringify([notebook.id, page.id, highlight.id]));
      return { notebook, page, pageIndex, highlight: link ? { ...highlight, category: link.group.title, color: link.group.color, collectionId: link.collection.id, groupId: link.group.id } : highlight };
    })));
}

export function highlightBounds(points: StudyHighlight['points']) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** A deterministic, restrained pen edge; coordinates never change on rerender. */
export function highlightPath(item: StudyHighlight) {
  return (item.regions ?? [item.points]).map(points => {
    const edge: { x: number; y: number }[] = [];
    points.forEach((a, index) => {
      const b = points[(index + 1) % points.length], dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy), steps = Math.max(1, Math.min(64, Math.ceil(length / 11)));
      for (let step = 0; step < steps; step++) {
        const t = step / steps, offset = step ? Math.sin((index * 13 + step) * 2.4) * 1.15 : 0;
        edge.push({ x: a.x + dx * t - dy / (length || 1) * offset, y: a.y + dy * t + dx / (length || 1) * offset });
      }
    });
    return edge.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ') + ' Z';
  }).join(' ');
}

/** Content coverage is independent of decorative, translucent paint edges. */
export function highlightRegionPath(item: StudyHighlight) {
  return (item.regions ?? [item.points]).map(region => {
    const points = item.style === 'brush' ? regionHighlightPoints(highlightBounds(region)) : region;
    return points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ') + ' Z';
  }).join(' ');
}

/** Shared vector paint for SVG and Canvas: stable grain, no animation or bitmap assets. */
export function highlightPaint(item: StudyHighlight): { path: string; opacity: number }[] {
  if (!item.style) return [{ path: highlightPath(item), opacity: .23 }];
  return (item.regions ?? [item.points]).flatMap(points => {
    const a = points[0], b = points[1];
    // The first edge rotates with the page, keeping directional bristles attached to it.
    const angle = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 2)) * Math.PI / 2;
    const c = Math.cos(angle), s = Math.sin(angle);
    const bounds = highlightBounds(points.map(p => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c })));
    const path = (pairs: number[][]) => pairs.map(([u, v], i) => {
      const x = bounds.x + u * bounds.w, y = bounds.y + v * bounds.h;
      return `${i ? 'L' : 'M'}${(x * c - y * s).toFixed(3)},${(x * s + y * c).toFixed(3)}`;
    }).join(' ') + ' Z';
    const noise = (n: number) => { const value = Math.sin(n * 127.1 + 311.7) * 43758.5453; return value - Math.floor(value); };
    const shortSide = Math.max(1, Math.min(bounds.w, bounds.h));
    const contour = (inset: number, grain: number) => Array.from({ length: 100 }, (_, i) => {
      const t = i / 100 * Math.PI * 2, x = Math.cos(t), y = Math.sin(t), jitter = (noise(i) - .5) * grain;
      return [.5 + Math.sign(x) * Math.pow(Math.abs(x), .38) * (.5 - (inset - jitter) / Math.max(1, bounds.w)), .5 + Math.sign(y) * Math.pow(Math.abs(y), .72) * (.48 - (inset - jitter) / Math.max(1, bounds.h))];
    });
    const flecks = (count: number, size: number) => Array.from({ length: count }, (_, i) => {
      const x = noise(i * 7 + 3), y = noise(i * 7 + 4), r = size * (.35 + noise(i * 7 + 5));
      const rx = r / Math.max(1, bounds.w), ry = r / Math.max(1, bounds.h);
      return path([[x-rx,y],[x,y-ry*.6],[x+rx,y],[x,y+ry*.6]]);
    }).join(' ');
    if (item.style === 'soft') return Array.from({ length: 16 }, (_, i) => ({ path: path(contour(i / 15 * Math.min(7, shortSide * .12), Math.min(1.4, shortSide * .025))) + ' ' + flecks(35, .25), opacity: .019 }));
    if (item.style === 'chalk') return [{ path: path(contour(shortSide * .015, Math.min(3, shortSide * .065))) + ' ' + flecks(Math.min(700, Math.max(90, Math.round(bounds.w * bounds.h / 450))), .6), opacity: .29 }];
    // A flat brush has a regular body and short, fine bristles at its ends.
    // Build those ends into one outline: detached even-odd subpaths add paint.
    const fringe = Math.min(10, bounds.w * .035, Math.max(2, bounds.h * .14));
    const edge = Math.min(1, bounds.h * .018), rows = Math.max(12, Math.min(320, Math.ceil(bounds.h / .7)));
    const left = (i: number) => fringe * (.1 + noise(i * 3 + 7) * .44 + .36 * (1 - i / rows));
    const right = (i: number) => bounds.w - fringe * (.08 + noise(i * 3 + 81) * .45 + .36 * i / rows);
    const outline: number[][] = [];
    const add = (x: number, y: number) => outline.push([x / bounds.w, y / bounds.h]);
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      add(left(0) + (right(0) - left(0)) * t, edge * (1.1 + .35 * Math.sin(t * Math.PI * 2) + noise(i + 19) * .18));
    }
    for (let i = 0; i < rows; i++) {
      add(right(i), edge * 1.1 + (bounds.h - edge * 2.2) * i / rows);
      add(right(i), edge * 1.1 + (bounds.h - edge * 2.2) * (i + 1) / rows);
    }
    for (let i = 24; i >= 0; i--) {
      const t = i / 24;
      add(left(rows - 1) + (right(rows - 1) - left(rows - 1)) * t, bounds.h - edge * (1.1 + .3 * Math.sin(t * Math.PI * 2 + .4) + noise(i + 53) * .18));
    }
    for (let i = rows - 1; i >= 0; i--) {
      add(left(i), edge * 1.1 + (bounds.h - edge * 2.2) * (i + 1) / rows);
      add(left(i), edge * 1.1 + (bounds.h - edge * 2.2) * i / rows);
    }
    return [{ path: path(outline), opacity: .27 }];
  });
}

export function paintStudyHighlight(ctx: CanvasRenderingContext2D, item: StudyHighlight) {
  ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = item.color;
  ctx.clip(new Path2D(highlightRegionPath(item)));
  for (const layer of highlightPaint(item)) { ctx.globalAlpha = layer.opacity; ctx.fill(new Path2D(layer.path), 'evenodd'); }
  ctx.restore();
}

/** Resize all line regions together; source writing and metadata stay unchanged. */
export function resizeHighlight(item: StudyHighlight, bounds: { x: number; y: number; w: number; h: number }) {
  const from = highlightBounds(item.points);
  if (from.w <= 0 || from.h <= 0 || !Object.values(bounds).every(Number.isFinite) || bounds.w <= 0 || bounds.h <= 0) return item;
  const transform = (p: { x: number; y: number }) => ({ x: bounds.x + (p.x - from.x) / from.w * bounds.w, y: bounds.y + (p.y - from.y) / from.h * bounds.h });
  return { ...item, points: item.points.map(transform), regions: item.regions?.map(region => region.map(transform)) };
}

export function highlightResizeBounds(from: { x: number; y: number; w: number; h: number }, handle: string, dx: number, dy: number, width: number, height: number) {
  let left = from.x, top = from.y, right = from.x + from.w, bottom = from.y + from.h;
  const minW = Math.min(4, from.w), minH = Math.min(4, from.h);
  if (handle.includes('w')) left = Math.max(0, Math.min(right - minW, left + dx));
  if (handle.includes('e')) right = Math.min(width, Math.max(left + minW, right + dx));
  if (handle.includes('n')) top = Math.max(0, Math.min(bottom - minH, top + dy));
  if (handle.includes('s')) bottom = Math.min(height, Math.max(top + minH, bottom + dy));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function saveHighlightGeometry(page: NotePage, item: StudyHighlight) {
  const current = page.highlights?.find(value => value.id === item.id && !value.deletedAt);
  if (!current) return page;
  return replaceHighlight(page, { ...current, points: item.points, regions: item.regions, updatedAt: Date.now() });
}
export function regionHighlightPoints(bounds: { x: number; y: number; w: number; h: number }) {
  const { x, y, w, h } = bounds;
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}
export function orderedHighlights(notebook: Notebook, category = '', collections: readonly CourseHighlightCollection[] = []) {
  return highlightEntries([notebook], collections).filter(entry => !category || entry.highlight.category === category)
    .sort((a, b) => a.highlight.order - b.highlight.order || a.pageIndex - b.pageIndex);
}
export function replaceHighlight(page: NotePage, item: StudyHighlight): NotePage {
  return { ...page, highlights: [...(page.highlights ?? []).filter(h => h.id !== item.id), item] };
}

export function copyHighlights(items: NotePage['highlights']) {
  const now = Date.now();
  return items?.filter(item => !item.deletedAt).map((item, index) => ({ ...item, id: newId(), updatedAt: now, collectionOrder: now + index,
    points: item.points.map(point => ({ ...point })), regions: item.regions?.map(points => points.map(point => ({ ...point }))),
  }));
}

export function saveHighlightMetadata(page: NotePage, draft: StudyHighlight, value: HighlightMetadata, isNew = false) {
  const current = page.highlights?.find(item => item.id === draft.id);
  if (current?.deletedAt || (!current && !isNew)) return page;
  const { collectionId: _collection, groupId: _group, ...content } = value;
  const { collectionId: _draftCollection, groupId: _draftGroup, ...source } = current ?? draft;
  return replaceHighlight(page, { ...source, ...content, style: value.style ?? current?.style ?? draft.style, updatedAt: Date.now() });
}

type HighlightEntry = ReturnType<typeof highlightEntries>[number];
export const highlightEntryKey = (entry: Pick<HighlightEntry, 'notebook' | 'page' | 'highlight'>) =>
  JSON.stringify([entry.notebook.id, entry.page.id, entry.highlight.id]);

/** Reuse the visible items' existing slots, leaving hidden categories untouched. */
export function reorderHighlightEntries(notebooks: Notebook[], entries: HighlightEntry[], field: 'order' | 'collectionOrder') {
  const live = new Map(highlightEntries(notebooks).filter(entry => !entry.notebook.documentSettings?.locked).map(entry => [highlightEntryKey(entry), entry]));
  const requested = [...new Set(entries.map(highlightEntryKey))].filter(key => live.has(key));
  const slots = requested.map(key => live.get(key)!.highlight[field]).sort((a, b) => a - b);
  const ranks = new Map(requested.map((key, index) => [key, slots[index]]));
  const now = Date.now();
  return notebooks.map(notebook => {
    let changed = false;
    const pages = notebook.pages.map(page => {
      let pageChanged = false;
      const highlights = page.highlights?.map(highlight => {
        const rank = ranks.get(highlightEntryKey({ notebook, page, highlight }));
        if (rank === undefined || highlight[field] === rank) return highlight;
        changed = pageChanged = true;
        return { ...highlight, [field]: rank, updatedAt: now };
      });
      return pageChanged ? { ...page, highlights } : page;
    });
    return changed ? { ...notebook, pages, updatedAt: now } : notebook;
  });
}

export const highlightCopy = (language: 'ar' | 'en') => language === 'ar' ? {
  style: 'ملمس التظليل', chalk: 'طباشيري', brush: 'فرشاة', soft: 'ناعم', resize: 'تعديل الحجم', finishResize: 'إنهاء تعديل الحجم', resizeHint: 'اسحب المقابض لتغيير الحجم. يُحفظ التعديل عند إفلات المقبض.', resizeHandle: 'مقبض تغيير الحجم',
  openReview: 'فتح كملف مجمّع', reviewTitle: 'ملف المراجعة', exportPdf: 'تصدير PDF', liveReview: 'يتحدّث هذا الملف مع التحديدات الأصلية، ويُصدّر المحتوى المعروض حاليًا عند اختيار PDF.', preparingReview: 'جارٍ إعداد المقتطف…', reviewFailed: 'تعذّر تصدير ملف المراجعة. يرجى المحاولة مجددًا.', retryReview: 'إعادة تحميل المقتطف',
  highlights: 'التحديدات', add: 'إضافة إلى التحديدات', category: 'التصنيف', title: 'عنوان التحديد',
  optional: 'عنوان اختياري', color: 'اللون', save: 'حفظ', cancel: 'إلغاء', all: 'جميع التصنيفات',
  empty: 'لم تُضف تحديدات بعد', hint: 'حدد جزءًا من الصفحة بأداة التحديد، ثم أضفه إلى تصنيف للمراجعة.',
  folder: 'عرض في مجلد التصنيف', source: 'الانتقال إلى الموضع', edit: 'تعديل التحديد', remove: 'إزالة التحديد',
  up: 'نقل لأعلى', down: 'نقل لأسفل', page: 'الصفحة', collections: 'مجلدات التحديدات',
  newCategory: 'اسم التصنيف', close: 'إغلاق', pages: 'الصفحات', defaultCategory: 'للمراجعة',
  regionHint: 'مرتبط بهذه المنطقة من الصفحة', reorder: 'إعادة ترتيب التحديد',
} : {
  style: 'Highlight texture', chalk: 'Chalk', brush: 'Brush', soft: 'Soft', resize: 'Resize highlight', finishResize: 'Finish resizing', resizeHint: 'Drag the handles to resize. Changes save when you release a handle.', resizeHandle: 'Resize handle',
  openReview: 'Open combined file', reviewTitle: 'Review file', exportPdf: 'Export PDF', liveReview: 'This file follows your original highlights. PDF export saves the content currently displayed.', preparingReview: 'Preparing excerpt…', reviewFailed: 'The review file could not be exported. Please try again.', retryReview: 'Reload excerpt',
  highlights: 'Highlights', add: 'Save highlight', category: 'Category', title: 'Highlight title',
  optional: 'Optional title', color: 'Color', save: 'Save', cancel: 'Cancel', all: 'All categories',
  empty: 'No highlights yet', hint: 'Select a page region with the selection tool, then save it to a review category.',
  folder: 'View category folder', source: 'Go to source', edit: 'Edit highlight', remove: 'Remove highlight',
  up: 'Move up', down: 'Move down', page: 'Page', collections: 'Highlight folders',
  newCategory: 'Category name', close: 'Close', pages: 'Pages', defaultCategory: 'Review',
  regionHint: 'Linked to this page region', reorder: 'Reorder highlight',
};
