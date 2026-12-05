'use client';

import type { NoteCollaboration } from './NoteCollaborationMarks';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowLeft, PenTool, Pencil, Highlighter, Eraser, Lasso, Type, Minus, Square, Circle, ImagePlus, Camera, Undo2, Redo2, PanelLeft, Plus, Download, Settings2, ChevronDown, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize, Minimize, GripVertical, Move, ScanSearch, Bookmark, Copy, Trash2, X, Check, FileText, Image as ImageIcon, ArrowUp, ArrowDown, ArrowUpRight, Triangle, Hexagon, Diamond, Pentagon, Star, RectangleHorizontal, LockKeyhole, UnlockKeyhole, RotateCcw, RotateCw, Group, Ungroup, Scissors, ClipboardPaste, ClipboardCopy, ScanText, BookmarkPlus, Ruler, Sticker, Loader2, RefreshCw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import { Press } from '@/components/motion/Press';
import { NotesPaneModal as Modal } from '@/components/workspace/StudyWorkspace';
import type { NoteSticker, Notebook, NotePage, NoteTool, NoteShapeTool, NoteElement, NoteText, NoteScrollDirection, DrawingTool, InkStroke, InkTuning, HighlighterTuning, EraserSettings, NoteDocumentSettings, PaperStyle, PenStyle } from '@/lib/notes/types';
import { DEFAULT_NOTE_DOCUMENT_SETTINGS, newId, newPage, noteZoomLimits, NOTE_ZOOM_LIMIT_RANGE, NOTE_SHAPES } from '@/lib/notes/types';
import { DEFAULT_SELECTION, SELECTION_TARGETS, selectionCategory, safeSelection, selectionPolygon, selectionRegionBounds, type SelectionSettings } from '@/lib/notes/selection';
import { copyNoteElements, pasteNoteElements, canPasteNoteElements, copyNoteImage, pasteNoteImage, withFreshIds } from '@/lib/notes/selectionClipboard';
import { copySelectedText } from '@/lib/notes/documentText';
import { isShapeTool } from '@/lib/notes/shapes';
import { notePageExpansion, restoreNotePageLayouts, rotateNotePage, setNotePageExpansion } from '@/lib/notes/pageActions';
import { notesCopy } from '@/lib/notes/copy';
import { DEFAULT_ERASER_SETTINGS, DEFAULT_HIGHLIGHTER_TUNING, DEFAULT_INK_TUNING, DEFAULT_PEN_PROFILES, DEFAULT_SHAPE_HOLD, readNotesPreferences, saveNotesPreferences, listenNotesPreferences, type NotesAppearance } from '@/lib/notes/notesPreferences';
import { COVER_COLORS, PAPER_STYLES, importImage, importPdf, exportPdf, exportPagePng, selectionPng, regionPng, downloadBlob, safeFilename, copySelectionPng, IMAGE_TYPES } from '@/lib/notes/media';
import { attachExistingStickyWriting, attachNewStickyWriting } from '@/lib/notes/stickyNotes';
import { expandSelectionGroups, groupElements, measureTextElement, reorderElements, resizeElements, rotateElements, translateElements, ungroupElements, selectionBounds, type Point, type Bounds } from '@/lib/notes/ink';
import { noteRenderScheduler } from '@/lib/notes/renderScheduler';
import { HighlightForm, HighlightLayer, HighlightList, HighlightDetails } from './StudyHighlights';
import { highlightCopy, highlightEntries, highlightBounds, orderedHighlights, regionHighlightPoints, replaceHighlight, copyHighlights, saveHighlightMetadata, saveHighlightGeometry, reorderHighlightEntries, type HighlightMetadata, type StudyHighlight } from '@/lib/notes/highlights';
import { NoteColorButton } from './NoteColorPicker';
import { SelectionPopover } from './SelectionPopover';
import { pressKeepsSelection } from './InkCanvas';
import { PageSurface, PageThumbnail } from './PageSurface';
import { SettingChoices, SettingDiagram } from './SettingChoices';
import { InkPreview } from './InkPreview';
import { ColorPresets } from './ColorPresets';
import { FontPresets } from './FontPresets';
import { DEFAULT_TEXT_PREFERENCES, type ColorPresetTool, type TextPreferences } from '@/lib/notes/preferenceDefaults';
import { ToolSizePresets } from './ToolSizePresets';
import { PencilPalette } from './PencilPalette';
import type { PencilAnchor } from '@/lib/notes/nativePencil';
import { TextFormatBar } from './TextFormatBar';
import { HaviNotesCompanion } from './HaviNotesCompanion';
import { HaviNotesPanel, HaviIcon } from './HaviNotesPanel';
import { DocumentScanner } from './DocumentScanner';
import { useNotebookNavigation } from './useNotebookNavigation';
import { useStudyWorkspace, WorkspaceSplitButton } from '@/components/workspace/StudyWorkspace';
import { noteFontFamily } from '@/lib/notes/fonts';
import { WritingFontPicker } from './WritingFontPicker';
import { useHandwriting } from './useHandwriting';
import { isWritingInk, restoredInk } from '@/lib/notes/handwriting';
import { builtinStickerFile, releaseBuiltinStickerFile, NOTE_STICKERS, useSticker } from '@/lib/notes/stickers';
import { loadAsset, saveAsset } from '@/lib/notes/storage';
import { StickerPicker } from './StickerPicker';
import { RulerKindIcon } from './RulerOverlay';
import type { RulerGuide, RulerKind } from '@/lib/notes/ruler';
import { onPencilGesture, type PencilGesture } from '@/lib/notes/nativePencil';
import { isPencilTexture, PENCIL_TEXTURE_NAMES } from '@/lib/notes/pencilTexture';
import s from './notes.module.css';

/** The editor pane touched last receives Apple Pencil squeeze and double-tap. */
let pencilOwner: symbol | null = null;

const tools: [NoteTool, LucideIcon][] = [['pen', PenTool], ['pencil', Pencil], ['highlighter', Highlighter], ['eraser', Eraser], ['lasso', Lasso], ['text', Type], ['line', Minus], ['rectangle', Square], ['ellipse', Circle]];
const defaultHighlighterLook = { color: '#f2ce4f', width: 20 };
const shapeIcons: Record<(typeof NOTE_SHAPES)[number], LucideIcon> = { line: Minus, arrow: ArrowUpRight, triangle: Triangle, square: Square, rectangle: RectangleHorizontal, circle: Circle, ellipse: Circle, polygon: Hexagon, diamond: Diamond, pentagon: Pentagon, star: Star };
const textCssFamily = noteFontFamily;
const EMPTY_SELECTION: string[] = [];
type InkSlider = Exclude<keyof InkTuning, 'style' | 'response' | 'pencilTexture'>;
const penSliders: Record<PenStyle, InkSlider[]> = {
  fountain: ['tipSharpness', 'pressureSensitivity', 'tipFlatness', 'streamline'],
  ball: ['streamline'],
  brush: ['pressureSensitivity', 'streamline'],
};
const hasToolSettings = (_id: NoteTool) => true;
type PageHistoryState = Pick<Notebook, 'pages' | 'pageTrash'> & { ink?: boolean };
interface LiveToolbar<T> {
  values: { readonly current: T };
  render: <R>(values: T, build: () => R) => R;
  commit: (values: T) => void;
}
/** Cache the unchanged toolbar tree; its event handlers still read the latest
 * committed editor values. Rendering a new tree never exposes uncommitted state. */
function createLiveToolbar<T>(initial: T): LiveToolbar<T> {
  let committed = initial, rendering: T | null = null;
  return {
    values: { get current() { return rendering ?? committed; } },
    render<R>(values: T, build: () => R): R {
      const previous = rendering; rendering = values;
      try { return build(); } finally { rendering = previous; }
    },
    commit(values: T) { committed = values; },
  };
}
function toolbarHandler<T extends (...args: any[]) => any>(read: () => T | undefined): T {
  return ((...args: Parameters<T>) => read()?.(...args)) as T;
}
export function IconButton({ icon: Icon, label, active, indicator, ...props }: { icon: LucideIcon; label: string; active?: boolean; indicator?: boolean } & HTMLMotionProps<'button'>) {
  const reducedMotion = useReducedMotion();
  return <motion.button type="button" title={label} aria-label={label} aria-pressed={active} {...props} whileHover={reducedMotion ? undefined : { y: -1 }} whileTap={reducedMotion ? undefined : { scale: .92 }} transition={{ type: 'spring', stiffness: 520, damping: 34 }} className={`${s.iconButton} ${active ? s.activeTool : ''} ${props.className || ''}`}><Icon size={20} strokeWidth={1.7} />{indicator && <ChevronDown className={s.toolIndicator} size={11} strokeWidth={2.4} aria-hidden="true" />}</motion.button>;
}

function ResponseSlider({ value = 0, onChange, language }: { value?: number; onChange: (value: number) => void; language: 'ar' | 'en' }) {
  const t = notesCopy(language);
  return <div className={s.advancedSliders}><label className={s.inspectorSlider}><span>{t.writingResponse}</span><input aria-label={t.writingResponse} type="range" min="0" max="100" value={Math.round(value * 100)} onChange={event => onChange(Number(event.target.value) / 100)} /><output>{Math.round(value * 100)}%</output></label><p className={s.toolHint}>{t.writingResponseHint}</p></div>;
}

function ScratchOptions({ settings, onChange, language }: { settings: EraserSettings; onChange: (value: Partial<EraserSettings>) => void; language: 'ar' | 'en' }) {
  const t = notesCopy(language);
  return <div className={s.advancedSliders}><label className={s.inspectorCheck}><input type="checkbox" checked={settings.scratchEnabled !== false} onChange={event => onChange({ scratchEnabled: event.target.checked })} />{t.scratchErase}</label>{settings.scratchEnabled !== false && <><SettingChoices kind="scratch" label={t.scratchMode} value={settings.scratchMode ?? 'strike'} options={[{ value: 'strike', label: t.strikeErase }, { value: 'scribble', label: t.scribbleErase }]} onChange={scratchMode => onChange({ scratchMode })} /><p className={s.toolHint}>{t.scratchHint}</p></>}</div>;
}

