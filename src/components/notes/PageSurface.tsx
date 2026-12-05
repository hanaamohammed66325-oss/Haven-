'use client';
import { TextSelectionLayer } from './TextSelectionLayer';
import { NoteCollaborationMarks, type NoteCollaboration } from './NoteCollaborationMarks';
import { elementAtPoint } from '@/lib/notes/ink';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { NotePage } from '@/lib/notes/types';
import { acquirePdfAsset, drawPagePaper, forgetPdfAsset, pageImages, renderPage } from '@/lib/notes/media';
import { recordPdfFailure } from '@/lib/notes/pdfDiagnostics';
import { canvasPngOffThread } from '@/lib/notes/rasterEncode';
import { InkCanvas, type InkPointerInput } from './InkCanvas';
import { RulerOverlay, type RulerMeasurement } from './RulerOverlay';
import { unitsPerCentimetre, type RulerGuide } from '@/lib/notes/ruler';
import type { ComponentProps } from 'react';
import s from './notes.module.css';
import { ensureNoteFonts } from '@/lib/notes/fonts';
import { noteContentFrame } from '@/lib/notes/pageActions';
import { noteRenderScheduler } from '@/lib/notes/renderScheduler';

type PdfStatus = 'loading' | 'ready';

const PDF_RASTER_CACHE_LIMIT = 32 * 1024 * 1024;
// PDF operators can be costly on the main thread. Visible work goes first and
// neighboring pages never start several large renders together during a fling.
function queuePageRaster(run: () => Promise<void>, priority: () => boolean, current: () => boolean): Promise<void> {
  return noteRenderScheduler.schedule(run, () => priority() ? 3 : 2, current);
}
type PdfRaster = { canvas: HTMLCanvasElement; bytes: number };
const pdfRasterCache = new Map<string, PdfRaster>();
let pdfRasterCacheBytes = 0;

function readPdfRaster(key: string): HTMLCanvasElement | undefined {
  const entry = pdfRasterCache.get(key);
  if (!entry) return undefined;
  pdfRasterCache.delete(key);
  pdfRasterCache.set(key, entry);
  return entry.canvas;
}

function readPdfPreview(contentKey: string): HTMLCanvasElement | undefined {
  // Reuse the most recent resolution while the requested raster sharpens.
  const key = [...pdfRasterCache.keys()].reverse().find(candidate => candidate.startsWith(`${contentKey}:`));
  return key ? readPdfRaster(key) : undefined;
}

function cachePdfRaster(key: string, canvas: HTMLCanvasElement): void {
  const bytes = canvas.width * canvas.height * 4;
  if (bytes > PDF_RASTER_CACHE_LIMIT) { canvas.width = 0; canvas.height = 0; return; }
  const previous = pdfRasterCache.get(key);
  if (previous) {
    pdfRasterCacheBytes -= previous.bytes;
    if (previous.canvas !== canvas) { previous.canvas.width = 0; previous.canvas.height = 0; }
    pdfRasterCache.delete(key);
  }
  pdfRasterCache.set(key, { canvas, bytes });
  pdfRasterCacheBytes += bytes;
  while (pdfRasterCacheBytes > PDF_RASTER_CACHE_LIMIT) {
    const oldest = pdfRasterCache.entries().next().value as [string, PdfRaster] | undefined;
    if (!oldest) break;
    const [oldestKey, entry] = oldest;
    pdfRasterCache.delete(oldestKey);
    pdfRasterCacheBytes -= entry.bytes;
    entry.canvas.width = 0; entry.canvas.height = 0;
  }
}

