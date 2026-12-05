'use client';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { notesTheme } from './NoteColorPicker';
import { notesCopy } from '@/lib/notes/copy';
import s from './notes.module.css';

/** A small editor that opens beside a toolbar preset and stays inside the window. */
export function PresetPopover({ anchor, label, language, onClose, children }: {
  anchor: RefObject<HTMLElement | null>; label: string; language: 'ar' | 'en'; onClose: () => void; children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties | null>(null);
  const close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => {
    const onClose = () => close.current();
    const place = () => {
      const target = anchor.current, box = panel.current;
      if (!target) return onClose();
      const rect = target.getBoundingClientRect(), view = window.visualViewport;
      const left0 = (view?.offsetLeft ?? 0) + 8, top0 = (view?.offsetTop ?? 0) + 8;
      const right = left0 + (view?.width ?? window.innerWidth) - 16, bottom = top0 + (view?.height ?? window.innerHeight) - 16;
      const width = Math.min(260, right - left0), height = box?.offsetHeight ?? 120;
      const top = rect.bottom + 8 + height <= bottom ? rect.bottom + 8 : Math.max(top0, rect.top - height - 8);
      const left = Math.max(left0, Math.min(right - width, rect.left + rect.width / 2 - width / 2));
      setStyle({ ...notesTheme(target).theme, width, left, top });
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) onClose();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); anchor.current?.focus(); } };
    place();
    const frame = requestAnimationFrame(place);
    window.addEventListener('resize', place); document.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', place); document.removeEventListener('scroll', place, true); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true); };
  }, [anchor]);
  useLayoutEffect(() => { if (style) panel.current?.querySelector<HTMLElement>('input, button')?.focus(); }, [style !== null]);
  return createPortal(<div ref={panel} role="dialog" aria-label={label} data-note-text-format data-note-color-picker className={s.presetPopover} dir={language === 'ar' ? 'rtl' : 'ltr'} style={style ?? { visibility: 'hidden', left: 0, top: 0 }}>
    <strong>{label}</strong>{children}
  </div>, document.body);
}

/** A number field with a slider and step buttons, used for every size a preset holds. */
export function SizeEditor({ value, min, max, step, label, language, onChange }: {
  value: number; min: number; max: number; step: number; label: string; language: 'ar' | 'en'; onChange: (value: number) => void;
}) {
  const clamp = (next: number) => Number((Math.round(Math.min(max, Math.max(min, next)) / step) * step).toFixed(2));
  const { decrease, increase } = notesCopy(language);
  return <div className={s.sizeEditor}>
    <button type="button" aria-label={decrease} disabled={value <= min} onClick={() => onChange(clamp(value - step * (step < 1 ? 5 : 1)))}>−</button>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={event => onChange(clamp(Number(event.target.value)))} />
    <input type="number" aria-label={label} min={min} max={max} step={step} value={Number(value.toFixed(1))} onChange={event => { const next = Number(event.target.value); if (Number.isFinite(next) && next >= min && next <= max) onChange(clamp(next)); }} />
    <button type="button" aria-label={increase} disabled={value >= max} onClick={() => onChange(clamp(value + step * (step < 1 ? 5 : 1)))}>+</button>
  </div>;
}
