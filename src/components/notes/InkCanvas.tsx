"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { InkVectorLayer, type InkErasePreview, type InkVectorHandle } from "./InkVectorLayer";
import { InkHover, type InkHoverHandle } from './InkHover';
import { DEFAULT_SELECTION, movableObjectAtPoint, selectElements, selectElementAtPoint, selectionPolygon, type SelectionSettings } from "@/lib/notes/selection";
import type { DrawingTool, EraserSettings, HighlighterTuning, InkPoint, InkStroke, InkTuning, NoteElement, NotePage, NoteTool, ShapeHoldSetting } from "@/lib/notes/types";
import { rulerConstraint, rulerPoint, rulerPoints, isArcConstraint, type RulerGuide, type RulerConstraint } from '@/lib/notes/ruler';
import { newId, NOTE_SHAPES } from "@/lib/notes/types";
import { constrainShapeEnd, isShapeTool, recognizeHeldShape } from "@/lib/notes/shapes";
import { CURRENT_INPUT_REVISION, predictedInkPoints, strokeInputPoints } from "@/lib/notes/strokeInput";
import type { PointerSample } from "@/lib/notes/strokeInput";
import { beginNativeStroke, installNativePencil, pencilEventSamples } from "@/lib/notes/nativePencil";
import { beginNativeFountain, usesNativeSwiftInk, watchNativeFountainSurface, type NativeFountainSession } from '@/lib/notes/nativeFountain';
import { nativeErasePreviewPath, nativeFountainInk, nativeInkField, strokeNativeInk } from '@/lib/notes/fountainInk';
import { eraseByGesture } from '@/lib/notes/inkGestures';
import type { RegisterTouchCancellation } from './useNotebookNavigation';
import {
  drawStroke,
  isHighlighterStroke,
  eraseStrokeSegments,
  eraseNativeStrokeSweep,
  eraseConvertedText,
  elementAtPoint,
  elementBounds,
  selectionBounds,
  resizeCornerAtPoint,
  resizeCornerPoint,
  resizeElementsFromCorner,
  rotateElements,
  strokeHitTest,
  translateElements,
  type ResizeCorner,
  type Point,
} from "@/lib/notes/ink";

const MAX_LIVE_PIXELS = 4 * 1024 * 1024;
// Short letters stay vector: allocating/releasing a viewport bitmap on every
// quick pen contact stalls WebKit. Only long paths need the bounded raster.
const RASTER_PREVIEW_POINTS = 192;
/** A transient viewport-sized surface, not one bitmap per document page. The
 * shared renderer remains authoritative for both this preview and saved SVG. */
function paintLiveInk(canvas: HTMLCanvasElement, stroke: InkStroke, page: NotePage, rect: DOMRect): boolean {
  if (!rect.width || !rect.height) return false;
  const view = window.visualViewport, vx = view?.offsetLeft ?? 0, vy = view?.offsetTop ?? 0;
  const vw = view?.width || window.innerWidth || rect.width, vh = view?.height || window.innerHeight || rect.height;
  const x = Math.max(0, (vx - rect.left) * page.width / rect.width), y = Math.max(0, (vy - rect.top) * page.height / rect.height);
  const right = Math.min(page.width, (vx + vw - rect.left) * page.width / rect.width);
  const bottom = Math.min(page.height, (vy + vh - rect.top) * page.height / rect.height);
  const w = right - x, h = bottom - y;
  if (!(w > 0 && h > 0)) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const wantedW = w * rect.width / page.width * dpr, wantedH = h * rect.height / page.height * dpr;
  const density = Math.min(1, Math.sqrt(MAX_LIVE_PIXELS / (wantedW * wantedH)), 4096 / Math.max(wantedW, wantedH));
  const pixelW = Math.max(1, Math.floor(wantedW * density)), pixelH = Math.max(1, Math.floor(wantedH * density));
  try {
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;
    const ctx = canvas.getContext('2d');
    if (!ctx || ctx.isContextLost?.()) return false;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, pixelW, pixelH);
    ctx.setTransform(pixelW / w, 0, 0, pixelH / h, -x * pixelW / w, -y * pixelH / h);
    drawStroke(ctx, stroke, false);
    const styles = { left: `${x / page.width * 100}%`, top: `${y / page.height * 100}%`, width: `${w / page.width * 100}%`, height: `${h / page.height * 100}%`, opacity: '1', mixBlendMode: isHighlighterStroke(stroke) ? 'multiply' : 'normal' };
    for (const [key, value] of Object.entries(styles)) if (canvas.style[key as keyof typeof styles] !== value) canvas.style[key as keyof typeof styles] = value;
    return true;
  } catch { return false; } // Retain the vector fallback if a context is unavailable.
}

export interface InkPointerInput {
  down: (event: PointerEvent) => void;
  move: (event: PointerEvent) => void;
  up: (event: PointerEvent) => void;
  cancel: (event: PointerEvent) => void;
  leave: (event: PointerEvent) => void;
  /** Whether a finger or mouse press here picks up an object instead of reaching the page beneath. */
  claims: (event: PointerEvent) => boolean;
}
interface InkCanvasProps {
  inputRef?: Ref<InkPointerInput>;
  rulerGuide?: RulerGuide | null;
  /** Live length/angle feedback while a stroke follows a ruler edge; null when it ends. */
  onRulerMeasure?: (measure: { constraint: RulerConstraint; from: Point; to: Point } | null) => void;
  selectionSettings?: SelectionSettings;
  selectionRegion?: Point[] | null;
  onSelectionRegion?: (points: Point[] | null) => void;
  fontRevision?: number;
  onInkStart?: () => void;
  onInkEnd?: () => void;
  onFountainError?: (fountain: boolean) => void;
  onNativeStroke?: (stroke: InkStroke) => void;
  onPasteRequest?: (point: Point) => void;
  page: NotePage;
  tool: NoteTool;
  color: string;
  width: number;
  pressure: boolean;
  tuning: InkTuning;
  highlighterTuning: HighlighterTuning;
  shapeHold: ShapeHoldSetting;
  eraserSettings: EraserSettings;
  fillColor: string;
  fillOpacity: number;
  cornerRadius: number;
  allowTouch: boolean;
  nativeScroll?: boolean;
  palmRejection: boolean;
  scale: number;
  rasterScale: number;
  images: Record<string, HTMLImageElement>;
  selectionIds: string[];
  hiddenElementId?: string;
  aspectLocked: boolean;
  onChange: (elements: NoteElement[]) => void;
  onSelect: (ids: string[]) => void;
  onTextRequest: (point: { x: number; y: number }, existingId?: string) => void;
  onPan: (dx: number, dy: number) => void;
  onEraserUsed: () => void;
  registerTouchCancellation: RegisterTouchCancellation;
}

/** `live` is the drawn copy of `stroke`: the same samples plus a short predicted
 * tail that is replaced every event and never saved. */
type DrawGesture = { kind: "draw"; pointerId: number; pointerType: string; stroke: InkStroke; live?: InkStroke; predicted?: InkPoint[]; ruler?: RulerConstraint; recognition?: InkStroke; holdTimer?: ReturnType<typeof setTimeout>; holdAnchor?: Point; previewIndex?: number; fountain?: NativeFountainSession; swiftOnly?: boolean };
type EraseGesture = { kind: "erase"; pointerId: number; draft: NoteElement[]; changed: boolean; pending: Point[];
  previews: Map<string, { source: InkStroke; cuts: string[] }>; strokeBounds: WeakMap<InkStroke, ReturnType<typeof elementBounds>>;
  last?: Point; hover?: PointerEvent };
