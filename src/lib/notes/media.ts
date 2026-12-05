import type { NotePage, Notebook, PaperStyle } from './types';
import { paintStudyHighlight } from './highlights';
import { newId } from './types';
import { loadAsset, saveAsset } from './storage';
import { drawElements, selectionBounds, type Point } from './ink';
import { selectionRegionBounds } from './selection';
import { ensureNoteFonts } from './fonts';
import { noteContentFrame } from './pageActions';
import { noteRenderScheduler } from './renderScheduler';

export const MAX_IMPORT_BYTES = 60 * 1024 * 1024;
/** Images Notes accepts, the largest it decodes, and the longest side it keeps. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_IMAGE_PIXELS = 48_000_000, MAX_IMAGE_SIDE = 3000;
/** The canvas as a PNG blob; rejects with the given error code when the browser cannot encode it. */
export const canvasPng = (canvas: HTMLCanvasElement, error: string) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(error)), 'image/png'));
export const MAX_PDF_PAGES = 400;
export async function openPdf(blob: Blob) {
  // Load PDF.js as its native browser module. Rebundling its legacy runtime
  // inside Next's dev module wrapper breaks PDF.js's own module exports.
  const moduleUrl = '/notes-pdf/pdf.min.mjs';
  const pdfjs = await import(/* webpackIgnore: true */ moduleUrl) as typeof import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/notes-pdf/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: '/notes-pdf/cmaps/', cMapPacked: true, standardFontDataUrl: '/notes-pdf/standard_fonts/',
    wasmUrl: '/notes-pdf/wasm/', isEvalSupported: false });
  task.onPassword = () => { void task.destroy(); };
  return task.promise;
}

type PdfDocument = Awaited<ReturnType<typeof openPdf>>;
type PdfAssetEntry = { pdf?: PdfDocument; pending?: Promise<PdfDocument>; leases: number; lastUsed: number };
const PDF_ASSET_CACHE_LIMIT = 3;
const pdfAssetCache = new Map<string, PdfAssetEntry>();
let pdfAssetClock = 0;

function pdfAssetKey(scope: string, assetId: string) { return JSON.stringify([scope, assetId]); }
function touchPdfAsset(entry: PdfAssetEntry) { entry.lastUsed = ++pdfAssetClock; }
function destroyPdfAsset(entry: PdfAssetEntry) {
  if (entry.pdf) void entry.pdf.destroy().catch(() => {});
}
function trimPdfAssetCache() {
  while (pdfAssetCache.size > PDF_ASSET_CACHE_LIMIT) {
    const candidate = [...pdfAssetCache.entries()]
      .filter(([, entry]) => entry.leases === 0)
      .sort(([, a], [, b]) => a.lastUsed - b.lastUsed)[0];
    if (!candidate) return;
    const [key, entry] = candidate;
    pdfAssetCache.delete(key);
    destroyPdfAsset(entry);
  }
}

/** Drops a cached PDF.js document so the next render reopens it from storage
 * (recovers a page after a failed render on memory-limited devices). */
export function forgetPdfAsset(scope: string, assetId: string) {
  const key = pdfAssetKey(scope, assetId), entry = pdfAssetCache.get(key);
  if (!entry) return;
  pdfAssetCache.delete(key);
  if (entry.leases === 0) destroyPdfAsset(entry);
}

/** Keeps a PDF.js document alive until the caller releases its render lease. */
export async function acquirePdfAsset(scope: string, assetId: string): Promise<{ pdf: PdfDocument; release: () => void }> {
  const key = pdfAssetKey(scope, assetId);
  let entry = pdfAssetCache.get(key);
  if (!entry) {
    entry = { leases: 0, lastUsed: ++pdfAssetClock };
    const created = entry;
    created.pending = (async () => {
      const blob = await loadAsset(scope, assetId);
      if (!blob) throw new Error('missingAsset');
      return openPdf(blob);
    })();
    void created.pending.then(pdf => {
      if (pdfAssetCache.get(key) !== created) { void pdf.destroy().catch(() => {}); return; }
      created.pdf = pdf; created.pending = undefined; touchPdfAsset(created); trimPdfAssetCache();
    }, () => { if (pdfAssetCache.get(key) === created) pdfAssetCache.delete(key); });
    pdfAssetCache.set(key, created);
    entry = created;
  }
  entry.leases += 1; touchPdfAsset(entry); trimPdfAssetCache();
  try {
    const pdf = entry.pdf ?? await entry.pending!;
    let released = false;
    return { pdf, release: () => {
      if (released) return;
      released = true;
      entry!.leases -= 1; touchPdfAsset(entry!); trimPdfAssetCache();
      // A document dropped by forgetPdfAsset closes once its last render ends.
      if (entry!.leases === 0 && pdfAssetCache.get(key) !== entry) destroyPdfAsset(entry!);
    } };
  } catch (error) {
    entry.leases -= 1; touchPdfAsset(entry); trimPdfAssetCache();
    throw error;
  }
}

