'use client';

import { isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion, useIsPresent } from 'motion/react';
import { ArrowLeft, ChevronLeft, ChevronRight, Minus, PenTool, Plus, Settings2, type LucideIcon } from 'lucide-react';
import { Press } from '@/components/motion/Press';
import { ColorPresets } from './ColorPresets';
import { notesTheme } from './NoteColorPicker';
import { ToolSizePresets } from './ToolSizePresets';
import { notesCopy } from '@/lib/notes/copy';
import type { ColorPresetTool } from '@/lib/notes/preferenceDefaults';
import type { EraserMode, NoteTool, PenStyle } from '@/lib/notes/types';
import { setPencilPaletteRails, watchPencilPaletteHover, type PencilAnchor } from '@/lib/notes/nativePencil';
import { angleDelta, arcPath, clamp, isInPencilPaletteHoverCorridor, pencilPaletteLayout, polar } from './pencilPaletteLayout';
import s from './pencilPalette.module.css';

type ToolAction = { id: string; label: string; icon: LucideIcon; run?: () => void; selected?: boolean; disabled?: boolean };
type Layout = ReturnType<typeof pencilPaletteLayout>;
type Detail = 'home' | 'color' | 'size' | 'style' | 'opacity' | 'eraser-size';
type Drag = { id: number; x: number; y: number; angle: number; time: number; velocity: number; moved: boolean };
const isWritingTool = (id: string | null) => id === 'pen' || id === 'pencil' || id === 'highlighter';

function EraserModeIcon({ mode }: { mode: EraserMode }) {
  const kept = { precision: 'M2 17H8M16 17H22', standard: 'M2 17H5M19 17H22', stroke: '' }[mode];
  return <svg className={s.eraserModeIcon} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.25">
    <path d="M2 7H22" strokeLinecap="round" opacity=".63" />
    <path d="M2 17H22" strokeDasharray="1 2.5" opacity=".5" />
    {kept && <path d={kept} strokeLinecap="round" />}
  </svg>;
}

