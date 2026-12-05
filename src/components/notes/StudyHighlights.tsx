'use client';
import { useState, useId, useRef, useEffect, type ReactNode, type CSSProperties } from 'react';
import { AnimatePresence, useReducedMotion, useDragControls, Reorder } from 'motion/react';
import { Bookmark, FolderOpen, ArrowUp, ArrowDown, GripVertical, Pencil, Trash2, ExternalLink, BookOpen, Scaling } from 'lucide-react';
import { NotesPaneModal as Modal } from '@/components/workspace/StudyWorkspace';
import type { NotePage } from '@/lib/notes/types';
import { highlightBounds, highlightCopy, highlightEntryKey, highlightEntries, highlightRegionPath, highlightPaint, highlightResizeBounds, resizeHighlight, HIGHLIGHT_COLORS, HIGHLIGHT_STYLES, type HighlightStyle, type HighlightMetadata, type StudyHighlight } from '@/lib/notes/highlights';
import { NoteColorButton } from './NoteColorPicker';
import { HighlightExcerpt, HighlightReview } from './HighlightReview';
import s from './studyHighlights.module.css';

type Entry = ReturnType<typeof highlightEntries>[number];
export function HighlightList({ entries, scope, language, locked, onOpen, onEdit, onRemove, onOrder, onFolder, collection = false, reviewButton = true }: {
  entries: Entry[]; scope: string; language: 'ar' | 'en'; locked?: boolean; collection?: boolean; reviewButton?: boolean;
  onOpen: (entry: Entry) => void; onEdit?: (entry: Entry) => void; onRemove?: (entry: Entry) => void;
  onOrder: (entries: Entry[]) => void; onFolder?: (category: string, groupId?: string) => void;
}) {
  const t = highlightCopy(language), reduced = useReducedMotion();
  const [review, setReview] = useState<{ open: boolean; dark: boolean | 'black' }>({ open: false, dark: false });
  const move = (index: number, direction: number) => { const next = [...entries]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; onOrder(next); };
  if (!entries.length && !review.open) return <div className={s.empty}><Bookmark size={26} strokeWidth={1.3} /><strong>{t.empty}</strong><p>{t.hint}</p></div>;
  return <>{reviewButton && <div className={s.reviewAction}><button type="button" disabled={!entries.length} onClick={event => setReview({ open: true, dark: (() => { const host = event.currentTarget.closest('[data-notes-theme]'); return host?.getAttribute('data-notes-appearance') === 'black' ? 'black' as const : host?.getAttribute('data-notes-theme') === 'dark'; })() })}><BookOpen size={16} />{t.openReview}</button></div>}<HighlightReview open={review.open} entries={entries} scope={scope} language={language} darkMode={review.dark} onClose={() => setReview(value => ({ ...value, open: false }))} onSource={onOpen} /><Reorder.Group axis="y" values={entries} onReorder={onOrder} className={s.list}>
    <AnimatePresence initial={false}>{entries.map((entry, index) => <HighlightReorderItem key={highlightEntryKey(entry)} entry={entry} locked={locked} reduced={!!reduced}>
      <div className={s.entryContent}>
        <HighlightExcerpt entry={entry} scope={scope} language={language} thumbnail />
        <button type="button" className={s.open} onClick={() => onOpen(entry)} aria-label={`${t.source}: ${entry.notebook.title}`}>
          <span className={s.itemText}><small><i />{entry.highlight.category}</small>
            {entry.highlight.title && entry.highlight.title !== entry.highlight.category && <strong>{entry.highlight.title}</strong>}
            <span>{collection ? `${entry.notebook.title} · ` : ''}{t.page} {new Intl.NumberFormat(language).format(entry.pageIndex + 1)}</span>
          </span><ExternalLink size={15} />
        </button>
      </div>
      {(!locked || onFolder) && <div className={s.actions}>
        {!locked && <button type="button" data-highlight-drag aria-label={t.reorder} title={t.reorder} style={{ touchAction: 'none', cursor: 'grab' }}><GripVertical size={16} /></button>}
        {onFolder && <button type="button" aria-label={t.folder} title={t.folder} onClick={() => onFolder(entry.highlight.category, entry.highlight.groupId ?? undefined)}><FolderOpen size={15} /></button>}
        {!locked && <><button type="button" disabled={!index} aria-label={t.up} title={t.up} onClick={() => move(index, -1)}><ArrowUp size={15} /></button><button type="button" disabled={index === entries.length - 1} aria-label={t.down} title={t.down} onClick={() => move(index, 1)}><ArrowDown size={15} /></button>{onEdit && <button type="button" aria-label={t.edit} title={t.edit} onClick={() => onEdit(entry)}><Pencil size={15} /></button>}{onRemove && <button type="button" aria-label={t.remove} title={t.remove} onClick={() => onRemove(entry)}><Trash2 size={15} /></button>}</>}
      </div>}
    </HighlightReorderItem>)}</AnimatePresence>
  </Reorder.Group></>;
}