export async function importPdf(scope: string, file: File): Promise<NotePage[]> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('fileTooLarge');
  const header = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer());
  if (!header.includes('%PDF-')) throw new Error('invalidPdf');
  const pdf = await openPdf(file);
  try {
    if (pdf.numPages > MAX_PDF_PAGES) throw new Error('tooManyPages');
    const pages: NotePage[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      if (viewport.width <= 0 || viewport.height <= 0 || viewport.width > 10000 || viewport.height > 10000) throw new Error('invalidPdf');
      pages.push({ id: newId(), width: viewport.width, height: viewport.height, paper: 'plain',
        paperColor: '#ffffff', bookmarked: false, elements: [] });
      page.cleanup();
    }
    const assetId = await saveAsset(scope, file);
    return pages.map((page, pageIndex) => ({ ...page, background: { assetId, pageIndex } }));
  } finally { await pdf.destroy(); }
}

export async function imageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  // The vector renderer creates a second SVG image resource from img.src.
  // Revoking a blob URL after the first decode leaves that resource blank.
  // A self-contained source also survives SVG serialization/export, and its
  // lifetime follows the image rather than an unbounded object-URL registry.
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('invalidImage'));
    reader.onerror = () => reject(reader.error ?? new Error('invalidImage'));
    reader.onabort = () => reject(new Error('invalidImage'));
    reader.readAsDataURL(blob);
  });
  const img = new Image();
  img.src = source;
  await img.decode();
  return img;
}

export async function importImage(scope: string, file: File) {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('fileTooLarge');
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('invalidImage');
  const image = await imageFromBlob(file);
  if (image.naturalWidth * image.naturalHeight > MAX_IMAGE_PIXELS) throw new Error('fileTooLarge');
  // Normalize orientation and bound decoded memory before retaining the asset.
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await canvasPng(canvas, 'invalidImage');
  return { assetId: await saveAsset(scope, blob), width: canvas.width, height: canvas.height };
}

export function drawPaper(ctx: CanvasRenderingContext2D, page: Pick<NotePage, 'width' | 'height' | 'paper' | 'paperColor'>) {
  const { width, height, paper, paperColor } = page;
  ctx.save(); ctx.fillStyle = paperColor; ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#8b9ca433'; ctx.fillStyle = '#85999c66'; ctx.lineWidth = 0.65;
  const step = paper === 'ruled' ? 30 : 24;
  if (paper === 'dots') {
    for (let y = 36; y < height - 20; y += step) for (let x = 28; x < width - 20; x += step) {
      ctx.beginPath(); ctx.arc(x, y, 0.85, 0, Math.PI * 2); ctx.fill();
    }
  } else if (paper !== 'plain') {
    ctx.beginPath();
    for (let y = 52; y < height - 20; y += step) { ctx.moveTo(24, y); ctx.lineTo(width - 24, y); }
    if (paper === 'grid') for (let x = 28; x < width - 20; x += step) { ctx.moveTo(x, 28); ctx.lineTo(x, height - 20); }
    ctx.stroke();
  }
  ctx.restore();
}

export function drawPagePaper(ctx: CanvasRenderingContext2D, page: NotePage): void {
  const rotation = page.rotation ?? 0;
  if (!rotation) { drawPaper(ctx, page); return; }
  ctx.save();
  if (rotation === 90) ctx.translate(page.width, 0);
  else if (rotation === 180) ctx.translate(page.width, page.height);
  else ctx.translate(0, page.height);
  ctx.rotate(rotation * Math.PI / 180);
  drawPaper(ctx, { ...page, width: rotation % 180 ? page.height : page.width, height: rotation % 180 ? page.width : page.height });
  ctx.restore();
}

