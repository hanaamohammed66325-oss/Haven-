import type { PointerSample } from './strokeInput';

/**
 * Bridge to the optional native iPad frame (a WKWebView host).
 * The frame marks the page with `window.__havenNativePencil = true` before load,
 * then calls `window.havenPencil(gesture)` for Pencil squeeze / double-tap and
 * `window.havenNative({ p, s })` with the Pencil's own touch samples.
 * In a normal browser nothing calls these, and every export here is inert.
 */

export type PencilGesture = 'squeeze' | 'doubleTap';
export type PencilAnchor = { clientX: number; clientY: number; azimuth?: number; altitude?: number };
type NativeAnchor = [number, number, number?, number?];
/** One native sample: [x, y, force, altitude rad, azimuth rad, time ms, optional roll rad]. */
export type NativeSample = [number, number, number, number, number, number, number?];
export type NativeBatch = { p: 'b' | 'm' | 'e' | 'c'; s: NativeSample[] };

type BridgeWindow = Window & {
  __havenNativePencil?: boolean;
  havenPencil?: (gesture: string, sentAt?: number | null, location?: NativeAnchor | null) => void;
  havenPencilPaletteHover?: (tracking: number, location: [number, number] | null) => void;
  webkit?: { messageHandlers?: { havenPencilPalette?: { postMessage: (message: number | number[]) => void } } };
  havenNative?: (batch: NativeBatch) => void;
};

const MAX_BUFFER = 4096;
/** A stroke whose frame went quiet this long falls back to browser samples, so ink never stalls. */
const QUIET_MS = 250;
const listeners = new Set<(gesture: PencilGesture, anchor?: PencilAnchor) => void>();
let buffer: PointerSample[] = [];
let live = false;
let lastBatchAt = -Infinity;
let clockOffset = 0;
let installed = false;
let paletteTracking = 0;
const clock = () => (typeof performance !== 'undefined' ? performance.now() : 0);

/** True only inside the native frame. */
export function isNativePencilHost(): boolean {
  return typeof window !== 'undefined' && (window as BridgeWindow).__havenNativePencil === true;
}

/** Native points are in web view points; map them to this page's client coordinates. */
function toClient(x: number, y: number) {
  const view = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!view || !view.scale) return { clientX: x, clientY: y };
  return { clientX: x / view.scale + view.offsetLeft, clientY: y / view.scale + view.offsetTop };
}

function sample(raw: NativeSample): PointerSample | null {
  const [x, y, force, altitude, azimuth, time, roll] = raw;
  if (![x, y, time].every(Number.isFinite)) return null;
  const { clientX, clientY } = toClient(x, y);
  return {
    clientX, clientY, pressure: Number.isFinite(force) && force > 0 ? Math.min(1, force) : 0, timeStamp: time + clockOffset,
    ...(Number.isFinite(altitude) ? { altitudeAngle: altitude } : {}),
    ...(Number.isFinite(azimuth) ? { azimuthAngle: azimuth } : {}),
    ...(typeof roll === 'number' && Number.isFinite(roll) ? { nativeRollAngle: roll } : {}),
  };
}

export function receiveNativeBatch(batch: NativeBatch, now = clock()) {
  const list = Array.isArray(batch?.s) ? batch.s : [];
  lastBatchAt = now;
  if (batch?.p === 'b') {
    buffer = []; live = true;
    // Native time counts from device boot; page events count from page load.
    const latest = list[list.length - 1];
    clockOffset = latest && Number.isFinite(latest[5]) ? now - latest[5] : 0;
  }
  if (!live) return;
  for (const raw of list) {
    const next = sample(raw);
    if (next) buffer.push(next);
  }
  if (buffer.length > MAX_BUFFER) buffer = buffer.slice(-MAX_BUFFER);
  if (batch?.p === 'e' || batch?.p === 'c') live = false;
}

function expireQuietStroke(now: number) {
  if (live && now - lastBatchAt > QUIET_MS) live = false;
}

/**
 * Called on Pencil down. Drops samples left over from an earlier stroke and
 * reports whether the frame has already begun the new contact.
 */
export function beginNativeStroke(now = clock()): boolean {
  if (!isNativePencilHost()) return false;
  expireQuietStroke(now);
  if (!live) buffer = [];
  return live;
}

/**
 * Samples the frame has delivered since the last call, oldest first.
 * Returns null when the frame stopped sending.
 */
export function takeNativeSamples(now = clock()): PointerSample[] | null {
  if (!isNativePencilHost()) return null;
  expireQuietStroke(now);
  if (!live && !buffer.length) return null;
  const taken = buffer;
  buffer = [];
  return taken;
}

type PencilEvent = PointerSample & Pick<PointerEvent, 'pointerType' | 'type'> & { getCoalescedEvents?: () => PointerSample[] };

/** Use measured UIKit detail without making the browser event wait for a
 * separate WebView message. The current contact endpoint is always available. */