type LassoGesture = { kind: "lasso"; pointerId: number; points: Point[] };
type DragGesture = { kind: "drag"; pointerId: number; start: Point; last: Point; base: NoteElement[]; fromTextTool?: boolean; editOnTap?: boolean; moved?: boolean };
type ResizeGesture = { kind: "resize"; pointerId: number; start: Point; last: Point; base: NoteElement[]; corner: ResizeCorner; aspectLocked: boolean };
type RotateGesture = { kind: "rotate"; pointerId: number; last: Point; base: NoteElement[]; center: Point; startAngle: number };
type PanGesture = { kind: "pan"; pointerId: number; clientX: number; clientY: number };
type TextGesture = { kind: "text"; pointerId: number; start: Point; clientX: number; clientY: number; moved: boolean; pointerType: string };
type Gesture = DrawGesture | EraseGesture | LassoGesture | DragGesture | ResizeGesture | RotateGesture | PanGesture | TextGesture;

function clearDrawHold(gesture: Gesture | null): void {
  if (gesture?.kind === 'draw' && gesture.holdTimer) clearTimeout(gesture.holdTimer);
}

const usesStraightPoints = (stroke: InkStroke) => isShapeTool(stroke.tool) || (stroke.tool === 'highlighter' && stroke.highlight?.straight);

const DRAWING_TOOLS = new Set<NoteTool>(["pen", "pencil", "highlighter", ...NOTE_SHAPES]);
const MAX_BACKING_PIXELS = 12_000_000;
const PALM_SIZE = 30;
const GHOST_TOUCH_MS = 650;

function canvasContext(canvas: HTMLCanvasElement | null, page: NotePage) {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0);
  return ctx;
}

function clearCanvas(canvas: HTMLCanvasElement | null, page: NotePage) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0);
}