export const PageSurface = memo(function PageSurface({ collaboration, inspectAuthors = false, onRulerChange, onRulerClose, rulerLanguage = 'en', textSelection = false, textReading = false, touchInk = false, mouseInk = false, emptyTextLabel = '', scope, onError, renderingActive = true, loadingLabel = 'Loading PDF page…', ...props }: Omit<ComponentProps<typeof InkCanvas>, 'images' | 'rasterScale'> & { scope: string; collaboration?: NoteCollaboration; inspectAuthors?: boolean; rulerLanguage?: 'ar' | 'en'; onRulerChange?: (guide: RulerGuide) => void; onRulerClose?: () => void; textSelection?: boolean; textReading?: boolean; touchInk?: boolean; mouseInk?: boolean; emptyTextLabel?: string; renderingActive?: boolean; onError: (message: string) => void; loadingLabel?: string }) {
  const inkInput = useRef<InkPointerInput>(null);
  const onFountainError = useCallback((fountain: boolean) => onError(fountain ? 'nativeFountainUnavailable' : 'nativeInkUnavailable'), [onError]);
  // Ruler feedback goes straight to the overlay so live ink never re-renders the page.
  const rulerMeasureListener = useRef<((measure: RulerMeasurement | null) => void) | null>(null);
  const [sendRulerMeasure] = useState(() => (measure: RulerMeasurement | null) => rulerMeasureListener.current?.(measure));
  const canvas = useRef<HTMLCanvasElement>(null);
  const pdfImage = useRef<HTMLImageElement>(null);
  const displayedUrl = useRef<string | null>(null);
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({});
  const { page } = props;
  const fontKey = page.elements.filter(element => element.kind === 'text').map(element => JSON.stringify([element.fontFamily, element.fontSize, element.bold, element.italic, element.text])).join('|');
  const [fontRevision, setFontRevision] = useState(0);
  useEffect(() => {
    let stale = false;
    if (page.elements.some(element => element.kind === 'text')) void ensureNoteFonts(scope, page.elements).then(() => { if (!stale) setFontRevision(value => value + 1); }).catch(() => {});
    return () => { stale = true; };
    // Appending ink does not change font readiness or invalidate saved-page rendering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, fontKey]);
  // Stretch the existing bitmap during a gesture; repaint once the scale settles.
  const renderingActiveRef = useRef(renderingActive); renderingActiveRef.current = renderingActive;
  const [rasterScale, setRasterScale] = useState(renderingActive ? props.scale : Math.min(.4, props.scale));
  const [rasterPreview, setRasterPreview] = useState(!renderingActive);
  useEffect(() => {
    if (!renderingActive) return;
    const timer = window.setTimeout(() => { setRasterScale(props.scale); setRasterPreview(false); }, 150);
    return () => window.clearTimeout(timer);
  }, [props.scale, renderingActive]);
  const [rasterRetry, setRasterRetry] = useState(0);
  // A page that still fails after smaller rasters reopens its PDF and tries
  // again quietly; it never reports a broken file (Hanaa, 2026-11-11).
  const [recovery, setRecovery] = useState(0);
  const recoveryTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(recoveryTimer.current), []);
  const frame = noteContentFrame(page);
  const rasterWidth = page.background ? frame.width : page.width, rasterHeight = page.background ? frame.height : page.height;
  const deviceScale = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  const renderScale = Math.min(Math.max(rasterPreview ? .2 : 1, rasterScale) * deviceScale, Math.min(Math.sqrt(12000000 / (rasterWidth * rasterHeight)), 8192 / Math.max(rasterWidth, rasterHeight))) / 2 ** rasterRetry;
  const renderedWidth = Math.ceil(rasterWidth * renderScale), renderedHeight = Math.ceil(rasterHeight * renderScale);
  const backgroundKey = page.background ? `${scope}:${page.background.assetId}:${page.background.pageIndex}:${page.rotation ?? 0}:${renderedWidth}x${renderedHeight}:${renderScale}` : '';
  const [pdfState, setPdfState] = useState<{ key: string; status: PdfStatus }>(() => ({ key: backgroundKey, status: backgroundKey ? 'loading' : 'ready' }));
  const contentKey = page.background ? `${scope}:${page.background.assetId}:${page.background.pageIndex}:${page.rotation ?? 0}` : '';
  const [displayedContent, setDisplayedContent] = useState<string | null>(null);
  const displayedContentRef = useRef(displayedContent); displayedContentRef.current = displayedContent;
  useEffect(() => { setRasterRetry(0); }, [contentKey, rasterScale, recovery]);
  useEffect(() => { setRecovery(0); }, [contentKey]);
  const ids = props.page.elements.filter(e => e.kind === 'image').map(e => e.assetId).sort().join('|');
  const errorRef = useRef(onError); errorRef.current = onError;
  useEffect(() => {
    let stale = false;
    if (!ids) { setImages(current => Object.keys(current).length ? {} : current); return; }
    void pageImages(scope, props.page).then(result => { if (!stale) setImages(result); }).catch(() => { if (!stale) errorRef.current('missingAsset'); });
    return () => { stale = true; };
    // The asset list is stable while ink changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, ids]);
  useLayoutEffect(() => {
    let stale = false;
    let publication = 0;
    let task: { cancel: () => void } | undefined;
    let cancelContinuation: (() => void) | undefined;
    const target = canvas.current!;
    const failPdf = (error: unknown) => {
      if (stale || (error instanceof Error && error.name === 'RenderingCancelledException')) return;
      // Canvas encoding/allocation may fail during a resize on memory-limited devices.
      // Keep a valid preview while retrying smaller backing stores, never a false PDF error.
      if (rasterRetry < 3) { setRasterRetry(attempt => Math.min(3, attempt + 1)); return; }
      recordPdfFailure(error, page.background?.pageIndex);
      if (page.background) forgetPdfAsset(scope, page.background.assetId);
      if (displayedContentRef.current === contentKey) setPdfState({ key: backgroundKey, status: 'ready' });
      window.clearTimeout(recoveryTimer.current);
      recoveryTimer.current = window.setTimeout(() => setRecovery(attempt => attempt + 1), [1500, 4000, 10000, 30000][recovery] ?? 60000);
    };
    // WebKit can blend the ink over an image, but not over the visible PDF canvas.
    // Decode before swapping, and keep the last preview while a sharper raster loads.
    const displayPdf = async (source: HTMLCanvasElement) => {
      const current = ++publication;
      let url: string | null = null;
      try {
        const blob = await canvasPngOffThread(source, 'invalidPdf');
        if (stale || current !== publication) return;
        url = URL.createObjectURL(blob);
        const decoded = new Image(); decoded.src = url;
        await decoded.decode();
        if (stale || current !== publication || !pdfImage.current) return;
        pdfImage.current.src = url;
        const previous = displayedUrl.current;
        displayedUrl.current = url; url = null;
        if (previous) URL.revokeObjectURL(previous);
        displayedContentRef.current = contentKey; setDisplayedContent(contentKey);
      } catch (error) {
        if (!stale && current === publication) throw error;
      } finally { if (url) URL.revokeObjectURL(url); }
    };
    if (!page.background) {
      if (displayedUrl.current) URL.revokeObjectURL(displayedUrl.current);
      displayedUrl.current = null; pdfImage.current?.removeAttribute('src');
      target.width = renderedWidth; target.height = renderedHeight;
      const ctx = target.getContext('2d')!;
      ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0); drawPagePaper(ctx, page);
      setPdfState({ key: '', status: 'ready' });
      setDisplayedContent('');
      return () => { stale = true; };
    }
    target.width = 0; target.height = 0;
    const key = backgroundKey;
    const cached = readPdfRaster(key);
    if (cached) {
      void displayPdf(cached).then(() => { if (!stale) setPdfState({ key, status: 'ready' }); }).catch(failPdf);
      return () => { stale = true; };
    }
    setPdfState(current => current.key === key && current.status === 'loading' ? current : { key, status: 'loading' });
    const preview = readPdfPreview(contentKey);
    if (preview) {
      void displayPdf(preview).catch(() => {});
    }
    void queuePageRaster(async () => {
      const lease = await acquirePdfAsset(scope, page.background!.assetId);
      let pdfPage: Awaited<ReturnType<typeof lease.pdf.getPage>> | undefined;
      let staged: HTMLCanvasElement | undefined, retained = false;
      try {
        if (stale) return;
        pdfPage = await lease.pdf.getPage(page.background!.pageIndex + 1);
        if (stale) return;
        if (!preview && rasterRetry === 0 && renderScale > .5) {
          const quick = document.createElement('canvas'), quickScale = Math.min(.4,renderScale);
          quick.width = Math.ceil(frame.width*quickScale); quick.height = Math.ceil(frame.height*quickScale);
          const quickRender = pdfPage.render({ canvas: quick, canvasContext: quick.getContext('2d')!, viewport: pdfPage.getViewport({ scale: quickScale, rotation: (pdfPage.rotate+(page.rotation ?? 0))%360 }) });
          task = quickRender;
          quickRender.onContinue = (continuation: () => void) => { cancelContinuation?.(); cancelContinuation = noteRenderScheduler.continuation(continuation,()=>!stale,()=>3); };
          let quickRetained = false;
          try {
            await quickRender.promise;
            if (stale) return;
            await displayPdf(quick);
            if (stale) return;
            cachePdfRaster(`${contentKey}:preview`,quick); quickRetained = true;
          } finally { if (!quickRetained) { quick.width=0;quick.height=0; } }
        }
        staged = document.createElement('canvas');
        staged.width = renderedWidth; staged.height = renderedHeight;
        const stagedContext = staged.getContext('2d')!;
        const render = pdfPage.render({ canvas: staged, canvasContext: stagedContext, viewport: pdfPage.getViewport({ scale: renderScale, rotation: (pdfPage.rotate + (page.rotation ?? 0)) % 360 }) });
        task = render;
        // Finish an already-started page during navigation: pausing it would
        // hold the serial queue ahead of newly visible pages. Ink still pauses it.
        render.onContinue = (continuation: () => void) => { cancelContinuation?.(); cancelContinuation = noteRenderScheduler.continuation(continuation, () => !stale, () => 3); };
        await render.promise;
        if (stale) return;
        await displayPdf(staged);
        if (stale) return;
        cachePdfRaster(key, staged); retained = true;
        setPdfState({ key, status: 'ready' });
      } finally { cancelContinuation?.(); if (staged && !retained) { staged.width = 0; staged.height = 0; } pdfPage?.cleanup(); lease.release(); }
    }, () => renderingActiveRef.current, () => !stale).catch(failPdf);
    return () => { stale = true; cancelContinuation?.(); task?.cancel(); };
  }, [scope, contentKey, backgroundKey, page.background, page.paper, page.paperColor, page.rotation, page.width, page.height, renderScale, renderedWidth, renderedHeight, recovery]);
  useLayoutEffect(() => { const target = canvas.current; return () => {
    if (target) { target.width = 0; target.height = 0; }
    if (displayedUrl.current) URL.revokeObjectURL(displayedUrl.current);
    displayedUrl.current = null;
  }; }, []);
  const pendingPdf = Boolean(backgroundKey) && displayedContent !== contentKey && (pdfState.key !== backgroundKey || pdfState.status === 'loading');
  return <div data-havi-avoid onClickCapture={inspectAuthors && collaboration ? event => {
    const rect = event.currentTarget.getBoundingClientRect();
    const element = elementAtPoint(page.elements, {
      x: (event.clientX - rect.left) / props.scale, y: (event.clientY - rect.top) / props.scale,
    }, 5 / props.scale);
    props.onSelect(element?.createdBy ? [element.id] : []);
  } : undefined} onPointerLeave={event => { if (event.pointerType === 'pen') inkInput.current?.leave(event.nativeEvent); }} aria-busy={pendingPdf || undefined} style={{ position: 'relative', zIndex: props.rulerGuide ? 3 : undefined, width: props.page.width * props.scale, height: props.page.height * props.scale, flexShrink: 0, background: props.page.paperColor }}>
    <canvas ref={canvas} aria-hidden style={{ display: page.background ? 'none' : 'block', position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    {/* The raster is decorative; native PDF selection remains in TextSelectionLayer. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img ref={pdfImage} data-note-pdf-image alt="" aria-hidden style={{ display: page.background ? 'block' : 'none', position: 'absolute', left: frame.x * props.scale, top: frame.y * props.scale, width: frame.width * props.scale, height: frame.height * props.scale, pointerEvents: 'none' }} />
    <div style={{position: 'absolute', inset: 0, pointerEvents: textSelection ? 'none' : undefined}}><InkCanvas {...props} onFountainError={onFountainError} onRulerMeasure={props.rulerGuide ? sendRulerMeasure : undefined} inputRef={inkInput} images={images} rasterScale={rasterScale} fontRevision={fontRevision} /></div>
    <TextSelectionLayer scope={scope} page={page} scale={props.scale} enabled={textSelection} reading={textReading} touchInk={touchInk} mouseInk={mouseInk} onInkPointer={(kind,event)=>inkInput.current?.[kind](event)} onError={onError} emptyLabel={textReading ? emptyTextLabel : ''} />
    {props.rulerGuide && onRulerChange && onRulerClose && <RulerOverlay guide={props.rulerGuide} scale={props.scale} pageWidth={page.width} pageHeight={page.height} unitsPerCm={unitsPerCentimetre(!!page.background)} measurementListener={rulerMeasureListener} language={rulerLanguage} onChange={onRulerChange} onClose={onRulerClose} onInkPointer={(kind, event) => inkInput.current?.[kind](event)} />}
    {collaboration && <NoteCollaborationMarks page={page} scale={props.scale} selected={props.selectionIds} collaboration={collaboration} />}
    {pendingPdf && <div className={s.notesPageLoadOverlay} role="status" aria-live="polite"><span className={s.notesPageLoadSpinner} aria-hidden />{loadingLabel}</div>}
  </div>;
});

const thumbnailCache = new Map<string, { page: NotePage; canvas: HTMLCanvasElement }>();
let thumbnailBytes = 0;
function rememberThumbnail(key: string, page: NotePage, canvas: HTMLCanvasElement) {
  const old = thumbnailCache.get(key);
  if (old) { thumbnailBytes -= old.canvas.width * old.canvas.height * 4; old.canvas.width = old.canvas.height = 0; thumbnailCache.delete(key); }
  thumbnailCache.set(key,{page,canvas}); thumbnailBytes += canvas.width * canvas.height * 4;
  while (thumbnailBytes > 8 * 1024 * 1024 || thumbnailCache.size > 100) {
    const [id,entry] = thumbnailCache.entries().next().value!;
    thumbnailBytes -= entry.canvas.width * entry.canvas.height * 4;
    entry.canvas.width = entry.canvas.height = 0; thumbnailCache.delete(id);
  }
}

export function PageThumbnail({ scope, page, active = false, previewWidth = 110 }: { scope: string; page: NotePage; active?: boolean; previewWidth?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active); activeRef.current = active;
  const requestPaint = useRef<() => void>(() => {});
  useEffect(() => {
    const target = canvas.current!;
    let stopped = false;
    let visible = false;
    let painted = false;
    let queued = false;
    const isCurrent = () => !stopped && (activeRef.current || visible);
    const paint = () => {
      if (painted || queued || !isCurrent()) return;
      const key = JSON.stringify([scope,page.id,previewWidth]);
      const cached = thumbnailCache.get(key);
      if (cached?.page === page) {
        target.width = cached.canvas.width; target.height = cached.canvas.height;
        target.getContext('2d')!.drawImage(cached.canvas,0,0); painted = true;
        thumbnailCache.delete(key); thumbnailCache.set(key,cached); return;
      }
      queued = true;
      void noteRenderScheduler.schedule(async () => {
          if (painted || !isCurrent()) return;
          const source = await renderPage(scope, page, previewWidth / page.width, { cooperative: true, current: isCurrent });
          let retained = false;
          try {
            if (!isCurrent()) return;
            target.width = source.width; target.height = source.height;
            target.getContext('2d')!.drawImage(source, 0, 0);
            painted = true; rememberThumbnail(key,page,source); retained = true;
          } finally { if (!retained) { source.width = 0; source.height = 0; } }
      }, () => activeRef.current ? 1 : 0, isCurrent).catch(() => {}).finally(() => { queued = false; });
    };
    requestPaint.current = paint;
    const observer = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      paint();
    });
    observer.observe(target);
    paint();
    return () => { stopped = true; if (requestPaint.current === paint) requestPaint.current = () => {}; observer.disconnect(); };
  }, [scope, page, previewWidth]);
  useEffect(() => { if (active) requestPaint.current(); }, [active]);
  return <canvas ref={canvas} aria-hidden style={{ width: '100%', aspectRatio: `${page.width}/${page.height}`, background: page.paperColor }} />;
}