export async function pageImages(scope: string, page: NotePage): Promise<Record<string, HTMLImageElement>> {
  const images: Record<string, HTMLImageElement> = {};
  await Promise.all([...new Set(page.elements.flatMap(e => e.kind === 'image' ? [e.assetId] : []))].map(async id => {
    const blob = await loadAsset(scope, id);
    if (!blob) throw new Error('missingAsset');
    images[id] = await imageFromBlob(blob);
  }));
  return images;
}

export async function renderPage(scope: string, page: NotePage, targetScale = 2, options?: { cooperative?: boolean; current: () => boolean }): Promise<HTMLCanvasElement> {
  const scale = Math.min(targetScale, Math.sqrt(12000000 / (page.width * page.height)), 8192 / Math.max(page.width, page.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(page.width * scale); canvas.height = Math.ceil(page.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale); drawPagePaper(ctx, page);
  if (page.background) {
    const lease = await acquirePdfAsset(scope, page.background.assetId);
    let pdfPage: Awaited<ReturnType<typeof lease.pdf.getPage>> | undefined;
    try {
      pdfPage = await lease.pdf.getPage(page.background.pageIndex + 1);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const frame = noteContentFrame(page);
      const render = pdfPage.render({ canvas, canvasContext: ctx, background: page.paperColor, transform: [1, 0, 0, 1, frame.x * scale, frame.y * scale], viewport: pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + (page.rotation ?? 0)) % 360 }) });
      let cancelContinuation: (() => void) | undefined;
      if (options?.cooperative) render.onContinue = (continuation: () => void) => {
        cancelContinuation?.();
        cancelContinuation = noteRenderScheduler.continuation(() => { if (options.current()) continuation(); else render.cancel(); }, () => true);
      };
      try { await render.promise; } finally { cancelContinuation?.(); }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    } finally { pdfPage?.cleanup(); lease.release(); }
  }
  await ensureNoteFonts(scope, page.elements);
  drawElements(ctx, page.elements, await pageImages(scope, page));
  for (const highlight of page.highlights ?? []) {
    if (highlight.deletedAt) continue;
    paintStudyHighlight(ctx, highlight);
  }
  return canvas;
}

export async function downloadBlob(blob: Blob, filename: string) {
  const { saveExport } = await import('../native/files');
  await saveExport(blob, filename);
}
export function safeFilename(title: string) { return title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 120) || 'Haven Notes'; }

async function notebookPdf(scope: string, notebook: Notebook, progress: (n: number) => void): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const output = await PDFDocument.create();
  output.setTitle(notebook.title); output.setCreator('Haven Notes');
  for (let i = 0; i < notebook.pages.length; i++) {
    const page = notebook.pages[i];
    const canvas = await renderPage(scope, page);
    const blob = await canvasPng(canvas, 'exportFailed');
    const img = await output.embedPng(await blob.arrayBuffer());
    const pdfPage = output.addPage([page.width * .75, page.height * .75]);
    pdfPage.drawImage(img, { x: 0, y: 0, width: pdfPage.getWidth(), height: pdfPage.getHeight() });
    canvas.width = 0; canvas.height = 0;
    progress(Math.round((i + 1) / notebook.pages.length * 100));
  }
  return output.save();
}

