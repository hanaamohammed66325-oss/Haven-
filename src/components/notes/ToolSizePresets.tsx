'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readNotesPreferences, saveNotesPreferences, listenNotesPreferences } from '@/lib/notes/notesPreferences';
import type { ShapeHoldTool } from '@/lib/notes/types';
import { Plus } from 'lucide-react';
import { MAX_SIZE_PRESETS } from '@/lib/notes/preferenceDefaults';
import { notesCopy } from '@/lib/notes/copy';
import { PresetPopover, SizeEditor } from './PresetPopover';
import s from './notes.module.css';
import { usePresetScroll } from './usePresetScroll';

/** A tool's favourite sizes. Tapping the chosen size again edits it in place. */
export function ToolSizePresets({ scope, tool, width, onChange, language, layout }: { scope: string; tool: ShapeHoldTool; width: number; onChange: (value: number) => void; language: 'ar' | 'en'; layout?: (sizes: ReactNode[], add: ReactNode) => ReactNode }) {
  const t = notesCopy(language);
  const [values, setValues] = useState(() => readNotesPreferences(scope).sizePresets[tool]);
  useEffect(() => {
    const refresh = () => setValues(readNotesPreferences(scope).sizePresets[tool]);
    refresh();
    return listenNotesPreferences(scope, refresh);
  }, [scope, tool]);
  const [editing, setEditing] = useState<number | null>(null);
  const [newSize, setNewSize] = useState<number | null>(null);
  const addLabel = language === 'ar' ? 'إضافة سماكة' : 'Add size';
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const selected = values.findIndex(size => Math.abs(width - size) < .01);
  const scroll = usePresetScroll(`${width}:${values.join(',')}`);
  const max = tool === 'highlighter' ? 40 : 12;
  const update = (index: number, size: number) => {
    const latest = readNotesPreferences(scope).sizePresets;
    const next = latest[tool].map((value, slot) => slot === index ? size : value);
    // Two slots may meet on one size while dragging; keep the list as shown and save it once it is distinct.
    setValues(values.map((value, slot) => slot === index ? size : value));
    if (new Set(next).size === next.length) saveNotesPreferences(scope, { sizePresets: { ...latest, [tool]: next } });
    onChange(size);
  };
  const sizes = values.map((size, index) => <button key={index} ref={node => { buttons.current[index] = node; }} type="button"
    title={layout ? String(size) : undefined} aria-label={index === selected ? `${t.editPresetSize}: ${size}` : `${t.presetSizes}: ${size}`} aria-pressed={index === selected} aria-expanded={index === selected ? editing === index : undefined}
    onClick={() => { setNewSize(null); if (index === selected) { anchor.current = buttons.current[index]; setEditing(editing === index ? null : index); } else { setEditing(null); onChange(size); } }}>
    <span data-note-arc-size={layout ? "" : undefined} style={{ width: Math.min(16, Math.max(3, size * (tool === 'highlighter' ? .5 : 1.4))), height: Math.min(16, Math.max(3, size * (tool === 'highlighter' ? .5 : 1.4))) }} />
    {!layout && <small>{Number(size.toFixed(1))}</small>}
  </button>);
  const add = layout && values.length < MAX_SIZE_PRESETS && <button key="add-size" type="button" aria-label={addLabel} title={addLabel} onClick={event => {
    anchor.current = event.currentTarget;
    setEditing(null);
    setNewSize(Math.max(.1, Math.min(max, Number(width.toFixed(1)))));
  }}><Plus size={18} /></button>;
  const saveSize = () => {
    if (newSize === null) return;
    const latest = readNotesPreferences(scope).sizePresets;
    if (latest[tool].length >= MAX_SIZE_PRESETS || latest[tool].includes(newSize)) return;
    saveNotesPreferences(scope, { sizePresets: { ...latest, [tool]: [...latest[tool], newSize] } });
    onChange(newSize);
    setNewSize(null);
  };
  return <>
    {layout ? layout(sizes, add) : <div ref={scroll} className={s.sizePresets} data-note-size-presets={tool} role="group" aria-label={t.presetSizes}>{sizes}</div>}
    {editing !== null && <PresetPopover anchor={anchor} label={t.editPresetSize} language={language} onClose={() => setEditing(null)}>
      <SizeEditor value={values[editing]} min={.1} max={max} step={.1} label={t.editPresetSize} language={language} onChange={size => update(editing, size)} />
    </PresetPopover>}
    {newSize !== null && <PresetPopover anchor={anchor} label={addLabel} language={language} onClose={() => setNewSize(null)}>
      <SizeEditor value={newSize} min={.1} max={max} step={.1} label={addLabel} language={language} onChange={setNewSize} />
      <button type="button" disabled={values.includes(newSize)} onClick={saveSize}>{t.save}</button>
    </PresetPopover>}
  </>;
}
