'use client';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { NotesPaneModal } from '@/components/workspace/StudyWorkspace';
import { hexToHsv, hsvToHex, isNoteColor } from '@/lib/notes/colors';
import { notesCopy } from '@/lib/notes/copy';
import s from './notes.module.css';

const themeNames = ['--n-panel', '--n-ink', '--n-muted', '--n-line', '--n-soft', '--n-accent'];
/** The Notes colour variables of the control that opened a floating surface, so it matches that pane's theme. */
export function notesTheme(anchor: Element): { theme: CSSProperties; dark: boolean } {
  const style = getComputedStyle(anchor);
  const defaults = ['--color-surface', '--color-ink', '--color-muted', '--color-border', '--color-canvas', '--color-primary'];
  return { theme: Object.fromEntries(themeNames.map((name, index) => [name, style.getPropertyValue(name).trim() || `var(${defaults[index]})`])) as CSSProperties, dark: style.colorScheme === 'dark' };
}

/** One rainbow entry point for custom colours everywhere in Notes. */
export function NoteColorButton({ value, label, language, onChange }: {
  value: string; label: string; language: 'ar' | 'en'; onChange: (value: string) => void;
}) {
  const [dialog, setDialog] = useState<ReturnType<typeof notesTheme> | null>(null);
  return <><button type="button" className={s.colorTrigger} aria-label={label} title={label} data-note-color-trigger onClick={event => setDialog(notesTheme(event.currentTarget))}><span className={s.rainbowSwatch} aria-hidden="true" /></button>
    <NoteColorDialog open={!!dialog} value={value} label={label} language={language} theme={dialog?.theme ?? {}} dark={dialog?.dark ?? false} onConfirm={onChange} onClose={() => setDialog(null)} />
  </>;
}

/** The colour wheel dialog. It edits one colour and hands it back; the caller decides where it is stored. */
export function NoteColorDialog({ open, value, label, language, theme, dark, onConfirm, onClose, onRemove }: {
  open: boolean; value: string; label: string; language: 'ar' | 'en'; theme: CSSProperties; dark: boolean;
  onConfirm: (value: string) => void; onClose: () => void; onRemove?: () => void;
}) {
  const t = notesCopy(language);
  const [hsv, setHsv] = useState<[number, number, number]>([0, 0, 1]), [hex, setHex] = useState(value);
  const wheel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) { setHsv(hexToHsv(value)); setHex(value); } }, [open, value]);
  const set = (next: [number, number, number]) => { setHsv(next); setHex(hsvToHex(...next)); };
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = wheel.current!.getBoundingClientRect(), radius = bounds.width / 2;
    const x = (event.clientX - bounds.left - radius) / radius, y = (event.clientY - bounds.top - radius) / radius;
    set([(Math.atan2(y, x) * 180 / Math.PI + 360) % 360, Math.min(1, Math.hypot(x, y)), hsv[2]]);
  };
  return <NotesPaneModal open={open} onClose={onClose} title={label} tone={dark ? 'notes' : undefined}>{() => <>
    <div data-note-color-picker className={s.colorPicker} style={theme} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <div ref={wheel} data-note-color-wheel className={s.colorWheel} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv[0])} aria-valuetext={language === 'ar' ? `درجة اللون ${Math.round(hsv[0])}، التشبع ${Math.round(hsv[1] * 100)}%` : `Hue ${Math.round(hsv[0])}, saturation ${Math.round(hsv[1] * 100)}%`} style={{ filter: `brightness(${hsv[2]})` }} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') set([(hsv[0] + (event.key === 'ArrowRight' ? 5 : 355)) % 360, hsv[1], hsv[2]]);
        else set([hsv[0], event.key === 'Home' ? 0 : event.key === 'End' ? 1 : Math.max(0, Math.min(1, hsv[1] + (event.key === 'ArrowUp' ? .05 : -.05))), hsv[2]]);
      }} onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); pick(event); }} onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event); }}>
        <span className={s.colorWheelHandle} style={{ left: `${50 + 50 * hsv[1] * Math.cos(hsv[0] * Math.PI / 180)}%`, top: `${50 + 50 * hsv[1] * Math.sin(hsv[0] * Math.PI / 180)}%` }} />
      </div>
      <label>{language === 'ar' ? 'درجة الإضاءة' : 'Brightness'}<input aria-label={language === 'ar' ? 'درجة الإضاءة' : 'Brightness'} type="range" min="0" max="100" value={Math.round(hsv[2] * 100)} onChange={event => set([hsv[0], hsv[1], Number(event.target.value) / 100])} /></label>
      <label>{language === 'ar' ? 'رمز اللون' : 'Color code'}<input type="text" aria-label={language === 'ar' ? 'رمز اللون' : 'Color code'} dir="ltr" maxLength={7} value={hex} onChange={event => { setHex(event.target.value); if (isNoteColor(event.target.value)) setHsv(hexToHsv(event.target.value)); }} /></label>
      <div className={s.colorDialogActions}>
        {onRemove && <button type="button" className={s.colorRemove} onClick={() => { onRemove(); onClose(); }}><Trash2 size={17} aria-hidden="true" />{t.removePresetColor}</button>}
        <button type="button" className={s.colorConfirm} disabled={!isNoteColor(hex)} onClick={() => { onConfirm(hex.toLowerCase()); onClose(); }}><span style={{ background: isNoteColor(hex) ? hex : value }} /><Check size={19} />{language === 'ar' ? 'تأكيد اللون' : 'Confirm color'}</button>
      </div>
    </div>
  </>}</NotesPaneModal>;
}