function HighlightReorderItem({ entry, locked, reduced, children }: { entry: Entry; locked?: boolean; reduced: boolean; children: ReactNode }) {
  const controls = useDragControls();
  return <Reorder.Item value={entry} dragListener={false} dragControls={controls} layout={reduced ? undefined : true} onPointerDown={event => { if (!locked && (event.target as Element).closest('[data-highlight-drag]')) controls.start(event); }} initial={{ opacity: 0, y: reduced ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: reduced ? 0 : .2 }} className={s.item} style={{ '--highlight-color': entry.highlight.color } as CSSProperties}>{children}</Reorder.Item>;
}

export function HighlightForm({ item, adding = false, categories, language, darkMode, onClose, onSave }: {
  adding?: boolean;
  item: StudyHighlight | null; categories: { category: string; color: string; groupId?: string; collectionId?: string }[]; language: 'ar' | 'en'; darkMode: boolean | 'black';
  onClose: () => void; onSave: (value: HighlightMetadata) => void;
}) {
  const t = highlightCopy(language);
  return <Modal open={!!item} onClose={onClose} title={adding ? t.add : t.edit} tone={darkMode === 'black' ? 'black' : darkMode ? 'notes' : undefined}>{() => <>{item && <HighlightFields key={item.id} item={item} adding={adding} categories={categories} language={language} onSave={onSave} onClose={onClose} />}</>}</Modal>;
}
function HighlightFields({ item, adding, categories, language, onSave, onClose }: {
  adding: boolean;
  item: StudyHighlight; categories: { category: string; color: string; groupId?: string; collectionId?: string }[]; language: 'ar' | 'en';
  onSave: (value: HighlightMetadata) => void; onClose: () => void;
}) {
  const t = highlightCopy(language);
  const [groupId, setGroupId] = useState(item.groupId ?? '');
  const chosenGroup = categories.find(option => option.groupId === groupId);
  const [category, setCategory] = useState(item.category), [title, setTitle] = useState(item.title), [color, setColor] = useState(item.color);
  const [style, setStyle] = useState<HighlightStyle | undefined>(item.style);
  const groups = categories.filter(option => option.groupId);
  const groupLabel = language === 'ar' ? 'مجموعة التحديد' : 'Highlight group';
  const wheel = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const selectGroup = (next: string) => {
    const option = groups.find(group => group.groupId === next);
    if (!option) return;
    setGroupId(next); setCategory(option.category); setColor(option.color);
  };
  useEffect(() => {
    const selected = wheel.current?.querySelector<HTMLElement>('[aria-checked=true]');
    const host = wheel.current;
    if (host && selected) host.scrollTo({ top: selected.offsetTop - (host.clientHeight - selected.offsetHeight) / 2, behavior: reduced ? 'instant' : 'smooth' });
  }, [groupId, reduced]);
  const quick = adding && groups.length > 0;
  const titleField = <label>{t.title}<input maxLength={160} value={title} placeholder={t.optional} onChange={event => setTitle(event.target.value)} /></label>;
  return <form className={s.form} dir={language === 'ar' ? 'rtl' : 'ltr'} onSubmit={event => {
    event.preventDefault();
    if ((!groups.length && category.trim()) || chosenGroup || (!adding && item.category)) {
      onSave({ category: chosenGroup?.category ?? category.trim(), title: title.trim(), color: chosenGroup?.color ?? color,
        style, collectionId: chosenGroup?.collectionId ?? item.collectionId, groupId: chosenGroup?.groupId ?? item.groupId });
    }
  }}>
    {!!groups.length && <fieldset><legend>{groupLabel}</legend>
      <div className={s.groupWheel} ref={wheel} role="radiogroup" aria-label={groupLabel}>
        {groups.map((option, index) => <button key={option.groupId} type="button" role="radio" aria-checked={option.groupId === groupId}
          onClick={() => selectGroup(option.groupId!)} onKeyDown={event => {
            if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            const next = groups[(index + (event.key === 'ArrowDown' ? 1 : groups.length - 1)) % groups.length];
            selectGroup(next.groupId!);
            wheel.current?.querySelectorAll('button')[(groups.indexOf(next))]?.focus({ preventScroll: true });
          }}><i style={{ background: option.color }} />{option.category}</button>)}
      </div>
    </fieldset>}
    {!quick && <>
      <div className={s.sample}><svg viewBox="0 0 300 72" aria-hidden="true"><HighlightPaintSvg item={sampleHighlight(color, style)} /></svg><span>{title || category || t.defaultCategory}</span></div>
      <fieldset><legend>{t.style}</legend><div className={s.styleChoices}>{HIGHLIGHT_STYLES.map(value => <button key={value} type="button" aria-pressed={style === value} onClick={() => setStyle(value)} data-highlight-style={value}><svg viewBox="0 0 160 62" aria-hidden="true"><HighlightPaintSvg item={sampleHighlight(color, value, 160, 62)} /></svg><span>{t[value]}</span></button>)}</div></fieldset>
      {!groups.length && <>
        <label>{t.category}<input autoFocus required maxLength={80} value={category} placeholder={t.newCategory} onChange={event => setCategory(event.target.value)} /></label>
        {!!categories.length && <div className={s.categories}>{categories.map(option => <button key={option.category} type="button" onClick={() => { setCategory(option.category); setColor(option.color); }}><i style={{ background: option.color }} />{option.category}</button>)}</div>}
        <fieldset><legend>{t.color}</legend><div className={s.colors}>{HIGHLIGHT_COLORS.map(value => <button key={value} type="button" aria-label={value} aria-pressed={value === color} onClick={() => setColor(value)} style={{ background: value }} />)}<NoteColorButton label={t.color} value={color} language={language} onChange={setColor} /></div></fieldset>
      </>}
    </>}
    {titleField}
    <div className={s.footer}><button type="button" onClick={onClose}>{t.cancel}</button><button type="submit" disabled={quick ? !chosenGroup : !category.trim()}>{adding ? t.add : t.save}</button></div>
  </form>;
}