function resizeBacking(canvas: HTMLCanvasElement, page: NotePage, scale: number) {
  const cssWidth = Math.max(1, page.width * scale);
  const cssHeight = Math.max(1, page.height * scale);
  const nativeDpr = Math.max(1, window.devicePixelRatio || 1);
  const budgetDpr = Math.sqrt(MAX_BACKING_PIXELS / (cssWidth * cssHeight));
  const dpr = Math.min(nativeDpr, budgetDpr, 8192 / cssWidth, 8192 / cssHeight);
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

function boundsContain(bounds: { x: number; y: number; w: number; h: number }, point: Point, padding = 0) {
  return point.x >= bounds.x - padding && point.x <= bounds.x + bounds.w + padding
    && point.y >= bounds.y - padding && point.y <= bounds.y + bounds.h + padding;
}

/** Whether a press lands on the current selection or one of its handles, so the selection stays. */
export function pressKeepsSelection(elements: NoteElement[], ids: readonly string[], point: Point, scale: number) {
  const bounds = selectionBounds(elements, ids);
  if (!bounds) return false;
  const rotateHandle = rotationHandlePoint(bounds, scale);
  return Math.hypot(point.x - rotateHandle.x, point.y - rotateHandle.y) <= 13 / scale
    || !!resizeCornerAtPoint(bounds, point, 12 / scale)
    || boundsContain(bounds, point, 8 / scale);
}

function rotationHandlePoint(bounds: { x: number; y: number; w: number; h: number }, scale: number): Point {
  return { x: bounds.x + bounds.w / 2, y: bounds.y >= 42 / scale ? bounds.y - 30 / scale : bounds.y + bounds.h + 30 / scale };
}

function rotationDegrees(gesture: RotateGesture): number {
  const angle = Math.atan2(gesture.last.y - gesture.center.y, gesture.last.x - gesture.center.x);
  return (angle - gesture.startAngle) * 180 / Math.PI;
}

function drawSelection(ctx: CanvasRenderingContext2D, elements: NoteElement[], ids: string[], scale: number, contour?: Point[] | null) {
  const bounds = selectionBounds(elements, ids);
  if (!bounds && !contour?.length) return;
  const lineWidth = 1.5 / scale, handleRadius = 7 / scale;
  ctx.save();
  ctx.strokeStyle = "#3478c7";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([6 / scale, 4 / scale]);
  if (contour?.length) {
    ctx.beginPath();ctx.moveTo(contour[0].x,contour[0].y);
    for (const point of contour.slice(1)) ctx.lineTo(point.x,point.y);
    ctx.closePath();ctx.stroke();
  } else if (bounds) ctx.strokeRect(bounds.x, bounds.y, bounds.w, bounds.h);
  ctx.setLineDash([]);
  if (!bounds) { ctx.restore(); return; }
  for (const corner of ['nw', 'ne', 'se', 'sw'] as ResizeCorner[]) {
    const point = resizeCornerPoint(bounds, corner);
    ctx.beginPath(); ctx.arc(point.x, point.y, handleRadius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  const handle = rotationHandlePoint(bounds, scale);
  const attachmentY = handle.y < bounds.y ? bounds.y : bounds.y + bounds.h;
  ctx.beginPath(); ctx.moveTo(handle.x, attachmentY); ctx.lineTo(handle.x, handle.y); ctx.stroke();
  ctx.beginPath(); ctx.arc(handle.x, handle.y, 8 / scale, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(handle.x, handle.y, 3 / scale, -.8 * Math.PI, .5 * Math.PI); ctx.stroke();
  ctx.restore();
}

export function InkCanvas({
  inputRef, rulerGuide, onRulerMeasure,
  selectionSettings = DEFAULT_SELECTION, selectionRegion = null, onSelectionRegion, page, tool, color, width, pressure, tuning, highlighterTuning, shapeHold, eraserSettings, fillColor, fillOpacity, cornerRadius, allowTouch, nativeScroll = false, palmRejection, scale, rasterScale, images, selectionIds, hiddenElementId, aspectLocked,
  onChange, onSelect, onTextRequest, onPan, onEraserUsed, registerTouchCancellation, fontRevision, onInkStart, onInkEnd, onPasteRequest, onFountainError, onNativeStroke,
}: InkCanvasProps) {
  const committedRef = useRef<HTMLCanvasElement>(null);
  const rulerMeasureRef = useRef(onRulerMeasure); rulerMeasureRef.current = onRulerMeasure;
  const vectorRef = useRef<InkVectorHandle>(null);
  const liveVectorRef = useRef<InkVectorHandle>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const pageRef = useRef(page);
  const imagesRef = useRef(images);
  const selectionRef = useRef(selectionIds);
  const gestureRef = useRef<Gesture | null>(null);
  const frameRef = useRef<number | null>(null);
  const lassoPaintedIndexRef = useRef(0);
  const touchPointerRef = useRef<number | null>(null);
  const activePenRef = useRef<number | null>(null);
  // A finger carrying an object must not scroll the page under it.
  const objectTouchRef = useRef<number | null>(null);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const hold = (event: TouchEvent) => { if (objectTouchRef.current !== null && event.cancelable) event.preventDefault(); };
    document.addEventListener('touchmove', hold, { passive: false });
    return () => document.removeEventListener('touchmove', hold);
  }, []);
  const lastPenAtRef = useRef(-Infinity);
  const pasteHold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const cancelPasteHold = useCallback(() => {
    if (pasteHold.current) clearTimeout(pasteHold.current.timer);
    pasteHold.current = null;
  }, []);
  const pasteEnabled = Boolean(onPasteRequest);
  useEffect(() => cancelPasteHold, [cancelPasteHold, page.id, tool, pasteEnabled]);

  pageRef.current = page;
  imagesRef.current = images;
  selectionRef.current = selectionIds;
  const contourRef = useRef(selectionRegion); contourRef.current = selectionRegion;
  const lassoDistanceRef = useRef(0);

  const releasePreview = useCallback(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    if (canvas.style.opacity !== '0') canvas.style.opacity = '0';
    if (canvas.width !== 1) canvas.width = 1;
    if (canvas.height !== 1) canvas.height = 1;
  }, []);

  const pendingMarkers = useRef(new Map<string, { pageId: string; stroke: InkStroke }>());
  const renderCommitted = useCallback((elements = pageRef.current.elements, preview?: InkErasePreview) => {
    const canvas = committedRef.current;
    if (!canvas) return;
    let visible = hiddenElementId ? elements.filter(element => element.id !== hiddenElementId) : elements;
    if (pendingMarkers.current.size) {
      const markers = [...pendingMarkers.current.values()].filter(item => item.pageId === pageRef.current.id);
      visible = visible.concat(markers.map(item => item.stroke));
    }
    if (canvas.width !== 1) canvas.width = 1;
    if (canvas.height !== 1) canvas.height = 1;
    vectorRef.current?.paint(visible, imagesRef.current, true, preview);
  }, [hiddenElementId]);

  const renderDecorations = useCallback((elements = pageRef.current.elements, ids = selectionRef.current) => {
    liveVectorRef.current?.clear();
    releasePreview();
    const canvas = liveRef.current, current = pageRef.current;
    if (canvas) canvas.style.opacity = '1';
    clearCanvas(canvas, current);
    if (ids.length || contourRef.current?.length) {
      if (canvas) resizeBacking(canvas, current, rasterScale);
      const selectionContext = canvasContext(canvas, current);
      if (selectionContext) drawSelection(selectionContext, elements, ids, scale, contourRef.current);
    } else if (canvas && !gestureRef.current) {
      // Idle pages need no full-page transparent interaction bitmap.
      canvas.width = 1; canvas.height = 1;
    }
  }, [scale, rasterScale, releasePreview]);

  const clearPreview = useCallback(() => { liveVectorRef.current?.clear(); releasePreview(); }, [releasePreview]);

  const schedule = useCallback((work: () => void) => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => { frameRef.current = null; work(); });
  }, []);

  const pointFromClient = useCallback((clientX: number, clientY: number, rect = liveRef.current?.getBoundingClientRect()): Point => {
    const current = pageRef.current;
    if (!rect || !rect.width || !rect.height) return { x: 0, y: 0 };
    return { x: (clientX - rect.left) * current.width / rect.width, y: (clientY - rect.top) * current.height / rect.height };
  }, []);

  // A hovering Pencil shows where the tip will land, in the tool's colour and size.
  const hoverRef = useRef<InkHoverHandle>(null);
  const hideHover = useCallback(() => {
    const gesture = gestureRef.current;
    if (gesture?.kind === 'erase') gesture.hover = undefined;
    hoverRef.current?.hide();
  }, []);
  const showHover = useCallback((event: PointerEvent, erasing = false) => {
    const canvas = liveRef.current;
    const delay = erasing ? 0 : Math.max(0, 240 - (performance.now() - lastPenAtRef.current));
    if (canvas) hoverRef.current?.show(event, canvas, pageRef.current.width, delay);
  }, []);
  useEffect(() => hideHover, [hideHover, tool, page.id]);

  // Inside the native iPad frame, Pencil strokes use the frame's own samples:
  // sub-pixel positions instead of the browser's whole-pixel ones.
  const fountainSessions = useRef(new Set<NativeFountainSession>());
  useEffect(() => {
    return watchNativeFountainSurface(liveRef.current, page.width, page.height, { tool, color, width, pressure, tuning, highlight: highlighterTuning });
  }, [tool, page.width, page.height, color, width, pressure, tuning, highlighterTuning]);
  useEffect(() => {
    const sessions = fountainSessions.current;
    return () => {
      for (const session of sessions) session.release();
      sessions.clear();
    };
  }, [page.id]);
  useEffect(() => { installNativePencil(); }, []);
  const eventPoints = useCallback((event: PointerEvent, previous?: InkPoint, rect = liveRef.current?.getBoundingClientRect(),
    input = pencilEventSamples(event, previous?.t)): InkPoint[] => {
    const current = pageRef.current;
    if (!rect?.width || !rect.height) return [];
    return strokeInputPoints(input, previous, (x, y) => ({ x: (x - rect.left) * current.width / rect.width, y: (y - rect.top) * current.height / rect.height }), tool === 'highlighter' ? highlighterTuning.response : tuning.response);
  }, [tool, highlighterTuning.response, tuning.response]);

  const renderDrawingPreview = useCallback(() => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.kind !== 'draw') return;
    if ((gesture.swiftOnly || gesture.fountain?.preview) && !gesture.fountain?.preserveInput && !gesture.recognition) {
      releasePreview();
      const outline = gesture.fountain?.liveRings && nativeFountainInk(gesture.fountain.liveRings, gesture.stroke.points[0]);
      if (outline) {
        const live = gesture.live ??= { ...gesture.stroke };
        live.nativeInk = outline;
        liveVectorRef.current?.paint([live], imagesRef.current, false);
      } else liveVectorRef.current?.clear();
      return;
    }
    let stroke = gesture.recognition ?? gesture.stroke;
    if (!gesture.recognition) {
      // One stable object keeps the live vector node reusable from frame to frame.
      const live = gesture.live ??= { ...gesture.stroke };
      if (gesture.fountain?.preserveInput) delete live.nativeInk;
      live.points = gesture.predicted?.length ? gesture.stroke.points.concat(gesture.predicted) : gesture.stroke.points;
      stroke = live;
    }
    if (!gesture.recognition && stroke.inputModel === 'precise' && stroke.points.length >= RASTER_PREVIEW_POINTS && !isShapeTool(stroke.tool) && previewRef.current) {
      const rect = liveRef.current?.getBoundingClientRect();
      if (rect && paintLiveInk(previewRef.current, stroke, pageRef.current, rect)) {
        liveVectorRef.current?.clear();
        return;
      }
    }
    releasePreview();
    liveVectorRef.current?.paint([stroke], imagesRef.current, Boolean(gesture.recognition));
    if (liveRef.current) { liveRef.current.style.opacity = '1'; clearCanvas(liveRef.current, pageRef.current); }
  }, [releasePreview]);

  const renderLassoPreview = useCallback(() => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.kind !== "lasso") return;
    const canvas = liveRef.current, current = pageRef.current;
    const ctx = canvasContext(canvas, current);
    if (!ctx || !gesture.points.length) return;
    const polygon = selectionPolygon(gesture.points, selectionSettings.mode);
    if (selectionSettings.mode === 'rectangle') clearCanvas(canvas, current);
    const from = selectionSettings.mode === 'rectangle' ? 0 : Math.max(0, lassoPaintedIndexRef.current - 1);
    if (from >= polygon.length - 1) return;
    ctx.save(); ctx.strokeStyle = "#3478c7"; ctx.lineWidth = 1.5 / scale; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.setLineDash([6 / scale,4 / scale]);
    ctx.lineDashOffset = selectionSettings.mode === 'rectangle' ? 0 : -lassoDistanceRef.current;
    ctx.beginPath(); ctx.moveTo(polygon[from].x, polygon[from].y);
    for (let i = from + 1; i < polygon.length; i++) ctx.lineTo(polygon[i].x, polygon[i].y);
    if (selectionSettings.mode !== 'rectangle') for (let i=from+1;i<polygon.length;i++) lassoDistanceRef.current += distanceBetween(polygon[i-1],polygon[i]);
    if (selectionSettings.mode === 'rectangle') ctx.closePath();
    ctx.stroke(); ctx.restore();
    lassoPaintedIndexRef.current = gesture.points.length;
  }, [scale, selectionSettings.mode]);

  const renderDragPreview = useCallback(() => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.kind !== "drag") return;
    const dx = gesture.last.x - gesture.start.x, dy = gesture.last.y - gesture.start.y;
    const selected = new Set(selectionRef.current);
    const moved = translateElements(gesture.base.filter(element => selected.has(element.id)), selectionRef.current, dx, dy);
    const canvas = liveRef.current, current = pageRef.current;
    clearCanvas(canvas, current);
    const ctx = canvasContext(canvas, current);
    if (!ctx) return;
    liveVectorRef.current?.paint(moved.filter((element) => selected.has(element.id)), imagesRef.current);
    drawSelection(ctx, moved, selectionRef.current, scale);
  }, [scale]);

  const renderResizePreview = useCallback(() => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.kind !== "resize") return;
    const baseBounds = selectionBounds(gesture.base, selectionRef.current);
    if (!baseBounds) return;
    const corner = resizeCornerPoint(baseBounds, gesture.corner);
    const dragged = { x: corner.x + gesture.last.x - gesture.start.x, y: corner.y + gesture.last.y - gesture.start.y };
    const selected = new Set(selectionRef.current);
    const resized = resizeElementsFromCorner(gesture.base.filter(element => selected.has(element.id)), selectionRef.current, gesture.corner, dragged, gesture.aspectLocked);
    const canvas = liveRef.current, current = pageRef.current;
    clearCanvas(canvas, current);
    const ctx = canvasContext(canvas, current);
    if (!ctx) return;
    liveVectorRef.current?.paint(resized.filter(element => selected.has(element.id)), imagesRef.current);
    drawSelection(ctx, resized, selectionRef.current, scale);
  }, [scale]);

  const renderRotatePreview = useCallback(() => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.kind !== "rotate") return;
    const selected = new Set(selectionRef.current);
    const rotated = rotateElements(gesture.base.filter(element => selected.has(element.id)), selectionRef.current, rotationDegrees(gesture));
    const canvas = liveRef.current, current = pageRef.current;
    clearCanvas(canvas, current);
    const ctx = canvasContext(canvas, current);
    if (!ctx) return;
    liveVectorRef.current?.paint(rotated.filter(element => selected.has(element.id)), imagesRef.current);
    drawSelection(ctx, rotated, selectionRef.current, scale);
  }, [scale]);

  // A deferred resolution upgrade can arrive after the next pen stroke starts.
  // Restore its preview immediately; resizing a canvas clears all its pixels.
  const restorePreviewRef = useRef<() => void>(() => {});
  restorePreviewRef.current = () => {
    const gesture = gestureRef.current;
    if (!gesture) { renderDecorations(); return; }
    if (gesture.kind === "draw") { gesture.previewIndex = 0; renderDrawingPreview(); }
    else if (gesture.kind === "lasso") { lassoPaintedIndexRef.current = 0; renderLassoPreview(); }
    else if (gesture.kind === "drag" || gesture.kind === "resize" || gesture.kind === "rotate") {
      const chosen = new Set(selectionRef.current);
      renderCommitted(gesture.base.filter(element => !chosen.has(element.id)));
      if (gesture.kind === "drag") renderDragPreview();
      else if (gesture.kind === "resize") renderResizePreview();
      else renderRotatePreview();
    }
    else if (gesture.kind === "erase") renderCommitted(gesture.draft, gesture.previews);
  };

  useEffect(() => {
    const committed = committedRef.current, live = liveRef.current;
    if (!committed || !live) return;
    committed.width = 1; committed.height = 1;
    if (gestureRef.current && gestureRef.current.kind !== 'draw' || selectionRef.current.length) resizeBacking(live, pageRef.current, rasterScale);
    else { live.width = 1; live.height = 1; }
    clearPreview(); renderCommitted(); restorePreviewRef.current();
  }, [page.id, page.width, page.height, rasterScale, clearPreview, renderCommitted]);

  useEffect(() => { if (!gestureRef.current) renderCommitted(page.elements); }, [page.elements, images, renderCommitted]);
  useEffect(() => { if (!gestureRef.current) renderCommitted(); }, [fontRevision, renderCommitted]);
  // Page navigation can create a new empty selection array without changing
  // anything on this surface. Do not clear a full-resolution canvas for that.
  const selectionKey = JSON.stringify(selectionIds);
  const regionKey = JSON.stringify(selectionRegion);
  useEffect(() => { if (!gestureRef.current) renderDecorations(page.elements, selectionRef.current); }, [page.elements, selectionKey, regionKey, rasterScale, renderDecorations]);
  useEffect(() => registerTouchCancellation(() => {
    cancelPasteHold();
    if (touchPointerRef.current === null) return;
    if (gestureRef.current?.pointerId === touchPointerRef.current) {
      clearDrawHold(gestureRef.current);
      gestureRef.current = null;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      clearPreview(); renderCommitted(); renderDecorations();
      onInkEnd?.();
    }
    touchPointerRef.current = null;
  }), [registerTouchCancellation, clearPreview, renderCommitted, renderDecorations, onInkEnd, cancelPasteHold]);
  useEffect(() => {
    const committed = committedRef.current, live = liveRef.current;
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      clearDrawHold(gestureRef.current);
      for (const canvas of [committed, live, previewRef.current]) if (canvas) { canvas.width = 0; canvas.height = 0; }
    };
  }, []);
  useEffect(() => {
    const canvas = liveRef.current;
    if (!canvas) return;
    const suppressSelection = (event: Event) => event.preventDefault();
    canvas.addEventListener("selectstart", suppressSelection);
    return () => canvas.removeEventListener("selectstart", suppressSelection);
  }, []);

  const commitElements = useCallback((elements: NoteElement[]) => {
    pageRef.current = { ...pageRef.current, elements };
    onChange(elements);
    renderCommitted(elements);
    renderDecorations(elements, selectionRef.current);
  }, [onChange, renderCommitted, renderDecorations]);

  const sweepErase = useCallback((gesture: EraseGesture, points: Point[], finishing = false) => {
    const { mode, size, targets, convertedText } = eraserSettings;
    const radius = mode === 'precision' ? size / 4 : size / 2;
    let changed = false;
    for (const [index, end] of points.entries()) {
      const start = gesture.last ?? end;
      const distance = distanceBetween(start, end);
      if (gesture.last && (distance === 0 || distance < radius / 4 && !(finishing && index === points.length - 1))) continue;
      const left = Math.min(start.x, end.x) - radius, right = Math.max(start.x, end.x) + radius;
      const top = Math.min(start.y, end.y) - radius, bottom = Math.max(start.y, end.y) + radius;
      const steps = Math.min(256, Math.max(1, Math.ceil(distance / Math.max(.5, radius / 2))));
      const disks = Array.from({ length: steps }, (_, step) => ({
        x: start.x + (end.x - start.x) * (step + 1) / steps,
        y: start.y + (end.y - start.y) * (step + 1) / steps,
      }));
      let draft: NoteElement[] | undefined;
      let previewCut: string | undefined;
      for (const [elementIndex, element] of gesture.draft.entries()) {
        let fragments: NoteElement[] | undefined;
        if (element.kind === 'stroke' && targets[isShapeTool(element.tool) ? 'shapes' : element.tool]) {
          // An untouched stroke keeps its bounds for this gesture. A cut creates a new stroke object.
          let bounds = gesture.strokeBounds.get(element);
          if (!bounds) {
            bounds = elementBounds(element);
            gesture.strokeBounds.set(element, bounds);
          }
          if (right < bounds.x || left > bounds.x + bounds.w || bottom < bounds.y || top > bounds.y + bounds.h) {
            draft?.push(element);
            continue;
          }
          const native = strokeNativeInk(element);
          if (native) {
            fragments = eraseNativeStrokeSweep(element, start, end, radius, mode === 'stroke');
            if (mode === 'precision' && fragments.length && fragments[0] !== element) {
              let preview = gesture.previews.get(element.id);
              // Keep dense paths in place while their precise cuts are being collected.
              const rings = native.rings.length + (native.continuation?.reduce((count, chunk) => count + chunk.length, 0) ?? 0);
              if (!preview && rings >= 1024) {
                preview = { source: element, cuts: [] };
                gesture.previews.set(element.id, preview);
              }
              if (preview) {
                previewCut ??= nativeErasePreviewPath(start, end, radius);
                preview.cuts.push(previewCut);
              }
            }
          } else if (mode === 'stroke' || isShapeTool(element.tool)) {
            if (disks.some(point => strokeHitTest(element, point, radius))) fragments = [];
          } else {
            let strokes = [element];
            for (const point of disks) strokes = strokes.flatMap(stroke => eraseStrokeSegments(stroke, point, radius, newId));
            fragments = strokes;
          }
        } else if (element.kind === 'text' && (element.sourceInk || element.handwritingTool)) {
          const sources = element.sourceInk?.map(stroke => stroke.tool) ?? [element.handwritingTool!];
          if (sources.some(tool => (tool === 'pen' || tool === 'pencil') && targets[tool])) {
            let texts = [element];
            for (const point of disks) texts = texts.flatMap(text => eraseConvertedText(text, point, radius, convertedText ?? 'word', newId));
            fragments = texts;
          }
        }
        if (fragments && (fragments.length !== 1 || fragments[0] !== element)) {
          draft ??= gesture.draft.slice(0, elementIndex);
          draft.push(...fragments);
        } else draft?.push(element);
      }
      if (draft) {
        gesture.draft = draft;
        changed = true;
      }
      gesture.last = end;
    }
    if (changed) gesture.changed = true;
    return changed;
  }, [eraserSettings]);

  const paintErasePreview = useCallback(() => {
    const gesture = gestureRef.current;
    if (gesture?.kind !== 'erase') return;
    if (gesture.hover) {
      showHover(gesture.hover, true);
      gesture.hover = undefined;
    }
    if (gesture.pending.length && sweepErase(gesture, gesture.pending.splice(0))) renderCommitted(gesture.draft, gesture.previews);
  }, [renderCommitted, showHover, sweepErase]);

  const finishGesture = useCallback((event: PointerEvent, cancelled: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      if (activePenRef.current === event.pointerId) {
        activePenRef.current = null;
        lastPenAtRef.current = performance.now();
        hoverRef.current?.hide();
      }
      return;
    }
    clearDrawHold(gesture);
    gestureRef.current = null;
    // Keep the sampled ink visible until its saved vector is painted. Saving a
    // large page must never create a blank frame between the two layers.
    if (gesture.kind !== 'draw' || cancelled && gesture.pointerType !== 'pen') clearPreview();
    if (gesture.kind === "draw") {
      if (gesture.ruler) rulerMeasureRef.current?.(null);
      // Preserve sampled Pencil ink when Safari cancels or loses capture.
      // A cancelled finger gesture still belongs to page navigation.
      if (!cancelled || gesture.pointerType === "pen") {
        const stroke = gesture.recognition ?? gesture.stroke;
        if (!gesture.recognition && !cancelled) {
          const last = stroke.points[stroke.points.length - 1];
          const rect = liveRef.current?.getBoundingClientRect();
          const input = pencilEventSamples(event, last?.t);
          if (rect) gesture.fountain?.capture(input, rect);
          const ending = rulerPoints(eventPoints(event, last, rect, input), gesture.ruler);
          if (usesStraightPoints(stroke) && !isArcConstraint(gesture.ruler)) {
            const final = ending[ending.length - 1] ?? last;
            const first = stroke.points[0];
            stroke.points = [first, { ...final, ...constrainShapeEnd(stroke.tool, first, final, event.shiftKey) }];
          } else stroke.points.push(...ending);
        }
        const erased = !gesture.ruler && !gesture.recognition ? eraseByGesture(pageRef.current.elements, stroke, eraserSettings) : null;
        onSelect([]); selectionRef.current = [];
        const fountain = gesture.fountain;
        if (fountain && !gesture.recognition && !erased) {
          const pageId = pageRef.current.id;
          const marker = fountain.liveRings && nativeFountainInk(fountain.liveRings, stroke.points[0]);
          if (marker) {
            pendingMarkers.current.set(stroke.id, { pageId, stroke: { ...stroke, nativeInk: marker } });
            renderCommitted();
            clearPreview();
          }
          // A lifted stroke can finish while its page is being virtualized.
          // Bind persistence to the original page, independently of its view.
          fountainSessions.current.delete(fountain);
          fountain.finish(rings => {
            const outline = rings && nativeFountainInk(rings, stroke.points[0]);
            const sameView = pageRef.current.id === pageId && liveRef.current;
            const removeMarker = pendingMarkers.current.delete(stroke.id);
            if (outline || stroke.tool === 'pencil' || fountain.preserveInput) {
              const mark = outline ? { ...stroke, ...nativeInkField(stroke, outline) } : stroke;
              onNativeStroke?.(mark);
              if (sameView) {
                const current = pageRef.current;
                const elements = current.elements.some(item => item.id === mark.id) ? current.elements : [...current.elements, mark];
                if (onNativeStroke) {
                  pageRef.current = { ...current, elements };
                  renderCommitted(elements);
                } else commitElements(elements);
              }
            } else if (gesture.swiftOnly) {
              if (sameView && removeMarker) renderCommitted();
              onFountainError?.(stroke.tuning?.style === 'fountain');
            } else if (sameView) {
              commitElements([...pageRef.current.elements, stroke]);
            }
            if (sameView && !gestureRef.current) clearPreview();
            if (sameView && (outline || stroke.tool === 'pencil' || fountain.preserveInput)) fountain.releaseAfterPaint();
            else fountain.release();
          });
        } else if (!gesture.swiftOnly || gesture.recognition || erased) {
          if (fountain) { fountainSessions.current.delete(fountain); fountain.release(); }
          commitElements(erased ?? [...pageRef.current.elements, stroke]);
        } else {
          onFountainError?.(stroke.tuning?.style === 'fountain');
          clearPreview();
        }
      } else { renderCommitted(); renderDecorations(); }
    } else if (gesture.kind === "erase") {
      if (!cancelled) sweepErase(gesture, [...gesture.pending, ...eventPoints(event)], true);
      if (!cancelled && gesture.changed) {
        const kept = new Set(gesture.draft.map(element => element.id));
        const selected = selectionRef.current.filter(id => kept.has(id));
        selectionRef.current = selected; onSelect(selected); commitElements(gesture.draft);
        onEraserUsed();
      } else { renderCommitted(); renderDecorations(); }
    } else if (gesture.kind === "lasso") {
      if (!cancelled) {
        const end = pointFromClient(event.clientX, event.clientY), first = gesture.points[0];
        gesture.points.push(end);
        const tap = gesture.points.every(point => Math.hypot(point.x-first.x,point.y-first.y) <= 4 / scale);
        const ids = tap ? selectElementAtPoint(pageRef.current.elements,end,selectionSettings,3/scale) : selectElements(pageRef.current.elements, gesture.points, selectionSettings);
        const contour = tap ? null : selectionPolygon(gesture.points,selectionSettings.mode);
        contourRef.current=contour;onSelectionRegion?.(contour);
        selectionRef.current = ids; onSelect(ids); renderDecorations(pageRef.current.elements, ids);
      } else renderDecorations();
    } else if (gesture.kind === "drag") {
      const dx = gesture.last.x - gesture.start.x;
      const dy = gesture.last.y - gesture.start.y;
      if (!cancelled) { contourRef.current=null;onSelectionRegion?.(null); }
      if (!cancelled && gesture.fromTextTool && !gesture.moved) {
        renderCommitted(); renderDecorations();
        if (gesture.editOnTap) onTextRequest(gesture.start, selectionRef.current[0]);
      } else if (!cancelled && (dx !== 0 || dy !== 0)) {
        const next = translateElements(pageRef.current.elements, selectionRef.current, dx, dy);
        commitElements(next);
      } else { renderCommitted(); renderDecorations(); }
    } else if (gesture.kind === "resize") {
      if (!cancelled) { contourRef.current=null;onSelectionRegion?.(null); }
      if (!cancelled) {
        const bounds = selectionBounds(gesture.base, selectionRef.current);
        if (bounds) {
          const corner = resizeCornerPoint(bounds, gesture.corner);
          const dragged = { x: corner.x + gesture.last.x - gesture.start.x, y: corner.y + gesture.last.y - gesture.start.y };
          commitElements(resizeElementsFromCorner(gesture.base, selectionRef.current, gesture.corner, dragged, gesture.aspectLocked));
        }
      } else { renderCommitted(); renderDecorations(); }
    } else if (gesture.kind === "rotate") {
      if (!cancelled) { contourRef.current=null;onSelectionRegion?.(null); }
      if (!cancelled) {
        gesture.last = pointFromClient(event.clientX, event.clientY);
        const degrees = rotationDegrees(gesture);
        if (Math.abs(degrees) > .1) commitElements(rotateElements(gesture.base, selectionRef.current, degrees));
        else { renderCommitted(); renderDecorations(); }
      } else { renderCommitted(); renderDecorations(); }
    } else if (gesture.kind === "text") {
      if (!cancelled && !gesture.moved) {
        const point = pointFromClient(event.clientX, event.clientY);
        const hit = elementAtPoint(pageRef.current.elements, point, 2);
        if (hit?.kind === "text" && selectionRef.current.includes(hit.id)) onTextRequest(point, hit.id);
        else if (hit?.kind === "text") {
          selectionRef.current = [hit.id]; onSelect([hit.id]); renderDecorations(pageRef.current.elements, [hit.id]);
        } else onTextRequest(point);
      } else renderDecorations();
    }
    if (activePenRef.current === event.pointerId) {
      activePenRef.current = null;
      lastPenAtRef.current = performance.now();
      hoverRef.current?.hide();
    }
    onInkEnd?.();
  }, [clearPreview, commitElements, eventPoints, onSelect, onSelectionRegion, onTextRequest, onEraserUsed, pointFromClient, renderCommitted, renderDecorations, onInkEnd, onFountainError, onNativeStroke, eraserSettings, selectionSettings, scale, sweepErase]);

  const startToolGesture = useCallback((event: PointerEvent) => {
    onInkStart?.();
    if (liveRef.current && tool !== "hand" && !DRAWING_TOOLS.has(tool)) resizeBacking(liveRef.current, pageRef.current, scale);
    const inputRect = liveRef.current?.getBoundingClientRect();
    const point = pointFromClient(event.clientX, event.clientY, inputRect);
    if (tool === "hand") {
      gestureRef.current = { kind: "pan", pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
      return;
    }
    // Selected objects and their handles, then stickers, images, text and shapes
    // (or anything selectable for the lasso), answer before the tool itself.
    const startObjectGesture = (lasso: boolean) => {
      const selectedBounds = selectionBounds(pageRef.current.elements, selectionRef.current);
      const rotateHandle = selectedBounds && rotationHandlePoint(selectedBounds, scale);
      const corner = selectedBounds && resizeCornerAtPoint(selectedBounds, point, 12 / scale);
      if (selectedBounds && rotateHandle && Math.hypot(point.x - rotateHandle.x, point.y - rotateHandle.y) <= 13 / scale) {
        const center = { x: selectedBounds.x + selectedBounds.w / 2, y: selectedBounds.y + selectedBounds.h / 2 };
        gestureRef.current = { kind: "rotate", pointerId: event.pointerId, last: point, base: pageRef.current.elements, center, startAngle: Math.atan2(point.y - center.y, point.x - center.x) };
      } else if (selectedBounds && corner) {
        gestureRef.current = { kind: "resize", pointerId: event.pointerId, start: point, last: point, base: pageRef.current.elements, corner, aspectLocked };
      } else if (selectedBounds && boundsContain(selectedBounds, point, 8 / scale)) {
        gestureRef.current = { kind: "drag", pointerId: event.pointerId, start: point, last: point, base: pageRef.current.elements };
      } else {
        const ids = lasso ? selectElementAtPoint(pageRef.current.elements, point, selectionSettings, 3 / scale) : movableObjectAtPoint(pageRef.current.elements, point, pageRef.current, 3 / scale);
        if (!ids.length) return false;
        contourRef.current = null; onSelectionRegion?.(null);
        selectionRef.current = ids; onSelect(ids);
        gestureRef.current = { kind: 'drag', pointerId: event.pointerId, start: point, last: point, base: pageRef.current.elements };
      }
      const chosen = new Set(selectionRef.current);
      renderCommitted(pageRef.current.elements.filter(element => !chosen.has(element.id)));
      return true;
    };
    if (tool === "text") {
      const hit = elementAtPoint(pageRef.current.elements, point, 2);
      if (hit?.kind === 'text') {
        const editOnTap = selectionRef.current.includes(hit.id);
        selectionRef.current = [hit.id]; onSelect([hit.id]);
        gestureRef.current = { kind: 'drag', pointerId: event.pointerId, start: point, last: point, base: pageRef.current.elements, fromTextTool: true, editOnTap, moved: false };
        renderDecorations(pageRef.current.elements, [hit.id]);
        return;
      }
      if (event.pointerType !== 'pen' && startObjectGesture(false)) return;
      gestureRef.current = {
        kind: "text", pointerId: event.pointerId, start: point,
        clientX: event.clientX, clientY: event.clientY, moved: false, pointerType: event.pointerType,
      };
      return;
    }
    if (tool === "eraser") {
      if (event.pointerType === 'pen' && eraserSettings.ignoreStylus) return;
      const gesture: EraseGesture = { kind: "erase", pointerId: event.pointerId, draft: pageRef.current.elements,
        changed: false, pending: [point], previews: new Map(), strokeBounds: new WeakMap() };
      gestureRef.current = gesture;
      if (event.pointerType === 'pen') showHover(event, true);
      schedule(paintErasePreview);
      return;
    }
    if (tool === "lasso") {
      if (startObjectGesture(true)) return;
      contourRef.current=null;onSelectionRegion?.(null);
      selectionRef.current = []; onSelect([]);
      gestureRef.current = { kind: "lasso", pointerId: event.pointerId, points: [point] };
      lassoPaintedIndexRef.current = 0;
      lassoDistanceRef.current = 0;
      clearCanvas(liveRef.current, pageRef.current);
      renderLassoPreview();
      return;
    }
    // A finger or mouse picks up stickers, images, text and shapes with any tool; a pen keeps writing over them.
    if (event.pointerType !== 'pen' && !(event.pointerType === 'touch' && allowTouch) && startObjectGesture(false)) return;
    if (!DRAWING_TOOLS.has(tool)) return;
    selectionRef.current = []; onSelect([]); clearPreview(); clearCanvas(liveRef.current, pageRef.current);
    const input = pencilEventSamples(event);
    const rawFirst = eventPoints(event, undefined, inputRect, input)[0] ?? { ...point, p: .5, t: event.timeStamp };
    const ruler = tool === 'pen' || tool === 'pencil' || tool === 'highlighter' ? rulerConstraint(rawFirst, rulerGuide, 24 / scale, scale) : undefined;
    const first = ruler ? rulerPoint(rawFirst, ruler) : rawFirst;
    const stroke: InkStroke = {
      id: newId(), kind: "stroke", tool: tool as DrawingTool, color, width: Math.max(.1, width),
      points: [first], pressure: pressure && event.pointerType === "pen",
      ...(tool === 'pen' || tool === 'pencil' ? { tuning, renderer: 6 as const, nibAngle: first.angle ?? 325 } : {}),
      ...(tool === 'highlighter' ? { renderer: 6 as const } : {}),
      ...((tool === 'pen' || tool === 'pencil' || tool === 'highlighter') && inputRect?.width ? { inputStep: pageRef.current.width / inputRect.width } : {}),
      ...((tool === 'pen' || tool === 'pencil' || tool === 'highlighter') ? { inputModel: 'precise' as const, inputRevision: CURRENT_INPUT_REVISION } : {}),
      ...(tool === 'highlighter' ? { highlight: isArcConstraint(ruler) ? { ...highlighterTuning, straight: false } : highlighterTuning } : {}),
      ...(isShapeTool(tool as DrawingTool) ? { fillColor, fillOpacity, cornerRadius } : {}),
    };
    const swiftOnly = !ruler && event.pointerType === 'pen' && usesNativeSwiftInk(tool, tuning);
    const gesture: DrawGesture = { kind: "draw", pointerId: event.pointerId, pointerType: event.pointerType, stroke, ruler, swiftOnly };
    gestureRef.current = gesture;
    const surface = liveRef.current, page = pageRef.current;
    if (!ruler && surface) {
      gesture.fountain = beginNativeFountain(event, stroke, surface, page.width, page.height, () => {
        if (gestureRef.current === gesture) schedule(renderDrawingPreview);
      });
      if (gesture.fountain) {
        fountainSessions.current.add(gesture.fountain);
        if (inputRect) gesture.fountain.capture(input, inputRect);
      }
    }
    if (tool === 'pencil' && !gesture.fountain) gesture.swiftOnly = false;
    if (ruler) rulerMeasureRef.current?.({ constraint: ruler, from: first, to: first });
    renderDrawingPreview();
  }, [rulerGuide, aspectLocked, clearPreview, color, width, pressure, tuning, highlighterTuning, eraserSettings, fillColor, fillOpacity, cornerRadius, scale, tool, pointFromClient, eventPoints, onSelect, onSelectionRegion, renderDrawingPreview, renderLassoPreview, renderCommitted, renderDecorations, onInkStart, allowTouch, selectionSettings, schedule, paintErasePreview, showHover]);

  const touchStartsSelectionGesture = useCallback((event: PointerEvent) => {
    return pressKeepsSelection(pageRef.current.elements, selectionRef.current, pointFromClient(event.clientX, event.clientY), scale);
  }, [pointFromClient, scale, tool]);

  const claimsObject = useCallback((event: PointerEvent) => {
    if (tool === 'hand' || tool === 'eraser' || (event.pointerType === 'touch' && allowTouch && tool !== 'lasso')) return false;
    if (touchStartsSelectionGesture(event)) return true;
    const point = pointFromClient(event.clientX, event.clientY);
    return (tool === 'lasso' ? selectElementAtPoint(pageRef.current.elements, point, selectionSettings, 3 / scale) : movableObjectAtPoint(pageRef.current.elements, point, pageRef.current, 3 / scale)).length > 0;
  }, [tool, allowTouch, touchStartsSelectionGesture, pointFromClient, selectionSettings, scale]);

  const pointerDown = useCallback((event: PointerEvent) => {
    cancelPasteHold();
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.pointerType === "touch") {
      if ((palmRejection && Math.max(event.width, event.height) >= PALM_SIZE) || activePenRef.current !== null || performance.now() - lastPenAtRef.current < GHOST_TOUCH_MS) return;
      if (nativeScroll) {
        if (claimsObject(event)) {
          touchPointerRef.current = event.pointerId; objectTouchRef.current = event.pointerId;
          try { liveRef.current?.setPointerCapture(event.pointerId); } catch { /* capture is best-effort */ }
          startToolGesture(event);
          return;
        }
        // A finger on blank paper lets go of the current selection, then scrolls.
        if (selectionRef.current.length || contourRef.current) { contourRef.current = null; onSelectionRegion?.(null); selectionRef.current = []; onSelect([]); renderDecorations(pageRef.current.elements, []); }
        if (onPasteRequest && event.isPrimary !== false) {
          const point = pointFromClient(event.clientX, event.clientY);
          pasteHold.current = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
            pasteHold.current = null;
            onPasteRequest(point);
          }, 500) };
        }
        return;
      }
      touchPointerRef.current = event.pointerId;
      try { liveRef.current?.setPointerCapture(event.pointerId); } catch { /* capture is best-effort */ }
      event.preventDefault();
      if (tool === "text" || claimsObject(event)) startToolGesture(event);
      else if ((!allowTouch && !(tool === 'eraser' && eraserSettings.ignoreStylus)) || tool === "hand") {
        if (tool === 'lasso') { contourRef.current = null; onSelectionRegion?.(null); selectionRef.current = []; onSelect([]); renderDecorations(pageRef.current.elements, []); }
        gestureRef.current = { kind: "pan", pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
      }
      else startToolGesture(event);
      return;
    }
    if (event.pointerType === "pen") {
      if (tool === 'eraser' && eraserSettings.ignoreStylus) return;
      const currentGesture = gestureRef.current;
      const interruptedTouch = !!currentGesture && touchPointerRef.current === currentGesture.pointerId;
      touchPointerRef.current = null;
      if (interruptedTouch) {
        clearDrawHold(currentGesture);
        gestureRef.current = null;
        clearPreview();
        renderCommitted(); renderDecorations();
      }
      activePenRef.current = event.pointerId;
      lastPenAtRef.current = performance.now();
      hideHover();
      beginNativeStroke();
    }
    try { liveRef.current?.setPointerCapture(event.pointerId); } catch { /* capture is best-effort */ }
    event.preventDefault();
    startToolGesture(event);
  }, [nativeScroll, allowTouch, palmRejection, eraserSettings.ignoreStylus, clearPreview, renderCommitted, renderDecorations, startToolGesture, tool, claimsObject, cancelPasteHold, onPasteRequest, pointFromClient, onSelect, onSelectionRegion, hideHover]);

  const pointerMove = useCallback((event: PointerEvent) => {
    if (event.pointerType === "pen" && event.buttons === 0 && gestureRef.current?.pointerId !== event.pointerId) {
      if (!gestureRef.current) showHover(event);
      return;
    }
    if (pasteHold.current && Math.hypot(event.clientX - pasteHold.current.x, event.clientY - pasteHold.current.y) > 8) cancelPasteHold();
    if (event.pointerType === "touch" && (activePenRef.current !== null || performance.now() - lastPenAtRef.current < GHOST_TOUCH_MS)) {
      touchPointerRef.current = null;
      if (gestureRef.current?.pointerId === event.pointerId) { clearDrawHold(gestureRef.current); gestureRef.current = null; }
      return;
    }
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (gesture.kind === "pan") {
      onPan(event.clientX - gesture.clientX, event.clientY - gesture.clientY);
      gesture.clientX = event.clientX; gesture.clientY = event.clientY;
    } else if (gesture.kind === "text") {
      const moved = Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY);
      if (gesture.pointerType === "touch" && moved > 6) {
        gestureRef.current = { kind: "pan", pointerId: gesture.pointerId, clientX: event.clientX, clientY: event.clientY };
        onPan(event.clientX - gesture.clientX, event.clientY - gesture.clientY);
      } else if (moved > 4) gesture.moved = true;
    } else if (gesture.kind === "draw") {
      const previous = gesture.stroke.points[gesture.stroke.points.length - 1];
      const rect = liveRef.current?.getBoundingClientRect();
      const input = pencilEventSamples(event, previous?.t);
      if (rect) gesture.fountain?.capture(input, rect);
      const points = rulerPoints(eventPoints(event, previous, rect, input), gesture.ruler);
      if (usesStraightPoints(gesture.stroke) && !isArcConstraint(gesture.ruler) && points.length) {
        const first = gesture.stroke.points[0], last = points[points.length - 1];
        gesture.stroke.points = [first, { ...last, ...constrainShapeEnd(gesture.stroke.tool, first, last, event.shiftKey) }];
      }
      else gesture.stroke.points.push(...points);
      if (!gesture.ruler && !usesStraightPoints(gesture.stroke)) {
        const current = pageRef.current;
        gesture.predicted = rect?.width && rect.height
          ? predictedInkPoints(event, gesture.stroke.points, (x, y) => ({ x: (x - rect.left) * current.width / rect.width, y: (y - rect.top) * current.height / rect.height }), 8 * current.width / rect.width)
          : [];
      }
      if (gesture.ruler && points.length) rulerMeasureRef.current?.({ constraint: gesture.ruler, from: gesture.stroke.points[0], to: gesture.stroke.points[gesture.stroke.points.length - 1] });
      schedule(renderDrawingPreview);
      if (!gesture.ruler && shapeHold.enabled && (gesture.stroke.tool === 'pen' || gesture.stroke.tool === 'pencil' || gesture.stroke.tool === 'highlighter') && points.length) {
        const latest = gesture.stroke.points[gesture.stroke.points.length - 1];
        const moved = !gesture.holdAnchor || Math.hypot(latest.x - gesture.holdAnchor.x, latest.y - gesture.holdAnchor.y) > Math.max(.75, 4 / scale);
        if (moved) {
          clearDrawHold(gesture);
          gesture.recognition = undefined;
          gesture.holdAnchor = { x: latest.x, y: latest.y };
          gesture.holdTimer = setTimeout(() => {
            if (gestureRef.current !== gesture) return;
            const recognized = recognizeHeldShape(gesture.stroke, true);
            if (recognized) {
              if (gesture.fountain) {
                fountainSessions.current.delete(gesture.fountain);
                gesture.fountain.release();
                gesture.fountain = undefined;
              }
              gesture.recognition = recognized;
              renderDrawingPreview();
            }
          }, shapeHold.delayMs);
        }
      }
    } else if (gesture.kind === "erase") {
      if (event.pointerType === 'pen') gesture.hover = event;
      gesture.pending.push(...eventPoints(event));
      schedule(paintErasePreview);
    } else if (gesture.kind === "lasso") {
      const point = pointFromClient(event.clientX, event.clientY), last = gesture.points[gesture.points.length - 1];
      if (!last || distanceBetween(last, point) >= 1) gesture.points.push(point);
      schedule(renderLassoPreview);
    } else if (gesture.kind === "drag") {
      gesture.last = pointFromClient(event.clientX, event.clientY);
      if (!gesture.fromTextTool || gesture.moved || Math.hypot(gesture.last.x - gesture.start.x, gesture.last.y - gesture.start.y) > 4 / scale) {
        if (gesture.fromTextTool && !gesture.moved) {
          gesture.moved = true;
          const chosen = new Set(selectionRef.current);
          renderCommitted(gesture.base.filter(element => !chosen.has(element.id)));
        }
        schedule(renderDragPreview);
      }
    } else if (gesture.kind === "resize") {
      gesture.last = pointFromClient(event.clientX, event.clientY);
      gesture.aspectLocked = aspectLocked !== event.shiftKey;
      schedule(renderResizePreview);
    } else if (gesture.kind === "rotate") {
      gesture.last = pointFromClient(event.clientX, event.clientY);
      schedule(renderRotatePreview);
    }
  }, [aspectLocked, eventPoints, onPan, pointFromClient, renderCommitted, renderDragPreview, renderDrawingPreview, renderLassoPreview, renderResizePreview, renderRotatePreview, schedule, shapeHold, scale, cancelPasteHold, showHover, paintErasePreview]);

  const pointerUp = useCallback((event: PointerEvent) => {
    cancelPasteHold();
    if (objectTouchRef.current === event.pointerId) objectTouchRef.current = null;
    finishGesture(event, false);
    if (touchPointerRef.current === event.pointerId) touchPointerRef.current = null;
  }, [finishGesture, cancelPasteHold]);

  const pointerCancel = useCallback((event: PointerEvent) => {
    cancelPasteHold();
    if (objectTouchRef.current === event.pointerId) objectTouchRef.current = null;
    if (touchPointerRef.current === event.pointerId) touchPointerRef.current = null;
    finishGesture(event, true);
  }, [finishGesture, cancelPasteHold]);

  useImperativeHandle(inputRef, () => ({ down: pointerDown, move: pointerMove, up: pointerUp, cancel: pointerCancel, leave: hideHover, claims: claimsObject }),
    [pointerDown, pointerMove, pointerUp, pointerCancel, hideHover, claimsObject]);

  const cursor = tool === "hand" ? "grab" : tool === "text" ? "text" : tool === "eraser" ? "cell" : "crosshair";
  return (
    <div data-havi-avoid style={{ position: "absolute", inset: 0, overflow: "hidden", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}>
      <InkVectorLayer ref={vectorRef} width={page.width} height={page.height} revision={fontRevision} />
      <InkVectorLayer ref={liveVectorRef} width={page.width} height={page.height} live revision={fontRevision} />
      <canvas ref={committedRef} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", pointerEvents: "none" }} />
      <canvas
        data-note-ink
        ref={liveRef}
        onPointerDown={event => pointerDown(event.nativeEvent)}
        onPointerMove={event => pointerMove(event.nativeEvent)}
        onPointerUp={event => pointerUp(event.nativeEvent)}
        onPointerCancel={event => pointerCancel(event.nativeEvent)}
        onPointerLeave={event => { if (event.pointerType === "pen") hideHover(); }}
        onContextMenu={event => { event.preventDefault(); cancelPasteHold(); onPasteRequest?.(pointFromClient(event.clientX, event.clientY)); }}
        onLostPointerCapture={(event) => {
          const native = event.nativeEvent;
          if (touchPointerRef.current === native.pointerId) touchPointerRef.current = null;
          if (objectTouchRef.current === native.pointerId) objectTouchRef.current = null;
          finishGesture(native, true);
        }}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", touchAction: nativeScroll ? "pan-x pan-y" : "none", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none", cursor }}
      />
      <canvas ref={previewRef} data-note-live-preview="true" aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, pointerEvents: 'none', opacity: 0 }} />
      <InkHover ref={hoverRef} tool={tool} color={color} width={width} pressure={pressure} tuning={tuning} highlight={highlighterTuning} eraser={eraserSettings} />
    </div>
  );
}

function distanceBetween(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