function Arc({ layout, items, label, ar, reducedMotion, secondary = false, origin, onScroll }: {
  layout: Layout; items: ReactNode[]; label: string; ar: boolean; reducedMotion: boolean; secondary?: boolean;
  origin?: { x: number; y: number }; onScroll?: () => void;
}) {
  const { x, y, extent, direction } = layout;
  const radius = secondary ? layout.secondaryRadius : layout.radius;
  const span = secondary ? layout.secondarySpan : layout.span;
  const capacity = secondary ? layout.secondaryCapacity : layout.capacity;
  const hasMore = items.length > capacity;
  const visible = hasMore ? capacity - 2 : capacity;
  const limit = hasMore ? items.length - visible : 0;
  const step = span / (capacity - 1);
  const [offset, setOffset] = useState(0);
  const position = useRef(0);
  const frame = useRef(0);
  const gesture = useRef<Drag | null>(null);
  const blockClick = useRef(false);
  const wheelAt = useRef(-Infinity);
  const style = origin ? { '--detail-x': origin.x - extent.left + 'px', '--detail-y': origin.y - extent.top + 'px' } as CSSProperties : undefined;

  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    cancelAnimationFrame(frame.current);
    position.current = clamp(position.current, 0, limit);
    setOffset(position.current);
  }, [limit]);

  const jump = (target: number) => {
    cancelAnimationFrame(frame.current);
    const to = clamp(Math.round(target), 0, limit), from = position.current;
    if (to === from || reducedMotion) { position.current = to; setOffset(to); return; }
    const start = performance.now();
    const tick = (now: number) => {
      const progress = clamp((now - start) / 175, 0, 1);
      position.current = from + (to - from) * (1 - (1 - progress) ** 3);
      setOffset(position.current);
      if (progress < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };
  const bearing = (event: PointerEvent) => Math.atan2(event.clientY - y, event.clientX - x);
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.target as Node) || event.button !== 0) return;
    event.stopPropagation();
    blockClick.current = false;
    if (!limit) return;
    cancelAnimationFrame(frame.current);
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
      angle: bearing(event), time: event.timeStamp, velocity: 0, moved: false };
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const input = gesture.current;
    if (!input || input.id !== event.pointerId) return;
    if (!input.moved) {
      if (Math.hypot(event.clientX - input.x, event.clientY - input.y) < 6) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      input.moved = true;
      blockClick.current = true;
      onScroll?.();
    }
    const angle = bearing(event), delta = -angleDelta(input.angle, angle) / step;
    input.velocity = .55 * input.velocity + .45 * delta / Math.max(1, event.timeStamp - input.time);
    input.angle = angle;
    input.time = event.timeStamp;
    position.current = clamp(position.current + delta, 0, limit);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setOffset(position.current));
  };
  const release = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const input = gesture.current;
    if (!input || input.id !== event.pointerId) return;
    gesture.current = null;
    if (!input.moved) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const velocity = cancelled || event.timeStamp - input.time > 100 || reducedMotion ? 0 : input.velocity;
    jump(position.current + clamp(velocity * 115, -2.5, 2.5));
  };
  const navigate = (delta: number) => { onScroll?.(); jump(position.current + delta); };
  const slot = (key: string, at: number, child: ReactNode, hidden = false, opacity = 1) => {
    const point = polar(radius, direction - span / 2 + step * at);
    return <span key={key} className={s.slot} data-slot-hidden={hidden || undefined}
      aria-hidden={hidden || undefined} inert={hidden || undefined}
      style={{ left: point.x - extent.left, top: point.y - extent.top, opacity }}>{child}</span>;
  };
  const previous = ar ? 'السابق' : 'Previous', next = ar ? 'التالي' : 'Next';
  const start = hasMore ? 1 : Math.max(0, (capacity - items.length) / 2);
  const shown = clamp(offset, 0, limit);
  const path = arcPath(radius, direction, span);
  return <div className={secondary ? [s.arc, s.details].join(' ') : s.arc} data-pencil-arc={secondary ? 'context' : 'tools'}
    data-pencil-offset={shown}
    role="group" aria-label={label} style={style}
    onPointerDown={press} onPointerMove={drag} onPointerUp={release} onPointerCancel={event => release(event, true)}
    onLostPointerCapture={event => {
      // Touch initially captures the button. The loss from transferring that
      // capture to this rail bubbles here before the rail captures the pointer.
      if (event.target === event.currentTarget) release(event, true);
    }}
    onClickCapture={event => {
      if (event.detail && blockClick.current) { blockClick.current = false; event.preventDefault(); event.stopPropagation(); }
    }}
    onWheel={event => {
      if (!hasMore || event.timeStamp - wheelAt.current < 90) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (delta) { wheelAt.current = event.timeStamp; navigate(Math.sign(delta)); }
    }}
    onKeyDown={event => {
      if (!hasMore || !event.currentTarget.contains(event.target as Node)) return;
      const delta = ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[event.key];
      if (delta) { event.preventDefault(); navigate(delta); }
    }}>
    <svg className={s.track} viewBox={[extent.left, extent.top, extent.right - extent.left, extent.bottom - extent.top].join(' ')} aria-hidden="true">
      <path className={s.railEdge} d={path} />
      <path className={s.rail} d={path} />
    </svg>
    {hasMore && slot('previous', 0, <Press lift="none" className={s.step} aria-label={previous} title={previous} disabled={shown < .025} onClick={() => navigate(-1)}><ChevronLeft size={16} style={{ rotate: direction - span / 2 + Math.PI / 2 + 'rad' }}/></Press>)}
    {items.map((child, index) => {
      const at = index - shown;
      const outside = hasMore ? Math.max(0, -at, at - visible + 1) : 0;
      if (outside >= .35) return null;
      const key = isValidElement(child) ? child.key : null;
      return slot('item-' + (key ?? index), start + (hasMore ? clamp(at, 0, visible - 1) : at), child, outside > 0, 1 - outside / .35);
    })}
    {hasMore && slot('next', capacity - 1, <Press lift="none" className={s.step} aria-label={next} title={next} disabled={shown > limit - .025} onClick={() => navigate(1)}><ChevronRight size={16} style={{ rotate: direction + span / 2 + Math.PI / 2 + 'rad' }}/></Press>)}
  </div>;
}

