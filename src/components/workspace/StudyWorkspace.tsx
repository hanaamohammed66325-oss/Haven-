"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentProps, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { BookOpen, NotebookPen, Columns2, Rows2, ArrowLeftRight, Maximize2, Minimize2, X, ChevronDown, PanelLeftClose, GripVertical, GripHorizontal } from 'lucide-react';
import { useT } from '@/i18n';
import { NOTES_ENABLED } from '@/lib/featureFlags';
import { clampSplit, splitAtPointer, isNotesPath, isSessionPath, type WorkspaceAxis, type WorkspacePane } from '@/lib/workspace/layout';
import { PomodoroReturnBar } from '@/components/pomodoro/PomodoroReturnBar';
import { Modal } from '@/components/Modal';
import type { TranslationKey } from '@/i18n/translations/en';
import styles from './StudyWorkspace.module.css';
import { useStore } from '@/store';
import { NotesSessionProvider } from '@/lib/notes/useNotesLibrary';

const NotesWorkspace = dynamic(() => import('@/components/notes/NotesWorkspace').then(module => module.NotesWorkspace), {
  loading: () => <div className={styles.loading} role="status"><BookOpen size={22} /><span>Haven Notes</span></div>,
});

const PAGES: { path: string; label: TranslationKey }[] = [
  { path: '/dashboard', label: 'nav_dashboard' }, { path: '/courses', label: 'nav_courses' },
  { path: '/assignments', label: 'nav_assignments' }, { path: '/schedule', label: 'nav_schedule' },
  { path: '/attendance', label: 'nav_attendance' }, { path: '/pomodoro', label: 'nav_pomodoro' },
  { path: '/workspace', label: 'nav_workspace' }, { path: '/study', label: 'study_title' },
  { path: '/settings', label: 'nav_settings' },
  { path: '/profile', label: 'nav_profile' },
];

interface WorkspaceContext {
  split: boolean;
  expanded: WorkspacePane | null;
  expand: (pane: WorkspacePane | null) => void;
  background: () => void;
  pageVisible: boolean;
  notesVisible: boolean;
  focusedPane: WorkspacePane | null;
  toggleSplit: () => void;
}
const Context = createContext<WorkspaceContext | null>(null);
export const useStudyWorkspace = () => useContext(Context);

/** Study surfaces opt in; ordinary Haven pages do not show a split entry. */
export function WorkspaceSplitButton({ className = '', style }: { className?: string; style?: CSSProperties }) {
  const workspace = useStudyWorkspace();
  const { t } = useT();
  if (!NOTES_ENABLED || !workspace || workspace.split) return null;
  return <button type="button" className={`${styles.iconButton} ${className}`} style={style} onClick={workspace.toggleSplit}
    title={t('workspace_open')} aria-label={t('workspace_open')} data-tour="workspace-split"><Columns2 size={18} strokeWidth={1.7} /></button>;
}

export function WorkspaceBackgroundButton({ className = '', style }: { className?: string; style?: CSSProperties }) {
  const workspace = useStudyWorkspace();
  const { t } = useT();
  if (!workspace || workspace.split) return null;
  return <button type="button" className={`${styles.iconButton} ${className}`} style={style} onClick={workspace.background}
    title={t('workspace_background')} aria-label={t('workspace_background')}><PanelLeftClose size={18} strokeWidth={1.7} /></button>;
}

/** Portalled dialogs must follow their pane's visibility, just like its DOM. */
export function NotesPaneModal(props: Omit<ComponentProps<typeof Modal>, 'children'> & { children: ReactNode | (() => ReactNode) }) {
  const workspace = useStudyWorkspace();
  const open = props.open && (workspace?.notesVisible ?? true);
  // Keep the last body through the existing exit animation, but do not construct
  // closed inspector trees for each new pen sample or saved stroke.
  const lastBody = useRef<ReactNode>(null);
  const layer = useRef<{ open: boolean; node: ReactNode }>({ open: false, node: null });
  if (open) lastBody.current = typeof props.children === 'function' ? props.children() : props.children;
  if (open || layer.current.open || typeof props.children !== 'function') {
    layer.current = { open, node: <Modal {...props} open={open}>{typeof props.children === 'function' ? lastBody.current : props.children}</Modal> };
  }
  return layer.current.node;
}

/** One stable Notes mount for both its route and the companion pane. */
export function StudyWorkspace({ children, overlays }: { children: ReactNode; overlays?: ReactNode }) {
  const { accountId, hydrated } = useStore();
  const content = <StudyWorkspaceContent overlays={overlays}>{children}</StudyWorkspaceContent>;
  return NOTES_ENABLED && hydrated && accountId
    ? <NotesSessionProvider key={accountId} scope={`account:${accountId}`}>{content}</NotesSessionProvider>
    : content;
}

