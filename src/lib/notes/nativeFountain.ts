import { MAX_OUTLINE_COORDINATES, swiftOutlineValid } from './fountainInk';
import { isNativePencilHost } from './nativePencil';
import { isPencilTexture, pencilStamp } from './pencilTexture';
import type { PointerSample } from './strokeInput';
import type { HighlighterTuning, InkStroke, InkTuning } from './types';

type BridgeWindow = Window & {
  __havenDirectFountain?: boolean;
  __havenSwiftInkProfiles?: boolean;
  __havenSwiftPencilTextures?: boolean;
  __havenRetainSwiftInkInput?: boolean;
  __havenFountainBarrelHover?: boolean;
  havenFountainHover?: (pose: { id: string; revision: number; x: number; y: number; radians: number; majorRadius?: number; minorRadius?: number } | null) => void;
  webkit?: { messageHandlers?: { havenFountain?: { postMessage(message: object): void } } };
  havenFountain?: (payload: { id: string; state: 'preview' | 'ink' | 'finish' | 'unavailable' | 'fallback'; rings?: unknown; fromRing?: number }) => void;
};
type Finished = (rings: number[][] | undefined) => void;
type Message = Parameters<NonNullable<BridgeWindow['havenFountain']>>[0];

const receivers = new Map<string, (message: Message) => void>();
const surfaces = new WeakMap<HTMLCanvasElement, { id: string; revision: number; key: string }>();
let nextSurface = 0;

export type FountainHoverPose = { id: string; revision: number; clientX: number; clientY: number; degrees: number;
  radii?: { major: number; minor: number } };
const hoverListeners = new Set<(pose: FountainHoverPose | null) => void>();

export function hasFountainBarrelHover() {
  return isNativePencilHost() && (window as BridgeWindow).__havenFountainBarrelHover === true;
}

export function listenFountainHover(listener: (pose: FountainHoverPose | null) => void): (() => void) | undefined {
  if (!hasFountainBarrelHover()) return;
  const view = window as BridgeWindow;
  view.havenFountainHover ??= pose => {
    if (pose === null) {
      for (const notify of hoverListeners) notify(null);
      return;
    }
    if (!pose || typeof pose.id !== 'string' ||
        ![pose.revision, pose.x, pose.y, pose.radians].every(Number.isFinite)) return;
    const viewport = view.visualViewport;
    const scale = viewport?.scale || 1;
    const { majorRadius, minorRadius } = pose;
    const validRadii = typeof majorRadius === 'number' && typeof minorRadius === 'number' &&
      majorRadius > 0 && majorRadius <= 100 && minorRadius > 0 && minorRadius <= majorRadius;
    const point: FountainHoverPose = {
      id: pose.id, revision: pose.revision,
      clientX: pose.x / scale + (viewport?.offsetLeft ?? 0),
      clientY: pose.y / scale + (viewport?.offsetTop ?? 0),
      degrees: pose.radians * 180 / Math.PI,
      ...(validRadii ? { radii: { major: majorRadius, minor: minorRadius } } : {}),
    };
    for (const notify of hoverListeners) notify(point);
  };
  hoverListeners.add(listener);
  return () => { hoverListeners.delete(listener); };
}

export function matchesFountainHover(canvas: HTMLCanvasElement, pose: FountainHoverPose) {
  const surface = surfaces.get(canvas);
  return surface?.id === pose.id && surface.revision === pose.revision;
}

type Appearance = { color: string; width: number; pressure: boolean; tool?: string; tuning?: InkTuning; highlight?: HighlighterTuning };

const brushFor = (tool: string, tuning?: InkTuning) => tool === 'highlighter' ? 'marker'
  : tool === 'pen' ? tuning?.style : tool === 'pencil' && isPencilTexture(tuning?.pencilTexture) ? 'pencil' : undefined;

export function usesNativeFountain(tool: string, tuning?: InkTuning) {
  return brushFor(tool, tuning) === 'fountain' && isNativePencilHost() && (window as BridgeWindow).__havenDirectFountain === true;
}