export function PencilPalette({ anchor, boundary, toolbar, scope, language, tool, presetTool, color, width, penStyle, choosePenStyle,
  actions, contexts, highlighter, eraser, changeColor, changeWidth, close, settings, reducedMotion }: {
  anchor: PencilAnchor | null; boundary: HTMLElement; toolbar: HTMLElement | null; scope: string; language: 'ar' | 'en'; tool: NoteTool;
  presetTool: ColorPresetTool | null; color: string; width: number; penStyle: PenStyle;
  choosePenStyle: (style: PenStyle) => void;
  actions: ToolAction[]; contexts: Record<string, ReactNode[]>;
  highlighter: { color: string; opacity: number; changeOpacity: (value: number) => void };
  eraser: { size: number; mode: EraserMode; changeSize: (value: number) => void; changeMode: (value: EraserMode) => void };
  changeColor: (value: string) => void; changeWidth: (value: number) => void;
  close: () => void; settings: () => void; reducedMotion: boolean;
}) {
  const t = notesCopy(language), ar = language === 'ar';
  const paletteLabel = ar ? 'لوحة أدوات القلم' : 'Pencil palette';
  const settingsLabel = ar ? 'إعدادات الأداة' : 'Tool settings';
  const present = useIsPresent();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const intent = useRef<{ target: string | null; timer: ReturnType<typeof setTimeout> } | null>(null);
  const detailOrigin = useRef<{ x: number; y: number } | undefined>(undefined);
  const trackHover = useRef<(point: PencilAnchor | null, element?: Element | null) => void>(() => {});
  const [layout, setLayout] = useState<Layout | null>(null);
  const [context, setContext] = useState<string | null>(() => isWritingTool(tool) || tool === 'eraser' ? tool : null);
  const [detail, setDetail] = useState<Detail>('home');
  const [theme, setTheme] = useState<ReturnType<typeof notesTheme> | null>(null);
  const hasContext = (key: string) => isWritingTool(key) || key === 'text' || key === 'eraser' || !!contexts[key];
  const showSecondary = context !== null && hasContext(context);
  const stopIntent = () => {
    clearTimeout(intent.current?.timer);
    intent.current = null;
  };
  const showContext = (next: string | null) => {
    stopIntent();
    if (next !== context) { setContext(next); setDetail('home'); }
  };
  const schedule = (next: string | null, delay: number, origin?: { x: number; y: number }) => {
    if (next === context) { stopIntent(); return; }
    if (intent.current?.target === next) return;
    stopIntent();
    const timer = setTimeout(() => {
      intent.current = null;
      if (document.querySelector('[data-note-color-picker], [data-note-preset-popover]')) return;
      detailOrigin.current = origin;
      showContext(next);
    }, delay);
    intent.current = { target: next, timer };
  };

  useLayoutEffect(() => {
    setTheme(notesTheme(boundary));
    const place = () => {
      const room = boundary.getBoundingClientRect(), view = window.visualViewport;
      const left = view?.offsetLeft ?? 0, top = view?.offsetTop ?? 0;
      const safe = {
        left: Math.max(room.left, left) + 10, top: Math.max(room.top, top) + 10,
        right: Math.min(room.right, left + (view?.width ?? innerWidth)) - 10,
        bottom: Math.min(room.bottom, top + (view?.height ?? innerHeight)) - 10,
      };
      const bar = toolbar?.getBoundingClientRect();
      if (bar?.width && toolbar?.dataset.dock === 'top' && safe.bottom - bar.bottom >= 220) safe.top = Math.max(safe.top, bar.bottom + 8);
      if (bar?.width && toolbar?.dataset.dock === 'bottom' && bar.top - safe.top >= 220) safe.bottom = Math.min(safe.bottom, bar.top - 8);
      const point = anchor ?? { clientX: (safe.left + safe.right) / 2, clientY: safe.top };
      setLayout(pencilPaletteLayout(point, safe));
    };
    const resize = new ResizeObserver(place);
    resize.observe(boundary);
    if (toolbar) resize.observe(toolbar);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    place();
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
    };
  }, [anchor, boundary, toolbar]);

  useEffect(() => {
    if (!present) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-note-color-picker], [role=dialog]')) return;
      if (event.target instanceof Node && !root.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[data-note-color-picker], [data-note-preset-popover]')) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
      clearTimeout(intent.current?.timer);
      intent.current = null;
    };
  }, [close, present]);

  trackHover.current = (point, element) => {
    if (!layout) return;
    if (!point) { schedule(null, 300); return; }
    const hit = element === undefined ? document.elementFromPoint(point.clientX, point.clientY) : element;
    const inside = hit && root.current?.contains(hit);
    const button = inside ? hit.closest<HTMLButtonElement>('[data-pencil-tool]') : null;
    const key = button?.dataset.pencilTool;
    if (button && key && hasContext(key)) {
      if (key === context) { stopIntent(); return; }
      if (intent.current?.target === key) return;
      const box = button.getBoundingClientRect();
      schedule(key, 135, { x: box.left + box.width / 2 - layout.x, y: box.top + box.height / 2 - layout.y });
      return;
    }
    // Only hover uses the space between the rails. The paper keeps receiving taps there.
    if (inside || (showSecondary && isInPencilPaletteHoverCorridor(layout, point.clientX, point.clientY))) {
      stopIntent();
      return;
    }
    schedule(null, 300);
  };
  useEffect(() => {
    if (!present) return;
    const move = (event: globalThis.PointerEvent) => {
      if (event.buttons || event.pointerType === 'touch') return;
      trackHover.current(event, event.target instanceof Element ? event.target : null);
    };
    const leave = (event: globalThis.PointerEvent) => {
      if (!event.relatedTarget && event.pointerType !== 'touch') trackHover.current(null);
    };
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerout', leave, { passive: true });
    const unwatch = watchPencilPaletteHover(point => trackHover.current(point));
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerout', leave);
      unwatch?.();
    };
  }, [present]);
  useEffect(() => {
    if (!present || !layout) return;
    const { x, y, direction, radius, span, secondaryRadius, secondarySpan } = layout;
    setPencilPaletteRails(x, y, direction, radius, span, showSecondary ? secondaryRadius : 0, secondarySpan);
  }, [layout, present, showSecondary]);

  if (!layout || !theme) return null;
  const { x, y, extent } = layout;
  const action = actions.find(entry => entry.id === context);
  const canEditInk = !!action && (isWritingTool(action.id) || action.id === 'text');
  const openDetail = (value: Detail) => {
    stopIntent();
    if (action?.id !== tool) action?.run?.();
    setDetail(value);
  };
  const goBack = <Press key="back" lift="soft" aria-label={ar ? 'رجوع' : 'Back'} title={ar ? 'رجوع' : 'Back'} onClick={() => setDetail('home')}><ArrowLeft size={17} /></Press>;
  const detailItems = (items: ReactNode[], add: ReactNode) => [goBack, add, ...items].filter(Boolean);
  const renderDetails = (items: ReactNode[]) => <Arc key={(context ?? '') + ':' + detail} layout={layout} secondary items={items}
    ar={ar} reducedMotion={reducedMotion} label={settingsLabel} origin={detailOrigin.current} />;
  const adjustment = ({ label, names, value, min, max, step, change, preview, suffix = '' }: {
    label: string; names: [string, string]; value: number; min: number; max: number; step: number;
    change: (value: number) => void; preview: ReactNode; suffix?: string;
  }) => renderDetails([
    goBack,
    <Press key="decrease" lift="soft" aria-label={names[0]} disabled={value <= min}
      onClick={() => change(clamp(value - step, min, max))}><Minus size={16} /></Press>,
    <output key="value" className={s.adjustmentFace} aria-label={label}>
      {preview}<span className={s.number} dir="ltr">{value}{suffix}</span>
    </output>,
    <Press key="increase" lift="soft" aria-label={names[1]} disabled={value >= max}
      onClick={() => change(clamp(value + step, min, max))}><Plus size={16} /></Press>,
  ]);

  const styles = ([
    ['fountain', t.fountainPen, 'M2 15 C8 15 7 5 12 7 S16 15 22 5'],
    ['ball', t.ballPen, 'M2 13 C7 5 10 6 13 11 S19 16 22 10'],
    ['brush', t.brushPen, 'M2 16 Q7 5 12 9 T22 5'],
  ] as const).map(([style, label, path]) => <Press key={style} lift="soft" aria-label={label}
    title={label} aria-pressed={penStyle === style} onClick={() => choosePenStyle(style)}>
    <svg viewBox="0 0 24 20" width="24" height="20" aria-hidden="true"><path d={path} fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth={style === 'brush' ? 2.5 : 1.5} /></svg>
  </Press>);

  const tools = actions.map(({ id: key, icon: Icon, label, run, selected, disabled }) => {
    const related = hasContext(key);
    const point = (node: HTMLElement) => {
      const box = node.getBoundingClientRect();
      return { x: box.left + box.width / 2 - x, y: box.top + box.height / 2 - y };
    };
    return <Press key={key} lift="soft" data-pencil-tool={key} data-context={context === key || undefined}
      aria-label={label} title={label} aria-pressed={selected} aria-expanded={related ? context === key : undefined}
      aria-controls={context === key ? id : undefined} disabled={disabled}
      onFocus={event => schedule(related ? key : null, 135, point(event.currentTarget))}
      onClick={event => {
        detailOrigin.current = point(event.currentTarget);
        run?.();
        showContext(related ? key : null);
        if (related && context === key) setDetail('home');
      }}><Icon size={20} /></Press>;
  });

  const colorLabel = t.presetColors, sizeLabel = t.presetSizes;
  const highlighterContext = context === 'highlighter';
  const highlightSample = <svg className={s.adjustmentGlyph} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 10H19M5 14H15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="1" y="6" width="22" height="12" rx="3" fill={highlighter.color} fillOpacity={highlighter.opacity} />
  </svg>;
  const eraserDiameter = eraser.mode === 'precision' ? eraser.size / 2 : eraser.size;
  const eraserSample = <svg className={s.adjustmentGlyph} viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r={3.5 + eraserDiameter * .08} fill="none" stroke="currentColor" strokeWidth="1.75" />
  </svg>;
  const eraserControls = ([['precision', t.precisionEraser], ['standard', t.standardEraser], ['stroke', t.strokeEraser]] as const)
    .map(([mode, label]) => <Press key={mode} lift="soft" aria-label={label} aria-pressed={eraser.mode === mode}
      onClick={() => { if (tool !== 'eraser') action?.run?.(); eraser.changeMode(mode); }}>
      <EraserModeIcon mode={mode} />
    </Press>);
  const inkSettings = [
    <Press key="color" lift="soft" data-pencil-detail="color" aria-label={colorLabel} title={highlighterContext ? undefined : colorLabel} onClick={() => openDetail('color')}>
      <span data-note-arc-swatch style={{ '--swatch': highlighterContext ? highlighter.color : action?.id === tool ? color : 'var(--n-accent)' } as CSSProperties}/></Press>,
    ...(action?.id !== 'text' ? [
      <Press key="size" lift="soft" data-pencil-detail="size" aria-label={sizeLabel} title={highlighterContext ? undefined : sizeLabel} onClick={() => openDetail('size')}>
        {highlighterContext ? <svg className={s.adjustmentGlyph} viewBox="0 0 24 24" aria-hidden="true">
          <g fill="currentColor"><circle cx="4" cy="12" r="1.5" /><circle cx="10.5" cy="12" r="2.5" /><circle cx="19" cy="12" r="4" /></g>
        </svg> : action?.id === tool ? <span className={s.number}>{Number(width.toFixed(1))}</span> : <span data-note-arc-size style={{ width: 8, height: 8 }}/>}</Press>,
    ] : []),
    ...(context === 'pen' ? [
      <Press key="style" lift="soft" data-pencil-detail="style" aria-label={ar ? 'نوع القلم' : 'Pen type'} title={ar ? 'نوع القلم' : 'Pen type'} onClick={() => openDetail('style')}><PenTool size={18}/></Press>,
    ] : []),
    ...(contexts[context ?? ''] ?? []),
    highlighterContext ? <Press key="opacity" lift="soft" data-pencil-detail="opacity" aria-label={t.opacity} onClick={() => openDetail('opacity')}>
      {highlightSample}
    </Press> : <Press key="advanced" lift="soft" aria-label={settingsLabel} title={settingsLabel} onClick={() => {
      if (action?.id !== tool) action?.run?.();
      settings();
    }}><Settings2 size={18}/></Press>,
  ];

  const placement = {
    ...theme.theme, colorScheme: theme.dark ? 'dark' : 'light',
    left: x + extent.left, top: y + extent.top, width: extent.right - extent.left, height: extent.bottom - extent.top,
    transformOrigin: (-extent.left) + 'px ' + (-extent.top) + 'px',
  };
  return createPortal(<motion.div ref={root} className={s.palette} role="region" aria-label={paletteLabel}
    data-note-pencil-palette data-pencil-context={context ?? undefined} data-closing={!present || undefined} dir={ar ? 'rtl' : 'ltr'}
    style={placement} initial={reducedMotion ? false : { opacity: 0, scale: .96 }}
    animate={{ opacity: 1, scale: 1 }} exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: .97 }}
    transition={{ opacity: { duration: reducedMotion ? 0 : .14 }, scale: { type: 'spring', stiffness: 430, damping: 34 } }}>
    <Arc layout={layout} items={tools} label={t.tools} ar={ar} reducedMotion={reducedMotion} onScroll={() => showContext(null)} />
    {context && <div id={id}>
      {canEditInk && detail === 'color' && presetTool ? <ColorPresets key={presetTool} scope={scope} tool={presetTool} value={color}
        onChange={changeColor} language={language} layout={(items, add) => renderDetails(detailItems(items, add))} />
        : canEditInk && detail === 'size' && (tool === 'pen' || tool === 'pencil' || tool === 'highlighter') ? <ToolSizePresets key={tool} scope={scope} tool={tool} width={width}
          onChange={changeWidth} language={language} layout={(items, add) => renderDetails(detailItems(items, add))} />
        : canEditInk && detail === 'style' ? renderDetails([goBack, ...styles])
        : highlighterContext && detail === 'opacity' ? adjustment({ label: t.opacity, names: ar ? ['خفض الشفافية', 'زيادة الشفافية'] : ['Decrease opacity', 'Increase opacity'],
          value: Math.round(highlighter.opacity * 100), min: 0, max: 100, step: 5, change: value => highlighter.changeOpacity(value / 100), preview: highlightSample, suffix: '%' })
        : canEditInk ? renderDetails(inkSettings)
        : context === 'eraser' && detail === 'eraser-size' ? adjustment({ label: t.eraserSize, names: ar ? ['تصغير الممحاة', 'تكبير الممحاة'] : ['Decrease eraser size', 'Increase eraser size'],
          value: eraser.size, min: 4, max: 80, step: 4, change: eraser.changeSize, preview: eraserSample })
        : context === 'eraser' ? renderDetails([...eraserControls,
          <Press key="eraser-size" lift="soft" data-pencil-detail="eraser-size" aria-label={t.eraserSize} onClick={() => openDetail('eraser-size')}>
            {eraserSample}
          </Press>])
        : contexts[context]?.length ? renderDetails(contexts[context]) : null}
    </div>}
  </motion.div>, document.body);
}