export function pencilEventSamples(event: PencilEvent, previousTime = -Infinity, now = clock()): PointerSample & { getCoalescedEvents?: () => PointerSample[] } {
  if (event.pointerType !== 'pen' || !isNativePencilHost()) return event;
  const native = takeNativeSamples(now);
  if (!native?.length) return event;
  const latest = native[native.length - 1];
  // A delayed packet that ends elsewhere cannot replace this contact event.
  if (Math.hypot(latest.clientX - event.clientX, latest.clientY - event.clientY) > 1) return event;
  const delay = Math.max(0, latest.timeStamp - event.timeStamp);
  const current = native.map(point => ({ ...point, timeStamp: point.timeStamp - delay }))
    .filter(point => point.timeStamp > previousTime && point.timeStamp <= event.timeStamp);
  if (!current.length) return event;
  const first = current[0], last = current[current.length - 1];
  const browser = event.getCoalescedEvents?.() ?? [];
  const history = browser.filter(point => point.timeStamp > previousTime &&
    (point.timeStamp < first.timeStamp || point.timeStamp > last.timeStamp));
  const samples = [...history, ...current].sort((a, b) => a.timeStamp - b.timeStamp);
  // WebKit can round a UIKit point to a whole pixel. Prefer the measured
  // subpixel endpoint when they describe the same place in this event.
  const endpoint = {
    ...last, timeStamp: event.timeStamp,
    pressure: last.pressure || event.pressure, twist: event.twist, tiltX: event.tiltX, tiltY: event.tiltY,
  };
  if (samples[samples.length - 1] === last) samples.pop();
  return {
    clientX: endpoint.clientX, clientY: endpoint.clientY, timeStamp: endpoint.timeStamp, pressure: endpoint.pressure,
    twist: endpoint.twist, tiltX: endpoint.tiltX, tiltY: endpoint.tiltY,
    altitudeAngle: endpoint.altitudeAngle, azimuthAngle: endpoint.azimuthAngle,
    ...(endpoint.nativeRollAngle === undefined ? {} : { nativeRollAngle: endpoint.nativeRollAngle }),
    getCoalescedEvents: () => samples,
  };
}

/** The frame is still sending samples for the stroke in progress. */
export function nativeStrokeLive(now = clock()): boolean {
  expireQuietStroke(now);
  return live;
}

export function onPencilGesture(listener: (gesture: PencilGesture, anchor?: PencilAnchor) => void): () => void {
  installNativePencil();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Subscribe only for the lifetime of an open wheel and discard stale native callbacks. */
export function watchPencilPaletteHover(listener: (point: PencilAnchor | null) => void): (() => void) | undefined {
  if (!isNativePencilHost()) return;
  const view = window as BridgeWindow;
  const handler = view.webkit?.messageHandlers?.havenPencilPalette;
  if (!handler) return;
  const tracking = ++paletteTracking;
  const receive: NonNullable<BridgeWindow['havenPencilPaletteHover']> = (generation, point) => {
    if (generation !== tracking) return;
    if (point === null) listener(null);
    else if (Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)) listener(toClient(point[0], point[1]));
  };
  view.havenPencilPaletteHover = receive;
  handler.postMessage(tracking);
  return () => {
    if (view.havenPencilPaletteHover !== receive) return;
    delete view.havenPencilPaletteHover;
    handler.postMessage(0);
  };
}

/** Map the wheel rails back into UIKit coordinates for Pencil hit testing. */
export function setPencilPaletteRails(x: number, y: number, direction: number, radius: number, span: number,
  secondaryRadius: number, secondarySpan: number) {
  if (!isNativePencilHost()) return;
  const view = window as BridgeWindow;
  const viewport = view.visualViewport, scale = viewport?.scale || 1;
  view.webkit?.messageHandlers?.havenPencilPalette?.postMessage([
    paletteTracking, (x - (viewport?.offsetLeft ?? 0)) * scale, (y - (viewport?.offsetTop ?? 0)) * scale,
    direction, radius * scale, span, secondaryRadius * scale, secondarySpan, 26 * scale,
  ]);
}

export function installNativePencil() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const target = window as BridgeWindow;
  target.havenPencil = (gesture, _sentAt, location) => {
    if (gesture !== 'squeeze' && gesture !== 'doubleTap') return;
    const anchor: PencilAnchor | undefined = Array.isArray(location) && Number.isFinite(location[0]) && Number.isFinite(location[1])
      ? toClient(location[0], location[1]) : undefined;
    if (anchor && location && typeof location[2] === 'number' && Number.isFinite(location[2]) &&
        typeof location[3] === 'number' && Number.isFinite(location[3])) {
      anchor.azimuth = location[2];
      anchor.altitude = Math.max(0, Math.min(Math.PI / 2, location[3]));
    }
    for (const listener of [...listeners]) listener(gesture, anchor);
  };
  target.havenNative = batch => receiveNativeBatch(batch);
}

/** Test helper: forget all bridge state. */
export function resetNativePencilForTests() {
  buffer = []; live = false; clockOffset = 0; lastBatchAt = -Infinity; installed = false;
  listeners.clear();
}