function StudyWorkspaceContent({ children, overlays }: { children: ReactNode; overlays?: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t, dir } = useT();
  const notesRoute = NOTES_ENABLED && isNotesPath(pathname);
  const [split, setSplit] = useState(false);
  const [visitedNotes, setVisitedNotes] = useState(notesRoute);
  const [swapped, setSwapped] = useState(false);
  const [preferredAxis, setAxis] = useState<WorkspaceAxis>('columns');
  const [narrow, setNarrow] = useState(false);
  const [expanded, expand] = useState<WorkspacePane | null>(null);
  const [focusedPane, focusPane] = useState<WorkspacePane | null>(notesRoute ? 'notes' : 'page');
  const [ratio, setRatio] = useState(50);
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const separator = useRef<HTMLDivElement>(null);
  const ratioRef = useRef(50);
  const resizing = useRef<null | { id: number; origin: number; extent: number; before: number; axis: WorkspaceAxis }>(null);
  const lastPage = useRef('/dashboard/');
  const lastWork = useRef(NOTES_ENABLED ? '/notes/' : '/dashboard/');
  const axis = narrow ? 'rows' : preferredAxis;
  const divided = NOTES_ENABLED && split && !notesRoute;
  const pageVisible = !notesRoute && (!divided || expanded !== 'notes');
  const notesVisible = NOTES_ENABLED && (notesRoute || divided) && (!divided || expanded !== 'page');
  const page = PAGES.find(item => pathname === item.path || pathname?.startsWith(item.path + '/'));

  useEffect(() => {
    if (notesRoute || divided) setVisitedNotes(true);
    if (pathname && !isNotesPath(pathname)) lastPage.current = pathname + (typeof window !== 'undefined' ? window.location.search : '');
    if (pathname && !isSessionPath(pathname)) lastWork.current = pathname;
    expand(null);
    focusPane(notesRoute ? 'notes' : 'page');
  }, [pathname, notesRoute, divided]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => setNarrow(element.clientWidth < 700);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  const paintRatio = useCallback((value: number) => {
    ratioRef.current = value;
    grid.current?.style.setProperty('--workspace-ratio', String(value));
    grid.current?.style.setProperty('--workspace-first', `${value}fr`);
    grid.current?.style.setProperty('--workspace-last', `${100 - value}fr`);
    separator.current?.setAttribute('aria-valuenow', String(Math.round(value)));
  }, []);
  const commitRatio = (value: number) => { paintRatio(value); setRatio(value); };

  useEffect(() => {
    if (!expanded) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) expand(null); };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [expanded]);

  const background = useCallback(() => {
    if (divided) { expand('notes'); return; }
    router.push(lastWork.current);
  }, [divided, router]);

  const toggleSplit = () => {
    expand(null);
    if (divided) { setSplit(false); return; }
    setVisitedNotes(true); setSplit(true);
    if (notesRoute) router.push(lastPage.current);
  };

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const bounds = grid.current?.getBoundingClientRect();
    if (!bounds) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizing.current = { id: event.pointerId, origin: axis === 'columns' ? bounds.left : bounds.top,
      extent: axis === 'columns' ? bounds.width : bounds.height, before: ratioRef.current, axis };
    grid.current?.setAttribute('data-resizing', 'true');
  };
  const moveResize = (event: PointerEvent<HTMLDivElement>) => {
    const drag = resizing.current;
    if (!drag || drag.id !== event.pointerId) return;
    paintRatio(splitAtPointer(drag.axis === 'columns' ? event.clientX : event.clientY, drag.origin, drag.extent, drag.axis));
  };
  const endResize = (event: PointerEvent<HTMLDivElement>) => {
    const drag = resizing.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') paintRatio(drag.before);
    resizing.current = null;
    grid.current?.removeAttribute('data-resizing');
    setRatio(ratioRef.current);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const paneButton = (pane: WorkspacePane) => <button type="button" className={styles.iconButton}
    title={t(expanded === pane ? 'workspace_restore' : 'workspace_expand')} aria-label={t(expanded === pane ? 'workspace_restore' : 'workspace_expand')}
    aria-pressed={expanded === pane} onClick={() => expand(expanded === pane ? null : pane)}>
    {expanded === pane ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
  </button>;

  return <Context.Provider value={{ split: divided, expanded, expand, background, pageVisible, notesVisible, focusedPane, toggleSplit }}>
    <div ref={root} className={styles.workspace} data-haven-workspace data-split={divided || undefined} dir={dir}>
      <div className={styles.bar} data-compact={!divided || undefined} onPointerDownCapture={() => focusPane(null)} onFocusCapture={() => focusPane(null)}>
        <div className={styles.identity}><span className={styles.mark}><Columns2 size={17} /></span><span>{t('workspace_title')}</span></div>
        <div className={styles.actions}>
          <PomodoroReturnBar pageVisible={pageVisible} onReveal={() => expand(null)} />
          {divided && isSessionPath(pathname) && pageVisible && <button type="button" className={styles.iconButton} onClick={background} title={t('workspace_background')} aria-label={t('workspace_background')}><PanelLeftClose size={18} /></button>}
          {divided && <>
            <button type="button" className={styles.iconButton} onClick={() => { setAxis(value => value === 'columns' ? 'rows' : 'columns'); commitRatio(50); }} disabled={narrow}
              title={t(axis === 'columns' ? 'workspace_stack' : 'workspace_sideBySide')} aria-label={t(axis === 'columns' ? 'workspace_stack' : 'workspace_sideBySide')}>
              {axis === 'columns' ? <Rows2 size={18} /> : <Columns2 size={18} />}
            </button>
            <button type="button" className={styles.iconButton} onClick={() => setSwapped(value => !value)} title={t('workspace_swap')} aria-label={t('workspace_swap')}><ArrowLeftRight size={18} /></button>
          </>}
          {NOTES_ENABLED && divided && <button type="button" className={styles.iconButton} onClick={toggleSplit}
            aria-label={t('workspace_close')} title={t('workspace_close')} aria-pressed>
            <X size={18} />
          </button>}
        </div>
      </div>
      <div ref={grid} className={styles.grid} data-axis={axis} data-expanded={divided ? expanded ?? undefined : undefined}
        data-swapped={swapped || undefined} style={{ '--workspace-ratio': ratio, '--workspace-first': `${ratio}fr`, '--workspace-last': `${100 - ratio}fr` } as CSSProperties} dir="ltr">
        <section className={`${styles.pane} ${styles.pagePane}`} hidden={!pageVisible} inert={!pageVisible} aria-label={page ? t(page.label) : t('workspace_page')} dir={dir} onPointerDownCapture={() => focusPane('page')} onFocusCapture={() => focusPane('page')}>
          {divided && <div className={styles.paneHeader}><div className={styles.pagePicker}>
            <select aria-label={t('workspace_page')} value={page?.path ?? ''} onChange={event => router.push(event.target.value + '/')}>
              {!page && <option value="">{t('workspace_page')}</option>}
              {PAGES.map(item => <option key={item.path} value={item.path}>{t(item.label)}</option>)}
            </select><ChevronDown size={14} aria-hidden /></div>{paneButton('page')}</div>}
          <div className={styles.pageContent} data-workspace-scroller data-split-page={divided || undefined}>{children}</div>
        </section>
        <div ref={separator} className={styles.separator} hidden={!divided || !!expanded} role="separator" tabIndex={0}
          onFocus={() => focusPane(null)}
          aria-label={t('workspace_resize')} aria-orientation={axis === 'columns' ? 'vertical' : 'horizontal'} aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(ratio)} aria-controls="haven-workspace-notes"
          onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize}
          onDoubleClick={() => commitRatio(50)} onKeyDown={event => {
            const backwards = axis === 'columns' ? 'ArrowLeft' : 'ArrowUp';
            const forwards = axis === 'columns' ? 'ArrowRight' : 'ArrowDown';
            if (![backwards, forwards, 'Home', 'End', 'Enter'].includes(event.key)) return;
            event.preventDefault();
            const bounds = grid.current?.getBoundingClientRect();
            const extent = (axis === 'columns' ? bounds?.width : bounds?.height) ?? 1000;
            const value = event.key === 'Home' ? 20 : event.key === 'End' ? 80 : event.key === 'Enter' ? 50 : ratioRef.current + (event.key === forwards ? 1 : -1) * (event.shiftKey ? 5 : 2);
            commitRatio(clampSplit(value, extent, axis));
          }}>{axis === 'columns' ? <GripVertical size={15} /> : <GripHorizontal size={15} />}</div>
        <section id="haven-workspace-notes" data-notes-shell className={`${styles.pane} ${styles.notesPane}`} hidden={!notesVisible} inert={!notesVisible} aria-label={t('nav_notes')} dir={dir} onPointerDownCapture={() => focusPane('notes')} onFocusCapture={() => focusPane('notes')}>
          {divided && <div className={styles.paneHeader}><span className={styles.paneTitle}><NotebookPen size={16} />{t('nav_notes')}</span>{paneButton('notes')}</div>}
          <div className={styles.notesContent}>{NOTES_ENABLED && (visitedNotes || notesRoute || divided) && <NotesWorkspace />}</div>
        </section>
      </div>
    </div>
    {!notesVisible && overlays}
  </Context.Provider>;
}