export function NotebookEditor({ stickers = [], onStickersChange = () => {}, allNotebooks, studyCollection, onOpenStudyCollection, onActivateStudyGroup, onSaveToReviewGroup, onBrowseHighlights, highlightJump, notebook, onChange, onBack, openTabs, onSwitchTab, onCloseTab, onNewTab, splitCount, onSplitChange, onFullscreenChange, compact = false, active: paneActive = true, scope, language, saveLabel, saveWarning, readOnlyReason, readOnlyAction, appearance, onAppearanceChange, darkMode, havenTheme, rebaseHistory, headerAccessory, collaboration }: {
  stickers?: readonly NoteSticker[]; onStickersChange?: (change: (items: NoteSticker[]) => NoteSticker[]) => void;
  studyCollection?: import('@/lib/notes/types').CourseHighlightCollection;
  onOpenStudyCollection?: () => void; onActivateStudyGroup?: (id: string) => void;
  onSaveToReviewGroup?: (pageId: string, highlightId: string, groupId: string) => void;
  allNotebooks?: Notebook[]; onBrowseHighlights?: (category: string, groupId?: string) => void; highlightJump?: { pageId: string; highlightId: string; token: number };
  readOnlyReason?: string;
  readOnlyAction?: { label: string; run: () => void };
  /** Shared notebooks: carries another member's change into each undo step instead of clearing them. */
  rebaseHistory?: (entry: { pages: NotePage[]; pageTrash?: Notebook['pageTrash'] }, before: Notebook, after: Notebook) => { pages: NotePage[]; pageTrash?: Notebook['pageTrash'] };
  headerAccessory?: ReactNode;
  collaboration?: NoteCollaboration;
  notebook: Notebook; onChange: (notebook: Notebook, ink?: boolean) => void; onBack: () => void; openTabs: Notebook[]; onSwitchTab: (id: string) => void; onCloseTab: (id: string) => void; onNewTab: () => void; splitCount: 1 | 2 | 3 | 4; onSplitChange: (count: 1 | 2 | 3 | 4) => void; onFullscreenChange?: (fullscreen: boolean) => void; compact?: boolean; active?: boolean; scope: string; language: 'ar' | 'en'; saveLabel: string; saveWarning: boolean; appearance: NotesAppearance; onAppearanceChange: (value: NotesAppearance) => void; darkMode: boolean; havenTheme: string;
}) {
  const workspace = useStudyWorkspace();
  const active = paneActive && (workspace?.notesVisible ?? true);
  const t = notesCopy(language);
  const reducedMotion = useReducedMotion();
  const [pageId, setPageId] = useState(notebook.pages[0].id);
  const [tool, setTool] = useState<NoteTool>('pen');
  useEffect(() => { if (tool === 'hand') setTool('pen'); }, [tool]);
  const [color, setColor] = useState('#243442');
  const toolLooks = useRef<ReturnType<typeof readNotesPreferences>['toolLooks']>({});
  const [width, setWidth] = useState(2.5);
  const [textSize, setTextSize] = useState(22);
  const [textFormatting, setTextFormatting] = useState<TextPreferences>(DEFAULT_TEXT_PREFERENCES);
  const [penStyle, setPenStyle] = useState<PenStyle>('fountain');
  const [penProfiles, setPenProfiles] = useState(DEFAULT_PEN_PROFILES);
  const [pencilTuning, setPencilTuning] = useState<InkTuning>({ ...DEFAULT_INK_TUNING, pencilTexture: 'grass' });
  const inkTuning = tool === 'pencil' ? pencilTuning : penProfiles[penStyle];
  const visibleInkSliders = penSliders[penStyle];
  const presetTool: ColorPresetTool | null = tool === 'pen' || tool === 'pencil' || tool === 'highlighter' || tool === 'text' ? tool : isShapeTool(tool as DrawingTool) ? 'shape' : null;
  const [highlighterTuning, setHighlighterTuning] = useState<HighlighterTuning>(DEFAULT_HIGHLIGHTER_TUNING);
  const [shapeHold, setShapeHold] = useState(DEFAULT_SHAPE_HOLD);
  const pencilTextureControl = <label className={s.pencilTextureChoice}>
    <span>{language === 'ar' ? 'نسيج المرسمة' : 'Pencil texture'}</span>
    <select value={pencilTuning.pencilTexture} onChange={event => {
      if (isPencilTexture(event.target.value)) updateInkTuning({ pencilTexture: event.target.value });
    }}>
      {Object.entries(PENCIL_TEXTURE_NAMES).map(([value, names]) => <option key={value} value={value}>{names[language === 'ar' ? 1 : 0]}</option>)}
    </select>
  </label>;
  const currentShapeHold = tool === 'pen' || tool === 'pencil' || tool === 'highlighter' ? shapeHold[tool] : shapeHold.pen;
  const [eraserSettings, setEraserSettings] = useState<EraserSettings>(DEFAULT_ERASER_SETTINGS);
  const [wakeLockUnavailable, setWakeLockUnavailable] = useState(false);
  const [hoveredPage, setHoveredPage] = useState<{ id: string; left: number; top: number } | null>(null);
  const [scanFile, setScanFile] = useState<File | null>(null);
  const lastWritingTool = useRef<NoteTool>('pen');
  const [fillColor, setFillColor] = useState('#42766c');
  const [fillOpacity, setFillOpacity] = useState(0);
  const [cornerRadius, setCornerRadius] = useState(0);
  const [showPages, setShowPages] = useState(false);
  const [railTab, setRailTab] = useState<'pages' | 'highlights'>('pages');
  const [highlightFilter, setHighlightFilter] = useState('');
  const [highlightDraft, setHighlightDraft] = useState<{ pageId: string; item: StudyHighlight; isNew?: boolean } | null>(null);
  const [highlightDetailSnapshot, setHighlightDetail] = useState<{ pageId: string; item: StudyHighlight } | null>(null);
  const currentDetail = highlightDetailSnapshot && notebook.pages.find(p => p.id === highlightDetailSnapshot.pageId)?.highlights?.find(item => item.id === highlightDetailSnapshot.item.id && !item.deletedAt);
  const highlightDetail = currentDetail && highlightDetailSnapshot ? { pageId: highlightDetailSnapshot.pageId, item: currentDetail } : null;
  const [resizingHighlight, setResizingHighlight] = useState(false);
  useEffect(() => { setResizingHighlight(false); }, [highlightDetail?.item.id]);
  const ht = highlightCopy(language);
  const allHighlights = useMemo(() => highlightEntries([notebook], studyCollection ? [studyCollection] : []), [notebook, studyCollection]);
  const highlightCategories = studyCollection ? studyCollection.groups.filter(group => !group.deletedAt).map(group => ({ category: group.title, color: group.color, groupId: group.id, collectionId: studyCollection.id })) : [...new Map(allHighlights.map(({ highlight }) => [highlight.category, { category: highlight.category, color: highlight.color }])).values()];

  const [activePanel, setActivePanel] = useState<'tool' | 'shapes' | 'toolbar' | 'add' | 'document' | 'ruler' | null>(null);
  useEffect(() => {
    if (!active) { setActivePanel(null); setHoveredPage(null); }
  }, [active]);
  const [selectedShapeTool, setSelectedShapeTool] = useState<NoteShapeTool>('line');
  const pullIndicator = useRef<HTMLButtonElement>(null);
  const suppressPullClick = useRef(false);
  const [showZoomWindow, setShowZoomWindow] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const previousZoom = useRef(1);
  const [rulerGuide, setRulerGuide] = useState<RulerGuide | null>(null);
  const [textSelectionInfo, setTextSelectionInfo] = useState<{ text: string; pageId: string; bounds: Bounds } | null>(null);
  useEffect(() => { setTextSelectionInfo(null); }, [pageId, scope, notebook.id]);
  const stickerInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setRulerGuide(null); }, [pageId]);
  const stickerRequest = useRef(0), stickerQueue = useRef<Promise<void>>(Promise.resolve());
  const preparedStickers = useRef(new Map<string, { assetId: string; width: number; height: number }>());
  const [stickersWaiting, setStickersWaiting] = useState(0), [stickerNotice, setStickerNotice] = useState(false);
  // A short wait shows nothing; only a slow download explains itself.
  useEffect(() => {
    if (!stickersWaiting) { setStickerNotice(false); return; }
    const timer = setTimeout(() => setStickerNotice(true), 400);
    return () => clearTimeout(timer);
  }, [stickersWaiting]);
  useEffect(() => () => { stickerRequest.current++; }, [scope, notebook.id]);
  const [dragDock, setDragDock] = useState<NoteDocumentSettings['toolbarPosition'] | null>(null);
  const [dragPosition, setDragPosition] = useState<{ left: number; top: number } | null>(null);
  const dragStart = useRef<{ pointerId: number; startX: number; startY: number } | null>(null);
  const [expansion, setExpansion] = useState({ left: 0, right: 0 });
  // Expanding one page or the whole file (Hanaa, 2026-11-12): the dialog edits the
  // current page's exact margins, and can apply them to every page instead.
  const [expandScope, setExpandScope] = useState<'page' | 'all'>('page');
  const expansionDrag = useRef<{ side: 'left' | 'right'; x: number; value: number; scale: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  // A pinch never re-renders the editor while it moves: the stage is scaled on
  // the compositor, PDF rendering pauses in every pane so no raster work steals
  // a frame, and one render settles it on release (Hanaa, 2026-11-11: 60 fps).
  const zooming = useRef(false), pinchActivity = useRef({});
  const [pinchSettle, setPinchSettle] = useState(0);
  const paperStage = useRef<HTMLDivElement>(null);
  const pinchVisual = useRef<{ base: number; scale: number; x: number; y: number; left: number; top: number; clientX: number; clientY: number; centerX: number; pageCenterX: number } | null>(null);
  const [fit, setFit] = useState(1);
  const [mountedPageIds, setMountedPageIds] = useState<Set<string>>(() => new Set([pageId]));
  const [selected, setSelected] = useState<string[]>([]);
  const [selectionRegion,setSelectionRegion]=useState<Point[] | null>(null);
  const [capture,setCapture]=useState<{url:string;blob:Blob;kind:'objects'|'region'} | null>(null);
  const [captureBusy,setCaptureBusy]=useState(false);
  const captureRequest=useRef(0);
  useEffect(()=>{setSelectionRegion(null);captureRequest.current++;setCaptureBusy(false);setCapture(null);},[pageId,tool,active]);
  useEffect(()=>()=>{if(capture)URL.revokeObjectURL(capture.url)},[capture]);
  useEffect(()=>()=>{captureRequest.current++},[]);
  const [selectionSettings, setSelectionSettings] = useState(DEFAULT_SELECTION);
  const [readingText, setReadingText] = useState(false);
  const [canPaste, setCanPaste] = useState(false);
  const [pasteAt, setPasteAt] = useState<{ pageId: string; point: Point } | null>(null);
  useEffect(() => { setPasteAt(current => active && current?.pageId === pageId ? current : null); }, [pageId, active]);
  useEffect(() => { setPasteAt(null); }, [tool]);
  useEffect(() => {
    if (!pasteAt) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-note-selection-popover]')) setPasteAt(null);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPasteAt(null); };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', escape);
    };
  }, [pasteAt]);
  const pasteContext = useRef({ scope, notebookId: notebook.id, active });
  pasteContext.current = { scope, notebookId: notebook.id, active };
  const pasteEpoch = useRef(0);
  useEffect(() => () => { pasteEpoch.current++; }, [scope, notebook.id]);
  const [selectionResolution, setSelectionResolution] = useState(2);
  const [selectionMessage, setSelectionMessage] = useState('');
  const [aspectLocked, setAspectLocked] = useState(true);
  const [dialog, setDialog] = useState<'export' | 'paper' | 'deletePage' | 'pageTrash' | 'shapeStyle' | 'inkSettings' | 'highlighterSettings' | 'eraserSettings' | 'goToPage' | 'clearPage' | 'expandPage' | 'havi' | 'stickers' | null>(null);
  const [goToNumber, setGoToNumber] = useState(1);
  const [outlineDraft, setOutlineDraft] = useState('');
  const [textEdit, setTextEdit] = useState<{ pageId: string; x: number; y: number; id?: string; value: string; size: number; color: string; w?: number; h?: number; rotation?: number; transform?: NoteText['transform']; groupId?: string; fontFamily: NonNullable<NoteText['fontFamily']>; bold: boolean; italic: boolean; underline: boolean; strikethrough: boolean; alignment: NonNullable<NoteText['alignment']>; lineSpacing: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [historyTick, setHistoryTick] = useState(0);
  const past = useRef<PageHistoryState[]>([]), future = useRef<PageHistoryState[]>([]);
  const viewport = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const shapeToolRef = useRef<HTMLDivElement>(null);
  const shapePickerRef = useRef<HTMLDivElement>(null);
  const shapeListRef = useRef<HTMLDivElement>(null);
  const [shapePickerPosition, setShapePickerPosition] = useState<{ left: number; top: number } | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement>(null);
  const toolbarClear = useRef({ top: 0, right: 0, bottom: 0, left: 0 });
  const [toolbarClearSides, setToolbarClearSides] = useState(0);
  useLayoutEffect(() => {
    const root=editorRef.current,bar=toolbarRef.current;if(!root || !bar)return;
    const header=root.querySelector<HTMLElement>(`.${s.editorHeader}`),tabs=root.querySelector<HTMLElement>(`.${s.documentTabs}`);
    const place=()=>{
      const rect=root.getBoundingClientRect();
      if(bar.dataset.dragging==='true')return;
      const top=Math.max(header?.getBoundingClientRect().bottom ?? rect.top,tabs?.getBoundingClientRect().bottom ?? rect.top)-rect.top+8;
      root.style.setProperty('--notes-toolbar-top',`${top}px`);
      root.style.setProperty('--notes-panel-top',`${top+bar.offsetHeight+8}px`);
      const pageArea=viewport.current?.getBoundingClientRect();
      if(pageArea){
        root.style.setProperty('--notes-toolbar-center',`${pageArea.left+pageArea.width/2-rect.left}px`);
        root.style.setProperty('--notes-toolbar-max-width',`${Math.max(0,pageArea.width-24)}px`);
      }
      // The bar floats over the page area like Goodnotes: pages rest clear of it
      // and scroll beneath it, with no reserved strip. Only an open page list on
      // the bar's side moves aside, so the bar never covers the list.
      const body=root.querySelector<HTMLElement>(`.${s.editorBody}`)?.getBoundingClientRect(),edge=bar.getBoundingClientRect(),dock=bar.dataset.dock;
      const rail=root.querySelector<HTMLElement>(`.${s.pageRail}`)?.getBoundingClientRect();
      const railOnDock=!!body && !!rail && rail.width>0 && (dock==='left' ? rail.left+rail.width/2<body.left+body.width/2 : dock==='right' ? rail.left+rail.width/2>body.left+body.width/2 : false);
      const gaps={top:edge.bottom-(body?.top ?? 0),bottom:(body?.bottom ?? 0)-edge.top,left:edge.right-(body?.left ?? 0),right:(body?.right ?? 0)-edge.left};
      const next={top:0,right:0,bottom:0,left:0};
      for(const side of ['top','right','bottom','left'] as const){
        const gap=body && dock===side ? Math.max(0,gaps[side])+8 : 0;
        root.style.setProperty(`--notes-body-clear-${side}`,`${railOnDock ? gap : 0}px`);
        next[side]=railOnDock ? 0 : gap;
        root.style.setProperty(`--notes-clear-${side}`,`${next[side]}px`);
      }
      const previous=toolbarClear.current;
      if(next.top!==previous.top||next.right!==previous.right||next.bottom!==previous.bottom||next.left!==previous.left){toolbarClear.current=next;setToolbarClearSides(next.left+next.right);}
    };
    const observer=new ResizeObserver(place);observer.observe(root);observer.observe(bar);if(header)observer.observe(header);if(tabs)observer.observe(tabs);if(viewport.current)observer.observe(viewport.current);place();
    const docked=new MutationObserver(place);docked.observe(bar,{attributes:true,attributeFilter:['data-dock']});
    return()=>{observer.disconnect();docked.disconnect();};
  }, [notebook.documentSettings?.sidebarPosition, fullScreen]);
  // A scrolling preset strip fades only on the edge that hides items, so a cut
  // item reads as "more this way" instead of a broken layout.
  const markStripEdges = useCallback(() => {
    for (const strip of toolbarRef.current?.querySelectorAll<HTMLElement>('[data-note-preset-strip] > *') ?? []) {
      const box = strip.getBoundingClientRect(), items = [...strip.children].map(item => item.getBoundingClientRect()).filter(rect => rect.width || rect.height);
      const hidden = { left: items.some(rect => rect.left < box.left - 1), right: items.some(rect => rect.right > box.right + 1), top: items.some(rect => rect.top < box.top - 1), bottom: items.some(rect => rect.bottom > box.bottom + 1) };
      const fade = Object.entries(hidden).filter(([, value]) => value).map(([side]) => side).join(' ');
      if ((strip.dataset.fade ?? '') !== fade) { if (fade) strip.dataset.fade = fade; else delete strip.dataset.fade; }
    }
  }, []);
  useEffect(() => {
    const bar = toolbarRef.current; if (!bar) return;
    const observer = new ResizeObserver(markStripEdges); observer.observe(bar);
    bar.addEventListener('scroll', markStripEdges, true);
    return () => { observer.disconnect(); bar.removeEventListener('scroll', markStripEdges, true); };
  }, [markStripEdges]);
  const lastTextPencilDown = useRef(-Infinity);
  const textDrag = useRef<{ pointerId: number; clientX: number; clientY: number; x: number; y: number; pageId: string } | null>(null);
  const zoomWindowViewport = useRef<HTMLDivElement>(null);
  const pageNodes = useRef(new Map<string, HTMLDivElement>());
  const visiblePageIds = useRef(new Set<string>());
  const pendingNavigation = useRef<string | null>(null);
  const pendingZoomAnchor = useRef<{ pageId: string; x: number; y: number; clientX: number; clientY: number } | null>(null);
  const imageInput = useRef<HTMLInputElement>(null), imagePageInput = useRef<HTMLInputElement>(null), cameraInput = useRef<HTMLInputElement>(null), scanInput = useRef<HTMLInputElement>(null), pdfInput = useRef<HTMLInputElement>(null);
  const modalTone = appearance === 'black' ? 'black' : darkMode ? 'notes' : undefined;
  const live = useRef(notebook); live.current = notebook;
  // Every version this window makes itself. A notebook arriving in any other version was changed by another
  // window or device; undo restores whole pages, so it would drop that change: the history starts over instead.
  const emitted = useRef(new WeakSet<Notebook>([notebook]));
  // Every change to this notebook passes here, so read-only is enforced once, for all of them,
  // including work that started before the notebook was deleted on another device.
  const readOnly = useRef(!!readOnlyReason); readOnly.current = !!readOnlyReason;
  const emit = useCallback((next: Notebook, ink?: boolean) => { if (readOnly.current) return; emitted.current.add(next); live.current = next; onChange(next, ink); }, [onChange]);
  const previousNotebook = useRef(notebook);
  useEffect(() => {
    const before = previousNotebook.current; previousNotebook.current = notebook;
    if (emitted.current.has(notebook)) return;
    emitted.current.add(notebook);
    if (rebaseHistory) { past.current = past.current.map(entry => rebaseHistory(entry, before, notebook)); future.current = future.current.map(entry => rebaseHistory(entry, before, notebook)); }
    else { past.current = []; future.current = []; }
    setHistoryTick(n => n + 1);
  }, [notebook]);
  const currentId = useRef(pageId); currentId.current = pageId;
  const page = notebook.pages.find(p => p.id === pageId) || notebook.pages[0];
  useLayoutEffect(() => {
    const input = textInputRef.current;
    if (!textEdit || !input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.max(30, input.scrollHeight + 2)}px`;
  }, [textEdit?.value, textEdit?.size, textEdit?.lineSpacing, pageId, zoom, fit]);
  useLayoutEffect(() => {
    const input = textInputRef.current;
    if (!textEdit || !input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [textEdit?.pageId, textEdit?.id, textEdit?.x, textEdit?.y]);
  const expandedSelected = useMemo(() => expandSelectionGroups(page.elements, selected), [page.elements, selected]);
  const index = notebook.pages.findIndex(p => p.id === page.id);
  const currentExpansion = notePageExpansion(page), contentWidth = page.width - currentExpansion.left - currentExpansion.right;
  const scrollDirection = notebook.scrollDirection ?? 'vertical';
  const zoomLimits = noteZoomLimits(notebook.zoomLimits);
  const [documentDefaults, setDocumentDefaults] = useState(() => readNotesPreferences(scope).documentDefaults);
  const documentSettings = useMemo(() => ({ ...DEFAULT_NOTE_DOCUMENT_SETTINGS, ...documentDefaults, ...notebook.documentSettings }), [documentDefaults, notebook.documentSettings]);
  const pressure = documentSettings.stylusPressure !== false;
  const allowTouch = documentSettings.drawWithFinger === true;
  const palmRejection = documentSettings.palmRejection === true;
  const locked = documentSettings.locked || !!readOnlyReason;
  const stickerReadOnly = useRef(locked); stickerReadOnly.current = locked;
  useEffect(() => { if (tool !== 'lasso' || locked || !active) setResizingHighlight(false); }, [tool, locked, active]);
  const activeTool = locked ? 'hand' : tool;
  const toolbarTools: NoteTool[] = (documentSettings.toolbarTools ?? DEFAULT_NOTE_DOCUMENT_SETTINGS.toolbarTools!).filter(id => id !== 'hand');
  // Fingers scroll and select text natively unless the tool itself needs them.
  const nativeScrolling = locked || (!allowTouch && tool !== 'text' && !(tool === 'eraser' && eraserSettings.ignoreStylus));
  const visibleShapes = toolbarTools.some(id => isShapeTool(id as DrawingTool));
  const toolbarChoices = [...toolbarTools, ...tools.map(([id]) => id).filter(id => !toolbarTools.includes(id))].filter(id => !isShapeTool(id as DrawingTool));
  useEffect(() => {
    if (documentSettings.autoScreenLock !== false || !paneActive || workspace?.notesVisible === false) { setWakeLockUnavailable(false); return; }
    let active = true, pending = false, sentinel: WakeLockSentinel | null = null;
    const acquire = async () => {
      if (!active || pending || sentinel || document.visibilityState !== 'visible') return;
      if (!navigator.wakeLock) { setWakeLockUnavailable(true); return; }
      pending = true;
      try {
        const granted = await navigator.wakeLock.request('screen');
        if (!active || document.visibilityState !== 'visible') await granted.release();
        else { sentinel = granted; setWakeLockUnavailable(false); }
      } catch { if (active) setWakeLockUnavailable(true); }
      finally { pending = false; }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void acquire();
      else { void sentinel?.release(); sentinel = null; }
    };
    document.addEventListener('visibilitychange', onVisibility);
    void acquire();
    return () => { active = false; document.removeEventListener('visibilitychange', onVisibility); void sentinel?.release(); };
  }, [documentSettings.autoScreenLock, notebook.id, active]);
  const pageLayoutKey = `${fullScreen}:` + notebook.pages.map(p => `${p.id}:${p.width}:${p.height}`).join('|');
  // Scrolling changes selection, never the document's fit or zoom.
  const pageScale = (target: NotePage) => (fullScreen ? fit / target.width : Math.min(1.2, Math.max(.15, fit / target.width))) * zoom;
  const zoomWindowScale = 1.8;
  const stageWidth = scrollDirection === 'horizontal'
    ? notebook.pages.reduce((total, target) => total + target.width * pageScale(target), 64) + Math.max(0, notebook.pages.length - 1) * 28
    : Math.max(...notebook.pages.map(p => p.width * pageScale(p))) + (fullScreen ? 20 : 32) + toolbarClearSides;
  const reportError = useCallback((key: string) => setError(key), []);
  const reportFountainError = useCallback((fountain: boolean) => reportError(fountain ? 'nativeFountainUnavailable' : 'nativeInkUnavailable'), [reportError]);
  useEffect(() => {
    const refresh = () => {
    const preferences = readNotesPreferences(scope);
    setDocumentDefaults(preferences.documentDefaults);
    setShowPages(preferences.showPages); setAspectLocked(preferences.aspectLocked); setSelectionResolution(preferences.selectionResolution); setSelectedShapeTool(preferences.preferredShape);
    setPenStyle(preferences.ink.style);
    setPenProfiles(preferences.penProfiles);
    setPencilTuning({ ...preferences.pencilInk, pencilTexture: preferences.pencilInk.pencilTexture ?? 'grass' });
    setHighlighterTuning(preferences.highlighter);
    setShapeHold(preferences.shapeHold);
    setEraserSettings(preferences.eraser);
    toolLooks.current = preferences.toolLooks;
    setTool(preferences.activeTool);
    if (isShapeTool(preferences.activeTool as DrawingTool)) setSelectedShapeTool(preferences.activeTool as NoteShapeTool);
    setFillOpacity(preferences.shapeAppearance.fillOpacity); setCornerRadius(preferences.shapeAppearance.cornerRadius);
    setColor(preferences.toolLooks[preferences.activeTool]?.color ?? (preferences.activeTool === 'highlighter' ? '#f2ce4f' : '#243442'));
    setWidth(preferences.toolLooks[preferences.activeTool]?.width ?? (preferences.activeTool === 'highlighter' ? 20 : 2.5));
    setFillColor(preferences.toolLooks.fill?.color ?? '#42766c');
    setTextSize(preferences.textSize);
    setTextFormatting(preferences.textFormatting);
    setSelectionSettings(preferences.selection);
    };
    refresh();
    return listenNotesPreferences(scope, refresh);
  }, [scope]);
  useEffect(() => { if (tool !== 'eraser') lastWritingTool.current = tool; }, [tool]);
  const rememberLook = (id: NoteTool | 'fill', nextColor: string, nextWidth: number) => {
    toolLooks.current = { ...readNotesPreferences(scope).toolLooks, [id]: { color: nextColor, width: nextWidth } };
    saveNotesPreferences(scope, { toolLooks: { [id]: { color: nextColor, width: nextWidth } } });
  };
  const selectTool = (id: NoteTool, reveal = true) => {
    const sameTool = id === tool;
    if (id !== tool) {
      const defaults = id === 'highlighter' ? defaultHighlighterLook : { color: '#243442', width: 2.5 };
      const look = readNotesPreferences(scope).toolLooks[id] ?? defaults;
      setColor(look.color);
      setWidth(look.width);
    }
    setReadingText(false); setSelectionMessage('');
    setTool(id); saveNotesPreferences(scope, { activeTool: id });
    if (isShapeTool(id as DrawingTool)) { setSelectedShapeTool(id as NoteShapeTool); saveNotesPreferences(scope, { preferredShape: id as NoteShapeTool }); }
    setActivePanel(current => reveal && sameTool && hasToolSettings(id) ? current === 'tool' ? null : 'tool' : null);
  };
  // Apple Pencil squeeze and double-tap, sent only by the native iPad frame.
  const pencilToken = useRef(Symbol('notes-editor'));
  const previousTool = useRef<NoteTool>('pen');
  useEffect(() => { if (tool !== 'eraser') previousTool.current = tool; }, [tool]);
  const [pencilPalette, setPencilPalette] = useState<{ anchor: PencilAnchor | null } | null>(null);
  const closePencilPalette = useCallback(() => setPencilPalette(null), []);
  useEffect(() => {
    if (!active || locked || dialog || textEdit) setPencilPalette(null);
  }, [active, locked, dialog, textEdit]);
  const pencilGesture = useRef<(gesture: PencilGesture, anchor?: PencilAnchor) => void>(() => {});
  pencilGesture.current = (gesture, anchor) => {
    if (!active || locked || dialog || textEdit) return;
    if (pencilOwner && pencilOwner !== pencilToken.current) return;
    if (workspace && workspace.focusedPane !== 'notes') return;
    if (gesture === 'doubleTap') {
      setPencilPalette(null);
      selectTool(tool === 'eraser' ? previousTool.current : 'eraser', false);
    } else {
      setActivePanel(null);
      setPencilPalette(current => current ? null : { anchor: anchor ?? null });
    }
  };
  useEffect(() => {
    const token = pencilToken.current;
    const stop = onPencilGesture((gesture, anchor) => pencilGesture.current(gesture, anchor));
    return () => { stop(); if (pencilOwner === token) pencilOwner = null; };
  }, []);
  useEffect(() => {
    if (!activePanel) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (target instanceof Element && target.closest('[data-note-font-picker], [data-note-color-picker]')) return;
      if (!panelRef.current?.contains(target) && !toolbarRef.current?.contains(target) && !shapePickerRef.current?.contains(target)) setActivePanel(null);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [activePanel]);
  useLayoutEffect(() => {
    if (activePanel !== 'shapes') { setShapePickerPosition(null); return; }
    const position = () => {
      const anchor = shapeToolRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const width = Math.min(280, window.innerWidth - 16), height = 64;
      const dock = documentSettings.toolbarPosition;
      let left = anchor.left + anchor.width / 2 - width / 2;
      let top = dock === 'bottom' ? anchor.top - height - 8 : anchor.bottom + 8;
      if (dock === 'left' || dock === 'right') { left = dock === 'left' ? anchor.right + 10 : anchor.left - width - 10; top = anchor.top; }
      setShapePickerPosition({ left: Math.max(8, Math.min(window.innerWidth - width - 8, left)), top: Math.max(8, Math.min(window.innerHeight - height - 8, top)) });
    };
    position();
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
    const observer = new ResizeObserver(position); if (editorRef.current) observer.observe(editorRef.current);
    return () => { window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); observer.disconnect(); };
  }, [activePanel, documentSettings.toolbarPosition]);
  useLayoutEffect(() => {
    if (activePanel !== 'shapes') return;
    const list = shapeListRef.current, selected = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (list && selected) {
      const item = selected.getBoundingClientRect(), bounds = list.getBoundingClientRect();
      list.scrollLeft += language === 'ar' ? item.right - bounds.right : item.left - bounds.left;
    }
  }, [activePanel, shapePickerPosition !== null, language]);
  const changeFillColor = (value: string) => { setFillColor(value); rememberLook('fill', value, 1); };
  const changeColor = (value: string) => { setColor(value); rememberLook(tool, value, width); if (tool === 'text') setTextEdit(current => current ? { ...current, color: value } : null); };
  const changeTextSize = (value: number) => { setTextSize(value); setTextEdit(current => current ? { ...current, size: value } : null); saveNotesPreferences(scope, { textSize: value }); };
  const changeWidth = (value: number) => { if (!Number.isFinite(value) || value < .1 || value > 40) return; setWidth(value); rememberLook(tool, color, value); };
  const updateInkTuning = (change: Partial<Omit<InkTuning, 'style'>>) => {
    if (tool === 'pencil') {
      const next = { ...pencilTuning, ...change };
      setPencilTuning(next);
      saveNotesPreferences(scope, { pencilInk: next });
      return;
    }
    const next = { ...penProfiles[penStyle], ...change };
    const profiles = { ...penProfiles, [penStyle]: next };
    setPenProfiles(profiles);
    saveNotesPreferences(scope, { penProfiles: profiles, ink: next });
  };
  const choosePenStyle = (style: PenStyle) => {
    setPenStyle(style);
    saveNotesPreferences(scope, { ink: penProfiles[style] });
  };
  const updateHighlighterTuning = (change: Partial<HighlighterTuning>) => {
    const next = { ...highlighterTuning, ...change };
    setHighlighterTuning(next);
    saveNotesPreferences(scope, { highlighter: next });
  };
  const updateShapeHold = (change: Partial<typeof currentShapeHold>) => {
    if (tool !== 'pen' && tool !== 'pencil' && tool !== 'highlighter') return;
    const next = { ...shapeHold, [tool]: { ...shapeHold[tool], ...change } };
    setShapeHold(next);
    saveNotesPreferences(scope, { shapeHold: next });
  };
  const updateEraserSettings = (change: Partial<EraserSettings>) => {
    const next = { ...eraserSettings, ...change };
    setEraserSettings(next);
    saveNotesPreferences(scope, { eraser: next });
  };
  const rememberTemplate = (paper: PaperStyle) => {
    const next = [paper, ...readNotesPreferences(scope).recentTemplates.filter(item => item !== paper)].slice(0, 3);
    saveNotesPreferences(scope, { recentTemplates: next });
  };

  const commit = useCallback((pages: NotePage[], pageTrash = live.current.pageTrash, ink?: boolean) => {
    if (readOnly.current || live.current.documentSettings?.locked || (pages === live.current.pages && pageTrash === live.current.pageTrash) || !pages.length) return;
    past.current.push({ pages: live.current.pages, pageTrash: live.current.pageTrash, ink }); if (past.current.length > 80) past.current.shift();
    future.current = []; setHistoryTick(n => n + 1);
    const next = { ...live.current, pages, pageTrash, updatedAt: Date.now() };
    emit(next, ink);
  }, [emit]);
  const changePageById = useCallback((id: string, change: (p: NotePage) => NotePage, ink?: boolean) => {
    commit(live.current.pages.map(p => {
      if (p.id !== id) return p;
      const next = change(p);
      if (next.elements === p.elements) return next;
      const paperAssets = new Set(stickers.flatMap(item => item.assetId ? [item.assetId] : []));
      if (!next.elements.some(item => item.kind === 'image' && (item.stickyNote || paperAssets.has(item.assetId)))) return next;
      const marked = next.elements.map(item => item.kind === 'image' && item.stickyNote === undefined && paperAssets.has(item.assetId) ? { ...item, stickyNote: true } : item);
      const elements = attachNewStickyWriting(p.elements, marked);
      return elements === next.elements ? next : { ...next, elements };
    }), live.current.pageTrash, ink);
  }, [commit, stickers]);
  const changePage = useCallback((change: (p: NotePage) => NotePage) => changePageById(currentId.current, change), [changePageById]);
  const handwriting = useHandwriting({ scope, notebookId: notebook.id, pageId, active,
    getNotebook: () => live.current,
    changePage: (id, elements) => { changePageById(id, page => ({ ...page, elements }), true); setSelected([]); },
  });
  const inkActivity=useRef({});
  const inkReleaseTimer=useRef<ReturnType<typeof setTimeout> | null>(null);
  const beginInk=()=>{
    if(inkReleaseTimer.current!==null)clearTimeout(inkReleaseTimer.current);
    inkReleaseTimer.current=null;
    noteRenderScheduler.activity(inkActivity.current,true);handwriting.begin();
  };
  const endInk=()=>{
    handwriting.end();
    if(inkReleaseTimer.current!==null)clearTimeout(inkReleaseTimer.current);
    // A lifted nib between letters is still writing. Do not resume PDF
    // continuations/thumbnail jobs inside these short gaps.
    inkReleaseTimer.current=setTimeout(()=>{inkReleaseTimer.current=null;noteRenderScheduler.activity(inkActivity.current,false);},200);
  };
  useEffect(()=>()=>{if(inkReleaseTimer.current!==null)clearTimeout(inkReleaseTimer.current);noteRenderScheduler.activity(inkActivity.current,false);noteRenderScheduler.activity(pinchActivity.current,false);},[]);
  useEffect(()=>{setSelectionRegion(null)},[page.elements]);
  useEffect(() => { if (selectionRegion || selected.length) setHighlightDetail(null); }, [selectionRegion, selected]);
  const changeInkElements = (id: string, elements: NoteElement[]) => {
    const before = live.current.pages.find(page => page.id === id)?.elements ?? [];
    changePageById(id, page => ({ ...page, elements }), true); handwriting.record(id, before, elements);
  };
  const appendNativeStroke = (id: string, stroke: InkStroke) => {
    const target = live.current.pages.find(item => item.id === id);
    if (!target || target.elements.some(item => item.id === stroke.id)) return;
    changeInkElements(id, [...target.elements, stroke]);
  };
  const undo = useCallback(() => {
    handwriting.cancel();
    if (readOnly.current || live.current.documentSettings?.locked) return;
    const previous = past.current.pop(); if (!previous) return;
    const { ink, pages, pageTrash } = previous;
    future.current.push({ pages: live.current.pages, pageTrash: live.current.pageTrash, ink }); setSelected([]); setHistoryTick(n => n + 1);
    const next = { ...live.current, pageTrash, pages: restoreNotePageLayouts(pages, live.current.pages), updatedAt: Date.now() }; emit(next, ink);
  }, [emit]);
  const redo = useCallback(() => {
    handwriting.cancel();
    if (readOnly.current || live.current.documentSettings?.locked) return;
    const next = future.current.pop(); if (!next) return;
    const { ink, pages, pageTrash } = next;
    past.current.push({ pages: live.current.pages, pageTrash: live.current.pageTrash, ink }); setSelected([]); setHistoryTick(n => n + 1);
    const updated = { ...live.current, pageTrash, pages: restoreNotePageLayouts(pages, live.current.pages), updatedAt: Date.now() }; emit(updated, ink);
  }, [emit]);
  useEffect(() => {
    if (!notebook.pages.some(p => p.id === pageId)) { const nextId = notebook.pages[Math.min(index, notebook.pages.length - 1)].id; currentId.current = nextId; setPageId(nextId); }
  }, [notebook.pages, pageId, index]);
  useEffect(() => {
    const el = viewport.current; if (!el) return;
    // A side toolbar floats over the page area; the fit leaves its width free.
    const measure = () => { const width = el.clientWidth - toolbarClearSides; setFit(Math.max(1, fullScreen ? width - 20 : width - (width < 600 ? 24 : 80))); };
    const observer = new ResizeObserver(measure);
    observer.observe(el); measure(); return () => observer.disconnect();
  }, [fullScreen, toolbarClearSides]);
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (!active || (workspace && workspace.focusedPane !== 'notes')) return;
      if (workspace && !fullScreen && !editorRef.current?.contains(e.target as Node)) return;
      if (e.key === 'Escape' && fullScreen && !dialog && !textEdit) { e.preventDefault(); exitFullScreen(); return; }
      if (dialog || textEdit || (e.target instanceof HTMLElement && (e.target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)))) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && !locked && !readingText) { e.preventDefault(); void pasteObjects(); return; }
      if ((e.metaKey || e.ctrlKey) && tool === 'lasso' && !readingText && !locked) {
        const key = e.key.toLowerCase();
        if (key === 'c' || key === 'x') { e.preventDefault(); copyObjects(key === 'x'); return; }
        if (key === 'a') { e.preventDefault(); selectAllObjects(); return; }
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const map: Record<string, NoteTool> = { p: 'pen', e: 'eraser', l: 'lasso', t: 'text', v: 'lasso' };
      if (map[key] && !live.current.documentSettings?.locked) selectTool(map[key]);
      if (selected.length && key.startsWith('arrow') && !live.current.documentSettings?.locked) {
        const step = e.shiftKey ? 10 : 1;
        const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
        const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
        if (dx || dy) { e.preventDefault(); changePage(p => ({ ...p, elements: translateElements(p.elements, selected, dx, dy) })); }
      }
      if ((key === 'delete' || key === 'backspace') && selected.length) { e.preventDefault(); changePage(p => ({ ...p, elements: p.elements.filter(el => !expandedSelected.includes(el.id)) })); setSelected([]); }
      if (key === 'escape') { setSelected([]); setActivePanel(null); if (fullScreen) exitFullScreen(); }
    };
    window.addEventListener('keydown', handle); return () => window.removeEventListener('keydown', handle);
  }, [undo, redo, selected, changePage, dialog, textEdit, tool, color, width, fullScreen, active, readingText, locked, selectionSettings, scope, workspace?.focusedPane]);

  const scrollToPage = (container: HTMLDivElement, target: HTMLDivElement, behavior: ScrollBehavior = 'auto') => {
    // Land the page just clear of a floating toolbar on that side.
    if (scrollDirection === 'horizontal') container.scrollTo({ left: Math.max(0, target.offsetLeft - 18 - toolbarClear.current.left), behavior });
    else container.scrollTo({ top: Math.max(0, target.offsetTop - 18 - toolbarClear.current.top), behavior });
  };
  const navigate = (id: string) => {
    currentId.current = id; setPageId(id); setSelected([]); setHoveredPage(null);
    const target = pageNodes.current.get(id), container = viewport.current;
    if (target && container) scrollToPage(container, target);
    else pendingNavigation.current = id;
  };
  const setPageDirection = (direction: NoteScrollDirection) => {
    if (readOnlyReason) return;
    if (direction === scrollDirection && notebook.scrollDirection !== undefined) return;
    pendingNavigation.current = page.id;
    const next = { ...live.current, scrollDirection: direction, updatedAt: Date.now() };
    saveNotesPreferences(scope, { scrollDirection: direction });
    emit(next);
  };
  const addPageAt = (position: 'before' | 'after' | 'end', paper: PaperStyle = page.paper) => {
    if (live.current.documentSettings?.locked) return;
    const next = { ...newPage(paper, page.paperColor), width: page.width, height: page.height };
    const pages = [...live.current.pages];
    pages.splice(position === 'end' ? pages.length : index + (position === 'after' ? 1 : 0), 0, next);
    commit(pages); navigate(next.id); rememberTemplate(paper); setDialog(null);
  };
  const addPage = () => addPageAt('after');
  const previewPage = (id: string, button: HTMLButtonElement) => {
    if (documentSettings.hoverPreview === false) return;
    const rect = button.getBoundingClientRect(), previewWidth = 304;
    setHoveredPage({ id, left: rect.right + previewWidth + 12 <= window.innerWidth ? rect.right + 12 : Math.max(8, rect.left - previewWidth - 12), top: Math.max(8, Math.min(rect.top, window.innerHeight - 420)) });
  };
  const recenterEnabled = fullScreen && documentSettings.fullscreenFitWidth !== false;
  const minimumZoom = recenterEnabled ? Math.max(1, zoomLimits.min) : zoomLimits.min;
  const maximumZoom = Math.max(minimumZoom, zoomLimits.max);
  const clampZoom = (value: number) => Math.min(maximumZoom, Math.max(minimumZoom, value));
  /** Exact side margins for this page, or for every page of the file, as one undo step. */
  const applyExpansion = (left: number, right: number) => {
    const all = expandScope === 'all' && live.current.pages.length > 1;
    const pages = live.current.pages.map(item => all || item.id === page.id ? setNotePageExpansion(item, left, right) : item);
    setDialog(null);
    if (pages.every((item, i) => item === live.current.pages[i])) return;
    const next = pages.find(item => item.id === page.id) ?? page;
    commit(pages);
    setZoom(current => clampZoom(current * next.width / page.width)); setSelected([]); setRulerGuide(null); pendingNavigation.current = page.id;
  };
  const pageAtPoint = (clientX: number, clientY: number) => {
    for (const target of notebook.pages) {
      const bounds = pageNodes.current.get(target.id)?.getBoundingClientRect();
      if (bounds && clientX >= bounds.left && clientX <= bounds.right && clientY >= bounds.top && clientY <= bounds.bottom) return target;
    }
    return page;
  };
  const zoomAt = (factor: number, clientX?: number, clientY?: number, targetPageId?: string, originClientX?: number, originClientY?: number) => {
    const el = viewport.current; if (!el) return;
    const visual = pinchVisual.current;
    if (visual && paperStage.current) {
      const destinationX = clientX ?? visual.clientX, destinationY = clientY ?? visual.clientY;
      const sourceX = originClientX ?? destinationX, sourceY = originClientY ?? destinationY;
      const next = clampZoom(visual.base * visual.scale * factor) / visual.base;
      const ratio = next / visual.scale;
      visual.x = destinationX - visual.left - (sourceX - visual.left - visual.x) * ratio;
      visual.y = destinationY - visual.top - (sourceY - visual.top - visual.y) * ratio;
      if (recenterEnabled && visual.base * next <= 1.001) {
        visual.x = visual.centerX - visual.left - (visual.pageCenterX - visual.left) * next;
      }
      visual.scale = next; visual.clientX = destinationX; visual.clientY = destinationY;
      paperStage.current.style.transform = `translate3d(${visual.x}px,${visual.y}px,0) scale(${next})`;
      return;
    }
    const viewportBounds = el.getBoundingClientRect();
    const destinationX = clientX ?? viewportBounds.left + viewportBounds.width / 2;
    const destinationY = clientY ?? viewportBounds.top + viewportBounds.height / 2;
    const sourceX = originClientX ?? destinationX;
    const sourceY = originClientY ?? destinationY;
    if (clampZoom(zoom * factor) === zoom) {
      el.scrollLeft += sourceX - destinationX;
      el.scrollTop += sourceY - destinationY;
      return;
    }
    const target = targetPageId ? notebook.pages.find(candidate => candidate.id === targetPageId) ?? page : pageAtPoint(sourceX, sourceY);
    const targetBounds = pageNodes.current.get(target.id)?.getBoundingClientRect();
    const anchor = targetBounds && targetBounds.width && targetBounds.height
      ? { pageId: target.id, x: (sourceX - targetBounds.left) / targetBounds.width, y: (sourceY - targetBounds.top) / targetBounds.height, clientX: destinationX, clientY: destinationY }
      : null;
    setZoom(old => {
      const next = clampZoom(old * factor);
      if (next === old) return old;
      pendingZoomAnchor.current = anchor;
      return next;
    });
  };
  const zoomGesture = (active: boolean, cancelled = false) => {
    const stage = paperStage.current;
    if (!stage) return;
    if (active) {
      const bounds = stage.getBoundingClientRect();
      const visible = viewport.current?.getBoundingClientRect();
      const target = pageNodes.current.get(currentId.current)?.getBoundingClientRect();
      pinchVisual.current = { base: zoom, scale: 1, x: 0, y: 0, left: bounds.left, top: bounds.top, clientX: bounds.left, clientY: bounds.top, centerX: visible ? visible.left + (visible.width + toolbarClear.current.left - toolbarClear.current.right) / 2 : bounds.left + bounds.width / 2, pageCenterX: target ? target.left + target.width / 2 : bounds.left + bounds.width / 2 };
      stage.style.transformOrigin = '0 0'; stage.style.willChange = 'transform';
      zooming.current = true; noteRenderScheduler.activity(pinchActivity.current, true);
      return;
    }
    const visual = pinchVisual.current;
    zooming.current = false;
    if (!visual) { noteRenderScheduler.activity(pinchActivity.current, false); return; }
    let settledZoom = zoom;
    if (!cancelled) {
      const target = pageAtPoint(visual.clientX, visual.clientY), bounds = pageNodes.current.get(target.id)?.getBoundingClientRect();
      if (bounds?.width && bounds.height) pendingZoomAnchor.current = { pageId: target.id, x: (visual.clientX - bounds.left) / bounds.width, y: (visual.clientY - bounds.top) / bounds.height, clientX: visual.clientX, clientY: visual.clientY };
      settledZoom = clampZoom(visual.base * visual.scale);
    }
    pinchVisual.current = null;
    stage.style.transform = ''; stage.style.willChange = '';
    // One synchronous layout at release keeps the cleared transform and the
    // settled page geometry in the same paint. Movement frames never flush.
    flushSync(() => { setZoom(settledZoom); setPinchSettle(n => n + 1); });
    noteRenderScheduler.activity(pinchActivity.current, false);
  };
  const updatePullProgress = (distance: number) => {
    const indicator = pullIndicator.current;
    if (!indicator) return;
    indicator.style.setProperty('--pull-progress', `${Math.min(100, distance / 80 * 100)}%`);
    indicator.classList.toggle(s.pullPageReady, distance >= 80);
    indicator.textContent = distance >= 80 ? t.releaseToAddPage : t.pullToAddPage;
  };
  const { registerTouchCancellation, panBy } = useNotebookNavigation(viewport, (factor, x, y, originX, originY) => zoomAt(factor, x, y, undefined, originX, originY), palmRejection,
    documentSettings.pullToAddPage && !locked && !readingText ? { direction: scrollDirection, onProgress: updatePullProgress, onCommit: () => addPageAt('end') } : null, nativeScrolling, zoomGesture, fullScreen);
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchor.current;
    if (!anchor) return;
    const el = viewport.current, target = pageNodes.current.get(anchor.pageId);
    if (!el || !target) return;
    pendingZoomAnchor.current = null;
    const bounds = target.getBoundingClientRect();
    el.scrollLeft += bounds.left + bounds.width * anchor.x - anchor.clientX;
    el.scrollTop += bounds.top + bounds.height * anchor.y - anchor.clientY;
  }, [zoom, pinchSettle, fit, pageLayoutKey, scrollDirection]);
  // At fit width, lateral input must not leave the paper off centre. Keep
  // horizontal page-to-page navigation available; only pinch release centres it.
  useLayoutEffect(() => {
    const root = viewport.current;
    if (!root || !recenterEnabled || zoom > 1.001 || zooming.current) return;
    const target = pageNodes.current.get(currentId.current);
    if (!target) return;
    const bounds = target.getBoundingClientRect(), visible = root.getBoundingClientRect();
    const centeredLeft = root.scrollLeft + bounds.left + bounds.width / 2 - visible.left - (root.clientWidth + toolbarClear.current.left - toolbarClear.current.right) / 2;
    const center = () => {
      if (!pinchVisual.current && Math.abs(root.scrollLeft - centeredLeft) > .5) root.scrollLeft = centeredLeft;
    };
    center();
    if (scrollDirection === 'horizontal') return;
    root.addEventListener('scroll', center, { passive: true });
    return () => root.removeEventListener('scroll', center);
  }, [recenterEnabled, zoom, pinchSettle, fit, pageLayoutKey, scrollDirection, toolbarClearSides]);
  useLayoutEffect(() => {
    if (!showZoomWindow) return;
    const windowEl = zoomWindowViewport.current, pageEl = pageNodes.current.get(page.id), mainEl = viewport.current;
    if (!windowEl || !pageEl || !mainEl) return;
    const bounds = pageEl.getBoundingClientRect(), visible = mainEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(page.width, (visible.left + visible.width / 2 - bounds.left) / pageScale(page)));
    const y = Math.max(0, Math.min(page.height, (visible.top + visible.height / 2 - bounds.top) / pageScale(page)));
    windowEl.scrollLeft = Math.max(0, x * zoomWindowScale - windowEl.clientWidth / 2);
    windowEl.scrollTop = Math.max(0, y * zoomWindowScale - windowEl.clientHeight / 2);
    // A newly opened window follows the visible part of the current page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showZoomWindow, page.id]);
  useEffect(() => setZoom(current => clampZoom(current)), [minimumZoom, maximumZoom]);
  const setZoomLimit = (kind: 'min' | 'max', value: number) => {
    if (readOnly.current || !Number.isFinite(value)) return;
    const step = .05;
    const next = kind === 'min'
      ? { min: Math.min(zoomLimits.max - step, Math.max(NOTE_ZOOM_LIMIT_RANGE.min, value)), max: zoomLimits.max }
      : { min: zoomLimits.min, max: Math.max(zoomLimits.min + step, Math.min(NOTE_ZOOM_LIMIT_RANGE.max, value)) };
    const updated = { ...live.current, zoomLimits: next, updatedAt: Date.now() };
    emit(updated);
  };
  const setDocumentSetting = <K extends keyof NoteDocumentSettings>(key: K, value: NoteDocumentSettings[K]) => {
    if (readOnlyReason) return;
    const next = { ...live.current, documentSettings: { ...DEFAULT_NOTE_DOCUMENT_SETTINGS, ...readNotesPreferences(scope).documentDefaults, ...live.current.documentSettings, [key]: value }, updatedAt: Date.now() };
    if (key !== 'locked') saveNotesPreferences(scope, { documentDefaults: { ...readNotesPreferences(scope).documentDefaults, [key]: value } });
    emit(next);
  };
  const toggleToolbarTool = (id: NoteTool, visible: boolean) => {
    const next: NoteTool[] = isShapeTool(id as DrawingTool)
      ? visible ? [...toolbarTools.filter(item => !isShapeTool(item as DrawingTool)), 'line'] : toolbarTools.filter(item => !isShapeTool(item as DrawingTool))
      : visible ? [...toolbarTools, id] : toolbarTools.filter(item => item !== id);
    setDocumentSetting('toolbarTools', next);
    if (!visible && (tool === id || isShapeTool(id as DrawingTool) && isShapeTool(tool as DrawingTool))) selectTool(next[0] ?? 'pen', false);
  };
  const moveToolbarTool = (id: NoteTool, offset: -1 | 1) => {
    const next = [...toolbarTools], index = next.indexOf(id), other = index + offset;
    if (index < 0 || other < 0 || other >= next.length) return;
    [next[index], next[other]] = [next[other], next[index]];
    setDocumentSetting('toolbarTools', next);
  };
  const zoomAtRef = useRef(zoomAt); zoomAtRef.current = zoomAt;
  const scrollDirectionRef = useRef(scrollDirection); scrollDirectionRef.current = scrollDirection;
  useEffect(() => {
    // Opt-in local diagnostics on the real route; no account/storage/telemetry.
    if (process.env.NODE_ENV !== 'development' || !new URLSearchParams(location.search).has('notesPerf')) return;
    const root=viewport.current;if(!root)return;
    let frame=0,last=0,until=0,longTasks=0;
    const samples:number[]=[];
    const tick=(time:number)=>{
      if(last && time-last<1000)samples.push(time-last);last=time;
      if(time<until){frame=requestAnimationFrame(tick);return}
      frame=0;last=0;
      const ordered=[...samples].sort((a,b)=>a-b), at=(fraction:number)=>ordered[Math.min(ordered.length-1,Math.floor(ordered.length*fraction))]??0;
      root.dataset.notePerformance=JSON.stringify({frames:samples.length,medianMs:+at(.5).toFixed(2),p95Ms:+at(.95).toFixed(2),maxMs:+(ordered.at(-1)??0).toFixed(2),over25ms:samples.filter(value=>value>25).length,longTasks});
    };
    const measure=()=>{until=performance.now()+200;if(!frame){samples.length=0;longTasks=0;frame=requestAnimationFrame(tick)}};
    const observer=typeof PerformanceObserver!=='undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask') ? new PerformanceObserver(entries=>{if(frame)longTasks+=entries.getEntries().length}) : null;
    observer?.observe({type:'longtask'});
    for(const name of ['scroll','touchmove','wheel'])root.addEventListener(name,measure,{passive:true});
    return()=>{for(const name of ['scroll','touchmove','wheel'])root.removeEventListener(name,measure);observer?.disconnect();if(frame)cancelAnimationFrame(frame);delete root.dataset.notePerformance};
  }, [fullScreen]);
  useEffect(() => {
    const el = viewport.current; if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        zoomAtRef.current(event.deltaY < 0 ? 1.08 : 1 / 1.08, event.clientX, event.clientY);
      } else if (scrollDirectionRef.current === 'horizontal' && Math.abs(event.deltaY) >= Math.abs(event.deltaX) && event.deltaY) {
        event.preventDefault();
        el.scrollLeft += event.deltaY;
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [fullScreen]);
  useEffect(() => {
    setMountedPageIds(new Set([pageId]));
  }, [pageLayoutKey]);
  useEffect(() => {
    const id = pendingNavigation.current, target = id ? pageNodes.current.get(id) : undefined, container = viewport.current;
    if (!id || !target || !container) return;
    const width = container.clientWidth - toolbarClearSides;
    const expectedFit = Math.max(1, fullScreen ? width - 20 : width - (width < 600 ? 24 : 80));
    // Fullscreen/sidebar changes resize the slots after ResizeObserver reports.
    // Keep the destination until those dimensions settle, then navigate once.
    if (Math.abs(fit - expectedFit) > .5) return;
    pendingNavigation.current = null;
    scrollToPage(container, target);
  }, [pageLayoutKey, scrollDirection, fit, zoom, fullScreen, toolbarClearSides]);
  useEffect(() => {
    // Explicit navigation must mount its destination immediately, without
    // tearing down the observer on every active-page change during scrolling.
    setMountedPageIds(previous => previous.has(pageId) ? previous : new Set([...previous, pageId]));
  }, [pageId]);
  useEffect(() => {
    const root = viewport.current;
    if (!root) return;
    const visible = new Set<string>();
    const pages = live.current.pages;
    const positions = new Map(pages.map((page, index) => [page.id, index]));
    const update = () => {
      const nearby = new Set<string>([currentId.current]);
      for (const id of visible) {
        const at = positions.get(id);
        if (at === undefined) continue;
        for (let offset = -1; offset <= 1; offset++) if (pages[at + offset]) nearby.add(pages[at + offset].id);
      }
      setMountedPageIds(previous => previous.size === nearby.size && [...previous].every(id => nearby.has(id)) ? previous : nearby);
    };
    const observer = new IntersectionObserver(entries => {
      if (pinchVisual.current) return;
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.notePageId;
        if (!id) continue;
        if (entry.isIntersecting) visible.add(id); else visible.delete(id);
      }
      visiblePageIds.current = new Set(visible);
      update();
    }, { root, rootMargin: '0px', threshold: 0 });
    for (const node of pageNodes.current.values()) observer.observe(node);
    return () => { observer.disconnect(); visiblePageIds.current.clear(); };
  }, [pageLayoutKey, scrollDirection]);
  useEffect(() => {
    const root = viewport.current;
    if (!root) return;
    let frame = 0;
    // Measure once per layout/zoom change, rather than forcing page rectangle
    // reads after each scroll write. Slots keep their dimensions while loading.
    const bounds = root.getBoundingClientRect();
    const horizontal = scrollDirection === 'horizontal';
    const positions = new Map([...pageNodes.current].map(([id, node]) => {
      const rect = node.getBoundingClientRect();
      return [id, horizontal
        ? { start: rect.left - bounds.left + root.scrollLeft, end: rect.right - bounds.left + root.scrollLeft }
        : { start: rect.top - bounds.top + root.scrollTop, end: rect.bottom - bounds.top + root.scrollTop }] as const;
    }));
    const syncActivePage = () => {
      frame = 0;
      if (pendingNavigation.current) return;
      const start = horizontal ? root.scrollLeft : root.scrollTop;
      const end = start + (horizontal ? root.clientWidth : root.clientHeight);
      const center = (start + end) / 2;
      let closest: { id: string; distance: number } | undefined;
      // IntersectionObserver arrives after scroll; its previous visible set can
      // omit the destination of a fast jump. Cached bounds are authoritative.
      const candidates = positions.keys();
      for (const id of candidates) {
        const rect = positions.get(id);
        if (!rect || rect.end <= start || rect.start >= end) continue;
        const distance = Math.abs((rect.start + rect.end) / 2 - center);
        if (!closest || distance < closest.distance) closest = { id, distance };
      }
      if (closest && closest.id !== currentId.current) { currentId.current = closest.id; setSelected(previous => previous.length ? EMPTY_SELECTION : previous); setPageId(closest.id); }
    };
    const onScroll = () => {
      if (pinchVisual.current) return;
      if (!frame) frame = requestAnimationFrame(syncActivePage);
    };
    root.addEventListener('scroll', onScroll, { passive: true }); syncActivePage();
    return () => { root.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [pageLayoutKey, fit, zoom, scrollDirection]);
  useEffect(() => {
    if (!showPages) return;
    document.querySelector<HTMLButtonElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [pageId, showPages]);
  const openStudyHighlight = (targetPage: string, item: StudyHighlight) => {
    navigate(targetPage); setHighlightDetail({ pageId: targetPage, item });
    requestAnimationFrame(() => {
      const node = pageNodes.current.get(targetPage), root = viewport.current;
      if (!node || !root) return;
      const target = live.current.pages.find(p => p.id === targetPage); if (!target) return;
      const bounds = highlightBounds(item.points), scale = node.getBoundingClientRect().width / target.width;
      const rect = node.getBoundingClientRect(), view = root.getBoundingClientRect();
      root.scrollBy({ top: rect.top - view.top + (bounds.y + bounds.h / 2) * scale - view.height / 2, left: rect.left - view.left + (bounds.x + bounds.w / 2) * scale - view.width / 2, behavior: reducedMotion ? 'instant' : 'smooth' });
    });
  };
  useEffect(() => {
    if (!highlightJump) return;
    const target = notebook.pages.find(p => p.id === highlightJump.pageId);
    const item = target?.highlights?.find(h => h.id === highlightJump.highlightId && !h.deletedAt);
    if (item) { setShowPages(true); setRailTab('highlights'); openStudyHighlight(target!.id, item); }
    // A jump token is an explicit navigation request, not a live document subscription.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightJump?.token]);
  useEffect(() => { if (!resizingHighlight || tool !== 'lasso' || !active) setHighlightDetail(null); }, [tool, active, resizingHighlight]);
  const addStudyHighlight = (nativeText = false) => {
    let bounds = captureBounds;
    let regions: StudyHighlight['regions'];
    if (nativeText) {
      const selection = window.getSelection(), node = pageNodes.current.get(pageId);
      if (!selection?.rangeCount || selection.isCollapsed || !node || !node.contains(selection.anchorNode) || !node.contains(selection.focusNode)) return;
      const rect = selection.getRangeAt(0).getBoundingClientRect(), paper = node.getBoundingClientRect(), scale = paper.width / page.width;
      regions = Array.from(selection.getRangeAt(0).getClientRects()).filter(r => r.width > 1 && r.height > 1).map(r => regionHighlightPoints({ x: Math.max(0, (r.left - paper.left) / scale), y: Math.max(0, (r.top - paper.top) / scale), w: r.width / scale, h: r.height / scale }));
      bounds = { x: Math.max(0, (rect.left - paper.left) / scale), y: Math.max(0, (rect.top - paper.top) / scale), w: Math.min(page.width, rect.width / scale), h: Math.min(page.height, rect.height / scale) };
    }
    if (!bounds || bounds.w < 2 || bounds.h < 2 || locked) return;
    const latest = studyCollection?.groups.filter(group => !group.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (onOpenStudyCollection && !latest) { onOpenStudyCollection(); return; }
    const existing = highlightCategories[0];
    const now = Date.now();
    setHighlightDraft({ pageId, isNew: true, item: {
      id: newId(), collectionId: latest ? studyCollection?.id : undefined, groupId: latest?.id,
      category: latest?.title ?? existing?.category ?? ht.defaultCategory,
      color: latest?.color ?? existing?.color ?? '#477680', title: '', style: 'brush',
      points: regionHighlightPoints(bounds), regions, order: now, collectionOrder: now, updatedAt: now,
    } });
    setHighlightDetail(null);
  };
  const saveStudyHighlight = (value: HighlightMetadata) => {
    if (!highlightDraft || locked) return;
    changePageById(highlightDraft.pageId, p => saveHighlightMetadata(p, highlightDraft.item, value, highlightDraft.isNew));
    if (value.groupId) onSaveToReviewGroup?.(highlightDraft.pageId, highlightDraft.item.id, value.groupId);
    setHighlightDraft(null); setSelected([]); setSelectionRegion(null); setShowPages(true); setRailTab('highlights'); setHighlightFilter('');
  };
  const removeStudyHighlight = (targetPage: string, item: StudyHighlight) => {
    if (locked) return;
    changePageById(targetPage, p => { const current = p.highlights?.find(h => h.id === item.id && !h.deletedAt); return current ? replaceHighlight(p, { ...current, deletedAt: Date.now(), updatedAt: Date.now() }) : p; }); setHighlightDetail(null);
  };
  const reorderStudyHighlights = (entries: ReturnType<typeof highlightEntries>) => {
    if (locked) return;
    const [next] = reorderHighlightEntries([live.current], entries, 'order');
    commit(next.pages);
  };
  const doImport = async (file: File | undefined, image: boolean) => {
    if (!file || live.current.documentSettings?.locked) return; setBusy(t.importBusy); setError('');
    try {
      if (image) {
        const result = await importImage(scope, file);
        const ratio = Math.min(1, page.width * .65 / result.width, (page.height - 120) / result.height);
        const w = result.width * ratio, h = result.height * ratio;
        const id = newId();
        changePage(p => ({ ...p, elements: [...p.elements, { id, kind: 'image', assetId: result.assetId, x: (p.width - w) / 2, y: 60, w, h }] }));
        selectTool('lasso', false); setSelected([id]);
      } else {
        const imported = await importPdf(scope, file);
        const pages = [...live.current.pages]; pages.splice(index + 1, 0, ...imported); commit(pages); navigate(imported[0].id);
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'importFailed'); }
    finally { setBusy(''); if (imageInput.current) imageInput.current.value = ''; if (cameraInput.current) cameraInput.current.value = ''; if (pdfInput.current) pdfInput.current.value = ''; }
  };
  // Stickers are placed one after another, each on the page it was chosen for. Leaving the notebook cancels what waits.
  const insertSticker = (source: File | NoteSticker) => {
    if (locked || (source instanceof File && busy)) return;
    const session = stickerRequest.current, targetPage = currentId.current;
    setError(''); setDialog(null);
    setStickersWaiting(count => count + 1);
    stickerQueue.current = stickerQueue.current.then(() => placeSticker(source, session, targetPage)).finally(() => setStickersWaiting(count => count - 1));
  };
  const placeSticker = async (source: File | NoteSticker, request: number, targetPage: string) => {
    if (request !== stickerRequest.current) return;
    // Stickers that are already available arrive without an import notice.
    if (source instanceof File) setBusy(t.importBusy);
    try {
      const entry = source instanceof File ? null : source;
      if (entry?.deletedAt != null) return;
      const prepared = entry?.builtinId ? preparedStickers.current.get(entry.builtinId) : undefined;
      let result: { assetId: string; width: number; height: number };
      if (prepared) {
        result = prepared;
      } else if (entry?.assetId && await loadAsset(scope, entry.assetId)) {
        result = { assetId: entry.assetId, width: entry.width!, height: entry.height! };
      } else if (source instanceof File) {
        result = await importImage(scope, source);
      } else {
        const builtin = NOTE_STICKERS.find(item => item.id === source.builtinId);
        if (!builtin) throw new Error('missingAsset');
        const file = await builtinStickerFile(builtin.id).catch(() => { throw new Error('stickerDownloadFailed'); });
        result = { assetId: await saveAsset(scope, file), width: builtin.width, height: builtin.height };
        preparedStickers.current.set(builtin.id, result);
        releaseBuiltinStickerFile(builtin.id);
      }
      if (request !== stickerRequest.current || stickerReadOnly.current) return;
      const target = live.current.pages.find(item => item.id === targetPage);
      if (!target) return;
      const time = Date.now();
      const saved: NoteSticker = { ...(entry ?? { id: `asset:${result.assetId}`, title: (source as File).name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Sticker', createdAt: time, updatedAt: time, favorite: false, favoriteUpdatedAt: 0, lastUsedAt: 0, deletedAt: null }), ...result };
      onStickersChange(items => useSticker(items, saved, time));
      const ratio = Math.min(1, target.width * .45 / result.width, target.height * .45 / result.height);
      const w = result.width * ratio, h = result.height * ratio, id = newId();
      changePageById(targetPage, p => {
        // Several stickers on one page never hide each other exactly.
        let x = (p.width - w) / 2, y = (p.height - h) / 2;
        while (p.elements.some(element => element.kind === 'image' && element.x === x && element.y === y)) { x += 24; y += 24; }
        return { ...p, elements: [...p.elements, { id, kind: 'image', stickyNote: true, assetId: result.assetId, x, y, w, h }] };
      });
      if (currentId.current === targetPage) { selectTool('lasso', false); setSelected([id]); }
    } catch (error) { if (request === stickerRequest.current) setError(error instanceof Error ? error.message : 'importFailed'); }
    finally { if (source instanceof File) setBusy(''); if (stickerInput.current) stickerInput.current.value = ''; }
  };
  // On touch screens the system menu (copy, look up, translate) owns text
  // selection; Haven's own bar would cover it and re-render on every handle
  // move. Mouse and keyboard selections get the bar once the button is up.
  const selectionPointer = useRef({ type: '', down: false });
  // Any press on the paper or around it lets go of the selection, whatever the
  // tool and wherever the input ends up (PDF text, margins, another page).
  const releaseSelectionOutside = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((!selected.length && !selectionRegion) || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (event.pointerType === 'touch' && palmRejection && Math.max(event.width, event.height) >= 30) return;
    if (event.target instanceof Element && event.target.closest('[data-note-inline-text]')) return;
    const box = pageNodes.current.get(page.id)?.getBoundingClientRect();
    if (box?.width) {
      const factor = box.width / page.width;
      if (pressKeepsSelection(page.elements, selected, { x: (event.clientX - box.left) / factor, y: (event.clientY - box.top) / factor }, factor)) return;
    }
    setSelected([]); setSelectionRegion(null);
  };
  const captureTextSelection = useCallback(() => {
    if (!active || selectionPointer.current.down) return;
    if (selectionPointer.current.type === 'touch') { setTextSelectionInfo(null); return; }
    const input = textInputRef.current, selection = window.getSelection();
    let text = '', node: HTMLElement | undefined, rect: DOMRect | undefined;
    if (input && document.activeElement === input && input.selectionStart !== input.selectionEnd) {
      text = input.value.slice(input.selectionStart, input.selectionEnd).trim();
      node = input.closest<HTMLElement>('[data-note-page-id]') ?? undefined; rect = input.getBoundingClientRect();
    } else if (selection?.rangeCount && selection.anchorNode && viewport.current?.contains(selection.anchorNode) && selection.toString().trim()) {
      text = selection.toString().trim();
      const element = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode.parentElement;
      node = element?.closest<HTMLElement>('[data-note-page-id]') ?? undefined; rect = selection.getRangeAt(0).getBoundingClientRect();
    }
    const id = node?.dataset.notePageId, target = live.current.pages.find(item => item.id === id);
    if (text && node && rect && target) {
      const box = node.getBoundingClientRect(), factor = box.width / target.width;
      if (!factor) return;
      const bounds = { x: Math.max(0, (rect.left - box.left) / factor), y: Math.max(0, (rect.top - box.top) / factor), w: Math.min(target.width, rect.width / factor), h: Math.min(target.height, rect.height / factor) };
      setTextSelectionInfo(previous => previous?.text === text && previous.pageId === id && JSON.stringify(previous.bounds) === JSON.stringify(bounds) ? previous : { text, pageId: id!, bounds });
    } else setTextSelectionInfo(null);
  }, [active]);
  useEffect(() => {
    let frame = 0;
    const read = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(captureTextSelection); };
    const dismiss = (event: globalThis.PointerEvent) => {
      if ((event.target as Element)?.closest('[data-note-selection-popover]')) return;
      selectionPointer.current = { type: event.pointerType, down: true };
      setTextSelectionInfo(null);
    };
    const release = () => { if (!selectionPointer.current.down) return; selectionPointer.current.down = false; read(); };
    document.addEventListener('selectionchange', read); document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('pointerup', release, true); document.addEventListener('pointercancel', release, true);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('selectionchange', read); document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('pointerup', release, true); document.removeEventListener('pointercancel', release, true); };
  }, [captureTextSelection, fullScreen]);
  const doExport = async (pdf: boolean) => {
    setDialog(null); setBusy(t.exporting); setProgress(0); setError('');
    try { if (pdf) await exportPdf(scope, live.current, setProgress); else await exportPagePng(scope, page, notebook.title); }
    catch { setError('exportFailed'); } finally { setBusy(''); }
  };
  const saveScan = async (file: File) => {
    if (live.current.documentSettings?.locked) throw new Error('scanFailed');
    const result = await importImage(scope, file);
    const scanned = newPage('plain', '#ffffff');
    const scale = Math.min((scanned.width - 32) / result.width, (scanned.height - 32) / result.height);
    const w = result.width * scale, h = result.height * scale;
    scanned.elements = [{ id: newId(), kind: 'image', assetId: result.assetId, x: (scanned.width - w) / 2, y: (scanned.height - h) / 2, w, h }];
    const pages = [...live.current.pages], at = pages.findIndex(item => item.id === currentId.current);
    pages.splice(at + 1, 0, scanned);
    commit(pages); navigate(scanned.id);
  };
  const addImagePage = async (file: File | undefined) => {
    if (!file || live.current.documentSettings?.locked) return;
    setBusy(t.importBusy); setError('');
    try { await saveScan(file); }
    catch (error) { setError(error instanceof Error ? error.message : 'importFailed'); }
    finally {
      setBusy('');
      if (imagePageInput.current) imagePageInput.current.value = '';
      if (cameraInput.current) cameraInput.current.value = '';
    }
  };
  const requestText = (targetPageId: string, point: { x: number; y: number }, existingId?: string) => {
    if (live.current.documentSettings?.locked) return;
    const targetPage = live.current.pages.find(p => p.id === targetPageId) || live.current.pages[0];
    const existing = targetPage.elements.find(e => e.id === existingId && e.kind === 'text') as NoteText | undefined;
    currentId.current = targetPage.id; setPageId(targetPage.id);
    setSelected([]);
    setActivePanel(null);
    setShowZoomWindow(false);
    const x = existing?.x ?? Math.max(10, Math.min(point.x, targetPage.width - 100));
    const y = existing?.y ?? Math.max(10, Math.min(point.y, targetPage.height - 40));
    setTextEdit({ pageId: targetPage.id, x, y, id: existing?.id, value: existing?.text ?? '', size: existing?.fontSize ?? textSize, color: existing?.color ?? color, w: existing?.w ?? Math.min(260, targetPage.width - x - 15), h: existing?.h, rotation: existing?.rotation, transform: existing?.transform, groupId: existing?.groupId, fontFamily: existing?.fontFamily ?? textFormatting.fontFamily, bold: existing?.bold ?? textFormatting.bold, italic: existing?.italic ?? textFormatting.italic, underline: existing?.underline ?? textFormatting.underline, strikethrough: existing?.strikethrough ?? textFormatting.strikethrough, alignment: existing?.alignment ?? textFormatting.alignment, lineSpacing: existing?.lineSpacing ?? textFormatting.lineSpacing });
  };
  const submitText = () => {
    if (!textEdit || live.current.documentSettings?.locked) return;
    const targetPage = live.current.pages.find(p => p.id === textEdit.pageId) || live.current.pages[0];
    if (!textEdit.value.trim()) {
      if (textEdit.id) changePageById(targetPage.id, p => ({ ...p, elements: p.elements.filter(element => element.id !== textEdit.id) }));
      setTextEdit(null);
      return;
    }
    const x = textEdit.x;
    const y = textEdit.y;
    const textWidth = textEdit.w ?? Math.min(400, targetPage.width - x - 15);
    const item: NoteText = { id: textEdit.id ?? newId(), kind: 'text', x, y, w: textWidth, h: 0, text: textEdit.value, fontSize: textEdit.size, color: textEdit.color, fontFamily: textEdit.fontFamily, bold: textEdit.bold, italic: textEdit.italic, underline: textEdit.underline, strikethrough: textEdit.strikethrough, alignment: textEdit.alignment, lineSpacing: textEdit.lineSpacing, ...(textEdit.groupId ? { groupId: textEdit.groupId } : {}), ...(textEdit.rotation === undefined ? {} : { rotation: textEdit.rotation }), ...(textEdit.transform ? { transform: textEdit.transform } : {}) };
    item.h = Math.max(textEdit.h ?? 0, measureTextElement(item.text, item.fontSize, item.w, item));
    const original = targetPage.elements.find(element => element.id === textEdit.id);
    if (original?.kind === 'text') { item.sourceInk = original.sourceInk; item.handwritingTool = original.handwritingTool; }
    changePageById(targetPage.id, p => ({ ...p, elements: textEdit.id ? p.elements.map(e => e.id === textEdit.id ? item : e) : [...p.elements, item] })); setSelected([item.id]); setTextEdit(null);
  };
  const updateTextFormatting = (change: Partial<TextPreferences>) => {
    const next = { ...textFormatting, ...change };
    setTextFormatting(next); saveNotesPreferences(scope, { textFormatting: next });
    setTextEdit(current => current ? { ...current, ...change } : null);
  };
  const selectedFormatText = selected.length === 1 ? page.elements.find((element): element is NoteText => element.kind === 'text' && element.id === selected[0]) : undefined;
  const formatTarget = textEdit ? { ...textFormatting, ...textEdit, fontSize: textEdit.size } : selectedFormatText ? { ...textFormatting, ...selectedFormatText } : null;
  const formatPage = textEdit ? notebook.pages.find(candidate => candidate.id === textEdit.pageId) ?? page : page;
  const changeFloatingText = (change: Partial<NoteText>) => {
    if (locked) return;
    const { fontSize, color: nextColor, ...format } = change;
    const currentFormat = formatTarget ? { fontFamily: formatTarget.fontFamily, bold: formatTarget.bold, italic: formatTarget.italic, underline: formatTarget.underline, strikethrough: formatTarget.strikethrough, alignment: formatTarget.alignment, lineSpacing: formatTarget.lineSpacing } : textFormatting;
    updateTextFormatting({ ...currentFormat, ...format });
    if (fontSize !== undefined) { setTextSize(fontSize); saveNotesPreferences(scope, { textSize: fontSize }); }
    if (nextColor) { changeColor(nextColor); rememberLook('text',nextColor,readNotesPreferences(scope).toolLooks.text?.width ?? 2.5); }
    if (textEdit) setTextEdit(current => current ? { ...current, ...format, ...(fontSize === undefined ? {} : { size: fontSize }), ...(nextColor ? { color: nextColor } : {}) } : null);
    else if (selectedFormatText) changePage(current => ({ ...current, elements: current.elements.map(element => {
      if (element.id !== selectedFormatText.id || element.kind !== 'text') return element;
      const next = { ...element, ...change }; next.h = measureTextElement(next.text, next.fontSize, next.w, next); return next;
    }) }));
  };
  const updateSelectionSettings = (change: Partial<SelectionSettings>) => {
    const next = safeSelection({ ...selectionSettings, ...change }); setSelectionSettings(next); saveNotesPreferences(scope, { selection: next });
  };
  useEffect(() => {
    const update = () => setCanPaste(canPasteNoteElements(scope) || typeof navigator.clipboard?.read === 'function'); update();
    window.addEventListener('haven:notes-clipboard', update); return () => window.removeEventListener('haven:notes-clipboard', update);
  }, [scope]);
  const selectAllObjects = () => setSelected(page.elements.filter(element => selectionSettings.targets[selectionCategory(element)]).map(element => element.id));
  const copyObjects = (cut = false) => {
    const elements = page.elements.filter(element => expandedSelected.includes(element.id));
    if (!copyNoteElements(scope, elements)) return;
    const text = elements.every(element => element.kind === 'text') ? elements.map(element => element.kind === 'text' ? element.text : '').join('\n') : '';
    void (text ? copySelectedText(text) : copySelectionPng(scope, page, selected, selectionResolution)).then(copied => setSelectionMessage(copied ? t.objectsCopied : t.objectsCopiedLocally)).catch(() => setSelectionMessage(t.objectsCopiedLocally));
    if (cut && !locked) { changePage(current => ({ ...current, elements: current.elements.filter(element => !expandedSelected.includes(element.id)) })); setSelected([]); }
  };
  const pasteObjects = async (at?: Point) => {
    setPasteAt(null);
    setError(current => current === 'pasteFailed' ? '' : current);
    if (locked) return;
    const epoch = pasteEpoch.current, targetId = currentId.current;
    try {
      // Start in the original click for Safari, and handle a denied permission
      // immediately while the local image cache is being checked.
      const systemRead = navigator.clipboard?.read?.().catch(() => []);
      const systemText = !systemRead && !canPasteNoteElements(scope) ? navigator.clipboard?.readText?.().catch(() => '') : null;
      let elements = pasteNoteElements(scope);
      const clipboardItems = systemRead ? await systemRead : [];
      const plainItem = clipboardItems.find(item => item.types.includes('text/plain'));
      const plainText = plainItem ? await (await plainItem.getType('text/plain')).text() : '';
      const internalText = elements.every(item => item.kind === 'text') ? elements.map(item => item.kind === 'text' ? item.text : '').join('\n') : '';
      if (plainText.trim() && plainText !== internalText) {
        const item: NoteText = { id: newId(), kind: 'text', x: 0, y: 0, w: Math.min(400,page.width-30), h: 0, text: plainText, fontSize: textSize, color, ...readNotesPreferences(scope).textFormatting };
        item.h = measureTextElement(item.text,item.fontSize,item.w,item); elements = [item];
      }
      if (!elements.length) {
        let image = await pasteNoteImage(scope);
        if (!image && systemRead) {
          const items = await systemRead;
          const item = items.find(value => value.types.some(type => IMAGE_TYPES.includes(type)));
          const type = item?.types.find(value => IMAGE_TYPES.includes(value));
          if (item && type) { copyNoteImage(scope, await item.getType(type)); image = await pasteNoteImage(scope); }
        }
        if (image) {
          const factor = Math.min(1, page.width * .8 / image.w, page.height * .8 / image.h);
          elements = [{ ...image, w: image.w * factor, h: image.h * factor }];
        }
        if (!elements.length) {
          const items = systemRead ? await systemRead : [];
          const textItem = items.find(item => item.types.includes('text/plain'));
          const text = textItem ? await (await textItem.getType('text/plain')).text() : systemText ? await systemText : '';
          if (text.trim()) {
            const formatting = readNotesPreferences(scope).textFormatting;
            const item: NoteText = { id: newId(), kind: 'text', x: 0, y: 0, w: Math.min(400, page.width - 30), h: 0, text, fontSize: textSize, color, ...formatting };
            item.h = measureTextElement(item.text, item.fontSize, item.w, item);
            elements = [item];
          }
        }
      }
      if (!elements.length) { setSelectionMessage(t.pasteFailed); setError('pasteFailed'); return; }
      if (epoch !== pasteEpoch.current || pasteContext.current.scope !== scope || pasteContext.current.notebookId !== notebook.id || !pasteContext.current.active || currentId.current !== targetId || live.current.documentSettings?.locked) return;
      const ids = elements.map(element => element.id), bounds = selectionBounds(elements, ids)!;
      const paper = pageNodes.current.get(targetId)?.getBoundingClientRect(), view = viewport.current?.getBoundingClientRect();
      const centerX = paper && view ? (Math.max(view.left,paper.left) + Math.min(view.right,paper.right)) / 2 : null;
      const centerY = paper && view ? (Math.max(view.top,paper.top) + Math.min(view.bottom,paper.bottom)) / 2 : null;
      const x = Math.max(0, Math.min(page.width - bounds.w, at ? at.x - bounds.w / 2 : centerX !== null && paper ? (centerX-paper.left)/pageScale(page)-bounds.w/2 : 20));
      const y = Math.max(0, Math.min(page.height - bounds.h, at ? at.y - bounds.h / 2 : centerY !== null && paper ? (centerY-paper.top)/pageScale(page)-bounds.h/2 : 20));
      const placed = translateElements(elements, ids, x-bounds.x, y-bounds.y);
      changePage(current => ({ ...current, elements: [...current.elements, ...placed] })); setSelected(ids); selectTool('lasso', false);
    } catch { setSelectionMessage(t.pasteFailed); setError('pasteFailed'); }
  };
  const captureBounds=selectionRegion ? selectionRegionBounds(selectionRegion,page) : selectionBounds(page.elements,expandedSelected);
  const capturePoints=selectionRegion ?? (captureBounds ? selectionPolygon([{x:captureBounds.x,y:captureBounds.y},{x:captureBounds.x+captureBounds.w,y:captureBounds.y+captureBounds.h}],'rectangle') : []);
  const previewCapture = async (kind:'objects'|'region') => {
    const request=++captureRequest.current;setCaptureBusy(true);setSelectionMessage('');
    try {
      const blob=await (kind==='objects'?selectionPng(scope,page,selected,selectionResolution):regionPng(scope,page,capturePoints,selectionResolution));
      if(request===captureRequest.current)setCapture({url:URL.createObjectURL(blob),blob,kind});
    } catch {if(request===captureRequest.current)setError('exportFailed');}
    finally {if(request===captureRequest.current)setCaptureBusy(false);}
  };
  const copyCapture = async () => {
    if(!capture)return;
    copyNoteImage(scope,capture.blob);
    try {await navigator.clipboard.write([new ClipboardItem({'image/png':capture.blob})]);setSelectionMessage(t.objectsCopied);}
    catch {setSelectionMessage(t.objectsCopiedLocally);}
  };
  const saveCapture = async () => {
    if (!capture) return;
    const filename = `${safeFilename(notebook.title)}-${capture.kind}.png`;
    const file = new File([capture.blob], filename, { type: 'image/png' });
    if (navigator.share && navigator.canShare?.({files:[file]})) {
      try { await navigator.share({files:[file]}); }
      catch (error) { if (!(error instanceof Error && error.name === 'AbortError')) setSelectionMessage(t.clipboardFailed); }
    } else {
      try { await downloadBlob(capture.blob,filename); }
      catch { setSelectionMessage(t.clipboardFailed); }
    }
  };
  const duplicateObjects = () => {
    const copies=withFreshIds(page.elements.filter(element=>expandedSelected.includes(element.id)));
    const ids=copies.map(element=>element.id);changePage(current=>({...current,elements:[...current.elements,...translateElements(copies,ids,20,20)]}));setSelected(ids);setSelectionRegion(null);
  };
  const copyDocumentText = async () => {
    const selection = window.getSelection();
    if (!selection || !selection.anchorNode || !viewport.current?.contains(selection.anchorNode)) return;
    try { setSelectionMessage(await copySelectedText(selection.toString()) ? t.textCopied : t.clipboardFailed); } catch { setSelectionMessage(t.clipboardFailed); }
  };
  const selectionLabels = { handwriting: t.selectionHandwriting, pencil: t.selectionPencil, highlighter: t.selectionHighlighter, images: t.selectionImages, shapes: t.selectionShapes, arrows: t.selectionArrows, text: t.selectionText };
  const selectedShape = page.elements.find(element => expandedSelected.includes(element.id) && element.kind === 'stroke' && isShapeTool(element.tool)) as InkStroke | undefined;
  const selectedText = selected.length === 1 ? page.elements.find(element => element.id === selected[0] && element.kind === 'text') as NoteText | undefined : undefined;
  const selectedHasGroup = page.elements.some(element => expandedSelected.includes(element.id) && element.groupId);
  const updateSelectedShapes = (change: Partial<InkStroke>) => changePage(current => ({ ...current, elements: current.elements.map(element =>
    expandedSelected.includes(element.id) && element.kind === 'stroke' && isShapeTool(element.tool) ? { ...element, ...change } : element) }));
  const updateSelectedText = (change: Partial<NoteText>) => {
    if (!selectedText) return;
    changePage(current => ({ ...current, elements: current.elements.map(element => {
      if (element.id !== selectedText.id || element.kind !== 'text') return element;
      const updated = { ...element, ...change };
      return { ...updated, h: Math.max(updated.h, measureTextElement(updated.text, updated.fontSize, updated.w, updated)) };
    }) }));
  };
  const advanceZoomWindow = () => {
    const el = zoomWindowViewport.current;
    if (!el) return;
    const maxLeft = Math.max(0, page.width * zoomWindowScale - el.clientWidth);
    if (el.scrollLeft >= maxLeft - 8) { el.scrollLeft = 0; el.scrollTop += 110 * zoomWindowScale; }
    else el.scrollLeft = Math.min(maxLeft, el.scrollLeft + el.clientWidth * .62);
  };
  const changeFromZoomWindow = (elements: NoteElement[]) => {
    const previous = live.current.pages.find(item => item.id === page.id)?.elements.length ?? 0;
    changeInkElements(page.id, elements);
    if (documentSettings.autoAdvanceZoom === false || elements.length <= previous) return;
    const last = elements[elements.length - 1], end = last?.kind === 'stroke' ? last.points[last.points.length - 1] : null;
    const el = zoomWindowViewport.current;
    if (end && el && end.x * zoomWindowScale >= el.scrollLeft + el.clientWidth * .82) advanceZoomWindow();
  };
  const enterFullScreen = () => {
    setDragPosition(null); setDragDock(null); dragStart.current = null;
    if (workspace?.split) workspace.expand('notes');
    previousZoom.current = zoom;
    pendingNavigation.current = currentId.current;
    setZoom(1);
    setShowZoomWindow(false);
    setActivePanel(null);
    setFullScreen(true);
    onFullscreenChange?.(true);
  };
  const exitFullScreen = () => {
    setDragPosition(null); setDragDock(null); dragStart.current = null; setActivePanel(null);
    if (workspace?.split) workspace.expand(null);
    pendingNavigation.current = currentId.current;
    setZoom(Math.min(zoomLimits.max, Math.max(zoomLimits.min, previousZoom.current)));
    setFullScreen(false);
    onFullscreenChange?.(false);
  };
  const startToolbarDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const root = editorRef.current, bar = toolbarRef.current;
    if (!root || !bar) return;
    setActivePanel(null);
    const bounds = root.getBoundingClientRect(), toolbarBounds = bar.getBoundingClientRect();
    dragStart.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY };
    setDragDock(documentSettings.toolbarPosition);
    setDragPosition({ left: toolbarBounds.left - bounds.left, top: toolbarBounds.top - bounds.top });
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const moveToolbarDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = dragStart.current, root = editorRef.current, bar = toolbarRef.current;
    if (!start || start.pointerId !== event.pointerId || !root || !bar) return;
    const bounds = root.getBoundingClientRect();
    if(Math.hypot(event.clientX-start.startX,event.clientY-start.startY)<5)return;
    const distances = { top:event.clientY-bounds.top, bottom:bounds.bottom-event.clientY, left:event.clientX-bounds.left, right:bounds.right-event.clientX };
    const dock=(Object.keys(distances) as NoteDocumentSettings['toolbarPosition'][]).reduce((best,side)=>distances[side]<distances[best]?side:best,'top');
    bar.dataset.dock=dock;
    setDragDock(dock);
    const vertical=dock==='left'||dock==='right',rtl=getComputedStyle(root).direction==='rtl';
    const offsetX=vertical?bar.offsetWidth/2:rtl?bar.offsetWidth-24:24,offsetY=vertical?28:bar.offsetHeight/2;
    bar.style.left = `${Math.max(8, Math.min(bounds.width - bar.offsetWidth - 8, event.clientX - bounds.left - offsetX))}px`;
    bar.style.top = `${Math.max(8, Math.min(bounds.height - bar.offsetHeight - 8, event.clientY - bounds.top - offsetY))}px`;
    event.preventDefault();
  };
  const endToolbarDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = dragStart.current, root = editorRef.current;
    if (!start || start.pointerId !== event.pointerId || !root) return;
    dragStart.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (Math.hypot(event.clientX - start.startX, event.clientY - start.startY) > 5) {
      const bounds = root.getBoundingClientRect();
      const distances = { top: event.clientY - bounds.top, bottom: bounds.bottom - event.clientY, left: event.clientX - bounds.left, right: bounds.right - event.clientX };
      const dock = (Object.keys(distances) as NoteDocumentSettings['toolbarPosition'][]).reduce((best, side) => distances[side] < distances[best] ? side : best, 'top');
      setDocumentSetting('toolbarPosition', dock);
    } else setActivePanel(value => value === 'toolbar' ? null : 'toolbar');
    setDragPosition(null); setDragDock(null);
  };
  useEffect(() => {
    if (!fullScreen) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = before; };
  }, [fullScreen]);
  useEffect(() => { if (!active && fullScreen) exitFullScreen(); }, [active, fullScreen]);
  void historyTick;
  // An unchanged page must not rebuild its PDF/ink tree after every letter on
  // another page. Stable callbacks still read the latest committed editor state.
  const currentPageHandlers = { changeInkElements, appendNativeStroke, requestText, beginInk, endInk, selectTool, eraserSettings };
  const pageHandlers = useRef(currentPageHandlers);
  useLayoutEffect(() => { pageHandlers.current = currentPageHandlers; });
  type PageCallbacks = Pick<ComponentProps<typeof PageSurface>, 'onChange' | 'onNativeStroke' | 'onSelect' | 'onTextRequest' | 'onPasteRequest' | 'onEraserUsed' | 'onInkStart' | 'onInkEnd' | 'onRulerClose'>;
  const pageCallbacks = useRef(new Map<string, PageCallbacks>());
  useEffect(() => {
    const ids = new Set(notebook.pages.map(p => p.id));
    for (const id of pageCallbacks.current.keys()) if (!ids.has(id)) pageCallbacks.current.delete(id);
  }, [notebook.pages]);
  const pageCallbacksFor = (id: string): PageCallbacks => {
    let callbacks = pageCallbacks.current.get(id);
    if (!callbacks) {
      callbacks = {
        onChange: elements => pageHandlers.current.changeInkElements(id, elements),
        onNativeStroke: stroke => pageHandlers.current.appendNativeStroke(id, stroke),
        onSelect: ids => { currentId.current = id; setPageId(id); setSelected(previous => !previous.length && !ids.length ? previous : ids); },
        onTextRequest: (point, existingId) => pageHandlers.current.requestText(id, point, existingId),
        onPasteRequest: point => { currentId.current = id; setPageId(id); setPasteAt({ pageId: id, point }); },
        onEraserUsed: () => { if (pageHandlers.current.eraserSettings.autoDeselect) pageHandlers.current.selectTool(lastWritingTool.current, false); },
        onInkStart: () => pageHandlers.current.beginInk(),
        onInkEnd: () => pageHandlers.current.endInk(),
        onRulerClose: () => setRulerGuide(null),
      };
      pageCallbacks.current.set(id, callbacks);
    }
    return active && !locked ? callbacks : { ...callbacks, onPasteRequest: undefined };
  };
  const prepareRulerTool = () => {
    if (!['pen', 'pencil', 'highlighter'].includes(tool)) {
      setSelected([]);
      setSelectionRegion(null);
      selectTool('pen', false);
    }
  };
  const chooseRuler = (kind: RulerKind) => {
    prepareRulerTool();
    setRulerGuide(current => ({ kind, x: current?.x ?? page.width / 2, y: current?.y ?? page.height * .35,
      size: kind === 'straight' || kind === 'inch' ? page.width : current?.kind === kind ? current.size
        : Math.min(kind === 'protractor' ? 440 : 360, page.width * (kind === 'protractor' ? .58 : .48)),
      angle: current?.angle ?? 0 }));
  };
  const rulerKinds: [RulerKind, string][] = [
    ['straight', language === 'ar' ? 'مسطرة مستقيمة' : 'Straight ruler'],
    ['inch', language === 'ar' ? 'مسطرة بالبوصة' : 'Inch ruler'],
    ['triangle', language === 'ar' ? 'مسطرة مثلثة' : 'Set square'],
    ['triangle60', language === 'ar' ? 'مسطرة مثلثة 30/60' : '30/60 set square'],
    ['protractor', language === 'ar' ? 'منقلة' : 'Protractor'],
  ];
  const openRuler = () => {
    prepareRulerTool();
    if (!rulerGuide) setRulerGuide({ kind: 'straight', x: page.width / 2, y: page.height * .35, size: page.width, angle: 0 });
    setActivePanel(value => value === 'ruler' ? null : 'ruler');
  };
  const toolbarModel = { openRuler, active, activePanel, activeTool, busy, changeColor, changeTextSize, changeWidth, clampZoom, color, documentSettings, dragDock, dragPosition, dragStart, editorRef, endToolbarDrag, enterFullScreen, exitFullScreen, fullScreen, future, handwriting, imageInput, index, language, locked, moveToolbarDrag, navigate, notebook, onCloseTab, onNewTab, onSplitChange, onSwitchTab, openTabs, page, past, presetTool, readOnlyAction, redo, reducedMotion, rulerGuide, scope, selectTool, selectedShapeTool, setActivePanel, setDialog, setDragDock, setDragPosition, setRulerGuide, setSelected, setSelectionRegion, setShowPages, setShowZoomWindow, setZoom, shapeToolRef, showPages, showZoomWindow, splitCount, startToolbarDrag, t, textEdit, textFormatting, textSize, tool, toolbarRef, toolbarTools, undo, updateTextFormatting, visibleShapes, width, zoom, zoomAt };
  const toolbarCache = useRef<LiveToolbar<typeof toolbarModel> | null>(null);
  toolbarCache.current ??= createLiveToolbar(toolbarModel);
  const toolbarBindings = toolbarCache.current.values;
  useLayoutEffect(() => { toolbarCache.current!.commit(toolbarModel); });
  const toolbar = useMemo(() => toolbarCache.current!.render(toolbarModel, () => (
<motion.div ref={toolbarBindings.current.toolbarRef} className={`${s.toolbar} ${toolbarBindings.current.dragPosition ? s.toolbarDragging : ''}`} data-dock={toolbarBindings.current.dragDock ?? toolbarBindings.current.documentSettings.toolbarPosition} data-dragging={!!toolbarBindings.current.dragPosition} data-shapes-open={toolbarBindings.current.activePanel === 'shapes'} role="toolbar" aria-label={toolbarBindings.current.t.tools} style={toolbarBindings.current.dragPosition ? { left: toolbarBindings.current.dragPosition.left, top: toolbarBindings.current.dragPosition.top, right: 'auto', bottom: 'auto' } : undefined} animate={{ opacity: toolbarBindings.current.dragPosition ? .92 : 1 }} transition={{ duration: toolbarBindings.current.reducedMotion ? 0 : .18 }}>
      <button type="button" className={s.toolbarGrip} aria-label={toolbarBindings.current.t.customizeToolbar} title={toolbarBindings.current.t.customizeToolbar} onPointerDown={toolbarHandler(() => toolbarBindings.current.startToolbarDrag)} onPointerMove={toolbarHandler(() => toolbarBindings.current.moveToolbarDrag)} onPointerUp={toolbarHandler(() => toolbarBindings.current.endToolbarDrag)} onPointerCancel={() => { toolbarBindings.current.dragStart.current = null; toolbarBindings.current.setDragPosition(null); toolbarBindings.current.setDragDock(null); }}><GripVertical size={17} /></button>
      {toolbarBindings.current.fullScreen && <div className={s.fullscreenExit} data-note-fullscreen-exit><IconButton icon={Minimize} label={toolbarBindings.current.language === 'ar' ? 'إعادة القوائم' : 'Restore menus'} onClick={toolbarHandler(() => toolbarBindings.current.exitFullScreen)} /></div>}
      <div className={s.toolbarTools} data-note-toolbar-tools>
      <div className={s.toolGroup}><IconButton icon={Ruler} label={toolbarBindings.current.language === 'ar' ? 'المسطرة' : 'Ruler'} active={!!toolbarBindings.current.rulerGuide} aria-expanded={toolbarBindings.current.activePanel === 'ruler'} disabled={toolbarBindings.current.locked} onClick={toolbarHandler(() => toolbarBindings.current.openRuler)} /><IconButton icon={Sticker} label={toolbarBindings.current.language === 'ar' ? 'إضافة ملصق' : 'Add sticker'} disabled={toolbarBindings.current.locked || !!toolbarBindings.current.busy} onClick={() => { toolbarBindings.current.setActivePanel(null); toolbarBindings.current.setDialog('stickers'); }} /><IconButton icon={PanelLeft} label={toolbarBindings.current.showPages ? toolbarBindings.current.t.hidePages : toolbarBindings.current.t.showPages} active={toolbarBindings.current.showPages} onClick={() => { toolbarBindings.current.setShowPages(!toolbarBindings.current.showPages); saveNotesPreferences(toolbarBindings.current.scope, { showPages: !toolbarBindings.current.showPages }); }} />{toolbarBindings.current.documentSettings.undoRedoPosition === 'toolbar' && <><IconButton icon={Undo2} label={toolbarBindings.current.t.undo} disabled={toolbarBindings.current.locked || !toolbarBindings.current.past.current.length} onClick={toolbarHandler(() => toolbarBindings.current.undo)} /><IconButton icon={Redo2} label={toolbarBindings.current.t.redo} disabled={toolbarBindings.current.locked || !toolbarBindings.current.future.current.length} onClick={toolbarHandler(() => toolbarBindings.current.redo)} /></>}</div>
       <div className={s.toolGroup}>{toolbarBindings.current.toolbarTools.filter(id => !isShapeTool(id as DrawingTool)).map(id => { const entry = tools.find(([candidate]) => candidate === id); return entry ? <IconButton key={id} icon={entry[1]} label={toolbarBindings.current.t[id]} active={toolbarBindings.current.activeTool === id} indicator={toolbarBindings.current.activeTool === id && hasToolSettings(id)} aria-expanded={toolbarBindings.current.activeTool === id && hasToolSettings(id) ? toolbarBindings.current.activePanel === 'tool' : undefined} disabled={toolbarBindings.current.locked} onClick={() => toolbarBindings.current.selectTool(id)} /> : null; })}{toolbarBindings.current.documentSettings.showImageTool !== false && <IconButton icon={ImagePlus} label={toolbarBindings.current.t.image} disabled={toolbarBindings.current.locked || !!toolbarBindings.current.busy} onClick={() => { toolbarBindings.current.imageInput.current?.click(); toolbarBindings.current.setActivePanel(null); }} />}</div>
       {toolbarBindings.current.visibleShapes && <div ref={toolbarBindings.current.shapeToolRef} className={s.shapeTool} role="group" aria-label={toolbarBindings.current.t.shapes}><IconButton icon={shapeIcons[isShapeTool(toolbarBindings.current.activeTool as DrawingTool) ? toolbarBindings.current.activeTool as NoteShapeTool : toolbarBindings.current.selectedShapeTool]} label={toolbarBindings.current.t.shapes} active={isShapeTool(toolbarBindings.current.activeTool as DrawingTool)} aria-expanded={toolbarBindings.current.activePanel === 'shapes'} aria-controls={`shape-picker-${toolbarBindings.current.notebook.id}`} disabled={toolbarBindings.current.locked} onClick={() => { if (isShapeTool(toolbarBindings.current.tool as DrawingTool)) toolbarBindings.current.setActivePanel(value => value === 'shapes' ? null : 'shapes'); else toolbarBindings.current.selectTool(toolbarBindings.current.selectedShapeTool, false); }} /><button type="button" className={s.shapeArrow} aria-label={toolbarBindings.current.t.chooseShape} aria-expanded={toolbarBindings.current.activePanel === 'shapes'} aria-controls={`shape-picker-${toolbarBindings.current.notebook.id}`} disabled={toolbarBindings.current.locked} onClick={() => toolbarBindings.current.setActivePanel(value => value === 'shapes' ? null : 'shapes')}><ChevronDown size={12} /></button></div>}
      </div>
       {toolbarBindings.current.presetTool && <div className={s.presetStrip} data-note-preset-strip>
        <ColorPresets key={`colors:${toolbarBindings.current.presetTool}`} scope={toolbarBindings.current.scope} tool={toolbarBindings.current.presetTool} value={toolbarBindings.current.color} onChange={toolbarHandler(() => toolbarBindings.current.changeColor)} language={toolbarBindings.current.language} disabled={toolbarBindings.current.locked} />
        {(toolbarBindings.current.tool === 'pen' || toolbarBindings.current.tool === 'pencil' || toolbarBindings.current.tool === 'highlighter') && <ToolSizePresets key={`sizes:${toolbarBindings.current.tool}`} scope={toolbarBindings.current.scope} tool={toolbarBindings.current.tool} width={toolbarBindings.current.width} onChange={toolbarHandler(() => toolbarBindings.current.changeWidth)} language={toolbarBindings.current.language} />}
        {toolbarBindings.current.active && toolbarBindings.current.tool === 'text' && <FontPresets scope={toolbarBindings.current.scope} language={toolbarBindings.current.language} boundary={toolbarBindings.current.editorRef} value={toolbarBindings.current.textEdit?.fontFamily ?? toolbarBindings.current.textFormatting.fontFamily} onChange={fontFamily => toolbarBindings.current.updateTextFormatting({ fontFamily })} size={toolbarBindings.current.textEdit?.size ?? toolbarBindings.current.textSize} onSizeChange={toolbarHandler(() => toolbarBindings.current.changeTextSize)} />}
        {toolbarBindings.current.active && (toolbarBindings.current.tool === 'pen' || toolbarBindings.current.tool === 'pencil') && toolbarBindings.current.handwriting.settings.enabled && <FontPresets scope={toolbarBindings.current.scope} language={toolbarBindings.current.language} boundary={toolbarBindings.current.editorRef} value={toolbarBindings.current.handwriting.settings.fontFamily} onChange={fontFamily => toolbarBindings.current.handwriting.update({ fontFamily })} size={toolbarBindings.current.handwriting.settings.fontSize} onSizeChange={fontSize => toolbarBindings.current.handwriting.update({ fontSize })} />}
       </div>}
    </motion.div>
  )), [dragPosition, dragDock, documentSettings.toolbarPosition, documentSettings.undoRedoPosition, documentSettings.showImageTool, activePanel, t, reducedMotion, fullScreen, language, Boolean(rulerGuide), locked, tool, busy, showPages, scope, Boolean(past.current.length), Boolean(future.current.length), toolbarTools.join('|'), activeTool, visibleShapes, selectedShapeTool, notebook.id, presetTool, color, width, active, editorRef, textEdit?.fontFamily, textEdit?.size, textFormatting.fontFamily, textSize, handwriting.settings.enabled, handwriting.settings.fontFamily, handwriting.settings.fontSize]);
  // Ink commits do not change the toolbar. Measure after a toolbar change,
  // a resize or a strip scroll instead of synchronizing layout on every lift.
  useLayoutEffect(markStripEdges, [markStripEdges, toolbar]);
  const headerActions = useMemo(() => toolbarCache.current!.render(toolbarModel, () => (
<div className={s.headerActions}>{toolbarBindings.current.readOnlyAction && <button type="button" className={s.readOnlyAction} onClick={toolbarHandler(() => toolbarBindings.current.readOnlyAction?.run)}><RefreshCw size={15} />{toolbarBindings.current.readOnlyAction.label}</button>}{toolbarBindings.current.documentSettings.undoRedoPosition === 'header' && <><IconButton icon={Undo2} label={toolbarBindings.current.t.undo} disabled={toolbarBindings.current.locked || !toolbarBindings.current.past.current.length} onClick={toolbarHandler(() => toolbarBindings.current.undo)} /><IconButton icon={Redo2} label={toolbarBindings.current.t.redo} disabled={toolbarBindings.current.locked || !toolbarBindings.current.future.current.length} onClick={toolbarHandler(() => toolbarBindings.current.redo)} /><span className={s.separator} /></>}<button type="button" className={`${s.headerPill} ${toolbarBindings.current.activePanel === 'add' ? s.headerPillActive : ''}`} aria-expanded={toolbarBindings.current.activePanel === 'add'} aria-label={toolbarBindings.current.t.add} title={toolbarBindings.current.t.add} onClick={() => toolbarBindings.current.setActivePanel(value => value === 'add' ? null : 'add')}><Plus size={18} /><span className={s.headerPillLabel}>{toolbarBindings.current.t.add}</span></button><button type="button" className={`${s.headerPill} ${toolbarBindings.current.activePanel === 'document' ? s.headerPillActive : ''}`} aria-expanded={toolbarBindings.current.activePanel === 'document'} aria-label={toolbarBindings.current.t.document} title={toolbarBindings.current.t.document} onClick={() => toolbarBindings.current.setActivePanel(value => value === 'document' ? null : 'document')}><FileText size={18} /><span className={s.headerPillLabel}>{toolbarBindings.current.t.document}</span></button></div>
  )), [Boolean(readOnlyAction), readOnlyAction?.label, documentSettings.undoRedoPosition, t, locked, Boolean(past.current.length), Boolean(future.current.length), activePanel]);
  const documentTabs = useMemo(() => toolbarCache.current!.render(toolbarModel, () => (
<nav className={s.documentTabs} aria-label={toolbarBindings.current.t.openDocuments}>{toolbarBindings.current.openTabs.map(tab => <div key={tab.id} className={`${s.documentTab} ${tab.id === toolbarBindings.current.notebook.id ? s.activeDocumentTab : ''}`}><button type="button" aria-current={tab.id === toolbarBindings.current.notebook.id ? 'page' : undefined} onClick={() => toolbarBindings.current.onSwitchTab(tab.id)}>{tab.title}</button><button type="button" aria-label={`${toolbarBindings.current.t.closeDocument}: ${tab.title}`} onClick={() => toolbarBindings.current.onCloseTab(tab.id)}><X size={14} /></button></div>)}<button type="button" className={s.newTabButton} aria-label={toolbarBindings.current.t.newTab} onClick={toolbarHandler(() => toolbarBindings.current.onNewTab)}><Plus size={17} /></button><div className={s.splitChoices} role="group" aria-label={toolbarBindings.current.t.splitTabs}>{([1, 2, 3, 4] as const).map(count => <button key={count} type="button" aria-label={`${toolbarBindings.current.t.splitTabs} ${count}`} aria-pressed={toolbarBindings.current.splitCount === count} onClick={() => toolbarBindings.current.onSplitChange(count)}>{count}</button>)}</div></nav>
  )), [t, notebook.id, JSON.stringify(openTabs.map(tab => [tab.id, tab.title])), splitCount]);
  const editorFooter = useMemo(() => toolbarCache.current!.render(toolbarModel, () => (
<footer className={`${s.editorFooter} ${toolbarBindings.current.documentSettings.showStatusBar === false ? s.footerCompact : ''}`}>
       <div><IconButton icon={ChevronLeft} label={toolbarBindings.current.t.earlier} disabled={toolbarBindings.current.index === 0} onClick={() => toolbarBindings.current.navigate(toolbarBindings.current.notebook.pages[toolbarBindings.current.index - 1].id)} />{toolbarBindings.current.documentSettings.showStatusBar !== false && toolbarBindings.current.documentSettings.showPageNumbers && <span dir="ltr">{toolbarBindings.current.index + 1} / {toolbarBindings.current.notebook.pages.length}</span>}<IconButton icon={ChevronRight} label={toolbarBindings.current.t.later} disabled={toolbarBindings.current.index === toolbarBindings.current.notebook.pages.length - 1} onClick={() => toolbarBindings.current.navigate(toolbarBindings.current.notebook.pages[toolbarBindings.current.index + 1].id)} /></div>
      {toolbarBindings.current.documentSettings.showStatusBar !== false && <span className={s.penHint}>{toolbarBindings.current.locked ? toolbarBindings.current.t.lockedHint : toolbarBindings.current.tool === 'lasso' ? toolbarBindings.current.t.selectHint : toolbarBindings.current.t.palm}</span>}
       <div><IconButton icon={HaviIcon as unknown as LucideIcon} label={toolbarBindings.current.t.haviSettings} onClick={() => toolbarBindings.current.setDialog('havi')} /><IconButton icon={ScanSearch} label={toolbarBindings.current.showZoomWindow ? toolbarBindings.current.t.closeZoomWindow : toolbarBindings.current.t.zoomWindow} active={toolbarBindings.current.showZoomWindow} onClick={() => toolbarBindings.current.setShowZoomWindow(value => !value)} /><IconButton icon={ZoomOut} label={toolbarBindings.current.t.zoomOut} onClick={() => toolbarBindings.current.zoomAt(1 / 1.2)} /><button className={s.zoomLabel} onClick={() => toolbarBindings.current.setZoom(toolbarBindings.current.clampZoom(1))} title={toolbarBindings.current.t.fit}>{Math.round(toolbarBindings.current.zoom * 100)}%</button><IconButton icon={ZoomIn} label={toolbarBindings.current.t.zoomIn} onClick={() => toolbarBindings.current.zoomAt(1.2)} /><IconButton icon={Maximize} label={toolbarBindings.current.t.fullscreen} onClick={toolbarHandler(() => toolbarBindings.current.enterFullScreen)} /></div>
    </footer>
  )), [documentSettings.showStatusBar, documentSettings.showPageNumbers, index, notebook.pages.length, t, locked, tool, showZoomWindow, zoom]);
  const editor = <div ref={editorRef} tabIndex={-1} onPointerDownCapture={event => {
    pencilOwner = pencilToken.current;
    if (workspace && !(event.target as HTMLElement).closest('button,input,textarea,select,[contenteditable=true]')) editorRef.current?.focus({ preventScroll: true });
  }} className={`${s.editor} ${compact ? s.editorCompact : ''} ${fullScreen ? s.editorFullscreen : ''}`} data-note-editor-fullscreen={fullScreen || undefined} data-toolbar-dock={documentSettings.toolbarPosition}>
    <header className={s.editorHeader}>
      <IconButton icon={ArrowLeft} label={t.backLibrary} onClick={onBack} />
      <span className={s.bookPagePreview} aria-hidden="true"><PageThumbnail scope={scope} page={notebook.pages[0]} previewWidth={32} /></span>
      <div className={s.editorTitle}><strong>{notebook.title}</strong>{saveWarning && <span className={s.warningText} role="alert">{saveLabel}</span>}{readOnlyReason && <span role="status">{readOnlyReason}</span>}</div>
      {headerAccessory}
      <WorkspaceSplitButton />
       {headerActions}
    </header>
    {!compact && documentTabs}
    <AnimatePresence>{pencilPalette && active && !locked && editorRef.current && <PencilPalette key="pencil-palette"
      anchor={pencilPalette.anchor} boundary={viewport.current ?? editorRef.current} toolbar={toolbarRef.current} scope={scope} language={language}
      tool={tool} presetTool={presetTool} color={color} width={width} changeColor={changeColor} changeWidth={changeWidth} penStyle={penStyle} choosePenStyle={choosePenStyle}
      highlighter={{ color: tool === 'highlighter' ? color : (toolLooks.current.highlighter ?? defaultHighlighterLook).color,
        opacity: highlighterTuning.opacity, changeOpacity: opacity => updateHighlighterTuning({ opacity }) }}
      eraser={{ size: eraserSettings.size, mode: eraserSettings.mode,
        changeSize: size => updateEraserSettings({ size }), changeMode: mode => updateEraserSettings({ mode }) }}
      close={closePencilPalette} reducedMotion={!!reducedMotion}
      settings={() => { setPencilPalette(null); setActivePanel('tool'); }}
      actions={[
        { id: 'undo', icon: Undo2, label: t.undo, disabled: !past.current.length, run: undo },
        { id: 'redo', icon: Redo2, label: t.redo, disabled: !future.current.length, run: redo },
        ...toolbarTools.flatMap(id => {
          if (isShapeTool(id as DrawingTool)) return [];
          const entry = tools.find(([candidate]) => candidate === id);
          return entry ? [{ id, icon: entry[1], label: t[id], selected: tool === id, run: () => selectTool(id, false) }] : [];
        }),
        ...(visibleShapes ? [{
          id: 'shapes', icon: shapeIcons[selectedShapeTool], label: t.shapes, selected: isShapeTool(tool as DrawingTool),
        }] : []),
        ...(documentSettings.showImageTool !== false ? [{
          id: 'image', icon: ImagePlus, label: t.image, disabled: !!busy,
          run: () => { setPencilPalette(null); imageInput.current?.click(); },
        }] : []),
        {
          id: 'sticker', icon: Sticker, label: language === 'ar' ? 'إضافة ملصق' : 'Add sticker', disabled: !!busy,
          run: () => { setPencilPalette(null); setDialog('stickers'); },
        },
        {
          id: 'ruler', icon: Ruler, label: language === 'ar' ? 'المسطرة' : 'Ruler', selected: !!rulerGuide,
        },
      ]}
      contexts={{
        ruler: [
          ...rulerKinds.map(([kind, label]) => <Press key={kind} lift="soft" title={label} aria-label={label} aria-pressed={rulerGuide?.kind === kind}
            onClick={() => { chooseRuler(kind); closePencilPalette(); }}><RulerKindIcon kind={kind} /></Press>),
          <Press key="ruler-hide" lift="soft" title={language === 'ar' ? 'إخفاء المسطرة' : 'Hide ruler'} aria-label={language === 'ar' ? 'إخفاء المسطرة' : 'Hide ruler'} disabled={!rulerGuide}
            onClick={() => { setRulerGuide(null); closePencilPalette(); }}><X size={18} /></Press>,
          <Press key="ruler-settings" lift="soft" title={language === 'ar' ? 'إعدادات المسطرة' : 'Ruler settings'} aria-label={language === 'ar' ? 'إعدادات المسطرة' : 'Ruler settings'}
            onClick={() => { openRuler(); closePencilPalette(); }}><Settings2 size={18} /></Press>,
        ],
        shapes: [
          <NoteColorButton key="shape-stroke" value={isShapeTool(tool as DrawingTool) ? color : toolLooks.current[selectedShapeTool]?.color ?? '#243442'}
            label={t.presetColors} language={language} onChange={next => {
              if (isShapeTool(tool as DrawingTool)) changeColor(next);
              else {
                const look = toolLooks.current[selectedShapeTool];
                selectTool(selectedShapeTool, false);
                setColor(next);
                rememberLook(selectedShapeTool, next, look?.width ?? 2.5);
              }
            }} />,
          <NoteColorButton key="shape-fill" value={fillColor} label={t.fillColor} language={language} onChange={changeFillColor} />,
          ...NOTE_SHAPES.map(kind => <IconButton key={kind} icon={shapeIcons[kind]} label={t[kind]} active={tool === kind}
            onClick={() => { selectTool(kind, false); closePencilPalette(); }} />),
        ],
        lasso: [
          <IconButton key="freehand" icon={Lasso} label={t.freehandSelection} active={selectionSettings.mode === 'freehand'}
            onClick={() => { selectTool('lasso', false); updateSelectionSettings({ mode: 'freehand' }); }} />,
          <IconButton key="rectangle" icon={Square} label={t.rectangleSelection} active={selectionSettings.mode === 'rectangle'}
            onClick={() => { selectTool('lasso', false); updateSelectionSettings({ mode: 'rectangle' }); }} />,
        ],
      }}
    />}</AnimatePresence>
    {typeof document !== 'undefined' && createPortal(<AnimatePresence>{activePanel === 'shapes' && shapePickerPosition && <motion.div id={`shape-picker-${notebook.id}`} ref={shapePickerRef} className={s.shapePickerFloating} dir={language === 'ar' ? 'rtl' : 'ltr'} role="region" aria-label={t.chooseShape} style={{ ...shapePickerPosition, '--n-panel': darkMode ? '#16242b' : 'var(--color-surface)', '--n-ink': darkMode ? '#e8eef2' : 'var(--color-ink)', '--n-line': darkMode ? '#34444a' : 'var(--color-border)', '--n-accent': 'var(--color-primary)' } as React.CSSProperties} initial={reducedMotion ? false : { opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .97 }} transition={{ duration: reducedMotion ? 0 : .18 }}>
      <button type="button" className={s.shapeScroll} aria-label={t.previousShapes} onClick={() => shapeListRef.current?.scrollBy({ left: language === 'ar' ? 104 : -104, behavior: reducedMotion ? 'instant' : 'smooth' })}>{language === 'ar' ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}</button>
      <div ref={shapeListRef} className={s.shapePickerList} role="group" aria-label={t.shapes}>{NOTE_SHAPES.map(id => <IconButton key={id} icon={shapeIcons[id]} label={t[id]} active={tool === id} onClick={() => { selectTool(id, false); setActivePanel(null); }} />)}</div>
      <button type="button" className={s.shapeScroll} aria-label={t.nextShapes} onClick={() => shapeListRef.current?.scrollBy({ left: language === 'ar' ? -104 : 104, behavior: reducedMotion ? 'instant' : 'smooth' })}>{language === 'ar' ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}</button>
      <button type="button" className={s.shapePickerSettings} aria-label={t.shapeStyle} title={t.shapeStyle} onClick={() => { selectTool(selectedShapeTool, false); setActivePanel('tool'); }}><Settings2 size={17} /></button>
    </motion.div>}</AnimatePresence>, document.body)}
    {toolbar}
     <AnimatePresence>{activePanel && activePanel !== 'shapes' && <motion.section ref={panelRef} initial={reducedMotion ? false : { opacity: 0, y: -8, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -5, scale: .985 }} transition={{ type: 'spring', stiffness: 420, damping: 35 }} className={s.contextPanel} aria-label={activePanel === 'tool' ? t[tool] : activePanel === 'ruler' ? (language === 'ar' ? 'المسطرة' : 'Ruler') : activePanel === 'toolbar' ? t.toolbarTools : activePanel === 'add' ? t.add : t.document}>
       <div className={s.contextHeading}><strong>{activePanel === 'tool' ? t[tool] : activePanel === 'ruler' ? (language === 'ar' ? 'المسطرة' : 'Ruler') : activePanel === 'toolbar' ? t.toolbarTools : activePanel === 'add' ? t.add : t.document}</strong><IconButton icon={X} label={t.dismiss} onClick={() => setActivePanel(null)} /></div>
       {activePanel === 'ruler' && <div className={s.form} data-note-ruler-settings>
        <div className={s.rulerChoices}>{rulerKinds.map(([kind, label]) => <button type="button" key={kind} aria-pressed={rulerGuide?.kind === kind} onClick={() => chooseRuler(kind)}><RulerKindIcon kind={kind} />{label}</button>)}</div>
         {rulerGuide && <><label className={s.inspectorSlider}><span>{language === 'ar' ? 'الزاوية' : 'Angle'}</span><input aria-label={language === 'ar' ? 'زاوية المسطرة' : 'Ruler angle'} type="range" min="0" max="359" value={rulerGuide.angle} onChange={event => setRulerGuide({ ...rulerGuide, angle: Number(event.target.value) })} /><output>{Math.round(rulerGuide.angle)}°</output></label>{rulerGuide.kind !== 'straight' && rulerGuide.kind !== 'inch' && <label className={s.inspectorSlider}><span>{language === 'ar' ? 'الحجم' : 'Size'}</span><input aria-label={language === 'ar' ? 'حجم المسطرة' : 'Ruler size'} type="range" min="160" max={Math.round(page.width * 1.6)} value={rulerGuide.size} onChange={event => setRulerGuide({ ...rulerGuide, size: Number(event.target.value) })} /></label>}<button type="button" className={s.optionButton} onClick={() => setRulerGuide(null)}>{language === 'ar' ? 'إخفاء المسطرة' : 'Hide ruler'}</button></>}
         <p className={s.toolHint}>{language === 'ar' ? 'اسحب المسطرة لتحريكها، وأدرها بإصبعين أو بمقبض التدوير؛ تثبت الزاوية تلقائيًا عند الزوايا الشائعة. ارسم بمحاذاة الحافة بالقلم أو قلم التظليل ليظهر الطول أو الزاوية.' : 'Drag the ruler to move it and turn it with two fingers or the rotate handle; it settles on common angles. Draw along an edge with a pen or highlighter to see the length or angle.'}</p>
       </div>}
       {activePanel === 'toolbar' && <div className={s.form}><p className={s.formHint}>{t.dragToolbarHint}</p><SettingChoices label={t.toolbarPosition} kind="dock" value={documentSettings.toolbarPosition} options={[{ value: 'top', label: t.top }, { value: 'bottom', label: t.bottom }, { value: 'left', label: t.left }, { value: 'right', label: t.right }]} onChange={value => setDocumentSetting('toolbarPosition', value)} /><SettingChoices label={t.undoRedoPosition} kind="undo" value={documentSettings.undoRedoPosition} options={[{ value: 'header', label: t.header }, { value: 'toolbar', label: t.toolbar }]} onChange={value => setDocumentSetting('undoRedoPosition', value)} />{toolbarChoices.map(id => <div key={id} className={s.toolbarToolRow}><label className={s.toggle}><span>{(() => { const Icon = tools.find(([candidate]) => candidate === id)?.[1]; return Icon ? <Icon size={18} aria-hidden="true" /> : null; })()}{t[id]}</span><input type="checkbox" checked={toolbarTools.includes(id)} onChange={event => toggleToolbarTool(id, event.target.checked)} /></label><IconButton icon={ArrowUp} label={`${t.moveToolEarlier}: ${t[id]}`} disabled={!toolbarTools.includes(id) || toolbarTools.indexOf(id) === 0} onClick={() => moveToolbarTool(id, -1)} /><IconButton icon={ArrowDown} label={`${t.moveToolLater}: ${t[id]}`} disabled={!toolbarTools.includes(id) || toolbarTools.indexOf(id) === toolbarTools.length - 1} onClick={() => moveToolbarTool(id, 1)} /></div>)}<label className={s.toggle}><span>{t.shapes}</span><input type="checkbox" checked={visibleShapes} onChange={event => toggleToolbarTool('line', event.target.checked)} /></label><label className={s.toggle}><span>{t.image}</span><input type="checkbox" checked={documentSettings.showImageTool !== false} onChange={event => setDocumentSetting('showImageTool', event.target.checked)} /></label></div>}
       {activePanel === 'add' && <div className={s.actionGrid}>
         <button disabled={locked} onClick={() => { addPage(); setActivePanel(null); }}><FileText size={19} />{t.newPage}</button>
         <button disabled={locked || !!busy} onClick={() => { imagePageInput.current?.click(); setActivePanel(null); }}><ImagePlus size={19} />{t.imagePage}</button>
         <button disabled={locked || !!busy} onClick={() => { pdfInput.current?.click(); setActivePanel(null); }}><FileText size={19} />{t.importPdf}</button>
         <button disabled={locked || !!busy} onClick={() => { cameraInput.current?.click(); setActivePanel(null); }}><Camera size={19} />{t.capturePhoto}</button>
         <button disabled={locked || !!busy} onClick={() => { scanInput.current?.click(); setActivePanel(null); }}><ScanSearch size={19} />{t.scanDocument}</button>
       </div>}
       {activePanel === 'document' && <><div className={s.actionGrid}>
         <button onClick={() => { setOutlineDraft(page.outlineTitle ?? ''); setDialog('paper'); setActivePanel(null); }}><FileText size={19} />{t.pageSettings}</button>
         <button className={s.danger} disabled={locked || notebook.pages.length === 1} onClick={() => { setActivePanel(null); setDialog('deletePage'); }}><Trash2 size={19} />{t.deletePage}</button>
         <button onClick={() => { setDialog('export'); setActivePanel(null); }}><Download size={19} />{t.export}</button>
         <button onClick={() => { setSelected([]); setTextEdit(null); setDocumentSetting('locked', !locked); setActivePanel(null); }}>{locked ? <UnlockKeyhole size={19} /> : <LockKeyhole size={19} />}{locked ? t.unlockDocument : t.lockDocument}</button>
       </div><SettingChoices label={t.notesAppearance} kind="appearance" value={appearance} options={[{ value: 'auto', label: t.auto }, { value: 'light', label: t.light }, { value: 'dark', label: t.dark }, { value: 'black', label: t.black }]} onChange={onAppearanceChange} />
       <label className={s.toggle}><span><SettingDiagram kind="recenter" /><span className={s.toggleText}><strong>{t.fullscreenFitWidth}</strong><small>{t.fullscreenFitWidthHint}</small></span></span><input type="checkbox" checked={documentSettings.fullscreenFitWidth !== false} onChange={event => setDocumentSetting('fullscreenFitWidth', event.target.checked)} /></label>
       <div className={s.documentZoomOptions}><label>{t.zoomMinimum}<input type="number" disabled={!!readOnlyReason} min={NOTE_ZOOM_LIMIT_RANGE.min * 100} max={(zoomLimits.max - .05) * 100} step="5" value={Math.round(zoomLimits.min * 100)} onChange={event => setZoomLimit('min', Number(event.target.value) / 100)} /></label><label>{t.zoomMaximum}<input type="number" disabled={!!readOnlyReason} min={(zoomLimits.min + .05) * 100} max={NOTE_ZOOM_LIMIT_RANGE.max * 100} step="5" value={Math.round(zoomLimits.max * 100)} onChange={event => setZoomLimit('max', Number(event.target.value) / 100)} /></label></div>
       <div className={s.documentOptions}><SettingChoices label={t.pageDirection} kind="direction" value={scrollDirection} options={[{ value: 'vertical', label: t.vertical }, { value: 'horizontal', label: t.horizontal }]} onChange={setPageDirection} /><label className={s.toggle}><span><SettingDiagram kind="pageNumber" />{t.showPageNumbers}</span><input type="checkbox" checked={documentSettings.showPageNumbers} onChange={event => setDocumentSetting('showPageNumbers', event.target.checked)} /></label><label className={s.toggle}><span><SettingDiagram kind="status" />{t.showStatusBar}</span><input type="checkbox" checked={documentSettings.showStatusBar !== false} onChange={event => setDocumentSetting('showStatusBar', event.target.checked)} /></label><label className={s.toggle}><span><SettingDiagram kind="pull" />{t.pullToAddPage}</span><input type="checkbox" checked={documentSettings.pullToAddPage === true} onChange={event => setDocumentSetting('pullToAddPage', event.target.checked)} /></label><label className={s.toggle}><span><SettingDiagram kind="hover" />{t.hoverPreview}</span><input type="checkbox" checked={documentSettings.hoverPreview !== false} onChange={event => { setDocumentSetting('hoverPreview', event.target.checked); setHoveredPage(null); }} /></label><label className={s.toggle}><span><SettingDiagram kind="zoom" />{t.autoAdvanceZoom}</span><input type="checkbox" checked={documentSettings.autoAdvanceZoom !== false} onChange={event => setDocumentSetting('autoAdvanceZoom', event.target.checked)} /></label><label className={s.toggle}><span><SettingDiagram kind="lock" />{t.autoScreenLock}</span><input type="checkbox" checked={documentSettings.autoScreenLock !== false} onChange={event => setDocumentSetting('autoScreenLock', event.target.checked)} /></label><SettingChoices label={t.sidebarPosition} kind="sidebar" value={documentSettings.sidebarPosition} options={[{ value: 'start', label: t.startSide }, { value: 'end', label: t.endSide }]} onChange={value => setDocumentSetting('sidebarPosition', value)} /></div></>}
        {activePanel === 'document' && documentSettings.autoScreenLock === false && wakeLockUnavailable && <p className={s.formHint} role="status">{t.wakeLockUnavailable}</p>}
        {activePanel === 'tool' && <div className={s.toolInspector}>
         {(tool === 'pen' || tool === 'pencil' || tool === 'highlighter') && <div className={s.inkPreview}><InkPreview conversion={{ scope, fontFamily: handwriting.settings.fontFamily, label: t.testFontConversion, busyLabel: t.recognizingInk, errorLabel: t.recognitionFailed }} tool={tool} color={color} width={width} tuning={inkTuning} highlight={highlighterTuning} pressure={pressure} label={t.tryInk} clearLabel={t.clearInkPreview} hint={t.inkPreviewHint} nativeHint={t.nativeFountainHint} onFountainError={reportFountainError} /></div>}
         {tool === 'pencil' && pencilTextureControl}
         {tool === 'pen' && <div className={s.penStyles}>{([['fountain', PenTool, t.fountainPen], ['ball', Pencil, t.ballPen], ['brush', Highlighter, t.brushPen]] as const).map(([style, Icon, label]) => <button key={style} className={penStyle === style ? s.selectedStyle : ''} aria-pressed={penStyle === style} onClick={() => choosePenStyle(style)}><Icon size={20} /><span>{label}</span></button>)}</div>}
         {(tool === 'pen' || tool === 'pencil' || tool === 'highlighter' || isShapeTool(tool as DrawingTool)) && <div className={s.toolBasics}>{tool !== 'text' && <label className={s.inspectorSlider}><span>{t.width}</span><input aria-label={t.width} type="range" min="0.1" max={tool === 'highlighter' ? '40' : '12'} step="0.1" value={width} onChange={e => changeWidth(Number(e.target.value))} /><input className={s.inkWidthNumber} aria-label={t.width} type="number" min="0.1" max={tool === 'highlighter' ? 40 : 12} step="0.1" value={width} onChange={event => changeWidth(Number(event.target.value))} /></label>}</div>}
         {(tool === 'pen' || tool === 'highlighter') && <ResponseSlider language={language} value={tool === 'highlighter' ? highlighterTuning.response : inkTuning.response} onChange={response => tool === 'highlighter' ? updateHighlighterTuning({ response }) : updateInkTuning({ response })} />}
         {(tool === 'pen') && <div className={s.advancedSliders}>{visibleInkSliders.map(key => <label key={key} className={s.inspectorSlider}><span>{t[key]}</span><input type="range" min="0" max="100" value={Math.round(inkTuning[key] * 100)} onChange={event => updateInkTuning({ [key]: Number(event.target.value) / 100 })} /><output>{Math.round(inkTuning[key] * 100)}%</output></label>)}</div>}
          {(tool === 'pen' || tool === 'highlighter') && <label className={s.inspectorCheck}><input type="checkbox" checked={pressure} onChange={event => setDocumentSetting('stylusPressure', event.target.checked)} />{t.pressure}</label>}
         {(tool === 'pen' || tool === 'highlighter') && <div className={s.advancedSliders}><label className={s.inspectorCheck}><input type="checkbox" checked={currentShapeHold.enabled} onChange={event => updateShapeHold({ enabled: event.target.checked })} />{t.holdToShape}</label>{currentShapeHold.enabled && <><div className={s.holdExample}><SettingDiagram kind="hold" /><p>{t.holdShapeHint}</p></div><label className={s.inspectorSlider}><span>{t.holdDuration}</span><input type="range" min="300" max="2000" step="100" value={currentShapeHold.delayMs} onChange={event => updateShapeHold({ delayMs: Number(event.target.value) })} /><output>{(currentShapeHold.delayMs / 1000).toFixed(1)} {t.seconds}</output></label></>}</div>}
         {(tool === 'pen' || tool === 'pencil' || tool === 'eraser') && <ScratchOptions language={language} settings={eraserSettings} onChange={updateEraserSettings} />}
         {tool === 'highlighter' && <div className={s.advancedSliders}><label className={s.inspectorSlider}><span>{t.stabilization}</span><input type="range" min="0" max="100" value={Math.round(highlighterTuning.stabilization * 100)} onChange={e => updateHighlighterTuning({ stabilization: Number(e.target.value) / 100 })} /><output>{Math.round(highlighterTuning.stabilization * 100)}%</output></label><label className={s.inspectorSlider}><span>{t.opacity}</span><input type="range" min="0" max="100" value={Math.round(highlighterTuning.opacity * 100)} onChange={e => updateHighlighterTuning({ opacity: Number(e.target.value) / 100 })} /><output>{Math.round(highlighterTuning.opacity * 100)}%</output></label><label className={s.inspectorCheck}><input type="checkbox" checked={highlighterTuning.straight} onChange={e => updateHighlighterTuning({ straight: e.target.checked })} />{t.straightHighlighter}</label></div>}
         {tool === 'eraser' && <div className={s.advancedSliders}><SettingChoices label={t.eraserMode} kind="eraser" value={eraserSettings.mode} options={[{ value: 'precision', label: t.precisionEraser }, { value: 'standard', label: t.standardEraser }, { value: 'stroke', label: t.strokeEraser }]} onChange={mode => updateEraserSettings({ mode })} /><SettingChoices label={t.convertedTextErase} kind="eraseText" value={eraserSettings.convertedText ?? 'word'} options={[{ value: 'word', label: t.eraseWord }, { value: 'line', label: t.eraseLine }]} onChange={convertedText => updateEraserSettings({ convertedText })} /><label className={s.inspectorSlider}><span>{t.eraserSize}</span><input type="range" min="4" max="80" value={eraserSettings.size} onChange={e => updateEraserSettings({ size: Number(e.target.value) })} /><output>{eraserSettings.size}</output></label></div>}
          {tool === 'eraser' && <div className={s.advancedSliders}><strong className={s.inspectorSubheading}>{t.eraserTargets}</strong><div className={s.inspectorChecks}>{(['pen', 'pencil', 'highlighter', 'shapes'] as const).map(target => <label key={target} className={s.inspectorCheck}><input type="checkbox" checked={eraserSettings.targets[target]} onChange={event => updateEraserSettings({ targets: { ...eraserSettings.targets, [target]: event.target.checked } })} />{t[target]}</label>)}</div><label className={s.inspectorCheck}><input type="checkbox" checked={eraserSettings.autoDeselect} onChange={event => updateEraserSettings({ autoDeselect: event.target.checked })} />{t.autoDeselectEraser}</label><label className={s.inspectorCheck}><input type="checkbox" checked={eraserSettings.ignoreStylus} onChange={event => updateEraserSettings({ ignoreStylus: event.target.checked })} />{t.ignoreStylusEraser}</label></div>}
         {isShapeTool(tool as DrawingTool) && <div className={s.advancedSliders}><div className={s.inspectorField}><span>{t.fillColor}</span><ColorPresets scope={scope} tool="fill" value={fillColor} label={t.fillColor} language={language} onChange={changeFillColor} /></div><label className={s.inspectorSlider}><span>{t.fillOpacity}</span><input type="range" min="0" max="100" value={Math.round(fillOpacity * 100)} onChange={e => { const fillOpacity = Number(e.target.value) / 100; setFillOpacity(fillOpacity); saveNotesPreferences(scope, { shapeAppearance: { ...readNotesPreferences(scope).shapeAppearance, fillOpacity } }); }} /><output>{Math.round(fillOpacity * 100)}%</output></label>{(tool === 'square' || tool === 'rectangle') && <label className={s.inspectorSlider}><span>{t.corners}</span><input type="range" min="0" max="60" value={cornerRadius} onChange={e => { const cornerRadius = Number(e.target.value); setCornerRadius(cornerRadius); saveNotesPreferences(scope, { shapeAppearance: { ...readNotesPreferences(scope).shapeAppearance, cornerRadius } }); }} /><output>{cornerRadius}</output></label>}</div>}
         {(tool === 'pen' || tool === 'pencil') && <div className={s.advancedSliders}>
           <label className={s.inspectorCheck}><input type="checkbox" checked={handwriting.settings.enabled} onChange={event => handwriting.update({ enabled: event.target.checked })} />{t.fontWriting}</label>
           <p className={s.toolHint}>{t.fontWritingHint}</p>
           {active && <WritingFontPicker scope={scope} language={language} value={handwriting.settings.fontFamily} onChange={fontFamily => handwriting.update({ fontFamily })} />}
           <label className={s.inspectorSlider}><span>{t.conversionPause}</span><input type="range" min="300" max="3000" step="100" value={handwriting.settings.delayMs} onChange={event => handwriting.update({ delayMs: Number(event.target.value) })} /><output>{(handwriting.settings.delayMs / 1000).toFixed(1)} s</output></label>
           <label className={s.inspectorSlider}><span>{t.textSize}</span><input type="range" min="12" max="64" value={handwriting.settings.fontSize} onChange={event => handwriting.update({ fontSize: Number(event.target.value) })} /><output>{handwriting.settings.fontSize}</output></label>
         </div>}
         {tool === 'lasso' && <div className={s.selectionSettings}>
           <div className={s.segmented}><button type="button" className={!readingText ? s.activeTool : ''} onClick={() => setReadingText(false)}>{t.selectObjects}</button><button type="button" className={readingText ? s.activeTool : ''} onClick={() => { setReadingText(true); setShowZoomWindow(false); setSelected([]); }}><ScanText size={16} />{t.selectDocumentText}</button></div>
           {!readingText && <><SettingChoices kind="selectionMode" label={t.selection} value={selectionSettings.mode} options={[{value:'freehand',label:t.freehandSelection},{value:'rectangle',label:t.rectangleSelection}]} onChange={mode => updateSelectionSettings({mode})} /><strong>{t.selectionIncludes}</strong><div className={s.inspectorChecks}>{SELECTION_TARGETS.map(target => <label key={target} className={s.inspectorCheck}><input type="checkbox" checked={selectionSettings.targets[target]} onChange={event => updateSelectionSettings({targets:{...selectionSettings.targets,[target]:event.target.checked}})} />{selectionLabels[target]}</label>)}</div><label className={s.inspectorCheck}><input type="checkbox" checked={selectionSettings.containment} onChange={event => updateSelectionSettings({containment:event.target.checked})} />{t.fullyContained}</label><p className={s.toolHint}>{t.selectHint}</p></>}
           {readingText && <p className={s.toolHint}>{t.selectDocumentText}</p>}
         </div>}
         {tool === 'text' && <p className={s.toolHint}>{t.textHint}</p>}
         <div className={s.toolInputOptions}>{tool !== 'hand' && <label className={s.inspectorCheck}><input type="checkbox" checked={allowTouch} onChange={event => setDocumentSetting('drawWithFinger', event.target.checked)} />{t.touch}</label>}<label className={s.inspectorCheck}><input type="checkbox" checked={palmRejection} onChange={event => setDocumentSetting('palmRejection', event.target.checked)} />{t.palmRejection}</label></div>
          {tool === 'text' && <div data-note-text-format className={s.textFormatOptions}>
            <div className={s.textFormatButtons}>{(['bold', 'italic', 'underline', 'strikethrough'] as const).map((style, index) => <button key={style} type="button" aria-label={t[style]} aria-pressed={textEdit?.[style] ?? textFormatting[style]} onPointerDown={event => event.preventDefault()} onClick={() => updateTextFormatting({ [style]: !(textEdit?.[style] ?? textFormatting[style]) })}>{['B', 'I', 'U', 'S'][index]}</button>)}</div>
            <SettingChoices label={t.textAlignment} kind="alignment" value={textEdit?.alignment ?? textFormatting.alignment} options={[{ value: 'auto', label: t.alignAuto }, { value: 'left', label: t.alignLeft }, { value: 'center', label: t.alignCenter }, { value: 'right', label: t.alignRight }]} onChange={alignment => updateTextFormatting({ alignment })} />
            <label className={s.inspectorSlider}><span>{t.lineSpacing}</span><input type="range" min="100" max="250" value={Math.round((textEdit?.lineSpacing ?? textFormatting.lineSpacing ?? 1.35) * 100)} onChange={event => updateTextFormatting({ lineSpacing: Number(event.target.value) / 100 })} /><output>{Math.round((textEdit?.lineSpacing ?? textFormatting.lineSpacing ?? 1.35) * 100)}%</output></label>
          </div>}
       </div>}
     </motion.section>}</AnimatePresence>
    {(error || busy || handwriting.status === 'error') && <div className={s.editorNotice} role="status">{busy ? `${busy}${progress ? ` · ${progress}%` : ''}` : error ? (t[error as keyof typeof t] || t.importFailed) : t.recognitionFailed}{(error || handwriting.status !== 'idle') && <IconButton icon={X} label={t.dismiss} onClick={() => { setError(''); handwriting.cancel(); }} />}</div>}
    <div className={`${s.editorBody} ${documentSettings.sidebarPosition === 'end' ? s.sidebarEnd : ''}`}>
      <AnimatePresence initial={false}>{showPages && <motion.aside className={`${s.pageRail} ${s.studyRail}`} aria-label={ht.highlights} initial={{ width: 0, opacity: 0 }} animate={{ width: 'var(--study-rail-width)', opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={{ duration: reducedMotion ? 0 : .3, ease: [.22, 1, .36, 1] }}>
        <div className={s.studyRailInner}>
         <div className={s.studyRailTabs} role="tablist" aria-label={ht.highlights}>{(['pages', 'highlights'] as const).map(tab => <button key={tab} type="button" role="tab" aria-selected={railTab === tab} aria-controls={`study-panel-${notebook.id}`} onClick={() => { setRailTab(tab); setHoveredPage(null); }}>{tab === 'pages' ? <FileText size={15} /> : <Bookmark size={15} />}{ht[tab]}{railTab === tab && <motion.span layoutId={`study-tab-${notebook.id}`} transition={{ duration: reducedMotion ? 0 : .24 }} />}</button>)}</div>
         <AnimatePresence mode="wait" initial={false}><motion.div key={railTab} id={`study-panel-${notebook.id}`} role="tabpanel" className={s.studyRailContent} initial={{ opacity: 0, y: reducedMotion ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reducedMotion ? 0 : -4 }} transition={{ duration: reducedMotion ? 0 : .14 }}>
         {railTab === 'pages' ? <>
        <div className={s.thumbnails} onScroll={() => setHoveredPage(null)}>{notebook.pages.map((p, i) => <button key={p.id} className={`${s.thumbnail} ${p.id === page.id ? s.currentPage : ''}`} onClick={() => navigate(p.id)} onPointerEnter={event => previewPage(p.id, event.currentTarget)} onPointerLeave={() => setHoveredPage(null)} onFocus={event => previewPage(p.id, event.currentTarget)} onBlur={() => setHoveredPage(null)} aria-label={`${t.page} ${i + 1}`} aria-current={p.id === page.id ? 'page' : undefined}><PageThumbnail scope={scope} page={p} active={p.id === page.id} />{(documentSettings.showPageNumbers || p.bookmarked) && <span>{documentSettings.showPageNumbers ? i + 1 : null}{p.bookmarked && <Bookmark size={12} fill="currentColor" />}</span>}</button>)}</div>
        {notebook.pages.some(p => p.outlineTitle) && <nav className={s.outlineList} aria-label={t.outline}>{notebook.pages.map((p, i) => p.outlineTitle && <button key={p.id} onClick={() => navigate(p.id)}>{p.outlineTitle}<small>{i + 1}</small></button>)}</nav>}
         </> : <>{onOpenStudyCollection && <div className={s.studyFilter}><button type="button" onClick={onOpenStudyCollection}>{language === 'ar' ? 'ملف تحديدات المقرر' : 'Course highlight file'}</button>{studyCollection && <select aria-label={language === 'ar' ? 'مجموعة التحديدات الحالية' : 'Current highlight group'} value={studyCollection.activeGroupId ?? ''} onChange={event => onActivateStudyGroup?.(event.target.value)}><option value="">—</option>{studyCollection.groups.filter(group => !group.deletedAt).map(group => <option key={group.id} value={group.id}>{group.title}</option>)}</select>}</div>}<label className={s.studyFilter}><select aria-label={ht.category} value={highlightFilter} onChange={event => setHighlightFilter(event.target.value)}><option value="">{ht.all}</option>{[...new Set(highlightEntries([notebook], studyCollection ? [studyCollection] : []).map(entry => entry.highlight.category))].map(category => <option key={category}>{category}</option>)}</select></label><HighlightList entries={orderedHighlights(notebook, highlightFilter, studyCollection ? [studyCollection] : [])} scope={scope} language={language} locked={locked} onOpen={entry => openStudyHighlight(entry.page.id, entry.highlight)} onEdit={entry => setHighlightDraft({ pageId: entry.page.id, item: entry.highlight })} onRemove={entry => removeStudyHighlight(entry.page.id, entry.highlight)} onOrder={reorderStudyHighlights} onFolder={onBrowseHighlights} /></>}
         </motion.div></AnimatePresence></div>
      </motion.aside>}</AnimatePresence>
      <div className={`${s.viewport} ${scrollDirection === 'horizontal' ? s.horizontalViewport : ''}`} ref={viewport} data-note-viewport dir="ltr" onPointerDownCapture={releaseSelectionOutside} style={{ touchAction: nativeScrolling ? recenterEnabled && zoom <= 1.001 && scrollDirection === 'vertical' ? 'pan-y' : 'pan-x pan-y' : 'none' }}>
        <div ref={paperStage} data-note-paper-stage className={`${s.paperStage} ${scrollDirection === 'horizontal' ? s.horizontalStage : ''}`} style={{ minWidth: stageWidth }}>
          {notebook.pages.map(p => <div key={p.id} ref={node => { if (node) pageNodes.current.set(p.id, node); else pageNodes.current.delete(p.id); }} onPointerDownCapture={() => { if (currentId.current !== p.id) { currentId.current = p.id; setPageId(p.id); setSelected([]); } }} data-note-page-id={p.id} className={s.pageSlot} style={{ width: p.width * pageScale(p), height: p.height * pageScale(p) }}>
            {mountedPageIds.has(p.id)
              ? <div className={s.paper} style={{ width: p.width * pageScale(p), height: p.height * pageScale(p) }}><PageSurface collaboration={collaboration} inspectAuthors={locked} rulerLanguage={language} onRulerChange={setRulerGuide}  rulerGuide={p.id === pageId && !locked ? rulerGuide : null} textSelection={!!p.background} textReading={tool === 'lasso' && readingText} touchInk={!nativeScrolling} mouseInk={tool === 'text'} emptyTextLabel={t.noEmbeddedText} selectionSettings={selectionSettings} selectionRegion={p.id === pageId ? selectionRegion : null} onSelectionRegion={setSelectionRegion} nativeScroll={nativeScrolling} renderingActive={p.id === pageId || visiblePageIds.current.has(p.id)}    scope={scope} page={p} tool={activeTool} color={color} width={width} pressure={pressure} tuning={inkTuning} highlighterTuning={highlighterTuning} shapeHold={tool === 'pencil' ? { ...currentShapeHold, enabled: false } : currentShapeHold} eraserSettings={eraserSettings} fillColor={fillColor} fillOpacity={fillOpacity} cornerRadius={cornerRadius} allowTouch={allowTouch} palmRejection={palmRejection} scale={pageScale(p)} selectionIds={p.id === pageId ? selected : EMPTY_SELECTION} hiddenElementId={textEdit?.pageId === p.id ? textEdit.id : undefined} aspectLocked={aspectLocked}    onPan={panBy}  registerTouchCancellation={registerTouchCancellation} onError={reportError} loadingLabel={t.loadingPdfPage} {...pageCallbacksFor(p.id)} /></div>
              : <div className={`${s.paper} ${s.paperPlaceholder}`} aria-hidden style={{ width: p.width * pageScale(p), height: p.height * pageScale(p), background: p.paperColor }} />}
             <HighlightLayer page={p} interactive={active && (tool === 'lasso' || locked)} selectedId={highlightDetail?.pageId === p.id ? highlightDetail.item.id : undefined} resizeId={!locked && resizingHighlight && highlightDetail?.pageId === p.id ? highlightDetail.item.id : undefined} onResize={item => { if (!locked) changePageById(p.id, current => saveHighlightGeometry(current, item)); }} language={language} onSelect={item => { setSelected([]); setSelectionRegion(null); setHighlightDetail({ pageId: p.id, item }); }} />
             {textEdit?.pageId === p.id && <div data-note-inline-text className={s.inlineTextEditor} style={{ left: textEdit.x * pageScale(p), top: textEdit.y * pageScale(p), width: Math.max(80, (textEdit.w ?? 260) * pageScale(p)), transform: `rotate(${textEdit.rotation ?? 0}deg) ${textEdit.transform ? `matrix(${textEdit.transform.join(',')},0,0)` : ''}` }}>
               <textarea ref={textInputRef} autoFocus rows={1} dir="auto" aria-label={t.text} placeholder={t.textPlaceholder} value={textEdit.value} onChange={event => setTextEdit(current => current ? { ...current, value: event.target.value } : null)} onPointerDown={event => { if (event.pointerType === 'pen') lastTextPencilDown.current = performance.now(); }} onSelect={event => { const input = event.currentTarget; if (performance.now() - lastTextPencilDown.current < 1200 && input.selectionStart !== input.selectionEnd) input.setSelectionRange(input.selectionEnd, input.selectionEnd); captureTextSelection(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); setTextEdit(null); } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); submitText(); } }} onBlur={event => { const next = event.relatedTarget; if (next instanceof Element && (next.closest('[data-note-text-format]') || next.closest('[role=dialog]')?.querySelector('[data-note-color-picker]'))) return; if (next instanceof Node && event.currentTarget.parentElement?.contains(next)) return; submitText(); }} style={{ fontFamily: textCssFamily(textEdit.fontFamily), fontSize: textEdit.size * pageScale(p), lineHeight: textEdit.lineSpacing, color: textEdit.color, fontWeight: textEdit.bold ? 700 : 400, fontStyle: textEdit.italic ? 'italic' : 'normal', textDecoration: [textEdit.underline && 'underline', textEdit.strikethrough && 'line-through'].filter(Boolean).join(' ') || 'none', textAlign: textEdit.alignment === 'auto' ? 'start' : textEdit.alignment }} />
               <div className={s.inlineTextActions}><button type="button" className={s.inlineTextMove} aria-label={t.moveText} title={t.moveText} onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); textDrag.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: textEdit.x, y: textEdit.y, pageId: p.id }; }} onPointerMove={event => { const drag = textDrag.current; if (!drag || drag.pointerId !== event.pointerId) return; const ratio = pageScale(p); setTextEdit(current => current && current.pageId === drag.pageId ? { ...current, x: Math.max(0, Math.min(p.width - 30, drag.x + (event.clientX - drag.clientX) / ratio)), y: Math.max(0, Math.min(p.height - 20, drag.y + (event.clientY - drag.clientY) / ratio)) } : current); }} onPointerUp={() => { textDrag.current = null; }} onPointerCancel={() => { textDrag.current = null; }}><Move size={15} /></button><button type="button" aria-label={t.save} onPointerDown={event => event.preventDefault()} onClick={submitText}><Check size={14} /></button><button type="button" aria-label={t.cancel} onPointerDown={event => event.preventDefault()} onClick={() => setTextEdit(null)}><X size={14} /></button></div>
             </div>}
          </div>)}
          {documentSettings.pullToAddPage && !locked && <button ref={pullIndicator} type="button" data-note-pull-page className={s.pullPage} onTouchStart={() => { suppressPullClick.current = true; }} onPointerDown={event => { if (event.pointerType !== 'touch') suppressPullClick.current = false; }} onClick={event => { if (event.detail && suppressPullClick.current) { suppressPullClick.current = false; return; } if ((event.nativeEvent as PointerEvent).pointerType !== 'touch') addPageAt('end'); }} style={{ '--pull-progress': '0%' } as React.CSSProperties}>{t.pullToAddPage}</button>}
        </div>
      </div>
      {showZoomWindow && <section className={s.zoomWindow} aria-label={t.zoomWindow}>
        <div className={s.zoomWindowHeader}><strong>{t.zoomWindow}</strong><span>{documentSettings.autoAdvanceZoom !== false ? t.autoAdvanceZoom : ''}</span><IconButton icon={ChevronRight} label={t.advanceZoomWindow} onClick={advanceZoomWindow} /><IconButton icon={X} label={t.closeZoomWindow} onClick={() => setShowZoomWindow(false)} /></div>
        <div ref={zoomWindowViewport} data-note-zoom-viewport className={s.zoomWindowViewport} dir="ltr"><PageSurface collaboration={collaboration} inspectAuthors={locked} selectionSettings={selectionSettings} selectionRegion={selectionRegion} onSelectionRegion={setSelectionRegion} onInkStart={beginInk} onInkEnd={endInk} scope={scope} page={page} tool={activeTool} color={color} width={width} pressure={pressure} tuning={inkTuning} highlighterTuning={highlighterTuning} shapeHold={tool === 'pencil' ? { ...currentShapeHold, enabled: false } : currentShapeHold} eraserSettings={eraserSettings} fillColor={fillColor} fillOpacity={fillOpacity} cornerRadius={cornerRadius} allowTouch={allowTouch} palmRejection={palmRejection} scale={zoomWindowScale} selectionIds={selected} hiddenElementId={textEdit?.pageId === page.id ? textEdit.id : undefined} aspectLocked={aspectLocked} onChange={changeFromZoomWindow} onNativeStroke={pageCallbacksFor(page.id).onNativeStroke} onSelect={ids => setSelected(ids)} onTextRequest={(point, existingId) => requestText(page.id, point, existingId)} onPan={(dx, dy) => { const el = zoomWindowViewport.current; if (el) { el.scrollLeft -= dx; el.scrollTop -= dy; } }} onEraserUsed={() => { if (eraserSettings.autoDeselect) selectTool(lastWritingTool.current, false); }} registerTouchCancellation={registerTouchCancellation} onError={reportError} loadingLabel={t.loadingPdfPage} /></div>
      </section>}
      {stickerNotice && <div className={s.stickerWaiting} role="status"><Loader2 size={15} className={s.spinner} />{t.stickerPreparing}</div>}
      {tool === 'lasso' && readingText && <div className={s.selectionBar} data-note-selection-popover role="toolbar" aria-label={t.selectDocumentText}>
        <button type="button" onPointerDown={event => event.preventDefault()} onClick={() => void copyDocumentText()}><ClipboardCopy size={18} />{t.copyDocumentText}</button>
        <button type="button" onPointerDown={event => event.preventDefault()} onClick={() => addStudyHighlight(true)}><BookmarkPlus size={16} />{ht.add}</button>
        <button type="button" onPointerDown={event => event.preventDefault()} onClick={() => { const target=pageNodes.current.get(pageId)?.querySelector('[data-note-text-layer]');if(target){const range=document.createRange();range.selectNodeContents(target);const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);} }}>{t.selectAll}</button>
        <span role="status">{selectionMessage}</span>
      </div>}
      {active && textSelectionInfo && <SelectionPopover viewport={viewport} pageNode={pageNodes.current.get(textSelectionInfo.pageId)} pageWidth={notebook.pages.find(item => item.id === textSelectionInfo.pageId)?.width ?? page.width} bounds={textSelectionInfo.bounds} label={language === 'ar' ? 'إجراءات النص المحدد' : 'Selected text actions'} moreLabel={t.moreSelection} preferAbove primary={<><button type="button" onPointerDown={event => event.preventDefault()} onClick={() => { void copySelectedText(textSelectionInfo.text); }}><ClipboardCopy size={17} />{language === 'ar' ? 'نسخ' : 'Copy'}</button></>} />}
      {active && !textSelectionInfo && !locked && !pasteAt && formatTarget && (textEdit || selectedFormatText) && <SelectionPopover viewport={viewport} pageNode={pageNodes.current.get(formatPage.id)} pageWidth={formatPage.width} bounds={{ x: formatTarget.x, y: formatTarget.y, w: formatTarget.w ?? 260, h: formatTarget.h ?? formatTarget.fontSize * 1.5 }} label={t.text} moreLabel={t.moreSelection} preferAbove textFormat primary={<><TextFormatBar boundary={viewport} scope={scope} language={language} value={formatTarget} onChange={changeFloatingText} /></>}>{tool === 'lasso' && <button onClick={() => addStudyHighlight()}><BookmarkPlus size={17} />{ht.add}</button>}</SelectionPopover>}
      {active && pasteAt && pasteAt.pageId === pageId && !locked && <SelectionPopover viewport={viewport} pageNode={pageNodes.current.get(pageId)} pageWidth={page.width} bounds={{ x: pasteAt.point.x, y: pasteAt.point.y, w: 0, h: 0 }} label={t.pasteSelection} moreLabel={t.moreSelection} primary={<><button type="button" onClick={() => { void pasteObjects(pasteAt.point); }}><ClipboardPaste size={17} />{t.pasteSelection}</button><button type="button" aria-label={t.cancel} onClick={() => setPasteAt(null)}><X size={17} /></button></>} />}
      {active && !pasteAt && !capture && !captureBusy && !dialog && !locked && (tool === 'lasso' && !readingText || selected.length > 0) && !selectedFormatText && <SelectionPopover viewport={viewport} pageNode={pageNodes.current.get(page.id)} pageWidth={page.width} bounds={captureBounds} label={t.selection} moreLabel={t.moreSelection} primary={<>
        {selected.length ? <>
          <IconButton icon={ClipboardCopy} label={t.copyObjects} onClick={() => copyObjects()} />
          <IconButton icon={Scissors} label={t.cutSelection} onClick={() => copyObjects(true)} />
          <IconButton icon={Copy} label={t.copySelection} onClick={duplicateObjects} />
          <IconButton icon={Trash2} label={t.deleteSelection} onClick={() => { changePage(current => ({...current,elements:current.elements.filter(element=>!expandedSelected.includes(element.id))}));setSelected([]);setSelectionRegion(null); }} />
        </> : !captureBounds && <><IconButton icon={ClipboardPaste} label={t.pasteSelection} disabled={!canPaste} onClick={() => { void pasteObjects(); }}/><IconButton icon={Lasso} label={t.selectAll} onClick={selectAllObjects}/></>}
        {(selected.length > 0 || captureBounds) && <><IconButton icon={BookmarkPlus} label={ht.add} onClick={() => addStudyHighlight()} /><IconButton icon={Camera} label={selected.length ? t.selectionPng : t.captureRegion} disabled={captureBusy} onClick={() => void previewCapture(selected.length ? 'objects' : 'region')}/><IconButton icon={X} label={t.clearSelection} onClick={()=>{setSelected([]);setSelectionRegion(null);captureRequest.current++;setCaptureBusy(false)}}/></>}
      </>}>
        {(selected.length > 0 || captureBounds) && <>
          {selected.length > 0 && <button type="button" onClick={()=>void previewCapture('region')} disabled={captureBusy}><Camera size={18}/>{t.captureRegion}</button>}
          <IconButton icon={ClipboardPaste} label={t.pasteSelection} disabled={!canPaste} onClick={() => { void pasteObjects(); }}/>
          <IconButton icon={Lasso} label={t.selectAll} onClick={selectAllObjects}/>
        <label className={s.selectionResolution}><span>{t.selectionResolution}</span><select value={selectionResolution} onChange={event => { const selectionResolution = Number(event.target.value); setSelectionResolution(selectionResolution); saveNotesPreferences(scope, { selectionResolution }); }}>{[1,2,4].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
          {!!selected.length && <>
        <div className={s.selectionColor}><span>{t.selectionColor}</span><ColorPresets scope={scope} tool={presetTool ?? 'pen'} disabled={!selected.length} value={color} label={t.selectionColor} language={language} onChange={next => { changeColor(next); changePage(current => ({...current,elements:current.elements.map(element => expandedSelected.includes(element.id) && element.kind!=='image' ? {...element,color:next} : element)})); }} /></div>
        {page.elements.some(element => expandedSelected.includes(element.id) && isWritingInk(element)) && <IconButton icon={Type} label={t.convertWriting} disabled={handwriting.status === 'loading' || handwriting.status === 'recognizing'} onClick={() => void handwriting.convert(page.id, page.elements.filter((element): element is InkStroke => expandedSelected.includes(element.id) && isWritingInk(element)))} />}
        {selectedText?.sourceInk && <IconButton icon={Undo2} label={t.restoreWriting} onClick={() => { handwriting.cancel(); changePage(current => ({ ...current, elements: current.elements.flatMap<NoteElement>(element => element.id === selectedText.id ? restoredInk(selectedText) : [element]) })); setSelected([]); }} />}
        <IconButton icon={aspectLocked ? LockKeyhole : UnlockKeyhole} label={aspectLocked ? t.keepAspect : t.freeResize} active={aspectLocked} onClick={() => { setAspectLocked(!aspectLocked); saveNotesPreferences(scope, { aspectLocked: !aspectLocked }); }} />
        <IconButton icon={RotateCcw} label={t.rotateLeft} onClick={() => changePage(p => ({ ...p, elements: rotateElements(p.elements, selected, -15) }))} />
        <IconButton icon={RotateCw} label={t.rotateRight} onClick={() => changePage(p => ({ ...p, elements: rotateElements(p.elements, selected, 15) }))} />
        <IconButton icon={ZoomOut} label={t.smaller} onClick={() => changePage(p => ({ ...p, elements: resizeElements(p.elements, selected, .9) }))} />
        <IconButton icon={ZoomIn} label={t.larger} onClick={() => changePage(p => ({ ...p, elements: resizeElements(p.elements, selected, 1.1) }))} />
        <IconButton icon={ArrowUp} label={t.bringForward} onClick={() => changePage(p => ({ ...p, elements: reorderElements(p.elements, selected, 'forward') }))} />
        <IconButton icon={ArrowDown} label={t.sendBackward} onClick={() => changePage(p => ({ ...p, elements: reorderElements(p.elements, selected, 'backward') }))} />
        {selected.length === 1 && page.elements.some(item => item.id === selected[0] && item.kind === 'image') && <IconButton icon={Group} label={language === 'ar' ? 'إرفاق الكتابة بالورقة' : 'Attach writing to paper'} onClick={() => changePage(p => ({ ...p, elements: attachExistingStickyWriting(p.elements, selected[0]) }))} />}
         {selected.length > 1 && <IconButton icon={Group} label={t.group} onClick={() => changePage(p => ({ ...p, elements: groupElements(p.elements, selected, newId()) }))} />}
        {selectedHasGroup && <IconButton icon={Ungroup} label={t.ungroup} onClick={() => changePage(p => ({ ...p, elements: ungroupElements(p.elements, selected) }))} />}
        {selectedShape && <IconButton icon={Settings2} label={t.shapeStyle} onClick={() => setDialog('shapeStyle')} />}
        {selectedText && <>
          <IconButton icon={Type} label={t.editText} onClick={() => requestText(page.id, { x: 0, y: 0 }, selectedText.id)} />
          <label className={s.contextTextField}><span>{t.textSize}</span><input type="number" min="6" max="144" value={selectedText.fontSize} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= 6 && value <= 144) updateSelectedText({ fontSize: value }); }} /></label>
          {active && <WritingFontPicker scope={scope} language={language} value={selectedText.fontFamily ?? 'sans'} onChange={fontFamily => updateSelectedText({ fontFamily })} />}
          {(['bold', 'italic', 'underline', 'strikethrough'] as const).map((property, i) => <button key={property} type="button" className={`${s.textFormatButton} ${selectedText[property] ? s.activeTool : ''}`} aria-label={t[property]} title={t[property]} aria-pressed={!!selectedText[property]} onClick={() => updateSelectedText({ [property]: !selectedText[property] })}>{['B', 'I', 'U', 'S'][i]}</button>)}
          <SettingChoices label={t.textAlignment} kind="alignment" value={selectedText.alignment ?? 'auto'} options={[{ value: 'auto', label: t.alignAuto }, { value: 'left', label: t.alignLeft }, { value: 'center', label: t.alignCenter }, { value: 'right', label: t.alignRight }]} onChange={alignment => updateSelectedText({ alignment })} />
          <label className={s.contextTextField}><span>{t.lineSpacing}</span><input type="number" min="1" max="3" step="0.05" value={selectedText.lineSpacing ?? 1.35} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= 1 && value <= 3) updateSelectedText({ lineSpacing: value }); }} /></label>
        </>}
          </>}
          <span role="status">{captureBusy ? t.preparingCapture : selectionMessage}</span>
        </>}
      </SelectionPopover>}
    </div>
    {editorFooter}
    <input ref={imageInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void doImport(e.target.files?.[0], true)} />
    <input ref={imagePageInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void addImagePage(e.target.files?.[0])} />
    <input ref={cameraInput} hidden type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e => void addImagePage(e.target.files?.[0])} />
    <input ref={scanInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { setScanFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
    <input ref={pdfInput} hidden type="file" accept="application/pdf,.pdf" onChange={e => void doImport(e.target.files?.[0], false)} />
    <Modal tone={modalTone} open={!!capture} onClose={()=>setCapture(null)} title={t.capturePreview}>{() => <>
      {capture && <div className={s.capturePreview}>
        <p>{capture.kind==='objects'?t.captureObjects:t.captureRegion}</p>
        <div className={s.captureImage}><img src={capture.url} alt={t.capturePreview} style={{WebkitTouchCallout:'default',userSelect:'auto'}}/></div>
        <div className={s.captureActions}>
          <button type="button" onClick={()=>void saveCapture()}><Download size={18}/>{t.saveImage}</button>
          <button type="button" onClick={()=>void copyCapture()}><ClipboardCopy size={18}/>{t.copyImage}</button>
          {typeof navigator!=='undefined' && navigator.canShare?.({files:[new File([capture.blob],'selection.png',{type:'image/png'})]}) && <button type="button" onClick={()=>{void navigator.share({files:[new File([capture.blob],`${safeFilename(notebook.title)}.png`,{type:'image/png'})]}).catch(()=>{})}}><ImageIcon size={18}/>{t.shareImage}</button>}
        </div><p className={s.formHint}>{t.captureSaveHint}</p><p role="status">{selectionMessage}</p>
      </div>}
    </>}</Modal>
    <Modal tone={modalTone} open={dialog === 'export'} onClose={() => setDialog(null)} title={t.export}>{() => <><div className={s.form}><button className={s.optionButton} onClick={() => void doExport(true)}><FileText size={22} />{t.pdf}</button><button className={s.optionButton} onClick={() => void doExport(false)}><ImageIcon size={22} />{t.png}</button><p className={s.formHint}>{t.exportHint}</p></div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'shapeStyle'} onClose={() => setDialog(null)} title={t.shapeStyle}>{() => <><div className={s.form}>
      <div className={s.inspectorField}><span>{t.strokeColor}</span><ColorPresets scope={scope} tool="shape" value={selectedShape?.color ?? color} label={t.strokeColor} language={language} onChange={next => updateSelectedShapes({ color: next })} /></div>
      <label>{t.width}<input type="range" min="0.1" max="24" step=".1" value={selectedShape?.width ?? width} onChange={event => updateSelectedShapes({ width: Number(event.target.value) })} /></label>
      <div className={s.inspectorField}><span>{t.fillColor}</span><ColorPresets scope={scope} tool="fill" value={selectedShape?.fillColor ?? fillColor} label={t.fillColor} language={language} onChange={next => updateSelectedShapes({ fillColor: next })} /></div>
      <label>{t.fillOpacity}<input type="range" min="0" max="100" value={Math.round((selectedShape?.fillOpacity ?? 0) * 100)} onChange={event => updateSelectedShapes({ fillOpacity: Number(event.target.value) / 100 })} /></label>
      {selectedShape && (selectedShape.tool === 'rectangle' || selectedShape.tool === 'square') && <label>{t.corners}<input type="range" min="0" max="60" value={selectedShape.cornerRadius ?? 0} onChange={event => updateSelectedShapes({ cornerRadius: Number(event.target.value) })} /></label>}
    </div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'inkSettings'} onClose={() => setDialog(null)} title={t.inkSettings}>{() => <><div className={s.form}>
      <InkPreview conversion={{ scope, fontFamily: handwriting.settings.fontFamily, label: t.testFontConversion, busyLabel: t.recognizingInk, errorLabel: t.recognitionFailed }} tool={tool === 'pencil' ? 'pencil' : 'pen'} color={color} width={width} tuning={inkTuning} pressure={pressure} label={t.tryInk} clearLabel={t.clearInkPreview} hint={t.inkPreviewHint} nativeHint={t.nativeFountainHint} onFountainError={reportFountainError} />
      {tool === 'pen' && <SettingChoices label={t.penStyle} kind="pen" value={penStyle} options={[{ value: 'fountain', label: t.fountainPen }, { value: 'ball', label: t.ballPen }, { value: 'brush', label: t.brushPen }]} onChange={choosePenStyle} />}
      {tool === 'pencil' ? pencilTextureControl : <>
      <ResponseSlider language={language} value={inkTuning.response} onChange={response => updateInkTuning({ response })} />
      {visibleInkSliders.map(key => <label key={key}>{t[key]}<input type="range" min="0" max="100" value={Math.round(inkTuning[key] * 100)} onChange={event => updateInkTuning({ [key]: Number(event.target.value) / 100 })} /><output>{Math.round(inkTuning[key] * 100)}%</output></label>)}
      <label className={s.toggle}><span>{t.pressure}</span><input type="checkbox" checked={pressure} onChange={event => setDocumentSetting('stylusPressure', event.target.checked)} /></label>
      <p className={s.formHint}>{t.stylusRotationHint}</p>
      </>}
      <ScratchOptions language={language} settings={eraserSettings} onChange={updateEraserSettings} />
    </div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'highlighterSettings'} onClose={() => setDialog(null)} title={t.highlighterSettings}>{() => <><div className={s.form}>
      <InkPreview conversion={{ scope, fontFamily: handwriting.settings.fontFamily, label: t.testFontConversion, busyLabel: t.recognizingInk, errorLabel: t.recognitionFailed }} tool="highlighter" color={color} width={Math.max(12, width)} tuning={inkTuning} highlight={highlighterTuning} pressure={false} label={t.tryInk} clearLabel={t.clearInkPreview} hint={t.inkPreviewHint} nativeHint={t.nativeFountainHint} onFountainError={reportFountainError} />
      <label>{t.highlighterColors}</label><div className={s.colorChoices}>{['#f2ce4f', '#73cdb7', '#89b8f0', '#ef9ab0'].map(value => <button key={value} type="button" className={`${s.swatch} ${color === value ? s.selectedSwatch : ''}`} style={{ '--swatch': value } as React.CSSProperties} aria-label={`${t.highlighterColors} ${value}`} onClick={() => setColor(value)} />)}<NoteColorButton label={t.color} value={color} language={language} onChange={changeColor} /></div>
      <SettingChoices label={t.highlighterSizes} kind="width" value={width} options={[12, 20, 30, 40].map(value => ({ value, label: String(value) }))} onChange={setWidth} />
      <ResponseSlider language={language} value={highlighterTuning.response} onChange={response => updateHighlighterTuning({ response })} />
      <label>{t.stabilization}<input type="range" min="0" max="100" value={Math.round(highlighterTuning.stabilization * 100)} onChange={event => updateHighlighterTuning({ stabilization: Number(event.target.value) / 100 })} /></label>
      <label>{t.opacity}<input type="range" min="0" max="100" value={Math.round(highlighterTuning.opacity * 100)} onChange={event => updateHighlighterTuning({ opacity: Number(event.target.value) / 100 })} /></label>
      <label className={s.toggle}><span>{t.straightHighlighter}</span><input type="checkbox" checked={highlighterTuning.straight} onChange={event => updateHighlighterTuning({ straight: event.target.checked })} /></label>
    </div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'eraserSettings'} onClose={() => setDialog(null)} title={t.eraserSettings}>{() => <><div className={s.form}>
      <ScratchOptions language={language} settings={eraserSettings} onChange={updateEraserSettings} />
      <SettingChoices label={t.eraserMode} kind="eraser" value={eraserSettings.mode} options={[{ value: 'precision', label: t.precisionEraser }, { value: 'standard', label: t.standardEraser }, { value: 'stroke', label: t.strokeEraser }]} onChange={mode => updateEraserSettings({ mode })} /><SettingChoices label={t.convertedTextErase} kind="eraseText" value={eraserSettings.convertedText ?? 'word'} options={[{ value: 'word', label: t.eraseWord }, { value: 'line', label: t.eraseLine }]} onChange={convertedText => updateEraserSettings({ convertedText })} />
      <label>{t.eraserSize}<input type="range" min="4" max="80" value={eraserSettings.size} onChange={event => updateEraserSettings({ size: Number(event.target.value) })} /><output>{eraserSettings.size}</output></label>
      <label>{t.eraserTargets}</label>
      {(['pen', 'pencil', 'highlighter', 'shapes'] as const).map(target => <label key={target} className={s.toggle}><span>{t[target]}</span><input type="checkbox" checked={eraserSettings.targets[target]} onChange={event => updateEraserSettings({ targets: { ...eraserSettings.targets, [target]: event.target.checked } })} /></label>)}
      <label className={s.toggle}><span>{t.autoDeselectEraser}</span><input type="checkbox" checked={eraserSettings.autoDeselect} onChange={event => updateEraserSettings({ autoDeselect: event.target.checked })} /></label>
      <label className={s.toggle}><span>{t.ignoreStylusEraser}</span><input type="checkbox" checked={eraserSettings.ignoreStylus} onChange={event => updateEraserSettings({ ignoreStylus: event.target.checked })} /></label>
    </div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'paper'} onClose={() => setDialog(null)} title={t.pageSettings}>{() => <><div className={s.form}>
      <div className={s.pageSettingsHead}><span className={s.pageSettingsThumb}><span style={{ width: `${Math.round(100 * Math.min(1, page.width / page.height))}%` }}><PageThumbnail scope={scope} page={page} active previewWidth={96} /></span></span>
        <span className={s.pageSettingsText}><strong>{t.pageOfTotal.replace('{n}', String(index + 1)).replace('{total}', String(notebook.pages.length))}</strong><small>{currentExpansion.left || currentExpansion.right ? t.expandedSides.replace('{left}', String(Math.round(currentExpansion.left))).replace('{right}', String(Math.round(currentExpansion.right))) : t.notExpanded}</small></span></div>
      <button className={s.optionButton} onClick={() => { setGoToNumber(index + 1); setDialog('goToPage'); }}><FileText size={19} />{t.goToPage}</button>
      <button className={s.optionButton} disabled={locked} onClick={() => { setExpansion(currentExpansion); setExpandScope('page'); setDialog('expandPage'); }}><Maximize size={19} />{t.expandPage}</button>
      <div className={s.paperChoices}><button onClick={() => { changePage(p => rotateNotePage(p, 'counterclockwise')); setDialog(null); }}><RotateCcw size={16} />{t.rotatePageLeft}</button><button onClick={() => { changePage(p => rotateNotePage(p, 'clockwise')); setDialog(null); }}><RotateCw size={16} />{t.rotatePageRight}</button></div>
      <label>{t.outlineTitle}<input maxLength={100} value={outlineDraft} onChange={event => setOutlineDraft(event.target.value)} placeholder={t.outlineTitle} /></label><button className={s.optionButton} onClick={() => { changePage(p => ({ ...p, outlineTitle: outlineDraft.trim() || undefined })); setDialog(null); }}><Bookmark size={19} />{outlineDraft.trim() ? t.addToOutline : t.removeFromOutline}</button>
      <button className={s.optionButton} disabled={!page.elements.length} onClick={() => setDialog('clearPage')}><Eraser size={19} />{t.clearPage}</button>
      {!page.background && <><SettingChoices label={t.paper} kind="paper" value={page.paper} options={PAPER_STYLES.map(value => ({ value, label: t[value] }))} onChange={value => { changePage(old => ({ ...old, paper: value })); rememberTemplate(value); }} /><label>{t.pageColor}</label><div className={s.colorChoices}>{['#fffef9', '#ffffff', '#f8f1dc', '#edf4ef', '#eef3f9'].map(c => <button key={c} className={`${s.swatch} ${page.paperColor === c ? s.selectedSwatch : ''}`} style={{ '--swatch': c } as React.CSSProperties} aria-label={`${t.pageColor} ${c}`} onClick={() => changePage(p => ({ ...p, paperColor: c }))} />)}<NoteColorButton label={t.pageColor} value={page.paperColor} language={language} onChange={paperColor => changePage(p => ({ ...p, paperColor }))} /></div></>}
      <button className={s.optionButton} onClick={() => changePage(p => ({ ...p, bookmarked: !p.bookmarked }))}><Bookmark size={19} fill={page.bookmarked ? 'currentColor' : 'none'} />{t.bookmark}</button>
      <button className={s.optionButton} onClick={() => { const next = { ...page, id: newId(), elements: page.elements.map(e => ({ ...e, id: newId() })), highlights: copyHighlights(page.highlights) }; const pages = [...notebook.pages]; pages.splice(index + 1, 0, next); commit(pages); navigate(next.id); setDialog(null); }}><Copy size={19} />{t.duplicatePage}</button>
      <div className={s.inlineActions}><button disabled={index === 0} onClick={() => { const pages = [...notebook.pages]; [pages[index - 1], pages[index]] = [pages[index], pages[index - 1]]; commit(pages); }}><ArrowUp size={16} />{t.earlier}</button><button disabled={index === notebook.pages.length - 1} onClick={() => { const pages = [...notebook.pages]; [pages[index + 1], pages[index]] = [pages[index], pages[index + 1]]; commit(pages); }}><ArrowDown size={16} />{t.later}</button></div>
      <button className={s.optionButton} onClick={() => setDialog('pageTrash')}><Trash2 size={19} />{t.pageTrash}{notebook.pageTrash?.some(entry => entry.purgedAt === undefined) ? ` (${notebook.pageTrash.filter(entry => entry.purgedAt === undefined).length})` : ''}</button>
      <button className={`${s.optionButton} ${s.danger}`} disabled={notebook.pages.length === 1} onClick={() => setDialog('deletePage')}><Trash2 size={19} />{t.deletePage}</button>
    </div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'expandPage'} onClose={() => setDialog(null)} title={t.expandPage}>{() => <><div className={s.form}>
      <p className={s.formHint}>{t.expandPageHint}</p>
      <div className={s.expansionPreview} dir="ltr"><PageThumbnail scope={scope} page={setNotePageExpansion(page, expansion.left, expansion.right, 0)} active previewWidth={280} />
        {(['left', 'right'] as const).map(side => <button type="button" key={side} className={s.expansionHandle} data-side={side} aria-label={side === 'left' ? t.expandLeft : t.expandRight}
          onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); expansionDrag.current = { side, x: event.clientX, value: expansion[side], scale: event.currentTarget.parentElement!.clientWidth / (contentWidth + expansion.left + expansion.right) }; }}
          onPointerMove={event => { const drag = expansionDrag.current; if (!drag || drag.side !== side || !event.currentTarget.hasPointerCapture(event.pointerId)) return; const value = Math.max(0, Math.round(drag.value + (event.clientX - drag.x) * (side === 'left' ? -1 : 1) / drag.scale)); setExpansion(current => ({ ...current, [side]: value })); }}
          onPointerUp={() => { expansionDrag.current = null; }} onPointerCancel={() => { expansionDrag.current = null; }}><GripVertical size={18} /></button>)}
      </div>
      {(['left', 'right'] as const).map(side => <label key={side}>{side === 'left' ? t.expandLeft : t.expandRight}<input type="number" min="0" step="1" value={expansion[side]} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) setExpansion(current => ({ ...current, [side]: Math.max(0, value) })); }} /></label>)}
      {notebook.pages.length > 1 && <SettingChoices label={t.expandScope} kind="expandScope" value={expandScope} options={[{ value: 'page', label: t.expandThisPage }, { value: 'all', label: t.expandAllPages }]} onChange={setExpandScope} />}
      {expandScope === 'all' && notebook.pages.length > 1 && <p className={s.formHint}>{t.expandAllHint}</p>}
      <div className={s.expansionActions}>
        <button type="button" className={s.secondaryButton} disabled={locked || !(expandScope === 'all' && notebook.pages.length > 1 ? notebook.pages.some(item => { const e = notePageExpansion(item); return e.left || e.right; }) : currentExpansion.left || currentExpansion.right)} onClick={() => applyExpansion(0, 0)}>{t.removeExpansion}</button>
        <button type="button" className={s.primaryButton} disabled={locked || (!(expandScope === 'all' && notebook.pages.length > 1) && expansion.left === currentExpansion.left && expansion.right === currentExpansion.right)} onClick={() => applyExpansion(expansion.left, expansion.right)}>{t.applyExpansion}</button>
      </div>
    </div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'goToPage'} onClose={() => setDialog(null)} title={t.goToPage}>{() => <><form className={s.form} onSubmit={event => { event.preventDefault(); const target = notebook.pages[Math.min(notebook.pages.length, Math.max(1, goToNumber)) - 1]; if (target) { navigate(target.id); setDialog(null); } }}><label>{t.pageNumber}<input type="number" min="1" max={notebook.pages.length} value={goToNumber} onChange={event => setGoToNumber(Number(event.target.value))} /></label><button type="submit" className={s.primaryButton}>{t.goToPage}</button></form></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'havi'} onClose={() => setDialog(null)} title="Havi">{() => <><HaviNotesPanel scope={scope} language={language} /></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'clearPage'} onClose={() => setDialog(null)} title={t.clearPage}>{() => <><p>{t.clearPageHint}</p><div className={s.dialogActions}><button onClick={() => setDialog(null)}>{t.cancel}</button><button className={s.dangerButton} onClick={() => { changePage(p => ({ ...p, elements: [] })); setSelected([]); setDialog(null); }}>{t.clearPage}</button></div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'pageTrash'} onClose={() => setDialog(null)} title={t.pageTrash}>{() => <><div className={s.form}>{notebook.pageTrash?.some(entry => entry.purgedAt === undefined) ? notebook.pageTrash.filter(entry => entry.purgedAt === undefined).map(entry => <button key={entry.page.id} className={s.optionButton} onClick={() => { const pages = [...live.current.pages]; pages.splice(Math.min(entry.index, pages.length), 0, entry.page); commit(pages, live.current.pageTrash?.filter(item => item.page.id !== entry.page.id)); navigate(entry.page.id); setDialog(null); }}>{t.restorePage} · {entry.page.outlineTitle || `${t.page} ${entry.index + 1}`}</button>) : <p>{t.emptyPageTrash}</p>}</div></>}</Modal>
    <Modal tone={modalTone} open={dialog === 'deletePage'} onClose={() => setDialog(null)} title={t.deletePage}>{() => <><p>{t.deletePageHint}</p><div className={s.dialogActions}><button onClick={() => setDialog(null)}>{t.cancel}</button><button className={s.dangerButton} onClick={() => { const remaining = notebook.pages.filter(p => p.id !== page.id); const next = remaining[Math.min(index, remaining.length - 1)]; commit(remaining, [...(notebook.pageTrash ?? []), { page, index, deletedAt: Date.now() }]); navigate(next.id); setDialog(null); }}>{t.delete}</button></div></>}</Modal>
    <HighlightForm adding={highlightDraft?.isNew === true} item={highlightDraft ? allHighlights.find(entry => entry.page.id === highlightDraft.pageId && entry.highlight.id === highlightDraft.item.id)?.highlight ?? highlightDraft.item : null} categories={highlightCategories} language={language} darkMode={appearance === 'black' ? 'black' : darkMode} onClose={() => setHighlightDraft(null)} onSave={saveStudyHighlight} />
    {highlightDetail && !highlightDraft && notebook.pages.some(p => p.id === highlightDetail.pageId && p.highlights?.some(h => h.id === highlightDetail.item.id && !h.deletedAt)) && <SelectionPopover viewport={viewport} pageNode={pageNodes.current.get(highlightDetail.pageId)} pageWidth={notebook.pages.find(p => p.id === highlightDetail.pageId)!.width} bounds={highlightBounds(highlightDetail.item.points)} label={ht.highlights} moreLabel={ht.edit} primary={<><HighlightDetails item={allHighlights.find(entry => entry.page.id === highlightDetail.pageId && entry.highlight.id === highlightDetail.item.id)?.highlight ?? highlightDetail.item} language={language} locked={locked} resizing={resizingHighlight} onResize={() => { setTool('lasso'); setResizingHighlight(value => !value); }} onFolder={() => { onBrowseHighlights?.(highlightDetail.item.category, studyCollection?.items?.find(link => !link.deletedAt && link.pageId === highlightDetail.pageId && link.highlightId === highlightDetail.item.id)?.groupId); setHighlightDetail(null); }} onEdit={() => { setHighlightDraft(highlightDetail); setHighlightDetail(null); }} onRemove={() => removeStudyHighlight(highlightDetail.pageId, highlightDetail.item)} /><IconButton icon={X} label={ht.close} onClick={() => setHighlightDetail(null)} /></>} />}
    {hoveredPage && showPages && documentSettings.hoverPreview !== false && typeof document !== 'undefined' && createPortal(<div className={s.hoverPreview} role="tooltip" style={{ left: hoveredPage.left, top: hoveredPage.top }}><PageThumbnail scope={scope} page={notebook.pages.find(item => item.id === hoveredPage.id) ?? page} active previewWidth={280} /><span>{t.page} {notebook.pages.findIndex(item => item.id === hoveredPage.id) + 1}</span></div>, document.body)}
    <HaviNotesCompanion key={`${scope}:${notebook.id}`} scope={scope} language={language} editor={editorRef} viewport={viewport} paused={!active || !!activePanel || !!dialog || !!dragPosition} />
    <input ref={stickerInput} type="file" accept={IMAGE_TYPES.join(',')} hidden onChange={event => { const file = event.target.files?.[0]; if (file) void insertSticker(file); }} />
    <Modal tone={modalTone} open={dialog === 'stickers'} onClose={() => setDialog(null)} title={language === 'ar' ? 'الملصقات' : 'Stickers'}>{() => <><StickerPicker items={stickers} scope={scope} language={language} disabled={locked || !!busy} onUpload={() => stickerInput.current?.click()} onInsert={entry => { void insertSticker(entry); }} onChange={onStickersChange} /></>}</Modal>
    {active && scanFile && <DocumentScanner file={scanFile} language={language} onClose={() => setScanFile(null)} onSave={saveScan} />}
  </div>;
  return fullScreen && typeof document !== 'undefined'
    ? createPortal(<div className={`${s.workspace} ${s.fullscreenHost}`} data-note-fullscreen-host data-notes-theme={darkMode ? 'dark' : 'light'} data-notes-appearance={appearance} data-haven-theme={havenTheme} data-glass={appearance === 'auto' && ['aurora', 'coral', 'ambassador'].includes(havenTheme)} dir={language === 'ar' ? 'rtl' : 'ltr'}>{editor}</div>, document.body)
    : editor;
}
