'use client';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { readNotesPreferences, saveNotesPreferences, listenNotesPreferences } from '@/lib/notes/notesPreferences';
import { MAX_COLOR_PRESETS, type ColorPresetTool } from '@/lib/notes/preferenceDefaults';
import { Plus } from 'lucide-react';
import { notesCopy } from '@/lib/notes/copy';
import { NoteColorDialog, notesTheme } from './NoteColorPicker';
import s from './notes.module.css';
import { usePresetScroll } from './usePresetScroll';

const CHANGE = 'haven-notes-colors-change';

/**
 * A tool's own colour slots. The first tap chooses a colour; tapping the chosen colour again
 * opens it for editing, and the edit is saved into that same slot.
 */
export function ColorPresets({ scope, tool, value, onChange, language, label, disabled = false, layout }: {
  scope: string; tool: ColorPresetTool; value: string; onChange: (value: string) => void; language: 'ar' | 'en'; label?: string; disabled?: boolean; layout?: (swatches: ReactNode[], add: ReactNode) => ReactNode;
}) {
  const t = notesCopy(language);
  const [colors, setColors] = useState<string[]>(() => readNotesPreferences(scope).colorPresets[tool]);
  const [editing, setEditing] = useState<{ index: number | null; theme: CSSProperties; dark: boolean } | null>(null);
  useEffect(() => {
    const refresh = () => setColors(readNotesPreferences(scope).colorPresets[tool]);
    refresh();
    window.addEventListener(CHANGE, refresh);
    const stop = listenNotesPreferences(scope, refresh);
    return () => { stop(); window.removeEventListener(CHANGE, refresh); };
  }, [scope, tool]);
  const save = (next: string[]) => {
    const latest = readNotesPreferences(scope).colorPresets;
    if (saveNotesPreferences(scope, { colorPresets: { ...latest, [tool]: next } })) window.dispatchEvent(new Event(CHANGE));
    else setColors(next);
  };
  const current = value.toLowerCase(), selected = colors.indexOf(current), name = label ?? t.presetColors;
  const scroll = usePresetScroll(`${current}:${colors.join(',')}`);
  const open = (index: number | null, anchor: Element) => setEditing({ index, ...notesTheme(anchor) });
  const swatches = colors.map((color, index) => <button key={`${index}:${color}`} type="button" disabled={disabled}
    className={layout ? undefined : s.presetSwatch} style={{ '--swatch': color } as CSSProperties}
    aria-pressed={index === selected} aria-label={index === selected ? `${t.editPresetColor} ${color}` : `${name} ${color}`}
    onClick={event => index === selected ? open(index, event.currentTarget) : onChange(color)}>
    {layout && <span data-note-arc-swatch />}
  </button>);
  const add = colors.length < MAX_COLOR_PRESETS && <button key="add-color" type="button" disabled={disabled}
    className={layout ? undefined : s.presetAdd} data-note-color-trigger aria-label={t.addPresetColor}
    title={t.addPresetColor} onClick={event => open(null, event.currentTarget)}>
    {layout ? <Plus size={20} /> : <span className={s.rainbowSwatch} aria-hidden="true" />}
  </button>;
  return <>
    {layout ? layout(swatches, add) : <div ref={scroll} className={s.colorPresets} role="group" aria-label={name} data-note-color-presets={tool} title={t.presetColorHint}>
      {swatches}{add}
    </div>}
    <NoteColorDialog open={!!editing} value={editing?.index != null ? colors[editing.index] ?? current : current} label={editing?.index != null ? t.editPresetColor : t.addPresetColor}
      language={language} theme={editing?.theme ?? {}} dark={editing?.dark ?? false} onClose={() => setEditing(null)}
      onRemove={editing?.index != null && colors.length > 1 ? () => save(colors.filter((_, index) => index !== editing.index)) : undefined}
      onConfirm={next => {
        const index = editing?.index;
        save(index == null ? [...colors, next] : colors.map((color, slot) => slot === index ? next : color));
        onChange(next);
      }} />
  </>;
}
