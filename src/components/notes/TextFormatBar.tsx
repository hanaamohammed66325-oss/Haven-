'use client';
import type { NoteText } from '@/lib/notes/types';
import type { TextPreferences } from '@/lib/notes/preferenceDefaults';
import { FontPresets } from './FontPresets';
import { ColorPresets } from './ColorPresets';
import { notesCopy } from '@/lib/notes/copy';
import s from './notes.module.css';
import type { RefObject } from 'react';

export function TextFormatBar({ scope, language, value, onChange, boundary }: { scope: string; language: 'ar' | 'en'; value: TextPreferences & { fontSize: number; color: string }; onChange: (change: Partial<NoteText>) => void; boundary?: RefObject<HTMLDivElement | null> }) {
  const t = notesCopy(language);
  const restoreWriting = () => requestAnimationFrame(() => boundary?.current?.querySelector<HTMLTextAreaElement>('[data-note-inline-text] textarea')?.focus({ preventScroll: true }));
  return <div className={s.floatingTextFormat} data-note-text-format onPointerDown={event => { if ((event.target as Element).closest('button')) event.preventDefault(); }}>
    <FontPresets scope={scope} language={language} boundary={boundary} value={value.fontFamily} onChange={fontFamily => { onChange({ fontFamily }); restoreWriting(); }} size={value.fontSize} onSizeChange={fontSize => onChange({ fontSize })} />
    <ColorPresets scope={scope} tool="text" language={language} label={t.color} value={value.color} onChange={color => { onChange({ color }); restoreWriting(); }} />
    {(['bold','italic','underline','strikethrough'] as const).map((style,index) => <button type="button" key={style} aria-label={t[style]} aria-pressed={value[style]} onClick={() => onChange({ [style]: !value[style] })}>{['B','I','U','S'][index]}</button>)}
    <select aria-label={t.textAlignment} value={value.alignment} onChange={event => onChange({ alignment: event.target.value as NoteText['alignment'] })}><option value="auto">{t.alignAuto}</option><option value="left">{t.alignLeft}</option><option value="center">{t.alignCenter}</option><option value="right">{t.alignRight}</option></select>
  </div>;
}