export function usesNativeSwiftInk(tool: string, tuning?: InkTuning) {
  if (usesNativeFountain(tool, tuning)) return true;
  if (!brushFor(tool, tuning) || !isNativePencilHost()) return false;
  const view = window as BridgeWindow;
  if (tool === 'pencil' && view.__havenSwiftPencilTextures !== true) return false;
  return view.__havenDirectFountain === true && view.__havenSwiftInkProfiles === true;
}

function coordinates(view: BridgeWindow) {
  const viewport = view.visualViewport;
  const scale = viewport?.scale || 1;
  return {
    scale,
    x: (x: number) => (x - (viewport?.offsetLeft ?? 0)) * scale,
    y: (y: number) => (y - (viewport?.offsetTop ?? 0)) * scale,
  };
}

function placement(view: BridgeWindow, canvas: HTMLCanvasElement, pageWidth: number, pageHeight: number, appearance: Appearance) {
  if (!/^#[0-9a-f]{6}$/i.test(appearance.color)) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const { x, y, scale } = coordinates(view);
  const clip = canvas.closest('[data-note-viewport],[data-note-zoom-viewport]')?.getBoundingClientRect() ?? rect;
  const channel = (start: number) => parseInt(appearance.color.slice(start, start + 2), 16) / 255;
  const brush = brushFor(appearance.tool ?? 'pen', appearance.tuning);
  const tuning = appearance.tuning;
  return {
    left: x(rect.left), top: y(rect.top), width: rect.width * scale, height: rect.height * scale,
    clipLeft: x(clip.left), clipTop: y(clip.top), clipWidth: clip.width * scale, clipHeight: clip.height * scale,
    pageWidth, pageHeight, penWidth: appearance.width, red: channel(1), green: channel(3), blue: channel(5),
    usesPressure: appearance.pressure && (brush === 'fountain' || brush === 'brush'),
    ...(brush && brush !== 'fountain' ? { brush } : {}),
    ...(brush === 'marker' ? { straight: appearance.highlight?.straight === true } : {}),
    ...(brush === 'pencil' && isPencilTexture(tuning?.pencilTexture) ? { stamp: pencilStamp(tuning.pencilTexture) } : {}),
    profile: {
      sharpness: tuning?.tipSharpness ?? 0, flatness: tuning?.tipFlatness ?? 0,
      pressure: tuning?.pressureSensitivity ?? .5,
      stabilization: brush === 'marker' ? appearance.highlight?.stabilization ?? 0 : tuning?.streamline ?? 0,
      angle: 35,
    },
  };
}

/** Register layout and tuning while the pen is in the air. The native view can
 * then receive UIKit's original touch before the web pointer handler runs. */
export function watchNativeFountainSurface(canvas: HTMLCanvasElement | null, pageWidth: number, pageHeight: number, appearance: Appearance): (() => void) | undefined {
  if (!canvas || !usesNativeSwiftInk(appearance.tool ?? 'pen', appearance.tuning)) return;
  const view = window as BridgeWindow;
  const handler = view.webkit?.messageHandlers?.havenFountain;
  if (!view.__havenDirectFountain || !handler) return;
  const id = 'fountain-surface-' + ++nextSurface;
  let revision = 0, frame: number | undefined;
  const disarm = () => {
    if (!surfaces.delete(canvas)) return;
    try { handler.postMessage({ action: 'disarm', id }); } catch { /* view closed */ }
  };
  const update = () => {
    frame = undefined;
    const bounds = canvas.isConnected ? placement(view, canvas, pageWidth, pageHeight, appearance) : undefined;
    if (!bounds) { disarm(); return; }
    const key = JSON.stringify(bounds);
    if (surfaces.get(canvas)?.key === key) return;
    try {
      handler.postMessage({ ...bounds, action: 'arm', id, revision: ++revision });
      surfaces.set(canvas, { id, revision, key });
    } catch { disarm(); }
  };
  const schedule = () => { if (frame === undefined) frame = view.requestAnimationFrame(update); };
  const resize = new ResizeObserver(schedule);
  resize.observe(canvas);
  const viewport = canvas.closest('[data-note-viewport],[data-note-zoom-viewport]');
  if (viewport) resize.observe(viewport);
  view.addEventListener('scroll', schedule, true);
  view.addEventListener('resize', schedule);
  view.visualViewport?.addEventListener('scroll', schedule);
  view.visualViewport?.addEventListener('resize', schedule);
  view.addEventListener('pagehide', disarm);
  view.addEventListener('pageshow', schedule);
  update();
  return () => {
    if (frame !== undefined) view.cancelAnimationFrame(frame);
    resize.disconnect();
    view.removeEventListener('scroll', schedule, true);
    view.removeEventListener('resize', schedule);
    view.visualViewport?.removeEventListener('scroll', schedule);
    view.visualViewport?.removeEventListener('resize', schedule);
    view.removeEventListener('pagehide', disarm);
    view.removeEventListener('pageshow', schedule);
    disarm();
  };
}

export interface NativeFountainSession {
  preview: boolean;
  preserveInput?: boolean;
  liveRings?: number[][];
  capture(input: PointerSample & { getCoalescedEvents?: () => PointerSample[] }, rect: Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>): void;
  finish(callback: Finished): void;
  release(): void;
  releaseAfterPaint(): void;
}

/** The web editor still arbitrates pen, navigation, rulers and shape gestures. */
export function beginNativeFountain(
  event: PointerEvent, stroke: InkStroke, canvas: HTMLCanvasElement, pageWidth: number, pageHeight: number,
  previewChanged: () => void,
): NativeFountainSession | undefined {
  if (event.pointerType !== 'pen' || !isNativePencilHost()) return;
  const view = window as BridgeWindow;
  const brush = brushFor(stroke.tool, stroke.tuning);
  if (brush !== 'fountain' && !usesNativeSwiftInk(stroke.tool, stroke.tuning)) return;
  const handler = view.webkit?.messageHandlers?.havenFountain;
  // Older native versions, Safari and desktop retain their existing routes.
  if (!handler || !/^#[0-9a-f]{6}$/i.test(stroke.color)) return;
  const { x, y } = coordinates(view);
  const contact = { id: stroke.id, x: x(event.clientX), y: y(event.clientY) };
  const direct = view.__havenDirectFountain === true;
  const bounds = placement(view, canvas, pageWidth, pageHeight, stroke);
  if (!bounds) return;
  const surface = surfaces.get(canvas);
  const surfaceId = surface?.id ?? 'fountain-contact-' + ++nextSurface;
  const revision = surface?.revision ?? 1;
  const request = direct
    ? { action: 'claim', ...contact, surface: surfaceId, revision, placement: { ...bounds, id: surfaceId, revision } }
    : { action: 'begin', ...contact, ...bounds };
  let settled = false;
  let released = false;
  let result: number[][] | undefined;
  let callback: Finished | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let paintFrame: number | undefined;
  type Sample = [number, number, number | null, number, number, number, number?];
  let last: Sample | undefined;
  let samples: Sample[] = [];
  const markerCoordinateEnds = [0];
  const flush = (action: 'samples' | 'end') => {
    if (frame !== undefined) view.cancelAnimationFrame(frame);
    frame = undefined;
    if (released || settled || (action === 'samples' && !samples.length)) return;
    const queued = samples;
    samples = [];
    try { handler.postMessage({ action, id: stroke.id, samples: queued }); } catch { settle(undefined); }
  };
  const session: NativeFountainSession = {
    preview: direct,
    capture(input, rect) {
      if (!direct || settled || released || !rect.width || !rect.height) return;
      for (const point of [...(input.getCoalescedEvents?.() ?? []), input]) {
        if (![point.clientX, point.clientY, point.timeStamp].every(Number.isFinite)) continue;
        const sample: Sample = [
          (point.clientX - rect.left) * pageWidth / rect.width, (point.clientY - rect.top) * pageHeight / rect.height,
          stroke.pressure && Number.isFinite(point.pressure) && point.pressure > 0 ? Math.min(1, point.pressure) : null,
          point.timeStamp / 1000, Number.isFinite(point.altitudeAngle) ? point.altitudeAngle! : Math.PI / 2,
          Number.isFinite(point.azimuthAngle) ? point.azimuthAngle! : 0,
        ];
        if (brush === 'fountain' && (stroke.tuning?.tipFlatness ?? 0) > 0 &&
          typeof point.nativeRollAngle === 'number' && Number.isFinite(point.nativeRollAngle)) sample[6] = point.nativeRollAngle;
        if (last && (sample[3] < last[3] ||
          (sample.length === last.length && sample.every((value, index) => value === last?.[index])))) continue;
        samples.push(sample);
        last = sample;
      }
      if (samples.length >= 256) flush('samples');
      if (frame === undefined && samples.length) frame = view.requestAnimationFrame(() => flush('samples'));
    },
    finish(next) {
      if (settled) { next(result); return; }
      callback = next;
      timeout = setTimeout(() => settle(undefined), direct ? 2_000 : 90);
      if (direct) flush('end');
    },
    release() {
      if (released) return;
      released = true;
      receivers.delete(stroke.id);
      clearTimeout(timeout);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
      if (paintFrame !== undefined) view.cancelAnimationFrame(paintFrame);
      samples = [];
      session.liveRings = undefined;
      callback = undefined;
      settled = true;
      try { handler.postMessage({ action: 'release', id: stroke.id }); } catch { /* view was closed */ }
    },
    releaseAfterPaint() {
      if (!direct || brush === 'marker') { session.release(); return; }
      if (released || paintFrame !== undefined) return;
      // A WKWebView DOM mutation alone does not mean its layer is on-screen.
      paintFrame = view.requestAnimationFrame(() => {
        paintFrame = view.requestAnimationFrame(() => session.release());
      });
    },
  };
  const settle = (rings: number[][] | undefined) => {
    if (settled) return;
    settled = true;
    result = rings;
    clearTimeout(timeout);
    const finish = callback;
    callback = undefined;
    if (!result && direct && view.__havenRetainSwiftInkInput && !session.preserveInput) {
      session.preserveInput = true;
      session.preview = false;
      session.liveRings = undefined;
      previewChanged();
    }
    if (result === undefined && session.preview && !direct) {
      session.preview = false;
      previewChanged();
    }
    finish?.(result);
  };
  view.havenFountain = message => receivers.get(message?.id)?.(message);
  receivers.set(stroke.id, message => {
    if (settled) return;
    if (message.state === 'preview') {
      session.preview = true;
      if (!direct) previewChanged();
    } else if (message.state === 'ink' && brush === 'marker') {
      const start = message.fromRing ?? 0;
      if (!Number.isSafeInteger(start) || start < 0 || start >= markerCoordinateEnds.length) return;
      const suffix = swiftOutlineValid(message.rings) ? message.rings
        : start > 0 && Array.isArray(message.rings) && !message.rings.length ? [] : undefined;
      if (!suffix) return;
      let total = markerCoordinateEnds[start];
      for (const ring of suffix) total += ring.length;
      if (total > MAX_OUTLINE_COORDINATES) return;
      const rings = session.liveRings ?? [];
      rings.length = start;
      markerCoordinateEnds.length = start + 1;
      for (const ring of suffix) {
        rings.push(ring);
        markerCoordinateEnds.push(markerCoordinateEnds[markerCoordinateEnds.length - 1] + ring.length);
      }
      session.liveRings = rings;
      previewChanged();
    } else if (message.state === 'finish') {
      settle(swiftOutlineValid(message.rings) ? message.rings : undefined);
    } else if (message.state === 'fallback') {
      session.preserveInput = true;
      session.preview = false;
      session.liveRings = undefined;
      settle(undefined);
      previewChanged();
    } else if (message.state === 'unavailable') {
      settle(undefined);
    }
  });
  try {
    handler.postMessage(request);
    return session;
  } catch {
    session.release();
  }
}
