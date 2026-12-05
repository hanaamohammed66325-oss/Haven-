'use client';
import { useEffect, useId, useRef, useState, type MutableRefObject, type PointerEvent, type ReactNode } from 'react';
import { Move, RotateCw, Maximize2, X } from 'lucide-react';
import { fitRuler, transformRuler, rulerWorld, rulerGeometry, rulerTicks, formatRulerNumber, snapRulerAngle, isLongRuler, isTriangle, rulerMeasure, inRulerCutOut, type RulerGuide, type RulerConstraint } from '@/lib/notes/ruler';
import type { InkPointerInput } from './InkCanvas';
import s from './notes.module.css';

type Point = { x: number; y: number };
type Mode = 'move' | 'rotate' | 'resize';
export type RulerMeasurement = { constraint: RulerConstraint; from: Point; to: Point };
const INK = '#1f2d2c';

/** Graduations along one edge, from `origin` in direction `dir`, ticks growing along `normal`. */
function scaleMarks({ origin, dir, normal, from, to, unit, scale, imperial, labelOffset, keyPrefix, labels = true, skipZero = false }: {
  origin: Point; dir: Point; normal: Point; from: number; to: number; unit: number; scale: number; imperial: boolean; labelOffset: number; keyPrefix: string; labels?: boolean; skipZero?: boolean;
}): { d: string; text: ReactNode[] } {
  const ticks = rulerTicks(unit * scale, imperial), parts: string[] = [], text: ReactNode[] = [];
  const first = Math.ceil(from / ticks.minor - 1e-6), last = Math.floor(to / ticks.minor + 1e-6);
  for (let i = first; i <= last; i++) {
    const value = i * ticks.minor, along = value * unit, isMajor = Math.abs(value / ticks.major - Math.round(value / ticks.major)) < 1e-6;
    const isMid = !isMajor && Math.abs(value / ticks.mid - Math.round(value / ticks.mid)) < 1e-6;
    const length = (isMajor ? 15 : isMid ? 10 : 5.5) / scale, x = origin.x + dir.x * along, y = origin.y + dir.y * along;
    parts.push(`M${x.toFixed(2)} ${y.toFixed(2)}l${(normal.x * length).toFixed(2)} ${(normal.y * length).toFixed(2)}`);
    if (labels && isMajor && (value !== 0 || !skipZero)) text.push(<text key={`${keyPrefix}${i}`} x={x + normal.x * labelOffset} y={y + normal.y * labelOffset} fontSize={10.5 / scale} textAnchor="middle" dominantBaseline="central">{formatRulerNumber(Math.abs(value))}</text>);
  }
  return { d: parts.join(''), text };
}