function sampleHighlight(color: string, style?: HighlightStyle, width = 300, height = 72): StudyHighlight {
  return { id: 'sample', category: '', title: '', color, style, order: 0, collectionOrder: 0, updatedAt: 0,
    points: [{ x: 8, y: 7 }, { x: width - 8, y: 7 }, { x: width - 8, y: height - 7 }, { x: 8, y: height - 7 }] };
}

function HighlightPaintSvg({ item }: { item: StudyHighlight }) {
  const clip = useId();
  return <g pointerEvents="none"><defs><clipPath id={clip}><path d={highlightRegionPath(item)} /></clipPath></defs><g clipPath={`url(#${clip})`} fill={item.color} fillRule="evenodd">{highlightPaint(item).map((layer, i) => <path key={i} d={layer.path} fillOpacity={layer.opacity} />)}</g></g>;
}

export function HighlightLayer({ page, interactive, selectedId, resizeId, language, onSelect, onResize }: {
  page: NotePage; interactive: boolean; selectedId?: string; resizeId?: string; language: 'ar' | 'en';
  onSelect: (item: StudyHighlight) => void; onResize: (item: StudyHighlight) => void;
}) {
  const t = highlightCopy(language);
  return <svg className={s.layer} viewBox={`0 0 ${page.width} ${page.height}`} aria-label={t.highlights}>
    {(page.highlights ?? []).filter(item => !item.deletedAt).map(item => <HighlightShape key={item.id} item={item} page={page} interactive={interactive} selected={selectedId === item.id} resizing={resizeId === item.id} language={language} onSelect={onSelect} onResize={onResize} />)}
  </svg>;
}

