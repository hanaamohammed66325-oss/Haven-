'use client';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { loadNoteFont, noteFontFamily, WRITING_FONTS, type NoteFontFamily } from '@/lib/notes/fonts';
import { readNotesPreferences } from '@/lib/notes/notesPreferences';
import { notesCopy } from '@/lib/notes/copy';
import { PresetPopover, SizeEditor } from './PresetPopover';
import { WritingFontPicker } from './WritingFontPicker';
import s from './notes.module.css';
import { usePresetScroll } from './usePresetScroll';

const SHOWN = 3;

function favouriteFonts(scope: string, language: 'ar' | 'en', value: NoteFontFamily) {
  const t = notesCopy(language), prefs = readNotesPreferences(scope), order = prefs.fontOrder ?? [];
  const all: { id: NoteFontFamily; title: string }[] = [...WRITING_FONTS, ...(prefs.importedFonts ?? []), { id: 'sans', title: t.fontSans }, { id: 'serif', title: t.fontSerif }, { id: 'mono', title: t.fontMono }];
  const rank = (id: string, index: number) => order.includes(id) ? order.indexOf(id) : order.length + index;
  const sorted = all.map((font, index) => ({ font, rank: rank(font.id, index) })).sort((a, b) => a.rank - b.rank).map(entry => entry.font);
  const shown = sorted.slice(0, SHOWN);
  const current = sorted.find(font => font.id === value);
  if (current && !shown.some(font => font.id === value)) shown[SHOWN - 1] = current;
  return shown;
}

/**
 * The student's first fonts, in their own order, beside the text tools. Tapping the chosen font
 * again edits its size; "All fonts" opens the full list, where the order is changed.
 */
export function FontPresets({ scope, language, value, onChange, size, onSizeChange, boundary }: {
  scope: string; language: 'ar' | 'en'; value: NoteFontFamily; onChange: (font: NoteFontFamily) => void;
  size: number; onSizeChange: (size: number) => void; boundary?: RefObject<HTMLDivElement | null>;
}) {
  const t = notesCopy(language);
  const [fonts, setFonts] = useState(() => favouriteFonts(scope, language, value));
  const [editing, setEditing] = useState(false);
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const refresh = () => setFonts(favouriteFonts(scope, language, value));
    refresh();
    window.addEventListener('haven-notes-fonts-change', refresh);
    return () => window.removeEventListener('haven-notes-fonts-change', refresh);
  }, [scope, language, value]);
  useEffect(() => { for (const font of fonts) void loadNoteFont(scope, font.id).catch(() => {}); }, [scope, fonts]);
  // The bundled handwriting fonts are Latin only, so Arabic letters would fall back and look alike.
  const sample = (id: NoteFontFamily) => language === 'ar' && !WRITING_FONTS.some(font => font.id === id) ? 'أب' : 'Aa';
  const current = fonts.find(font => font.id === value);
  const scroll = usePresetScroll(`${value}:${fonts.map(font=>font.id).join(',')}`);
  return <div ref={scroll} className={s.fontPresets} role="group" aria-label={t.presetFonts}>
    {fonts.map(font => {
      const chosen = font.id === value;
      return <button key={font.id} ref={chosen ? selectedButton : undefined} type="button" aria-pressed={chosen} aria-expanded={chosen ? editing : undefined}
        aria-label={chosen ? `${t.fontSizeOf} ${font.title}: ${size}` : font.title} title={font.title}
        onPointerDown={event => event.preventDefault()}
        onClick={() => { if (chosen) setEditing(!editing); else { setEditing(false); void loadNoteFont(scope, font.id).then(() => onChange(font.id), () => {}); } }}>
        <span style={{ fontFamily: noteFontFamily(font.id) }}>{sample(font.id)}</span>{chosen && <small>{size}</small>}
      </button>;
    })}
    <WritingFontPicker compact scope={scope} language={language} value={value} onChange={onChange} boundary={boundary} />
    {editing && current && <PresetPopover anchor={selectedButton} label={`${t.fontSizeOf} ${current.title}`} language={language} onClose={() => setEditing(false)}>
      <SizeEditor value={size} min={12} max={64} step={1} label={`${t.fontSizeOf} ${current.title}`} language={language} onChange={onSizeChange} />
    </PresetPopover>}
  </div>;
}
