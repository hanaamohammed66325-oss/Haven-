'use client';
// Havi's settings. His moments are never listed here, so each one stays a surprise.
import { useState } from 'react';
import { notesCopy } from '@/lib/notes/copy';
import { useHaviPreferences, type HaviPreferences } from './HaviNotesCompanion';
import s from './notes.module.css';

/** Small pixel Havi for the footer button, drawn to sit beside the line icons. */
export function HaviIcon({ size = 20 }: { size?: number | string }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" aria-hidden="true">
    <path d="M4 16.5V11a6 6 0 0 1 12 0v5.5Z" /><path d="M6.5 16.5v1.5M13.5 16.5v1.5" strokeLinecap="round" />
    <circle cx="10" cy="4" r="1.2" fill="currentColor" stroke="none" /><rect x="7.2" y="10" width="1.6" height="2" fill="currentColor" stroke="none" /><rect x="11.2" y="10" width="1.6" height="2" fill="currentColor" stroke="none" />
  </svg>;
}

export function HaviNotesPanel({ scope, language }: { scope: string; language: 'ar' | 'en' }) {
  const t = notesCopy(language), { value, update, calm, deviceCalm } = useHaviPreferences(scope);
  const [failed, setFailed] = useState(false);
  if (!value) return null;
  const save = (patch: Partial<HaviPreferences>) => setFailed(!update(patch));
  return <div className={s.haviPanel}>
    <section aria-labelledby="havi-mode">
      <h3 id="havi-mode">{t.haviModeTitle}</h3>
      <div className={s.haviModes} role="radiogroup" aria-labelledby="havi-mode">
        {([['calm', t.haviCalm, t.haviCalmHint], ['normal', t.haviNormal, t.haviNormalHint]] as const).map(([mode, label, hint]) =>
          <button key={mode} type="button" role="radio" aria-checked={calm === (mode === 'calm')} className={s.haviOption} onClick={() => save({ mode })}>
            <strong>{label}</strong><small>{hint}</small>
          </button>)}
      </div>
      {value.mode === 'auto' && deviceCalm && <p className={s.haviNote}>{t.haviAutoNote}</p>}
    </section>
    <label className={s.haviSwitch}>
      <span><strong>{t.haviDrawing}</strong><small>{t.haviDrawingHint}</small></span>
      <input type="checkbox" role="switch" checked={value.drawing} onChange={event => save({ drawing: event.target.checked })} />
    </label>
    <label className={s.haviSwitch}>
      <span><strong>{t.haviShow}</strong><small>{t.haviHideHint}</small></span>
      <input type="checkbox" role="switch" checked={!value.hidden} onChange={event => save({ hidden: !event.target.checked })} />
    </label>
    {failed && <p className={s.haviNote} role="alert">{t.haviPreferenceError}</p>}
  </div>;
}