function HighlightShape({ item, page, interactive, selected, resizing, language, onSelect, onResize }: {
  item: StudyHighlight; page: NotePage; interactive: boolean; selected: boolean; resizing: boolean; language: 'ar' | 'en';
  onSelect: (item: StudyHighlight) => void; onResize: (item: StudyHighlight) => void;
}) {
  const t = highlightCopy(language), [preview, setPreview] = useState<StudyHighlight | null>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; scale: number; handle: string; item: StudyHighlight; next: StudyHighlight } | null>(null);
  useEffect(() => { drag.current = null; setPreview(null); }, [item, resizing, interactive]);
  useEffect(() => {
    if (!resizing) return;
    const cancelOnSecondPointer = (event: PointerEvent) => { if (drag.current && drag.current.pointer !== event.pointerId) { drag.current = null; setPreview(null); } };
    window.addEventListener('pointerdown', cancelOnSecondPointer, true);
    return () => window.removeEventListener('pointerdown', cancelOnSecondPointer, true);
  }, [resizing]);
  const shown = preview ?? item, bounds = highlightBounds(shown.points);
  const [handleSize, setHandleSize] = useState(12);
  const group = useRef<SVGGElement>(null);
  useEffect(() => {
    const svg = group.current?.ownerSVGElement; if (!svg || !resizing) return;
    const update = () => setHandleSize(12 * page.width / Math.max(1, svg.getBoundingClientRect().width));
    const observer = new ResizeObserver(update); observer.observe(svg); update(); return () => observer.disconnect();
  }, [resizing, page.width]);
  const handles = [['nw',0,0],['n',.5,0],['ne',1,0],['e',1,.5],['se',1,1],['s',.5,1],['sw',0,1],['w',0,.5]] as const;
  const cancel = () => { drag.current = null; setPreview(null); };
  return <g ref={group} data-study-highlight={item.id} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); cancel(); } }}>
    <HighlightPaintSvg item={shown} />
    <path data-highlight-target d={highlightRegionPath(shown)} fill="transparent" stroke={selected && !resizing ? item.color : 'none'} strokeWidth={1.4} vectorEffect="non-scaling-stroke" style={{ pointerEvents: interactive ? 'all' : 'none' }} tabIndex={interactive ? 0 : undefined} role={interactive ? 'button' : undefined} aria-label={`${item.category}: ${item.title || t.source}`} onPointerDown={event => { if (interactive) { event.stopPropagation(); event.preventDefault(); } }} onClick={event => { if (interactive) { event.stopPropagation(); onSelect(item); } }} onKeyDown={event => { if (interactive && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onSelect(item); } }} />
    {resizing && interactive && <g className={s.resizeControls}>
      <rect x={bounds.x} y={bounds.y} width={bounds.w} height={bounds.h} fill="none" stroke={item.color} strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
      {handles.map(([handle, u, v], index) => <g key={handle} role="button" tabIndex={0} aria-label={`${t.resizeHandle} ${new Intl.NumberFormat(language).format(index + 1)}`} data-highlight-resize={handle} style={{ pointerEvents: 'all', cursor: `${handle}-resize`, touchAction: 'none' }}
        onPointerDown={event => {
          event.stopPropagation(); event.preventDefault(); event.currentTarget.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId);
          const width = event.currentTarget.ownerSVGElement!.getBoundingClientRect().width;
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, scale: page.width / width, handle, item, next: item };
        }}
        onPointerMove={event => {
          const current = drag.current; if (!current || current.pointer !== event.pointerId) return;
          event.stopPropagation(); event.preventDefault();
          const nextBounds = highlightResizeBounds(highlightBounds(current.item.points), current.handle, (event.clientX - current.x) * current.scale, (event.clientY - current.y) * current.scale, page.width, page.height);
          current.next = resizeHighlight(current.item, nextBounds); setPreview(current.next);
        }}
        onPointerUp={event => {
          const current = drag.current; if (!current || current.pointer !== event.pointerId) return;
          event.stopPropagation(); drag.current = null; setPreview(null);
          if (current.next !== current.item) onResize(current.next);
        }} onPointerCancel={cancel} onLostPointerCapture={() => { if (drag.current) cancel(); }}
        onKeyDown={event => {
          if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
          event.stopPropagation(); event.preventDefault(); const step = event.shiftKey ? 10 : 1;
          const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0, dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
          onResize(resizeHighlight(item, highlightResizeBounds(bounds, handle, dx, dy, page.width, page.height)));
        }}>
        <rect x={bounds.x + bounds.w*u - handleSize} y={bounds.y + bounds.h*v - handleSize} width={handleSize*2} height={handleSize*2} fill="transparent" />
        <rect x={bounds.x + bounds.w*u - handleSize/2} y={bounds.y + bounds.h*v - handleSize/2} width={handleSize} height={handleSize} rx={handleSize*.27} fill="var(--color-surface)" stroke={item.color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </g>)}
    </g>}
  </g>;
}

export function HighlightDetails({ item, language, onFolder, onEdit, onRemove, onResize, resizing, locked }: {
  item: StudyHighlight; language: 'ar' | 'en'; onFolder: () => void; onEdit: () => void; onRemove: () => void; onResize: () => void; resizing: boolean; locked: boolean;
}) {
  const t = highlightCopy(language);
  return <div className={s.details}><small style={{ color: item.color }}>{item.category}</small><strong>{item.title || item.category}</strong><button onClick={onFolder}><FolderOpen size={16} />{t.folder}</button>{!locked && <><button onClick={onEdit}><Pencil size={16} />{t.edit}</button><button onClick={onResize} aria-pressed={resizing}><Scaling size={16} />{resizing ? t.finishResize : t.resize}</button>{resizing && <p className={s.hint}>{t.resizeHint}</p>}<button onClick={onRemove}><Trash2 size={16} />{t.remove}</button></>}</div>;
}
