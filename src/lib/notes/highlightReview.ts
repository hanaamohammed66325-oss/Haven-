import { highlightBounds, highlightCopy, highlightRegionPath, type highlightEntries } from './highlights';
import { renderPage } from './media';

export type ReviewEntry = ReturnType<typeof highlightEntries>[number];

/** Crop only the selected shape, retaining the PDF, handwriting and its highlight. */
export async function renderHighlightExcerpt(scope: string, entry: ReviewEntry, current = () => true, targetPixels = 0) {
  const bounds = highlightBounds(entry.highlight.points);
  const left = Math.max(0, Math.floor(bounds.x - 3)), top = Math.max(0, Math.floor(bounds.y - 3));
  const right = Math.min(entry.page.width, Math.ceil(bounds.x + bounds.w + 3));
  const bottom = Math.min(entry.page.height, Math.ceil(bounds.y + bounds.h + 3));
  if (right <= left || bottom <= top) throw new Error('emptySelection');
  const scaleHint = Math.max(2, Math.min(4, targetPixels / (right - left)));
  const source = await renderPage(scope, entry.page, scaleHint, { cooperative: true, current });
  try {
    if (!current()) throw new Error('cancelled');
    const scale = source.width / entry.page.width;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil((right - left) * scale));
    canvas.height = Math.max(1, Math.ceil((bottom - top) * scale));
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('exportFailed');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
    ctx.clip(new Path2D(highlightRegionPath(entry.highlight)));
    ctx.drawImage(source, 0, 0, entry.page.width, entry.page.height);
    return canvas;
  } finally { source.width = 0; source.height = 0; }
}

export function fitReviewImage(sourceWidth: number, sourceHeight: number, width: number, remaining: number, pageHeight: number) {
  if (![sourceWidth, sourceHeight, width, pageHeight].every(value => Number.isFinite(value) && value > 0)
    || !Number.isFinite(remaining)) throw new Error('invalidReviewLayout');
  const scale = Math.min(width / sourceWidth, pageHeight / sourceHeight, .75);
  const height = sourceHeight * scale;
  return { width: sourceWidth * scale, height, nextPage: height - remaining > 1e-6 };
}

/** Export an immutable snapshot; the live reader remains linked to source data. */
export async function exportHighlightReviewPdf(scope: string, entries: ReviewEntry[], language: 'ar' | 'en', progress: (value: number) => void, current = () => true, title?: string) {
  if (!entries.length) throw new Error('emptySelection');
  const snapshot = structuredClone(entries), t = highlightCopy(language);
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create(); pdf.setTitle(title ?? t.reviewTitle); pdf.setCreator('Haven Notes');
  await document.fonts.ready;
  const width = 595, height = 842, margin = 44, header = 68, bottom = height - margin;
  const canvas = document.createElement('canvas'); canvas.width = width * 2; canvas.height = height * 2;
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('exportFailed');
  let y = margin, pageNumber = 1;
  const text = (value: string, top: number, size: number, color: string) => {
    ctx.fillStyle = color; ctx.font = `${size}px ${getComputedStyle(document.documentElement).fontFamily}`;
    ctx.direction = language === 'ar' ? 'rtl' : 'ltr'; ctx.textAlign = language === 'ar' ? 'right' : 'left';
    // Keep arbitrary notebook/category names inside the printable width.
    ctx.fillText(value, language === 'ar' ? width - margin : margin, top, width - margin * 2);
  };
  const reset = () => {
    ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.fillStyle = '#fcfbf9'; ctx.fillRect(0, 0, width, height);
    text('Haven Notes', 27, 10, '#477680');
    ctx.strokeStyle = '#e7eff0'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(margin, 34); ctx.lineTo(width - margin, 34); ctx.stroke();
    y = margin;
  };
  const flush = async () => {
    if (!current()) throw new Error('cancelled');
    text(`${t.reviewTitle} · ${new Intl.NumberFormat(language).format(pageNumber++)}`, height - 20, 9, '#6b7a80');
    const image = await pdf.embedPng(canvas.toDataURL('image/png'));
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height }); reset();
  };
  reset();
  try {
    for (let index = 0; index < snapshot.length; index++) {
      if (!current()) throw new Error('cancelled');
      const entry = snapshot[index], crop = await renderHighlightExcerpt(scope, entry, current);
      try {
        const image = fitReviewImage(crop.width, crop.height, width - 2 * margin, bottom - y - header, bottom - margin - header);
        if (image.nextPage) await flush();
        text(entry.highlight.category, y + 12, 10, '#477680');
        if (entry.highlight.title) text(entry.highlight.title, y + 31, 14, '#243640');
        text(`${entry.notebook.title} · ${t.page} ${new Intl.NumberFormat(language).format(entry.pageIndex + 1)}`, y + 49, 10, '#6b7a80');
        y += header;
        const x = language === 'ar' ? width - margin - image.width : margin;
        ctx.drawImage(crop, x, y, image.width, image.height);
        y += image.height + 20;
      } finally { crop.width = 0; crop.height = 0; }
      progress(Math.round((index + 1) / snapshot.length * 100));
    }
    await flush();
    const bytes = await pdf.save();
    return new Blob([bytes as BlobPart], { type: 'application/pdf' });
  } finally { canvas.width = 0; canvas.height = 0; }
}