export async function exportPdf(scope: string, notebook: Notebook, progress: (n: number) => void) {
  const bytes = await notebookPdf(scope, notebook, progress);
  await downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${safeFilename(notebook.title)}.pdf`);
}

/** Several notebooks export as one archive: Safari on iPad restricts several downloads in a row. */
export async function exportNotebooksZip(scope: string, entries: readonly { notebook: Notebook; path: string[] }[], progress: (n: number) => void, folders: readonly string[][] = []) {
  const { storedZip, ZIP_LIMIT_BYTES } = await import('./zipStore');
  const files: { name: string; data: Uint8Array }[] = [], used = new Set<string>();
  let total = 0;
  // A folder is an entry of its own, so an empty one exists in the archive too.
  for (const folder of folders) {
    const name = `${folder.map(safeFilename).join('/')}/`;
    if (!used.has(name.toLocaleLowerCase())) { used.add(name.toLocaleLowerCase()); files.push({ name, data: new Uint8Array() }); }
  }
  for (const [index, entry] of entries.entries()) {
    const data = await notebookPdf(scope, entry.notebook, percent => progress(Math.round((index + percent / 100) / entries.length * 100)));
    const base = [...entry.path.map(safeFilename), safeFilename(entry.notebook.title)].join('/');
    let name = `${base}.pdf`;
    for (let copy = 2; used.has(name.toLocaleLowerCase()); copy++) name = `${base} (${copy}).pdf`;
    used.add(name.toLocaleLowerCase());
    files.push({ name, data });
    total += data.length;
    // Stop before holding more in memory than one archive can carry.
    if (total > ZIP_LIMIT_BYTES) throw new Error('exportTooLarge');
  }
  await downloadBlob(storedZip(files), 'Haven Notes.zip');
}

export async function exportPagePng(scope: string, page: NotePage, title: string) {
  const canvas = await renderPage(scope, page);
  const blob = await canvasPng(canvas, 'exportFailed');
  await downloadBlob(blob, `${safeFilename(title)}.png`);
}

/** A fresh transparent surface contains selected objects only, never the PDF,
 * paper, selection border or any unselected annotation. */
export async function selectionPng(scope: string, page: NotePage, ids: readonly string[], resolution = 2): Promise<Blob> {
  const selected = new Set(ids), elements = page.elements.filter(element => selected.has(element.id));
  await ensureNoteFonts(scope, elements);
  const bounds = selectionBounds(elements, ids);
  if (!bounds || !elements.length) throw new Error('emptySelection');
  const padding = 2, width = bounds.w + padding * 2, height = bounds.h + padding * 2;
  const scale = Math.min(Math.max(1, Math.min(4, resolution)), Math.sqrt(16_000_000 / (width * height)), 8192 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * scale)); canvas.height = Math.max(1, Math.ceil(height * scale));
  try {
    const context = canvas.getContext('2d'); if (!context) throw new Error('exportFailed');
    context.setTransform(scale, 0, 0, scale, (padding - bounds.x) * scale, (padding - bounds.y) * scale);
    drawElements(context, elements, await pageImages(scope, { ...page, background: undefined, elements }));
    return await canvasPng(canvas, 'exportFailed');
  } finally { canvas.width = 0; canvas.height = 0; }
}

/** Capture the page below a selected region, including PDF and annotations.
 * The output backing store is the crop, never a full high-resolution page. */
export async function regionPng(scope: string, page: NotePage, points: readonly Point[], resolution = 2): Promise<Blob> {
  const bounds = selectionRegionBounds(points,page);
  if (!bounds) throw new Error('emptySelection');
  const scale = Math.min(Math.max(1,Math.min(4,resolution)),Math.sqrt(16_000_000/(bounds.w*bounds.h)),8192/Math.max(bounds.w,bounds.h));
  const canvas = document.createElement('canvas');
  canvas.width=Math.max(1,Math.ceil(bounds.w*scale));canvas.height=Math.max(1,Math.ceil(bounds.h*scale));
  try {
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('exportFailed');
    const transform=()=>ctx.setTransform(scale,0,0,scale,-bounds.x*scale,-bounds.y*scale);
    transform();drawPagePaper(ctx,page);
    if(page.background) {
      const lease=await acquirePdfAsset(scope,page.background.assetId);
      let pdfPage: Awaited<ReturnType<typeof lease.pdf.getPage>> | undefined;
      try {
        pdfPage=await lease.pdf.getPage(page.background.pageIndex+1);ctx.setTransform(1,0,0,1,0,0);
        await pdfPage.render({canvas,canvasContext:ctx,viewport:pdfPage.getViewport({scale,rotation:(pdfPage.rotate+(page.rotation??0))%360}),background:page.paperColor,transform:[1,0,0,1,(noteContentFrame(page).x-bounds.x)*scale,(noteContentFrame(page).y-bounds.y)*scale]}).promise;
      } finally {pdfPage?.cleanup();lease.release();}
    }
    await ensureNoteFonts(scope,page.elements);transform();drawElements(ctx,page.elements,await pageImages(scope,page));
    return await canvasPng(canvas, 'exportFailed');
  } finally {canvas.width=0;canvas.height=0;}
}

export async function copySelectionPng(scope: string, page: NotePage, ids: readonly string[], resolution = 2): Promise<boolean> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  try {
    // Pass the promise during the user's click; Safari requires the clipboard
    // request to retain that activation while fonts/images are prepared.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': selectionPng(scope,page,ids,resolution) })]);
    return true;
  } catch { return false; }
}

export const PAPER_STYLES: PaperStyle[] = ['ruled', 'grid', 'dots', 'plain'];
export const COVER_COLORS = ['#42766c', '#556c91', '#b77a64', '#9a83aa', '#bd9a55', '#45535c', '#b36e82', '#7d8760'];