export function RulerOverlay({ guide, scale, pageWidth, pageHeight, unitsPerCm, language, measurementListener, onChange, onClose, onInkPointer }: {
  guide: RulerGuide; scale: number; pageWidth: number; pageHeight: number; unitsPerCm: number; language: 'ar' | 'en';
  measurementListener?: MutableRefObject<((measure: RulerMeasurement | null) => void) | null>;
  onChange: (guide: RulerGuide) => void; onClose: () => void;
  onInkPointer?: (kind: keyof InkPointerInput, event: globalThis.PointerEvent) => void;
}) {
  const root = useRef<HTMLDivElement>(null), current = useRef(guide); current.current = guide;
  const inking = useRef(new Set<number>()), contacts = useRef(new Map<number, Point>()), start = useRef<{ guide: RulerGuide; points: Point[]; mode: Mode } | null>(null);
  const [turning, setTurning] = useState(false), hideAngle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hideAngle.current), []);
  // The ruler stays for writing along it; its control bar shows only while the ruler is in use.
  const [menu, setMenu] = useState(true);
  useEffect(() => { setMenu(true); }, [guide.kind]);
  useEffect(() => {
    const press = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (root.current?.contains(event.target)) { if (event.pointerType !== 'pen' || event.target.closest('[data-ruler-action]')) setMenu(true); return; }
      if (root.current?.closest('[data-note-paper-stage]')?.parentElement?.contains(event.target)) setMenu(false);
    };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, []);
  const [measurement, setMeasurement] = useState<RulerMeasurement | null>(null);
  useEffect(() => { if (!measurementListener) return; measurementListener.current = setMeasurement; return () => { measurementListener.current = null; }; }, [measurementListener]);
  const clip = useId(), ar = language === 'ar', long = isLongRuler(guide.kind), imperial = guide.kind === 'inch';
  const geometry = rulerGeometry(guide, scale, pageWidth, pageHeight), h = guide.size / 2, T = geometry.thickness;
  const localPoint = (event: PointerEvent<HTMLDivElement>): Point => {
    const rect = root.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * pageWidth / rect.width, y: (event.clientY - rect.top) * pageHeight / rect.height };
  };
  const publish = (value: RulerGuide, snap = false) => { current.current = fitRuler(snap ? { ...value, angle: snapRulerAngle(value.angle) } : value, pageWidth, pageHeight); onChange(current.current); };
  const reset = (mode: Mode = 'move') => { start.current = contacts.current.size ? { guide: { ...current.current }, points: [...contacts.current.values()], mode } : null; };
  const showAngle = (on: boolean) => { clearTimeout(hideAngle.current); if (on) setTurning(true); else hideAngle.current = setTimeout(() => setTurning(false), 900); };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    const action = (event.target as Element).closest('[data-ruler-action]')?.getAttribute('data-ruler-action');
    if (action === 'close') return;
    // A pen always writes; a mouse inside a set square's cut-out writes along its inner edges.
    if (!action && (event.pointerType === 'pen' || (event.pointerType === 'mouse' && event.button === 0 && inRulerCutOut(guide, scale, localPoint(event))))) { inking.current.add(event.pointerId); onInkPointer?.('down', event.nativeEvent); event.preventDefault(); event.stopPropagation(); return; }
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); contacts.current.set(event.pointerId, localPoint(event));
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Synthetic pointers cannot capture. */ }
    const mode = contacts.current.size > 1 ? 'move' : action === 'rotate' || action === 'resize' ? action : 'move';
    reset(mode); if (contacts.current.size > 1 || mode === 'rotate') showAngle(true);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'pen' && !inking.current.has(event.pointerId) && !contacts.current.has(event.pointerId)) onInkPointer?.('move', event.nativeEvent);
    if (inking.current.has(event.pointerId) && (event.buttons || event.pointerType === 'pen')) { onInkPointer?.('move', event.nativeEvent); event.preventDefault(); event.stopPropagation(); return; }
    if (!contacts.current.has(event.pointerId)) return;
    event.preventDefault(); event.stopPropagation(); contacts.current.set(event.pointerId, localPoint(event));
    const initial = start.current; if (!initial) return;
    const points = [...contacts.current.values()];
    if (points.length > 1) { publish(transformRuler(initial.guide, initial.points, points, !long), true); return; }
    if (initial.mode === 'move') { publish(transformRuler(initial.guide, initial.points, points)); return; }
    const center = initial.guide, a = initial.points[0], b = points[0];
    if (initial.mode === 'rotate') publish({ ...center, angle: center.angle + (Math.atan2(b.y - center.y, b.x - center.x) - Math.atan2(a.y - center.y, a.x - center.x)) * 180 / Math.PI }, true);
    else publish({ ...center, size: center.size * Math.hypot(b.x - center.x, b.y - center.y) / Math.max(1, Math.hypot(a.x - center.x, a.y - center.y)) });
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (inking.current.delete(event.pointerId)) { onInkPointer?.(event.type === 'pointercancel' ? 'cancel' : 'up', event.nativeEvent); event.stopPropagation(); }
    if (contacts.current.has(event.pointerId)) { contacts.current.delete(event.pointerId); reset(); event.stopPropagation(); if (contacts.current.size < 2) showAngle(false); }
  };

  const unit = unitsPerCm * (imperial ? 2.54 : 1), marks: { d: string; text: ReactNode[] }[] = [];
  if (long) {
    const span = geometry.half / unit;
    marks.push(scaleMarks({ origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, normal: { x: 0, y: 1 }, from: -span, to: span, unit, scale, imperial, labelOffset: T / 2, keyPrefix: 't' }));
    marks.push(scaleMarks({ origin: { x: 0, y: T }, dir: { x: 1, y: 0 }, normal: { x: 0, y: -1 }, from: -span, to: span, unit, scale, imperial, labelOffset: 0, keyPrefix: 'b', labels: false }));
  } else if (isTriangle(guide.kind)) {
    const rise = geometry.rise ?? guide.size, inset = 25 / scale;
    marks.push(scaleMarks({ origin: { x: -h, y: 0 }, dir: { x: 1, y: 0 }, normal: { x: 0, y: -1 }, from: 0, to: guide.size / unit, unit, scale, imperial: false, labelOffset: inset, keyPrefix: 'x', skipZero: true }));
    marks.push(scaleMarks({ origin: { x: -h, y: 0 }, dir: { x: 0, y: -1 }, normal: { x: 1, y: 0 }, from: 0, to: rise / unit, unit, scale, imperial: false, labelOffset: inset, keyPrefix: 'y', skipZero: true }));
  } else {
    const span = (h * 1.06) / unitsPerCm;
    marks.push(scaleMarks({ origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, normal: { x: 0, y: 1 }, from: -span, to: span, unit: unitsPerCm, scale, imperial: false, labelOffset: Math.min(T * .62, 26 / scale), keyPrefix: 'p' }));
  }
  const degrees = guide.kind === 'protractor' ? Array.from({ length: 181 }, (_, i) => {
    const a = -i * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), tick = (i % 10 === 0 ? .1 : i % 5 === 0 ? .065 : .04) * h;
    const path = `M${(cos * h).toFixed(2)} ${(sin * h).toFixed(2)}L${(cos * (h - tick)).toFixed(2)} ${(sin * (h - tick)).toFixed(2)}`;
    const label = i % 10 === 0 && i > 0 && i < 180 ? [h * .83, h * .7].map((radius, ring) => <text key={`${i}:${ring}`} x={cos * radius} y={sin * radius} fontSize={(ring ? 8.5 : 10) / scale} textAnchor="middle" dominantBaseline="central" transform={`rotate(${90 - i} ${cos * radius} ${sin * radius})`} fillOpacity={ring ? .7 : 1}>{ring ? 180 - i : i}</text>) : null;
    return { path, label };
  }) : [];
  const angleText = `${Math.round(long ? ((guide.angle % 180) + 180) % 180 : guide.angle) % 360}°`;
  const badgeAt = rulerWorld(long ? { x: 0, y: T / 2 } : isTriangle(guide.kind) ? { x: -h * .35, y: -(geometry.rise ?? guide.size) * .25 } : { x: 0, y: -h * .25 }, guide);
  // Keep the control bar clear of the body however the tool is turned.
  const handle = rulerWorld({ x: 0, y: (long ? T : guide.kind === 'protractor' ? T : 0) + (34 + 74 * Math.abs(Math.sin(guide.angle * Math.PI / 180))) / scale }, guide);
  const actions: [Mode | 'close', typeof Move, string][] = [['move', Move, ar ? 'تحريك المسطرة' : 'Move ruler'], ['rotate', RotateCw, ar ? 'تدوير المسطرة' : 'Rotate ruler'], ...(long ? [] : [['resize', Maximize2, ar ? 'تغيير حجم المسطرة' : 'Resize ruler']] as [Mode, typeof Move, string][]), ['close', X, ar ? 'إخفاء المسطرة' : 'Hide ruler']];
  const measured = measurement && rulerMeasure(measurement.constraint, measurement.from, measurement.to);
  const measuredText = measured ? measured.kind === 'angle' ? `${Math.round(measured.value)}°` : `${formatRulerNumber(measured.value / unit)} ${imperial ? ar ? 'بوصة' : 'in' : ar ? 'سم' : 'cm'}` : '';
  const hit = long ? `M${-geometry.half} ${10 / scale} H${geometry.half} V${T - 10 / scale} H${-geometry.half} Z` : geometry.outline; // the cut-out stays grabbable for fingers; a stylus still writes through it
  return <div ref={root} className={s.rulerOverlay} data-note-ruler={guide.kind} data-note-ruler-handle data-ruler-x={guide.x} data-ruler-y={guide.y} data-ruler-size={guide.size} data-ruler-angle={guide.angle} onPointerDown={down} onPointerMove={move} onPointerLeave={event => { if (event.pointerType === 'pen') onInkPointer?.('leave', event.nativeEvent); }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
    <svg width="100%" height="100%" viewBox={`0 0 ${pageWidth} ${pageHeight}`} aria-hidden="true">
      <defs><clipPath id={clip} clipRule="evenodd"><path d={geometry.outline + geometry.hole} clipRule="evenodd" /></clipPath></defs>
      <g transform={`translate(${guide.x} ${guide.y}) rotate(${guide.angle})`}>
        <path d={geometry.outline + geometry.hole} fillRule="evenodd" fill="#ffffff" fillOpacity=".34" stroke={INK} strokeOpacity=".3" strokeWidth={1 / scale} />
        <g clipPath={`url(#${clip})`} fill={INK} stroke={INK} strokeOpacity=".72" strokeWidth={.8 / scale}>
          {marks.map((mark, index) => <path key={index} d={mark.d} fill="none" />)}
          {degrees.length > 0 && <path d={degrees.map(item => item.path).join('')} fill="none" />}
          {guide.kind === 'protractor' && <path d={`M${-9 / scale} 0H${9 / scale}M0 ${-9 / scale}V${9 / scale}`} strokeOpacity=".9" fill="none" />}
          <g stroke="none" fillOpacity=".88">{marks.flatMap(mark => mark.text)}{degrees.map(item => item.label)}</g>
        </g>
        <path d={hit} fillRule="evenodd" data-ruler-body fill="transparent" style={{ pointerEvents: 'all', touchAction: 'none', cursor: 'move' }} />
      </g>
    </svg>
    {turning && <output className={s.rulerBadge} style={{ left: badgeAt.x * scale, top: badgeAt.y * scale }} data-note-ruler-angle>{angleText}</output>}
    {measuredText && measurement && <output className={s.rulerBadge} style={{ left: measurement.to.x * scale, top: measurement.to.y * scale - 34 }} data-note-ruler-measure dir={ar ? 'rtl' : 'ltr'}>{measuredText}</output>}
    {menu && <div className={s.rulerHandles} style={{ left: Math.max(98, Math.min(pageWidth * scale - 98, handle.x * scale)), top: Math.max(24, Math.min(pageHeight * scale - 24, handle.y * scale)) }}>
      {actions.map(([action, Icon, label]) => <button key={action} type="button" data-ruler-action={action} aria-label={label} title={label} onClick={action === 'close' ? onClose : undefined} onKeyDown={event => {
        const delta = ({ ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] } as Record<string, number[]>)[event.key];
        if (!delta) return; event.preventDefault(); event.stopPropagation();
        if (action === 'rotate') publish({ ...guide, angle: guide.angle + (delta[0] || delta[1]) / 10 * (event.shiftKey ? 15 : 1) });
        else if (action === 'resize') publish({ ...guide, size: guide.size + (delta[0] || delta[1]) });
        else publish({ ...guide, x: guide.x + delta[0], y: guide.y + delta[1] });
      }}><Icon size={17} /></button>)}
    </div>}
  </div>;
}

/** Small outline of each tool for the ruler picker. */
export function RulerKindIcon({ kind }: { kind: RulerGuide['kind'] }) {
  const path = kind === 'straight' || kind === 'inch' ? 'M2 9h20v6H2zM6 9v2.5M10 9v2.5M14 9v2.5M18 9v2.5' : kind === 'triangle' ? 'M4 20V4l16 16zM8 16V12l4 4z' : kind === 'triangle60' ? 'M3 20V9l18 11zM6.5 17.2v-2.8l4.6 2.8z' : 'M2 17a10 10 0 0 1 20 0v2H2zM12 17v-2M7 17a5 5 0 0 1 10 0';
  return <svg width="26" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><path d={path} />{kind === 'inch' && <text x="12" y="7" fontSize="6" textAnchor="middle" fill="currentColor" stroke="none">in</text>}</svg>;
}
