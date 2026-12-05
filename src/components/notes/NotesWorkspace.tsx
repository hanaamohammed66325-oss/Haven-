'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bookmark, ArrowLeft, BookOpen, Folder, Plus, Search, Star, Clock3, Bell, BellOff, Trash2, MoreHorizontal, Upload, ChevronRight, X, HardDrive, LayoutGrid, FileText, RefreshCw, Settings2, Download, Loader2, PanelLeftClose, GraduationCap, StickyNote } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ImagePlus, ImageUp } from 'lucide-react';
import { NotesPaneModal as Modal, WorkspaceSplitButton } from '@/components/workspace/StudyWorkspace';
import { useStore } from '@/store';
import type { ThemeId } from '@/types';
import { plural } from '@/lib/format';
import { notesLibraryTooLarge, notesTrashSchedule } from '@/lib/notes/cloudSync';
import { useNotesLibrary } from '@/lib/notes/useNotesLibrary';
import { notesForSemester } from '@/lib/notes/filterSemester';
import { notesCopy } from '@/lib/notes/copy';
import { DEFAULT_NOTE_DOCUMENT_SETTINGS, newId, newNotebook, newPage } from '@/lib/notes/types';
import { withCloudPreview } from '@/lib/notes/mergeCloudLibraries';
import type { Notebook, NoteFolder, FolderAppointment, PaperStyle, NoteDocumentSettings, NoteScrollDirection } from '@/lib/notes/types';
import { localDataWriteAllowed } from '@/lib/accountReset';
import { notebookSection, indexNotesLibrary, moveLibraryItem, moveLibraryItems, canMoveLibraryItem, copyNotebook, duplicateLibraryItems, libraryExportEntries, libraryExportFolders, savedLibraryItems, removeLibraryFolder, restoreNotebooks, TRASH_DAYS, trashLibraryItems, type LibraryItemRef, type LibraryDestination } from '@/lib/notes/libraryActions';
import { readNotesPreferences, saveNotesPreferences, type NotesAppearance } from '@/lib/notes/notesPreferences';
import { COVER_COLORS, PAPER_STYLES, importPdf, importImage, exportNotebooksZip, exportPdf } from '@/lib/notes/media';
import { HighlightList } from './StudyHighlights';
import { CourseHighlights } from './CourseHighlights';
import organisationStyles from './studyOrganisation.module.css';
import { StudyCoverage } from './StudyCoverage';
import { activateHighlightGroup, linkReviewHighlight, courseCollection, notebookCourseId, mergeTimestamped } from '@/lib/notes/studyOrganisation';
import { NoteColorButton } from './NoteColorPicker';
import { highlightEntries, highlightCopy, reorderHighlightEntries } from '@/lib/notes/highlights';
import { NotebookEditor, IconButton } from './NotebookEditor';
import { SettingChoices, SettingDiagram } from './SettingChoices';
import { CourseTimeCarousel } from './CourseTimeCarousel';
import { toISODate } from '@/lib/dates';
import { FolderAppointmentSettings } from './FolderAppointmentSettings';
import { PageThumbnail } from './PageSurface';
import { renderCoverImage } from '@/lib/notes/coverImage';
import { sharedCoverImage } from '@/lib/notes/sharedApi';
import { saveAsset } from '@/lib/notes/storage';
import { CoverPhoto } from './CoverPhoto';
import { HistoricalNotes } from './HistoricalNotes';
import { HaviNotesPanel } from './HaviNotesPanel';
import { FrameMeter } from './FrameMeter';
import { NotesCloudHistory } from './NotesCloudHistory';
import { useLibraryDrag } from './useLibraryDrag';
import { Check, CheckSquare, Copy, FolderOpen, GripVertical, Move, Users } from 'lucide-react';
import s from './notes.module.css';
import { SharedLibrary, SharedPresence, ShareDialog } from './SharedNotebooks';
import { useSharedNotebooks } from '@/lib/notes/useSharedNotebooks';
import { rebaseHistory } from '@/lib/notes/sharedOps';
import { sharedCopy } from '@/lib/notes/sharedCopy';
import { purgedNotebook } from '@/lib/notes/types';

type View = 'all' | 'recent' | 'favorites' | 'trash' | 'folder';
type Dialog = { type: 'note' | 'folder' | 'divider' | 'editDivider' | 'removeDivider' | 'info' | 'removeFolder' | 'newTab' | 'add' | 'bulkDelete' | 'settings' | 'sharedSettings'; id?: string } | null;
type DividerId = 'courses' | 'personal' | string;

export function NotesWorkspace({ preview = false }: { preview?: boolean }) {
  const { language, accountId, hydrated, historicalSemesterId, historicalReadOnly } = useStore();
  const t = notesCopy(language);
  if (!preview && (!hydrated || !accountId)) return <div className={s.loading}>{t.loading}</div>;
  const scope = preview ? 'notes-preview-v1' : `account:${accountId}`;
  if (!preview && historicalReadOnly) return <HistoricalNotes key={`${accountId}:${historicalSemesterId}`} scope={scope} />;
  return <Workspace key={preview ? 'preview' : `${accountId}:${historicalSemesterId ?? 'current'}`} scope={scope} preview={preview} />;
}

function Workspace({ scope, preview }: { scope: string; preview: boolean }) {
  const { language, courses, theme, historicalSemesterId, historicalReadOnly, profileName, holidayDays, holidayCalendarReady } = useStore();
  const t = notesCopy(language);
  const { library: durableLibrary, cloudPreview, update, status, retry, cloudStatus, cloudError, restoreCloud } = useNotesLibrary(scope);
  // Shared notebooks have their own store and sync (useSharedNotebooks); they open in the same editor.
  const shared = useSharedNotebooks(scope, preview);
  const sharedRef = useRef(shared); sharedRef.current = shared;
  const st = sharedCopy(language);
  const [shareId, setShareId] = useState<string | null>(null);
  const [sharedFolderId, setSharedFolderId] = useState<string | null>(null);
  const [sharedSaving, setSharedSaving] = useState(false);
  const [sharedActionError, setSharedActionError] = useState(false);
  const sharedDraft = useRef<Notebook | null>(null);
  const sharedDraftId = useRef(newId());
  const sharedFolder = shared.list.find(item => item.id === sharedFolderId && item.kind === 'folder');
  const mayAddShared = !sharedFolder || sharedFolder.role !== 'viewer';
  // Directory metadata can be browsed immediately. Existing local documents
  // retain their editable snapshots; incoming-only files stay read-only until
  // their complete asset set and library are durably committed together.
  const fullLibrary = useMemo(() => withCloudPreview(durableLibrary, cloudPreview), [durableLibrary, cloudPreview]);
  const courseIds = useMemo(() => new Set(courses.map(course => course.id)), [courses]);
  const library = useMemo(() => historicalSemesterId && fullLibrary
    ? notesForSemester(fullLibrary, courseIds) : fullLibrary, [historicalSemesterId, fullLibrary, courseIds]);
  const reducedMotion = useReducedMotion();
  const [collectionCourseId, setCollectionCourseId] = useState<string | null>(null);
  const [requestedHighlightGroup, setRequestedHighlightGroup] = useState<string | undefined>();
  const openCourseHighlights = (courseId: string | null, groupId?: string) => { setRequestedHighlightGroup(groupId); setCollectionCourseId(courseId); };
  const [studyCoverageDraft, setStudyCoverageDraft] = useState<import('@/lib/notes/types').DocumentStudyCoverage[]>([]);
  const [studyCoverageValid, setStudyCoverageValid] = useState(true);
  const [draftStudyPageId, setDraftStudyPageId] = useState(newId);
  const [highlightCollection, setHighlightCollection] = useState<string | null>(null);
  const [highlightJump, setHighlightJump] = useState<{ notebookId: string; pageId: string; highlightId: string; token: number } | undefined>();
  const ht = highlightCopy(language);

  const [expandedDivider, setExpandedDivider] = useState<string | null>(null);
  // A tapped bookmark shows its name briefly, then folds back so it never rests over the page title.
  useEffect(() => { if (!expandedDivider) return; const timer = window.setTimeout(() => setExpandedDivider(null), 1800); return () => window.clearTimeout(timer); }, [expandedDivider]);
  const [activeDivider, setActiveDivider] = useState<DividerId>('courses');
  const [folderOptions, setFolderOptions] = useState<string | null>(null);
  const [clockFormat, setClockFormat] = useState<'12' | '24'>(() => readNotesPreferences(scope).clockFormat);
  const [openOptions, setOpenOptions] = useState({ openAsTabs: true, autoOpenImport: true });
  const [previewTheme, setPreviewTheme] = useState<ThemeId | null>(null);
  const [classPrompt, setClassPrompt] = useState<{ folderId: string; courseName: string } | null>(null);
  const [view, setView] = useState<View>('all');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [splitCount, setSplitCount] = useState<1 | 2 | 3 | 4>(1);
  const [paneIds, setPaneIds] = useState<(string | null)[]>([]);
  const [activePane, setActivePane] = useState(0);
  const [maximizedPane, setMaximizedPane] = useState<number | null>(null);
  const [splitX, setSplitX] = useState(50);
  const [splitY, setSplitY] = useState(50);
  const [thirdWidths, setThirdWidths] = useState<[number, number, number]>([33.3, 33.3, 33.4]);
  const splitRoot = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('updated');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(COVER_COLORS[0]);
  const [coverImage, setCoverImage] = useState<Notebook['coverImage']>();
  const [coverDetail, setCoverDetail] = useState<Blob>();
  const [sharedCoverEdited, setSharedCoverEdited] = useState(false);
  const [folderAppointments, setFolderAppointments] = useState<FolderAppointment[]>([]);
  const coverInput = useRef<HTMLInputElement>(null);
  const coverRequest = useRef(0);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState(false);
  const [cover, setCover] = useState<Notebook['cover']>('none');
  const [documentDraft, setDocumentDraft] = useState<NoteDocumentSettings>(DEFAULT_NOTE_DOCUMENT_SETTINGS);
  const [directionDraft, setDirectionDraft] = useState<NoteScrollDirection>('vertical');
  const [starredDraft, setStarredDraft] = useState(false);
  const [targetSection, setTargetSection] = useState('personal');
  const [moveItems, setMoveItems] = useState<LibraryItemRef[] | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [exporting, setExporting] = useState<number | null>(null);
  const [moveDestination, setMoveDestination] = useState<LibraryDestination>({ dividerId: 'personal', folderId: null });
  const [moveAnnouncement, setMoveAnnouncement] = useState('');
  const [paper, setPaper] = useState<PaperStyle>('ruled');
  const [notebookKind, setNotebookKind] = useState<'lecture' | 'note'>('note');
  const [defaultDirection, setDefaultDirection] = useState(() => readNotesPreferences(scope).scrollDirection);
  const [appearance, setAppearance] = useState<NotesAppearance>(() => readNotesPreferences(scope).appearance);
  const changeAppearance = (value: NotesAppearance) => { setAppearance(value); saveNotesPreferences(scope, { appearance: value }); };
  const activeTheme = preview && previewTheme ? previewTheme : theme;
  const folderColor = (folder: NoteFolder) => courses.find(course => course.id === folder.courseId)?.color || folder.color;
  const darkMode = appearance === 'dark' || appearance === 'black' || (appearance === 'auto' && activeTheme === 'midnight');
  const modalTone = appearance === 'black' ? 'black' : darkMode ? 'notes' : undefined;
  const [targetFolder, setTargetFolder] = useState<string | null>(null);
  const [courseId, setCourseId] = useState<string | null>(null);
  const [dividerName, setDividerName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [railOpen, setRailOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const suppressClassPrompts = !holidayCalendarReady || holidayDays.has(toISODate(now));
  const fileInput = useRef<HTMLInputElement>(null);
  const libraryImageInput = useRef<HTMLInputElement>(null);
  const newTabPdfInput = useRef<HTMLInputElement>(null);
  const newTabImageInput = useRef<HTMLInputElement>(null);
  const performMove = useCallback((item: LibraryItemRef, destination: LibraryDestination) => {
    update(old => moveLibraryItem(old, item, destination));
    setMoveItems(null); setDialog(null); setFolderOptions(null); setMoveAnnouncement(t.moved);
  }, [update, t.moved]);
  const drag = useLibraryDrag(library, performMove);
  useEffect(() => { setDefaultDirection(readNotesPreferences(scope).scrollDirection); }, [scope]);
  useEffect(() => { setSelecting(false); setSelection(new Set()); }, [view, folderId, activeDivider]);
  // Only the server ends the trash period. Without its answer no date is promised.
  const [trashSchedule, setTrashSchedule] = useState<{ enforced: boolean; purgeAfter: Record<string, number> } | null>(null);
  useEffect(() => {
    if (view !== 'trash' || preview) return;
    let active = true;
    void notesTrashSchedule(scope).then(result => { if (active) setTrashSchedule(result); });
    return () => { active = false; };
  }, [view, preview, scope]);
  useEffect(() => {
    if (!preview) return;
    const root = document.documentElement;
    const previous = root.getAttribute('data-theme');
    root.setAttribute('data-theme', activeTheme);
    return () => { if (previous) root.setAttribute('data-theme', previous); else root.removeAttribute('data-theme'); };
  }, [preview, activeTheme]);
  useEffect(() => {
    if (!library || !courses.length) return;
    // Do not manufacture empty local course folders against the first remote
    // snapshot: that would race its CAS commit and delay its arrival by a retry.
    if (!preview && cloudStatus === 'syncing' && !durableLibrary?.notebooks.length) return;
    const unlinked = courses.filter(course => !library.folders.some(folder => folder.courseId === course.id));
    if (!unlinked.length) return;
    update(old => {
      const folders = [...old.folders];
      for (const course of courses) {
        if (folders.some(folder => folder.courseId === course.id)) continue;
        // An older term may have a course with the same name. Never take its
        // notes folder away from that course when the new term is created.
        const match = folders.find(folder => !folder.parentId && folder.title.trim().toLocaleLowerCase() === course.name.trim().toLocaleLowerCase() && !folder.courseId);
        if (match) folders[folders.indexOf(match)] = { ...match, courseId: course.id, dividerId: undefined };
        // The course's own ID names its folder, so every device that makes it makes the same one.
        else folders.push({ id: folders.some(folder => folder.id === course.id) ? newId() : course.id, parentId: null, title: course.name, color: course.color || COVER_COLORS[0], courseId: course.id, promptAtClass: false });
      }
      return { ...old, folders };
    });
  }, [courses, library?.folders, update, preview, cloudStatus, durableLibrary?.notebooks.length]);
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(id); }, []);
  useEffect(() => {
    if (suppressClassPrompts) {
      if (classPrompt) setClassPrompt(null);
      return;
    }
    if (!library || classPrompt || historicalSemesterId) return;
    const minute = now.getHours() * 60 + now.getMinutes();
    for (const folder of library.folders) {
      if (!folder.promptAtClass || !folder.courseId) continue;
      const course = courses.find(item => item.id === folder.courseId);
      const session = course?.sessions.find(item => {
        if (item.day !== now.getDay() || !item.time) return false;
        const [hour, min] = item.time.split(':').map(Number);
        return minute >= hour * 60 + min && minute < hour * 60 + min + Math.min(item.minutes, 30);
      });
      if (!course || !session) continue;
      const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
      const key = `haven-notes:class-prompt:${scope}:${day}:${session.id}`;
      // Once per class: remembered on this device (skipped while the account's local data is being reset).
      try { if (localStorage.getItem(key) || !localDataWriteAllowed(scope)) continue; localStorage.setItem(key, 'shown'); } catch { continue; }
      setClassPrompt({ folderId: folder.id, courseName: course.name });
      break;
    }
  }, [library, courses, now, classPrompt, scope, historicalSemesterId, suppressClassPrompts]);
  useEffect(() => { const previous = document.title; document.title = `${t.notes} · Haven`; return () => { document.title = previous; }; }, [t.notes]);
  useEffect(() => {
    if (!folderOptions) return;
    const dismiss = (event: PointerEvent) => { if (!(event.target as Element).closest('[data-notes-folder-menu]')) setFolderOptions(null); };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [folderOptions]);
  // The last check on the current stored state: a notebook in the trash only changes by being restored.
  const setNotebook = useCallback((notebook: Notebook, ink?: boolean) => {
    if (sharedRef.current.has(notebook.id)) { sharedRef.current.change(notebook); return; }
    update(old => ({ ...old, notebooks: old.notebooks.map(n => n.id === notebook.id && !n.deletedAt ? notebook : n) }), ink ? notebook.id : undefined);
  }, [update]);
  const saveWarning = status === 'error' || status === 'conflict';
  const saveLabel = status === 'saving' ? t.saving : saveWarning ? t.error : t.saved;
  const cloudLabel = cloudStatus === 'storage_full' ? t.cloudStorageFull : cloudStatus === 'syncing' ? t.cloudSyncing : cloudStatus === 'synced' ? t.cloudSynced : cloudStatus === 'offline' ? t.cloudOffline : cloudStatus === 'conflict' ? t.cloudConflict : cloudStatus === 'remote_available' ? t.cloudRemote : t.cloudError;
  const notebook = library?.notebooks.find(n => n.id === openId && !n.purgedAt) ?? (openId ? shared.notebook(openId) : undefined);
  const libraryIndex = useMemo(() => library ? indexNotesLibrary(library) : null, [library?.folders,library?.notebooks]);
  const courseIndex = useMemo(() => new Map(courses.map(course => [course.id,course])), [courses]);
  const openTabs = openIds.flatMap(id => { const tab = library?.notebooks.find(note => note.id === id && !note.purgedAt) ?? shared.notebook(id); return tab ? [tab] : []; });
  const openNotebook = (id: string, forceTab = false) => {
    if (sharedRef.current.has(id)) sharedRef.current.open(id);
    setOpenIds(ids => forceTab || splitCount > 1 || readNotesPreferences(scope).openAsTabs ? ids.includes(id) ? ids : [...ids, id] : [id]);
    if (splitCount > 1) setPaneIds(ids => { const next = [...ids]; const empty = next.indexOf(null); next[empty >= 0 ? empty : activePane] = id; return next; });
    setOpenId(id);
  };
  const closeTab = (id: string) => {
    if (paneIds[maximizedPane ?? -1] === id) setMaximizedPane(null);
    const remaining = openIds.filter(open => open !== id);
    setOpenIds(remaining);
    setPaneIds(ids => ids.map(open => open === id ? null : open));
    if (openId === id) setOpenId(remaining.at(-1) ?? null);
    if (!remaining.length) { setSplitCount(1); setPaneIds([]); }
  };
  // Open tabs and panes keep their shared notebooks connected.
  useEffect(() => { for (const id of new Set([openId, ...openIds, ...paneIds])) if (id && shared.has(id)) shared.open(id); }, [openId, openIds, paneIds, shared.list]); // eslint-disable-line react-hooks/exhaustive-deps
  // An invite link ends at /notes/?shared=<id>: that notebook opens once its membership is listed.
  const [sharedLink, setSharedLink] = useState<string | null>(null);
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('shared'); if (id) { setSharedLink(id); setActiveDivider('shared'); } }, []);
  useEffect(() => {
    const item = shared.list.find(entry => entry.id === sharedLink);
    if (!item) return;
    setSharedLink(null);
    setSharedFolderId(item.kind === 'folder' ? item.id : item.parentId ?? null);
    if (item.kind !== 'folder') openNotebook(item.id, true);
  }, [sharedLink, shared.list]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeSplitCount = (count: 1 | 2 | 3 | 4) => {
    setMaximizedPane(null);
    if (count === 1) { setSplitCount(1); setOpenId(paneIds[activePane] ?? openId); return; }
    const occupied = [openId, ...openIds.filter(id => id !== openId)].filter((id): id is string => !!id);
    setPaneIds(previous => Array.from({ length: count }, (_, index) => previous[index] ?? occupied[index] ?? null));
    setActivePane(0);
    setSplitCount(count);
  };
  const assignPane = (index: number, id: string) => {
    if (maximizedPane === index && paneIds[index] !== id) setMaximizedPane(null);
    setPaneIds(ids => ids.map((current, at) => at === index ? id : current));
    setActivePane(index); setOpenId(id);
  };
  const startSplitResize = (axis: 'x' | 'y', boundary: number, event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const root = splitRoot.current; if (!root) return;
    const start = axis === 'x' ? event.clientX : event.clientY;
    const span = axis === 'x' ? root.clientWidth : root.clientHeight;
    const initial = splitCount === 3 ? [...thirdWidths] : axis === 'x' ? splitX : splitY;
    const onMove = (move: PointerEvent) => {
      const delta = ((axis === 'x' ? move.clientX : move.clientY) - start) / Math.max(1, span) * 100 * (language === 'ar' && axis === 'x' ? -1 : 1);
      if (splitCount === 3 && Array.isArray(initial)) {
        const next = [...initial] as [number, number, number];
        const adjusted = Math.max(20, Math.min(initial[boundary] + initial[boundary + 1] - 20, initial[boundary] + delta));
        next[boundary + 1] += next[boundary] - adjusted; next[boundary] = adjusted;
        setThirdWidths(next);
      } else if (axis === 'x') setSplitX(Math.max(22, Math.min(78, Number(initial) + delta)));
      else setSplitY(Math.max(22, Math.min(78, Number(initial) + delta)));
    };
    const onEnd = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onEnd); window.removeEventListener('pointercancel', onEnd); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };
  const currentFolder = library?.folders.find(f => f.id === folderId);
  const folderCourseId = currentFolder ? notebookCourseId({ folderId: currentFolder.id }, library?.folders ?? []) : null;
  const folderReview = library && folderCourseId ? courseCollection(library, folderCourseId) : undefined;
  const selectedFolder = useRef<NoteFolder | undefined>(undefined);
  if (currentFolder) selectedFolder.current = currentFolder;
  useEffect(() => {
    if (!library || !folderId || currentFolder || selectedFolder.current?.id !== folderId) return;
    const courseId = selectedFolder.current.courseId;
    if (courseId) setFolderId(library.folders.find(folder => folder.courseId === courseId)?.id ?? null);
  }, [library?.folders, folderId, currentFolder]);
  const counts = (n: number, kind: 'pages' | 'notebooks') => plural(n, language === 'ar' ? kind === 'pages' ? ['صفحة واحدة', 'صفحتان', '# صفحات', '# صفحة'] : ['دفتر واحد', 'دفتران', '# دفاتر', '# دفترًا'] : kind === 'pages' ? ['# page', '# pages'] : ['# notebook', '# notebooks']);
  const openDialog = (type: 'note' | 'folder', id?: string) => {
    const item = type === 'note' ? library?.notebooks.find(n => n.id === id) : library?.folders.find(f => f.id === id);
    coverRequest.current++;
    sharedDraft.current = null; sharedDraftId.current = newId();
    setSharedActionError(false);
    setCoverImage(type === 'note' ? item?.coverImage : undefined); setCoverBusy(false); setCoverError(false);
    setCoverDetail(undefined);
    setFolderAppointments(type === 'folder' && item && 'appointments' in item ? item.appointments ?? [] : []);
    setName(item?.title ?? ''); setColor(item?.color ?? COVER_COLORS[0]);
    setCover(type === 'note' && item && 'cover' in item ? item.cover : 'none'); setPaper(readNotesPreferences(scope).recentTemplates[0] ?? 'ruled');
    setStudyCoverageDraft(type === 'note' && item && 'studyCoverage' in item ? item.studyCoverage ?? [] : []); setStudyCoverageValid(true); setDraftStudyPageId(newId());
    setNotebookKind(type === 'note' && item && 'kind' in item && item.kind === 'lecture' ? 'lecture' : type === 'note' && !id && activeDivider === 'courses' ? 'lecture' : 'note');
    const note = type === 'note' && item && 'pages' in item ? item : undefined;
    setTargetFolder(note ? note.folderId : view === 'folder' ? folderId : null);
    setTargetSection(note ? notebookSection(note, library?.folders ?? []) : activeDivider);
    setDocumentDraft({ ...readNotesPreferences(scope).documentDefaults, ...note?.documentSettings });
    setDirectionDraft(note?.scrollDirection ?? defaultDirection);
    setStarredDraft(note?.starred ?? false);
    setCourseId(type === 'folder' && item && 'courseId' in item ? item.courseId : null);
    setDialog({ type, id });
  };
  const openSharedSettings = (id: string) => {
    const item = shared.list.find(entry => entry.id === id);
    if (!item || item.kind === 'folder' || item.role === 'viewer') return;
    coverRequest.current++;
    setCoverImage(sharedCoverImage(item));
    setSharedCoverEdited(false);
    setCoverDetail(undefined);
    setCoverBusy(false); setCoverError(false); setSharedActionError(false);
    setName(item.title); setDialog({ type: 'sharedSettings', id });
  };
  const pickCover = async (file?: File) => {
    if (!file) return;
    const request = ++coverRequest.current;
    setCoverBusy(true); setCoverError(false);
    try {
      const sharedCover = dialog?.type === 'sharedSettings' || (!dialog?.id && activeDivider === 'shared');
      const { src, detail } = await renderCoverImage(file, !sharedCover || shared.coverDetailsAvailable);
      if (request === coverRequest.current) {
        setCoverImage({ src, updatedAt: Math.max(Date.now(), (coverImage?.updatedAt ?? 0) + 1) });
        setCoverDetail(detail);
        if (dialog?.type === 'sharedSettings') setSharedCoverEdited(true);
      }
    } catch {
      if (request === coverRequest.current) setCoverError(true);
    } finally {
      if (request === coverRequest.current) setCoverBusy(false);
    }
  };
  const submit = async () => {
    if (!dialog || coverBusy || sharedSaving) return;
    if (dialog.type === 'sharedSettings' || (!dialog.id && activeDivider === 'shared' && (dialog.type === 'note' || dialog.type === 'folder'))) {
      const title = name.trim() || (dialog.type === 'note' ? t.untitled : '');
      if (!title || (dialog.type !== 'sharedSettings' && !mayAddShared)) return;
      setSharedSaving(true); setSharedActionError(false);
      try {
        let savedCover = coverImage;
        if (coverImage?.src && coverDetail && !coverImage.assetId && shared.coverDetailsAvailable) {
          savedCover = { ...coverImage, assetId: await saveAsset(scope, coverDetail) };
          setCoverImage(savedCover);
        }
        if (dialog.type === 'sharedSettings' && dialog.id) {
          // An untouched dialog must not overwrite a cover another device saved.
          if (sharedCoverEdited) await shared.saveCover(dialog.id, savedCover);
        } else if (dialog.type === 'folder') {
          await shared.createFolder(sharedDraftId.current, title, profileName, sharedFolder?.id ?? null, null);
          setSharedFolderId(sharedDraftId.current);
        } else {
          const next = { ...(sharedDraft.current ?? {
            ...newNotebook(title, null, color, paper, directionDraft),
            id: sharedDraftId.current, cover, kind: notebookKind, documentSettings: documentDraft,
          }), coverImage: savedCover };
          sharedDraft.current = next;
          await shared.share(next, profileName, sharedFolder?.id ?? null);
          openNotebook(next.id, true);
        }
        setDialog(null);
      } catch { setSharedActionError(true); }
      finally { setSharedSaving(false); }
      return;
    }
    if (dialog.type === 'divider' || dialog.type === 'editDivider') {
      if (!dividerName.trim()) return;
      if (dialog.type === 'editDivider') {
        update(old => ({ ...old, dividers: old.dividers?.map(divider => divider.id === dialog.id ? { ...divider, title: dividerName.trim() } : divider) }));
        setDialog(null); setDividerName(''); return;
      }
      const next = { id: newId(), title: dividerName.trim(), createdAt: Date.now() };
      update(old => ({ ...old, dividers: [...(old.dividers ?? []), next] }));
      setActiveDivider(next.id); setExpandedDivider(next.id); setView('all'); setFolderId(null); setDialog(null); setDividerName('');
      return;
    }
    const title = name.trim() || (dialog.type === 'note' ? t.untitled : '');
    if (!title) return;
    if (dialog.type === 'note') {
      if (!studyCoverageValid) return;
      let savedCover = coverImage;
      if (coverImage?.src && coverDetail) {
        setSharedSaving(true); setSharedActionError(false);
        try { savedCover = { ...coverImage, assetId: await saveAsset(scope, coverDetail) }; }
        catch { setSharedActionError(true); return; }
        finally { setSharedSaving(false); }
      }
      if (dialog.id) update(old => ({ ...old, notebooks: old.notebooks.map(n => n.id === dialog.id ? { ...n, title: title, color, cover, coverImage: savedCover, folderId: targetFolder, dividerId: targetFolder ? undefined : targetSection, kind: notebookKind, studyCoverage: studyCoverageDraft, documentSettings: documentDraft, scrollDirection: directionDraft, starred: starredDraft, updatedAt: Date.now() } : n) }));
      else {
        const next = { ...newNotebook(title, targetFolder, color, paper, directionDraft), cover, coverImage: savedCover, kind: notebookKind, studyCoverage: studyCoverageDraft, dividerId: targetFolder ? undefined : targetSection, documentSettings: documentDraft, starred: starredDraft };
        next.pages[0].id = draftStudyPageId;
        update(old => ({ ...old, notebooks: [...old.notebooks, next] }));
        openNotebook(next.id, true);
        const recent = readNotesPreferences(scope).recentTemplates;
        saveNotesPreferences(scope, { recentTemplates: [paper, ...recent.filter(item => item !== paper)].slice(0, 3) });
      }
    } else if (dialog.type === 'folder') {
      if (dialog.id) update(old => ({ ...old, folders: old.folders.map(f => f.id === dialog.id
        ? { ...f, title, color, courseId, ...(f.appointments || folderAppointments.length
          ? { appointments: mergeTimestamped(f.appointments, folderAppointments) } : {}) }
        : f) }));
      else {
        const next: NoteFolder = { id: newId(), title, color, courseId, parentId: view === 'folder' ? folderId : null, dividerId: view === 'folder' ? undefined : activeDivider,
          ...(folderAppointments.length ? { appointments: folderAppointments } : {}) };
        update(old => ({ ...old, folders: [...old.folders, next] }));
        setView('folder'); setFolderId(next.id);
      }
    }
    setDialog(null);
  };
  const trash = (id: string) => { update(old => ({ ...old, notebooks: old.notebooks.map(n => n.id === id ? { ...n, deletedAt: Date.now() } : n) })); closeTab(id); setDialog(null); };
  const duplicate = (id: string) => {
    const original = library?.notebooks.find(n => n.id === id); if (!original) return;
    const copy = copyNotebook(original, { title: `${original.title} · ${t.duplicateSuffix}` });
    update(old => ({ ...old, notebooks: [...old.notebooks, copy] })); setDialog(null);
  };
  const doImport = async (file: File | undefined, forceOpen = false) => {
    const directShare = activeDivider === 'shared' && view !== 'trash';
    if (!file || busy || (directShare && !mayAddShared)) return;
    setBusy(true); setError('');
    try {
      const title = file.name.replace(/\.[^.]+$/, '');
      const next = newNotebook(title, view === 'folder' ? folderId : null, currentFolder?.color, 'ruled', defaultDirection);
      next.dividerId = view === 'folder' ? undefined : activeDivider;
      next.documentSettings = { ...readNotesPreferences(scope).documentDefaults };
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) next.pages = await importPdf(scope, file);
      else {
        const result = await importImage(scope, file); const page = newPage('plain');
        const ratio = Math.min((page.width - 60) / result.width, (page.height - 60) / result.height);
        const w = result.width * ratio, h = result.height * ratio;
        page.elements = [{ id: newId(), kind: 'image', assetId: result.assetId, x: (page.width - w) / 2, y: (page.height - h) / 2, w, h }]; next.pages = [page];
      }
      if (directShare) await shared.share({ ...next, folderId: null, dividerId: undefined }, profileName, sharedFolder?.id ?? null);
      else update(old => ({ ...old, notebooks: [...old.notebooks, next] }));
      if (forceOpen || readNotesPreferences(scope).autoOpenImport) openNotebook(next.id, forceOpen);
    } catch (e) { if (process.env.NODE_ENV === 'development') console.warn('Notes import failed:', e); setError(e instanceof Error ? e.message : 'importFailed'); }
    finally { setBusy(false); if (fileInput.current) fileInput.current.value = ''; }
  };
  const exportCurrent = async (id: string) => {
    const note = library?.notebooks.find(n => n.id === id); if (!note) return;
    setBusy(true); setDialog(null);
    try { await exportPdf(scope, note, () => {}); } catch { setError('exportFailed'); } finally { setBusy(false); }
  };

  if (!library) return <div className={s.loading} dir={language === 'ar' ? 'rtl' : 'ltr'} role="status"><BookOpen size={38} /><p>{saveWarning ? t.saveError : t.loading}</p>{saveWarning && <button onClick={retry}>{t.retry}</button>}</div>;
  const shareSummary = shareId ? shared.list.find(item => item.id === shareId) : undefined;
  const shareNote: Notebook | null = !shareId ? null : library.notebooks.find(n => n.id === shareId && !n.purgedAt && !n.deletedAt) ?? shared.notebook(shareId) ?? shared.covers.get(shareId) ?? (shareSummary ? { ...newNotebook(shareSummary.title), id: shareId } : null);
  const folderInDivider = (folder: NoteFolder): boolean => libraryIndex!.sections.get(folder.id) === activeDivider;
  const belongsToDivider = (note: Notebook): boolean => (libraryIndex!.sections.get(note.folderId ?? '') ?? note.dividerId ?? 'personal') === activeDivider;
  const candidates = view === 'folder' ? libraryIndex!.notebooks.get(folderId) ?? [] : view === 'all' ? libraryIndex!.notebooks.get(null) ?? [] : library.notebooks;
  const items = candidates.filter(n => {
    if (n.purgedAt || (view === 'trash') !== !!n.deletedAt) return false;
    if ((view === 'all' || view === 'recent' || view === 'favorites') && !belongsToDivider(n)) return false;
    if (view === 'all' && n.folderId !== null) return false;
    if (view === 'favorites' && !n.starred) return false;
    if (view === 'folder' && n.folderId !== folderId) return false;
    const q = search.trim().toLocaleLowerCase();
    return !q || n.title.toLocaleLowerCase().includes(q) || n.pages.some(p => p.elements.some(e => e.kind === 'text' && e.text.toLocaleLowerCase().includes(q)));
  }).sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title, language) : b.updatedAt - a.updatedAt);
  const childFolders = view === 'all' || view === 'folder' ? (libraryIndex!.children.get(view === 'folder' ? folderId : null) ?? []).filter(f => view === 'folder' || folderInDivider(f)) : [];
  const minutes = now.getHours() * 60 + now.getMinutes();
  const lecture = !suppressClassPrompts && courses.find(c => c.sessions.some(session => {
    if (session.day !== now.getDay() || !session.time) return false;
    const [h, m] = session.time.split(':').map(Number); const start = h * 60 + m;
    return minutes >= start && minutes < start + session.minutes;
  }));
  const goView = (next: View, folder: string | null = null) => { setView(next); setFolderId(folder); setSearch(''); setRailOpen(false); };
  const goDivider = (id: DividerId) => { setActiveDivider(id); setExpandedDivider(current => current === id ? null : id); goView('all'); setFolderOptions(null); };
  const sections = [{ id: 'courses', title: t.subjects }, { id: 'personal', title: t.personal }, ...(library.dividers ?? [])];
  const showMove = (item: LibraryItemRef) => { setMoveDestination({ folderId: null, dividerId: activeDivider }); setMoveItems([item]); setDialog(null); setFolderOptions(null); };
  const visibleItems: LibraryItemRef[] = [...(!search ? childFolders.map(f => ({ kind: 'folder' as const, id: f.id })) : []), ...items.map(n => ({ kind: 'notebook' as const, id: n.id }))];
  const selectionKey = (item: LibraryItemRef) => `${item.kind}:${item.id}`;
  const selectableItems = cloudPreview ? savedLibraryItems(visibleItems, durableLibrary) : visibleItems;
  const selectableKeys = new Set(selectableItems.map(selectionKey));
  const selectedItems = selectableItems.filter(item => selection.has(selectionKey(item)));
  const allSelected = selectableItems.length > 0 && selectedItems.length === selectableItems.length;
  const endSelection = () => { setSelecting(false); setSelection(new Set()); };
  const toggleSelected = (item: LibraryItemRef) => setSelection(current => { const next = new Set(current), key = selectionKey(item); if (!next.delete(key)) next.add(key); return next; });
  const selectionCheck = (item: LibraryItemRef, title: string) => { const checked = selection.has(selectionKey(item)); return <button type="button" role="checkbox" aria-checked={checked} aria-label={title} className={s.selectOverlay} data-checked={checked} onClick={() => toggleSelected(item)}><span>{checked && <Check size={15} strokeWidth={3} />}</span></button>; };
  const exportSelected = async () => {
    const entries = libraryExportEntries(library, selectedItems), folders = libraryExportFolders(library, selectedItems);
    if (!entries.length && !folders.length) return;
    setExporting(0); setError('');
    try {
      if (entries.length === 1 && !folders.length) await exportPdf(scope, entries[0].notebook, setExporting);
      else await exportNotebooksZip(scope, entries, setExporting, folders);
    } catch (caught) { setError(caught instanceof Error && caught.message === 'exportTooLarge' ? 'exportTooLarge' : 'exportFailed'); } finally { setExporting(null); }
  };
  const selectionBar = selecting && <div className={s.librarySelectionBar} role="toolbar" aria-label={t.select}>
    <div className={s.selectionSummary}>
    <strong>{plural(selectedItems.length, language === 'ar' ? ['عنصر واحد محدد', 'عنصران محددان', '# عناصر محددة', '# عنصرًا محددًا'] : ['# selected', '# selected'])}</strong>
    <button type="button" onClick={() => setSelection(allSelected ? new Set() : new Set(selectableItems.map(selectionKey)))}><CheckSquare size={16} />{allSelected ? t.clearSelection : t.selectAll}</button></div>
    <div className={s.selectionActions}>    {exporting !== null ? <span role="status" className={s.selectionProgress}><Loader2 size={16} className={s.spinner} />{t.exportBusy} {new Intl.NumberFormat(language).format(exporting)}%</span> : view === 'trash'
      ? <button type="button" disabled={!selectedItems.length} onClick={() => { update(old => restoreNotebooks(old, selectedItems.map(item => item.id))); endSelection(); }}><RefreshCw size={16} />{t.restore}</button>
      : <>
        <button type="button" disabled={!selectedItems.length} onClick={() => { setMoveDestination({ folderId: null, dividerId: activeDivider }); setMoveItems(selectedItems); }}><Move size={16} />{t.moveItem}</button>
        <button type="button" disabled={!selectedItems.length} onClick={() => { update(old => duplicateLibraryItems(old, selectedItems, t.duplicateSuffix)); endSelection(); }}><Copy size={16} />{t.makeCopy}</button>
        <button type="button" disabled={!selectedItems.length} onClick={() => void exportSelected()}><Download size={16} />{t.export}</button>
        <button type="button" className={s.selectionDanger} disabled={!selectedItems.length} onClick={() => setDialog({ type: 'bulkDelete' })}><Trash2 size={16} />{t.delete}</button>
      </>}</div>
  </div>;
  const folderPath = (folder: NoteFolder) => {
    const names = [folder.title]; const seen = new Set([folder.id]); let parent = folder.parentId;
    while (parent && !seen.has(parent)) { seen.add(parent); const ancestor = library.folders.find(item => item.id === parent); if (!ancestor) break; names.unshift(ancestor.title); parent = ancestor.parentId; }
    return names.join(' / ');
  };
  const changeClockFormat = (next: '12' | '24') => { setClockFormat(next); saveNotesPreferences(scope, { clockFormat: next }); };
  const changeClock = () => changeClockFormat(clockFormat === '24' ? '12' : '24');
  const changeOpenOption = (key: 'openAsTabs' | 'autoOpenImport', value: boolean) => { setOpenOptions(current => ({ ...current, [key]: value })); saveNotesPreferences(scope, { [key]: value }); };
  const changeDefaultDirection = (direction: NoteScrollDirection) => { setDefaultDirection(direction); saveNotesPreferences(scope, { scrollDirection: direction }); };
  const clock = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hourCycle: clockFormat === '24' ? 'h23' : 'h12' }).format(now);
  const dayLabel = new Intl.DateTimeFormat(language, { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  const breadcrumbs: NoteFolder[] = [];
  let cursor = currentFolder; const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id)) { seen.add(cursor.id); breadcrumbs.unshift(cursor); cursor = library.folders.find(f => f.id === cursor!.parentId); }
  const splitPane = (index: number, gridColumn: string, gridRow: string) => {
    const id = paneIds[index], note = library.notebooks.find(item => item.id === id && !item.purgedAt) ?? (id ? shared.notebook(id) : undefined);
    return <section key={index} className={`${s.splitPane} ${activePane === index ? s.splitPaneActive : ''} ${maximizedPane === index ? s.splitPaneMaximized : ''}`} style={{ gridColumn, gridRow }} onPointerDownCapture={() => { if (activePane !== index) { setActivePane(index); if (id) setOpenId(id); } }}>
      <div className={s.splitPaneHeading}><select aria-label={`${t.splitPane} ${index + 1}`} value={note?.id ?? ''} onChange={event => assignPane(index, event.target.value)}><option value="" disabled>{t.chooseTab}</option>{openTabs.map(tab => <option key={tab.id} value={tab.id}>{tab.title}</option>)}</select><span>{index + 1}</span></div>
      {note ? <NotebookEditor stickers={durableLibrary?.stickers} onStickersChange={change => { if (!historicalReadOnly) update(current => ({ ...current, stickers: change(current.stickers ?? []) })); }} allNotebooks={library.notebooks} studyCollection={courseCollection(library, notebookCourseId(note, library.folders))} onOpenStudyCollection={notebookCourseId(note, library.folders) ? () => openCourseHighlights(notebookCourseId(note, library.folders)) : undefined} onActivateStudyGroup={id => { const collection = courseCollection(library, notebookCourseId(note, library.folders)); if (collection && !historicalReadOnly) update(old => activateHighlightGroup(old, collection.id, id)); }} onSaveToReviewGroup={(pageId, highlightId, groupId) => { const collection = courseCollection(library, notebookCourseId(note, library.folders)); if (collection && !historicalReadOnly) update(old => linkReviewHighlight(old, collection.id, groupId, note.id, pageId, highlightId)); }} onBrowseHighlights={(category, groupId) => { const courseId = notebookCourseId(note, library.folders); if (courseId) openCourseHighlights(courseId, groupId); else setHighlightCollection(category); }} highlightJump={highlightJump?.notebookId === note.id ? highlightJump : undefined} key={`${index}:${note.id}`} notebook={note} collaboration={shared.has(note.id) ? { members: shared.members(note.id), edits: shared.session(note.id)?.edits ?? [] } : undefined} readOnlyReason={note.deletedAt ? t.inTrashReadOnly : shared.has(note.id) && shared.role(note.id) === 'viewer' ? st.viewOnly : undefined} rebaseHistory={shared.has(note.id) ? rebaseHistory : undefined} headerAccessory={shared.has(note.id) ? <SharedPresence shared={shared} id={note.id} language={language} onOpen={() => setShareId(note.id)} /> : undefined} readOnlyAction={note.deletedAt ? { label: t.restore, run: () => update(old => restoreNotebooks(old, [note.id])) } : undefined} onChange={setNotebook} onBack={() => setOpenId(null)} openTabs={openTabs} onSwitchTab={id => assignPane(index, id)} onCloseTab={closeTab} onNewTab={() => setDialog({ type: 'newTab' })} splitCount={splitCount} onSplitChange={changeSplitCount} onFullscreenChange={fullscreen => setMaximizedPane(fullscreen ? index : null)} compact active={activePane === index} scope={scope} language={language} saveLabel={saveLabel} saveWarning={saveWarning} appearance={appearance} onAppearanceChange={changeAppearance} darkMode={darkMode} havenTheme={activeTheme} /> : <div className={s.splitEmpty}><BookOpen size={30} /><p>{t.chooseTab}</p><button onClick={() => setDialog({ type: 'newTab' })}><Plus size={18} />{t.newTab}</button></div>}
    </section>;
  };
  const splitHandle = (axis: 'x' | 'y', boundary: number, gridColumn: string, gridRow: string) => <div key={`${axis}-${boundary}`} className={`${s.splitHandle} ${axis === 'x' ? s.splitHandleX : s.splitHandleY}`} style={{ gridColumn, gridRow }} role="separator" aria-label={t.resizeSplit} aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} tabIndex={0} onPointerDown={event => startSplitResize(axis, boundary, event)} onKeyDown={event => { const step = event.shiftKey ? 5 : 2; if (axis === 'x' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); const delta = (event.key === 'ArrowRight' ? 1 : -1) * step * (language === 'ar' ? -1 : 1); if (splitCount === 3) setThirdWidths(widths => { const next = [...widths] as [number, number, number]; const adjusted = Math.max(20, Math.min(widths[boundary] + widths[boundary + 1] - 20, widths[boundary] + delta)); next[boundary + 1] += next[boundary] - adjusted; next[boundary] = adjusted; return next; }); else setSplitX(value => Math.max(22, Math.min(78, value + delta))); } if (axis === 'y' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); setSplitY(value => Math.max(22, Math.min(78, value + (event.key === 'ArrowDown' ? step : -step)))); } }} />;
  const splitGrid = splitCount === 2
    ? <div ref={splitRoot} className={s.splitGrid} style={{ gridTemplateColumns: `${splitX}fr 12px ${100 - splitX}fr` }}>{splitPane(0, '1', '1')}{splitHandle('x', 0, '2', '1')}{splitPane(1, '3', '1')}</div>
    : splitCount === 3
      ? <div ref={splitRoot} className={s.splitGrid} style={{ gridTemplateColumns: `${thirdWidths[0]}fr 12px ${thirdWidths[1]}fr 12px ${thirdWidths[2]}fr` }}>{splitPane(0, '1', '1')}{splitHandle('x', 0, '2', '1')}{splitPane(1, '3', '1')}{splitHandle('x', 1, '4', '1')}{splitPane(2, '5', '1')}</div>
      : <div ref={splitRoot} className={s.splitGrid} style={{ gridTemplateColumns: `${splitX}fr 12px ${100 - splitX}fr`, gridTemplateRows: `${splitY}fr 12px ${100 - splitY}fr` }}>{splitPane(0, '1', '1')}{splitHandle('x', 0, '2', '1 / 4')}{splitPane(1, '3', '1')}{splitHandle('y', 0, '1 / 4', '2')}{splitPane(2, '1', '3')}{splitPane(3, '3', '3')}</div>;
  return <div className={s.workspace} dir={language === 'ar' ? 'rtl' : 'ltr'} data-notes-theme={darkMode ? 'dark' : 'light'} data-notes-appearance={appearance} data-haven-theme={activeTheme} data-glass={appearance === 'auto' && ['aurora', 'coral', 'ambassador'].includes(activeTheme)} data-havi-avoid><FrameMeter />
    {saveWarning && <div className={s.saveWarning} role="alert"><span>{status === 'conflict' ? t.conflict : t.saveError}</span>{status !== 'conflict' && <button onClick={retry}>{t.retry}</button>}</div>}
    {notebook ? splitCount === 1 ? <NotebookEditor stickers={durableLibrary?.stickers} onStickersChange={change => { if (!historicalReadOnly) update(current => ({ ...current, stickers: change(current.stickers ?? []) })); }} allNotebooks={library.notebooks} studyCollection={courseCollection(library, notebookCourseId(notebook, library.folders))} onOpenStudyCollection={notebookCourseId(notebook, library.folders) ? () => openCourseHighlights(notebookCourseId(notebook, library.folders)) : undefined} onActivateStudyGroup={id => { const collection = courseCollection(library, notebookCourseId(notebook, library.folders)); if (collection && !historicalReadOnly) update(old => activateHighlightGroup(old, collection.id, id)); }} onSaveToReviewGroup={(pageId, highlightId, groupId) => { const collection = courseCollection(library, notebookCourseId(notebook, library.folders)); if (collection && !historicalReadOnly) update(old => linkReviewHighlight(old, collection.id, groupId, notebook.id, pageId, highlightId)); }} onBrowseHighlights={(category, groupId) => { const courseId = notebookCourseId(notebook, library.folders); if (courseId) openCourseHighlights(courseId, groupId); else setHighlightCollection(category); }} highlightJump={highlightJump?.notebookId === notebook.id ? highlightJump : undefined} key={notebook.id} notebook={notebook} collaboration={shared.has(notebook.id) ? { members: shared.members(notebook.id), edits: shared.session(notebook.id)?.edits ?? [] } : undefined} readOnlyReason={notebook.deletedAt ? t.inTrashReadOnly : shared.has(notebook.id) && shared.role(notebook.id) === 'viewer' ? st.viewOnly : undefined} rebaseHistory={shared.has(notebook.id) ? rebaseHistory : undefined} headerAccessory={shared.has(notebook.id) ? <SharedPresence shared={shared} id={notebook.id} language={language} onOpen={() => setShareId(shared.list.find(item => item.id === notebook.id)?.accessId ?? notebook.id)} /> : undefined} readOnlyAction={notebook.deletedAt ? { label: t.restore, run: () => update(old => restoreNotebooks(old, [notebook.id])) } : undefined} onChange={setNotebook} onBack={() => setOpenId(null)} openTabs={openTabs} onSwitchTab={setOpenId} onCloseTab={closeTab} onNewTab={() => setDialog({ type: 'newTab' })} splitCount={splitCount} onSplitChange={changeSplitCount} scope={scope} language={language} saveLabel={saveLabel} saveWarning={saveWarning} appearance={appearance} onAppearanceChange={changeAppearance} darkMode={darkMode} havenTheme={activeTheme} /> : <div className={s.splitWorkspace}><nav className={s.documentTabs} aria-label={t.openDocuments}><button className={s.splitBack} onClick={() => { setSplitCount(1); setOpenId(null); }} aria-label={t.backLibrary}><ArrowLeft size={17} /></button>{openTabs.map(tab => <div key={tab.id} className={`${s.documentTab} ${tab.id === openId ? s.activeDocumentTab : ''}`}><button onClick={() => assignPane(activePane, tab.id)}>{tab.title}</button><button aria-label={`${t.closeDocument}: ${tab.title}`} onClick={() => closeTab(tab.id)}><X size={14} /></button></div>)}<button className={s.newTabButton} aria-label={t.newTab} onClick={() => setDialog({ type: 'newTab' })}><Plus size={17} /></button><div className={s.splitChoices} role="group" aria-label={t.splitTabs}>{([1, 2, 3, 4] as const).map(count => <button key={count} aria-label={`${t.splitTabs} ${count}`} aria-pressed={splitCount === count} onClick={() => changeSplitCount(count)}>{count}</button>)}</div></nav>{splitGrid}</div> : <>
      <div className={s.libraryBody} onDragOver={drag.over} onDrop={drag.drop}>
        <nav className={s.dividerRail} aria-label={t.dividers}>
          <div className={s.dividerSpine}><BookOpen size={17} /></div>
          {[{ id: 'courses', label: t.subjects, Icon: GraduationCap }, { id: 'personal', label: t.personal, Icon: StickyNote }, ...(shared.available ? [{ id: 'shared', label: st.shared, Icon: Users }] : []), { id: 'highlight-collections', label: ht.collections, Icon: Bookmark }, ...(library.dividers ?? []).map(divider => ({ id: divider.id, label: divider.title, Icon: Folder }))].map(({ id, label, Icon }) => <div className={s.bookmarkSlot} key={id}><motion.button data-notes-drop-section={id === 'highlight-collections' || id === 'shared' ? undefined : id} data-drop-active={drag.target?.valid && !drag.target.folderId && drag.target.dividerId === id} className={`${s.dividerTab} ${activeDivider === id || (id === 'highlight-collections' && highlightCollection !== null) ? s.dividerTabActive : ''} ${expandedDivider === id ? s.bookmarkExpanded : ''}`} onClick={() => { if (id === 'highlight-collections') setHighlightCollection(''); else goDivider(id); }} aria-haspopup={id === 'highlight-collections' ? 'dialog' : undefined} title={label} aria-label={label} aria-expanded={id === 'highlight-collections' ? highlightCollection !== null : expandedDivider === id} aria-current={activeDivider === id ? 'page' : undefined} initial={false} animate={{ width: expandedDivider === id || drag.dragging ? 166 : 48 }} whileHover={reducedMotion ? undefined : { width: 166 }} transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 350, damping: 30 }}><span className={s.bookmarkHole} /><Icon size={18} /><span aria-hidden className={s.bookmarkLabel}>{label}</span></motion.button></div>)}
          <button className={s.dividerAdd} aria-label={t.newDivider} title={t.newDivider} onClick={() => { setDividerName(''); setDialog({ type: 'divider' }); }}><Plus size={19} /></button>
        </nav>
        <div className={s.libraryContent}>
      <header className={s.libraryHeader}>
        <WorkspaceSplitButton />
        {activeDivider !== 'courses' && activeDivider !== 'personal' && activeDivider !== 'shared' && <button className={s.dividerSettings} aria-label={t.editDivider} onClick={() => { setDividerName(library.dividers?.find(divider => divider.id === activeDivider)?.title ?? ''); setDialog({ type: 'editDivider', id: activeDivider }); }}><Settings2 size={17} /></button>}
        <div className={s.headerActions}>{preview && <select className={s.previewThemeSelect} aria-label={t.previewTheme} value={activeTheme} onChange={event => { setPreviewTheme(event.target.value as ThemeId); changeAppearance('auto'); }}>{(['haven','midnight','rose','lavender','sand','forest','ocean','mono','aurora','coral','ambassador'] as ThemeId[]).map(id => <option key={id} value={id}>{id.charAt(0).toUpperCase() + id.slice(1)}</option>)}</select>}<button className={s.clockButton} onClick={changeClock} title={t.clockFormat} aria-label={t.clockFormat}><span>{dayLabel}</span><strong dir="ltr">{clock}</strong><small>{clockFormat === '24' ? '24H' : '12H'}</small></button><button className={s.libraryToggle} aria-expanded={railOpen} onClick={() => setRailOpen(value => !value)}><Folder size={17} /><span>{t.library}</span></button><button className={`${s.storageBadge} ${s.notesSettingsButton}`} onClick={() => { const saved = readNotesPreferences(scope); setOpenOptions({ openAsTabs: saved.openAsTabs, autoOpenImport: saved.autoOpenImport }); setDialog({ type: 'settings' }); }} aria-label={t.notesSettings} title={t.notesSettings}><Settings2 size={17} /></button><button className={s.storageBadge} onClick={() => setDialog({ type: 'info' })} aria-label={cloudStatus === 'off' ? saveLabel : cloudLabel} title={cloudStatus === 'off' ? saveLabel : cloudLabel}><HardDrive size={16} /></button><IconButton className={s.mobileRailButton} icon={Folder} label={t.folders} onClick={() => setRailOpen(!railOpen)} /></div>
      </header>
      <div className={s.libraryInterior}>
        <aside className={`${s.libraryRail} ${railOpen ? s.railOpen : ''}`} aria-hidden={!railOpen} inert={!railOpen}>
          <div className={s.railBrand}><span className={s.railBrandDot} /><span>{t.library}</span><button className={s.railClose} onClick={() => setRailOpen(false)} aria-label={t.close}><PanelLeftClose size={17} /></button></div>
          <nav aria-label={t.library}>{([['all', LayoutGrid], ['recent', Clock3], ['favorites', Star], ['trash', Trash2]] as const).map(([key, Icon]) => <button key={key} className={view === key ? s.activeNav : ''} onClick={() => goView(key)}><Icon size={18} /><span>{t[key]}</span>{key === 'all' && <small>{library.notebooks.filter(n => !n.deletedAt).length}</small>}</button>)}</nav>
          <div className={s.folderHeading}><span>{t.folders}</span></div>
          <div className={s.folderLinks}>{library.folders.filter(f => !f.parentId && folderInDivider(f)).map(f => <button data-notes-drop-section={libraryIndex!.sections.get(f.id)} data-notes-drop-folder={f.id} data-drop-active={drag.target?.valid && drag.target.folderId === f.id} key={f.id} className={view === 'folder' && folderId === f.id ? s.activeNav : ''} onClick={() => goView('folder', f.id)}><Folder size={18} style={{ color: folderColor(f) }} fill={`${folderColor(f)}20`} /><span>{f.title}</span></button>)}</div>
        </aside>
        <main className={s.libraryMain} data-selecting={selecting} data-notes-drop-section={activeDivider} data-notes-drop-folder={view === 'folder' ? folderId ?? undefined : undefined}>
          <div className={s.libraryToolbar}><div className={s.libraryTitleRow}>{view === 'folder' && <div className={s.breadcrumbs}><button data-notes-drop-section={activeDivider} onClick={() => goView('all')}>{activeDivider === 'courses' ? t.subjects : activeDivider === 'personal' ? t.personal : activeDivider === 'shared' ? st.shared : library.dividers?.find(divider => divider.id === activeDivider)?.title}</button>{breadcrumbs.map(f => <span key={f.id}><ChevronRight size={13} /><button data-notes-drop-section={libraryIndex!.sections.get(f.id)} data-notes-drop-folder={f.id} onClick={() => goView('folder', f.id)}>{f.title}</button></span>)}</div>}<h1>{view === 'folder' ? currentFolder?.title : view === 'all' ? activeDivider === 'courses' ? t.subjects : activeDivider === 'personal' ? t.personal : activeDivider === 'shared' ? st.shared : library.dividers?.find(divider => divider.id === activeDivider)?.title : t[view]}</h1><p>{view === 'trash' ? trashSchedule?.enforced ? t.trashHint.replace('{days}', plural(TRASH_DAYS, language === 'ar' ? ['يوم واحد', 'يومين', '# أيام', '# يومًا'] : ['# day', '# days'])) : t.trashHintDevice : activeDivider === 'courses' && view === 'all' ? t.courseSpaceHint : activeDivider === 'shared' && view === 'all' ? counts(shared.list.filter(item => item.kind !== 'folder' && (item.parentId ?? null) === (sharedFolder?.id ?? null)).length, 'notebooks') : counts(items.length, 'notebooks')}</p></div>
          <div className={s.searchRow}><label className={s.search}><Search size={18} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder={t.search} aria-label={t.search} />{search && <button aria-label={t.dismiss} onClick={() => setSearch('')}><X size={16} /></button>}</label><select value={sort} onChange={e => setSort(e.target.value)} aria-label={t.sort}><option value="updated">{t.updated}</option><option value="title">{t.alphabetical}</option></select></div>
            <div className={s.createActions}>{view === 'folder' && <IconButton icon={Settings2} label={t.rename} onClick={() => openDialog('folder', folderId!)} />}
              {activeDivider !== 'shared' && <button type="button" className={s.selectToggle} aria-pressed={selecting} disabled={exporting !== null || (!selecting && !selectableItems.length)} onClick={() => selecting ? endSelection() : setSelecting(true)}>{selecting ? t.cancel : t.select}</button>}
              {view !== 'trash' && (activeDivider !== 'shared' || mayAddShared) && <button className={s.primaryButton} onClick={() => setDialog({ type: 'add' })} disabled={busy}><Plus size={18} />{t.add}</button>}</div>
          </div>
          {view === 'folder' && !folderReview && currentFolder && notebookCourseId({ folderId: currentFolder.id }, library.folders) && <button type="button" className={s.primaryButton} onClick={() => openCourseHighlights(notebookCourseId({ folderId: currentFolder.id }, library.folders))}>{language === 'ar' ? 'ملف تحديدات المقرر' : 'Course highlight file'}</button>}
          {lecture && view !== 'trash' && activeDivider === 'courses' && <div className={s.lectureSuggestion}><span className={s.lectureMark} style={{ background: lecture.color || COVER_COLORS[0] }} /><div><small>{t.lecture}</small><strong>{lecture.name}</strong></div><button onClick={() => { const folder = library.folders.find(f => f.courseId === lecture.id); if (folder) goView('folder', folder.id); else { openDialog('folder'); setName(lecture.name); setCourseId(lecture.id); setColor(lecture.color || COVER_COLORS[0]); } }}>{library.folders.some(f => f.courseId === lecture.id) ? t.openCourse : t.newCourse}<ChevronRight size={16} /></button></div>}
          {(error || busy) && <div className={s.inlineNotice} role="status">{busy ? <><Loader2 size={18} className={s.spinner} />{t.importBusy}</> : <>{t[error as keyof typeof t] || t.importFailed}<IconButton icon={X} label={t.dismiss} onClick={() => setError('')} /></>}</div>}
          {(view === 'all' || view === 'folder') && !search && <section className={s.folderGrid} aria-label={t.folders}>{childFolders.map(f => {
            const course = courseIndex.get(f.courseId ?? '');
            const notebooks = (libraryIndex!.notebooks.get(f.id) ?? []).filter(note => !note.deletedAt);
            const weeklyAppointments = f.appointments?.filter(item => item.deletedAt === undefined && item.day !== undefined).length ?? 0;
            const notesCount = notebooks.filter(note => note.kind !== 'lecture').length;
            const dropActive = drag.target?.valid && drag.target.folderId === f.id;
            const FolderIcon = dropActive ? FolderOpen : Folder;
            const openFolder = () => { setFolderOptions(null); goView('folder', f.id); };
            return <motion.article key={f.id} data-notes-drop-section={libraryIndex!.sections.get(f.id)} data-notes-drop-folder={f.id} data-drop-active={dropActive} draggable={!selecting} onDragStartCapture={event => drag.startNative(event, { kind: 'folder', id: f.id })} onDragEnd={drag.cancel} data-kind={course ? 'course' : 'personal'} className={`${s.courseCard} ${drag.dragging?.id === f.id ? s.itemDragging : ''}`} style={{ '--folder-accent': folderColor(f) } as React.CSSProperties} initial={false} whileHover={reducedMotion ? undefined : { y: -4 }}
              onClick={event => {
                const target = event.target;
                if (event.defaultPrevented || !(target instanceof Element) || target.closest('button, a, input, label, [data-notes-folder-menu]')) return;
                openFolder();
              }}>
              {selecting && selectableKeys.has(`folder:${f.id}`) && selectionCheck({ kind: 'folder', id: f.id }, f.title)}
              <div className={s.courseCardTop}><span className={s.courseCardIcon}><FolderIcon size={21} strokeWidth={1.7} /></span><div className={s.cardActions}><button className={s.dragGrip} aria-label={`${t.dragItem}: ${f.title}`} title={t.dragItem} onPointerDown={event => drag.startPointer(event, { kind: 'folder', id: f.id })}><GripVertical size={17} /></button><button data-notes-folder-menu className={s.courseCardOptions} aria-label={`${t.folderOptions}: ${f.title}`} aria-expanded={folderOptions === f.id} onClick={() => setFolderOptions(folderOptions === f.id ? null : f.id)}><MoreHorizontal size={20} /></button></div></div>
              <button className={s.courseCardOpen} onClick={openFolder}>{course && <small>{t.courseFolder}</small>}<strong>{f.title}</strong></button>
              {course ? holidayCalendarReady && <CourseTimeCarousel sessions={course.sessions} holidays={holidayDays} now={now} language={language} clockFormat={clockFormat} />
                : f.appointments && <CourseTimeCarousel appointments={f.appointments} now={now} language={language} clockFormat={clockFormat} />}
              {course ? <div className={s.courseCardStats}><div><span>{course.sessions.length}</span><small>{t.weeklyLectures}</small></div><div><span>{notebooks.length - notesCount}</span><small>{t.lectureNotebooks}</small></div><div><span>{notesCount}</span><small>{t.noteNotebooks}</small></div></div>
                : (weeklyAppointments > 0 || notesCount > 0) && <div className={s.courseCardStats}>
                  {weeklyAppointments > 0 && <div><span>{weeklyAppointments}</span><small>{t.weeklyAppointments}</small></div>}
                  {notesCount > 0 && <div><span>{notesCount}</span><small>{t.noteNotebooks}</small></div>}
                </div>}
              <AnimatePresence>{folderOptions === f.id && <motion.div data-notes-folder-menu className={s.courseCardMenu} initial={reducedMotion ? false : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}><button onClick={() => { setFolderOptions(null); openDialog('folder', f.id); }}><Settings2 size={15} />{t.folderOptions}</button><button onClick={() => showMove({ kind: 'folder', id: f.id })}><Move size={15} />{t.moveItem}</button>{course && <button onClick={() => { update(old => ({ ...old, folders: old.folders.map(folder => folder.id === f.id ? { ...folder, promptAtClass: !folder.promptAtClass } : folder) })); setFolderOptions(null); }}>{f.promptAtClass ? <BellOff size={15} /> : <Bell size={15} />}{f.promptAtClass ? t.disableClassPrompt : t.enableClassPrompt}</button>}</motion.div>}</AnimatePresence>
            </motion.article>;
          })}</section>}
          {activeDivider === 'shared' && view !== 'trash' ? <SharedLibrary shared={shared} scope={scope} language={language} folderId={sharedFolder?.id ?? null} search={search} sort={sort} onFolder={id => { setSearch(''); setSharedFolderId(id); }} onOpen={id => openNotebook(id)} onSettings={openSharedSettings} onOptions={id => { shared.open(id); setShareId(id); }} />  : items.length || (view === 'folder' && folderReview) ? <section className={s.notebookGrid} aria-label={t.all}>{view === 'folder' && folderReview && <article className={s.notebookCard}><button type="button" className={organisationStyles.card} style={{ minHeight: 180, width: '100%' }} onClick={() => openCourseHighlights(folderReview.courseId)}><BookOpen size={24} /><strong>{folderReview.title}</strong><small>{language === 'ar' ? 'ملف مراجعة مرتبط بالمصدر' : 'Live source-linked review file'}</small><span className={organisationStyles.badge}>{folderReview.groups.filter(group => !group.deletedAt).map(group => group.title).join(' · ') || (language === 'ar' ? 'يمكن إنشاء المجموعات قبل إضافة التحديدات' : 'Create groups before adding highlights')}</span></button></article>}{items.map(n => <article key={n.id} draggable={!n.deletedAt && !selecting} onDragStart={event => drag.startNative(event, { kind: 'notebook', id: n.id })} onDragEnd={drag.cancel} className={`${s.notebookCard} ${drag.dragging?.id === n.id ? s.itemDragging : ''}`}>
            <button className={`${s.cover} ${n.coverImage?.src ? s.customCover : n.cover === 'none' ? s.coverPreview : s[n.cover]}`} style={{ '--cover': n.color } as React.CSSProperties} onClick={() => openNotebook(n.id)} aria-label={n.title}>
              {n.coverImage?.src ? <CoverPhoto scope={scope} cover={n.coverImage} lazy /> : n.cover === 'none' ? <PageThumbnail scope={scope} page={n.pages[0]} previewWidth={260} /> : <><div className={s.coverBinding} /><div className={s.coverLabel}><span>Haven Notes</span><strong>{n.title}</strong><i /></div><span className={s.coverFoot}>{n.pages[0]?.background ? 'PDF' : t.notes}</span></>}
            </button>
            {!!highlightEntries([n]).length && <button type="button" className={s.highlightCorner} style={{ '--highlight-flag': highlightEntries([n])[0].highlight.color } as React.CSSProperties} aria-label={`${ht.highlights}: ${n.title}`} title={ht.highlights} onClick={() => { const first = highlightEntries([n])[0]; setHighlightJump({ notebookId: n.id, pageId: first.page.id, highlightId: first.highlight.id, token: Date.now() }); openNotebook(n.id); }}><span />{new Set(highlightEntries([n]).map(entry => entry.highlight.category)).size > 1 && <small>{new Intl.NumberFormat(language).format(new Set(highlightEntries([n]).map(entry => entry.highlight.category)).size)}</small>}</button>}
            <div className={s.notebookMeta}><div><button onClick={() => openNotebook(n.id)}><strong>{n.title}</strong></button><span>{counts(n.pages.length, 'pages')}<i />{new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }).format(n.updatedAt)}</span></div>{n.deletedAt ? null : <div className={s.cardActions}><button className={s.dragGrip} aria-label={`${t.dragItem}: ${n.title}`} title={t.dragItem} onPointerDown={event => drag.startPointer(event, { kind: 'notebook', id: n.id })}><GripVertical size={17} /></button><IconButton icon={MoreHorizontal} label={`${t.rename}: ${n.title}`} onClick={() => openDialog('note', n.id)} /></div>}</div>
            {!!n.deletedAt && !selecting && <button type="button" className={s.trashRestore} onClick={() => update(old => restoreNotebooks(old, [n.id]))}><RefreshCw size={15} />{t.restore}</button>}
            {!!n.deletedAt && <dl className={s.trashDetails}>
              <div><dt>{t.trashedFrom}</dt><dd>{(() => { const place = libraryIndex!.folders.get(n.folderId ?? ''); return place ? folderPath(place) : sections.find(section => section.id === (n.dividerId ?? 'personal'))?.title ?? t.personal; })()}</dd></div>
              <div><dt>{t.trashedOn}</dt><dd>{new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(n.deletedAt)}</dd></div>
              {trashSchedule?.enforced && trashSchedule.purgeAfter[n.id] > 0 && <div><dt>{t.purgesOn}</dt><dd>{new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(trashSchedule.purgeAfter[n.id])}</dd></div>}
            </dl>}
            {selecting && selectableKeys.has(`notebook:${n.id}`) && selectionCheck({ kind: 'notebook', id: n.id }, n.title)}
            {!n.deletedAt && <button className={`${s.favoriteButton} ${n.starred ? s.isFavorite : ''}`} aria-label={n.starred ? t.removeFavorite : t.addFavorite} aria-pressed={n.starred} onClick={() => setNotebook({ ...n, starred: !n.starred })}><Star size={17} fill={n.starred ? 'currentColor' : 'none'} /></button>}
          </article>)}</section> : (childFolders.length && view === 'all' && !search) ? null : <div className={s.emptyState}><div className={s.emptyPaper}><PenLine /></div><h2>{search ? t.noResults : view === 'folder' ? t.folderEmpty : view === 'trash' ? t.trash : t.empty}</h2>{!search && view !== 'trash' && <p>{t.emptySub}</p>}</div>}
          {selectionBar}
        </main>
      </div>
      </div>
      </div>
      <input hidden ref={fileInput} type="file" accept="application/pdf,.pdf" onChange={e => void doImport(e.target.files?.[0])} />
      <input hidden ref={libraryImageInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { void doImport(e.target.files?.[0]); e.target.value = ''; }} />
    </>}
    <input hidden type="file" accept="application/pdf,.pdf" onChange={e => { void doImport(e.target.files?.[0], true); e.target.value = ''; }} ref={newTabPdfInput} />
    <input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { void doImport(e.target.files?.[0], true); e.target.value = ''; }} ref={newTabImageInput} />
    <Modal tone={modalTone} wide open={collectionCourseId !== null} onClose={() => setCollectionCourseId(null)} title={language === 'ar' ? 'ملف تحديدات المقرر' : 'Course highlight file'}>{() => collectionCourseId && <CourseHighlights initialGroupId={requestedHighlightGroup} library={library} courseId={collectionCourseId} courseName={courses.find(course => course.id === collectionCourseId)?.name ?? ''} darkMode={appearance === 'black' ? 'black' : darkMode} scope={scope} language={language} readOnly={historicalReadOnly || !!cloudPreview} onChange={update} onSource={entry => { setHighlightJump({ notebookId: entry.notebook.id, pageId: entry.page.id, highlightId: entry.highlight.id, token: Date.now() }); setCollectionCourseId(null); openNotebook(entry.notebook.id); }} />}</Modal>
    <Modal tone={modalTone} open={highlightCollection !== null} onClose={() => setHighlightCollection(null)} title={ht.collections}>{() => <>
      <div dir={language === 'ar' ? 'rtl' : 'ltr'} className={s.highlightCollection}>
        <div className={s.dialogActions}>{courses.map(course => <button type="button" key={course.id} onClick={() => { setHighlightCollection(null); openCourseHighlights(course.id); }}>{course.name}</button>)}</div>
        <label className={s.studyFilter}><select aria-label={ht.category} value={highlightCollection ?? ''} onChange={event => setHighlightCollection(event.target.value)}><option value="">{ht.all}</option>{[...new Set(highlightEntries(library.notebooks).map(entry => entry.highlight.category))].map(category => <option key={category}>{category}</option>)}</select></label>
        <HighlightList entries={highlightEntries(library.notebooks).filter(entry => !highlightCollection || entry.highlight.category === highlightCollection).sort((a,b) => a.highlight.collectionOrder - b.highlight.collectionOrder)} scope={scope} language={language} collection locked={historicalReadOnly || !!cloudPreview} onOpen={entry => { setHighlightJump({ notebookId: entry.notebook.id, pageId: entry.page.id, highlightId: entry.highlight.id, token: Date.now() }); setHighlightCollection(null); changeSplitCount(1); openNotebook(entry.notebook.id); }} onOrder={entries => {
          if (historicalReadOnly || cloudPreview) return;
          update(old => ({ ...old, notebooks: reorderHighlightEntries(old.notebooks, entries, 'collectionOrder') }));
        }} />
      </div>
    </>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'settings'} onClose={() => setDialog(null)} title={t.notesSettings}>{() => <><div className={s.notesSettings}>
      <section><SettingChoices label={t.notesAppearance} kind="appearance" value={appearance} options={[{ value: 'auto', label: t.auto }, { value: 'light', label: t.light }, { value: 'dark', label: t.dark }, { value: 'black', label: t.black }]} onChange={changeAppearance} /><p className={s.settingsHint}>{t.appearanceHint}</p></section>
      <section><h3>{t.openingDocuments}</h3>
        <label className={s.toggle}><span><SettingDiagram kind="tabs" /><span className={s.toggleText}><strong>{t.openAsTabs}</strong></span></span><input type="checkbox" checked={openOptions.openAsTabs} onChange={event => changeOpenOption('openAsTabs', event.target.checked)} /></label>
        <label className={s.toggle}><span><SettingDiagram kind="import" /><span className={s.toggleText}><strong>{t.autoOpenImport}</strong></span></span><input type="checkbox" checked={openOptions.autoOpenImport} onChange={event => changeOpenOption('autoOpenImport', event.target.checked)} /></label>
      </section>
      <section><SettingChoices label={t.defaultPageDirection} kind="direction" value={defaultDirection} options={[{ value: 'vertical', label: t.vertical }, { value: 'horizontal', label: t.horizontal }]} onChange={changeDefaultDirection} /></section>
      <section><SettingChoices label={t.timeFormat} kind="clock" value={clockFormat} options={[{ value: '12', label: t.hours12 }, { value: '24', label: t.hours24 }]} onChange={changeClockFormat} /></section>
      <section><HaviNotesPanel scope={scope} language={language} /></section>
    </div></>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'add'} onClose={() => setDialog(null)} title={t.add}>{() => <><div className={s.form}><button className={s.optionButton} onClick={() => openDialog('note')}><BookOpen size={20} />{t.newNote}</button>{(activeDivider !== 'shared' || shared.foldersAvailable) && <button className={s.optionButton} onClick={() => openDialog('folder')}><Folder size={20} />{t.newFolder}</button>}<button className={s.optionButton} onClick={() => { setDialog(null); fileInput.current?.click(); }}><FileText size={20} />{t.importPdf}</button><button className={s.optionButton} onClick={() => { setDialog(null); libraryImageInput.current?.click(); }}><Upload size={20} />{t.importImageNotebook}</button></div></>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'newTab'} onClose={() => setDialog(null)} title={t.newTab}>{() => <><div className={s.form}><button className={s.optionButton} onClick={() => openDialog('note')}><BookOpen size={20} />{t.newNote}</button><button className={s.optionButton} onClick={() => { setDialog(null); newTabPdfInput.current?.click(); }}><FileText size={20} />{t.importPdf}</button><button className={s.optionButton} onClick={() => { setDialog(null); newTabImageInput.current?.click(); }}><Upload size={20} />{t.importImageTab}</button></div></>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'divider' || dialog?.type === 'editDivider'} onClose={() => setDialog(null)} title={dialog?.type === 'editDivider' ? t.editDivider : t.newDivider}>{() => <><form className={s.form} onSubmit={event => { event.preventDefault(); submit(); }}><p className={s.formHint}>{t.dividerHint}</p><label>{t.title}<input autoFocus maxLength={40} value={dividerName} onChange={event => setDividerName(event.target.value)} placeholder={t.dividerName} required /></label><button className={s.primaryButton} type="submit" disabled={!dividerName.trim()}>{dialog?.type === 'editDivider' ? t.save : t.create}</button>{dialog?.type === 'editDivider' && <button className={s.danger} type="button" onClick={() => setDialog({ type: 'removeDivider', id: dialog.id })}>{t.removeDivider}</button>}</form></>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'removeDivider'} onClose={() => setDialog(null)} title={t.removeDivider}>{() => <><p>{t.removeDividerHint}</p><div className={s.dialogActions}><button onClick={() => setDialog(null)}>{t.cancel}</button><button className={s.dangerButton} onClick={() => { const id = dialog?.id; if (id) update(old => ({ ...old, dividers: old.dividers?.filter(divider => divider.id !== id), folders: old.folders.map(folder => folder.dividerId === id ? { ...folder, dividerId: 'personal' } : folder), notebooks: old.notebooks.map(note => note.dividerId === id ? { ...note, dividerId: 'personal' } : note) })); setActiveDivider('personal'); setExpandedDivider(null); goView('all'); setDialog(null); }}>{t.confirm}</button></div></>}</Modal>
    <Modal tone={modalTone} open={!!classPrompt && !suppressClassPrompts} onClose={() => setClassPrompt(null)} title={t.classPromptTitle}>{() => <><div className={s.form}><p>{t.classPromptText.replace('{course}', classPrompt?.courseName ?? '')}</p><div className={s.dialogActions}><button onClick={() => setClassPrompt(null)}>{t.classPromptLater}</button><button className={s.primaryButton} onClick={() => { if (classPrompt) { setActiveDivider('courses'); goView('folder', classPrompt.folderId); } setClassPrompt(null); }}>{t.openCourse}</button></div></div></>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'note' || dialog?.type === 'folder' || dialog?.type === 'sharedSettings'} onClose={() => { if (!sharedSaving) setDialog(null); }} title={dialog?.type === 'sharedSettings' ? t.customCover : dialog?.id ? t.rename : dialog?.type === 'note' ? t.newNote : t.newFolder}>{() => <>
      <form className={s.form} onSubmit={e => { e.preventDefault(); void submit(); }}>{dialog?.type !== 'sharedSettings' && <p className={s.formHint}>{dialog?.type === 'note' ? t.newDocumentHint : t.newFolderHint}</p>}
        {dialog?.type !== 'sharedSettings' && <label>{t.title}<input autoFocus maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder={dialog?.type === 'note' ? t.untitled : t.folderName} required={dialog?.type !== 'note'} /></label>}
        {dialog?.type !== 'sharedSettings' && <><label>{t.color}</label><div className={s.colorChoices}>{COVER_COLORS.map(c => <button key={c} type="button" className={`${s.swatch} ${c === color ? s.selectedSwatch : ''}`} style={{ '--swatch': c } as React.CSSProperties} aria-label={`${t.color} ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} />)}<NoteColorButton label={t.color} value={color} language={language} onChange={setColor} /></div></>}
        {(dialog?.type === 'sharedSettings' || dialog?.type === 'note' && (activeDivider !== 'shared' || shared.foldersAvailable || dialog.id)) && <section className={s.coverImageSettings} aria-label={t.customCover}>
          <input hidden ref={coverInput} type="file" accept=".jpg,.jpeg,image/jpeg,image/png,image/webp" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void pickCover(file); }} />
          <button type="button" className={s.coverImagePicker} data-custom={!!coverImage?.src}
            disabled={coverBusy || sharedSaving} aria-busy={coverBusy} onClick={() => coverInput.current?.click()}>
            <span className={s.coverImageFrame}>
              {coverImage?.src && <CoverPhoto scope={scope} cover={coverImage} draft={coverDetail} className={s.coverImageSample}
                sharedId={dialog?.type === 'sharedSettings' ? dialog.id : undefined} loadShared={shared.loadCover} />}
              {(!coverImage?.src || coverBusy) && <span className={s.coverImageGlyph}>{coverBusy ? <Loader2 size={23} className={s.spinner} /> : <ImagePlus size={23} />}</span>}
            </span>
            <span className={s.coverImageAction}>{coverImage?.src && <ImageUp size={16} aria-hidden />}{coverImage?.src ? t.changeCoverImage : t.chooseCoverImage}</span>
          </button>
          {coverImage?.src && <button type="button" className={s.coverImageRemove} disabled={coverBusy || sharedSaving} onClick={event => {
            setCoverImage({ src: null, updatedAt: Math.max(Date.now(), coverImage.updatedAt + 1) });
            if (dialog?.type === 'sharedSettings') setSharedCoverEdited(true);
            setCoverDetail(undefined);
            setCoverError(false);
            event.currentTarget.parentElement?.querySelector('button')?.focus();
          }}><Trash2 size={15} aria-hidden />{t.removeCoverImage}</button>}
          {coverError && <p role="alert" className={s.formHint}>{t.invalidImage}</p>}
        </section>}
        {dialog?.type === 'note' ? <>
          <SettingChoices label={t.notebookType} kind="type" value={notebookKind} options={[{ value: 'lecture', label: t.lectureNotebook }, { value: 'note', label: t.noteNotebook }]} onChange={setNotebookKind} />
          {activeDivider !== 'shared' && <StudyCoverage key={dialog.id ?? draftStudyPageId} note={library.notebooks.find(note => note.id === dialog.id) ?? { pages: [{ id: draftStudyPageId }] } as Notebook} course={courses.find(course => course.id === notebookCourseId({ folderId: targetFolder }, library.folders))} language={language} value={studyCoverageDraft} options={library.notebooks.flatMap(note => note.studyCoverage ?? [])} onChange={setStudyCoverageDraft} onValidityChange={setStudyCoverageValid} />}
          <SettingChoices label={t.cover} kind="cover" value={cover} options={(['linen', 'minimal', 'arch', 'none'] as const).map(value => ({ value, label: t[value] }))} onChange={setCover} color={color}/>
          {cover === 'none' && !coverImage?.src && <><p className={s.formHint}>{t.coverPreviewHint}</p>{dialog.id && <div className={s.coverSample}><PageThumbnail scope={scope} page={library.notebooks.find(item => item.id === dialog.id)!.pages[0]} previewWidth={220} /></div>}</>}
          {!dialog.id && <><SettingChoices label={t.paper} kind="paper" value={paper} options={PAPER_STYLES.map(value => ({ value, label: t[value] }))} onChange={setPaper} /></>}
          {activeDivider !== 'shared' && <><label>{t.section}<select value={targetSection} onChange={event => { setTargetSection(event.target.value); setTargetFolder(null); }}><option value="courses">{t.subjects}</option><option value="personal">{t.personal}</option>{library.dividers?.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
          <label>{t.moveTo}<select value={targetFolder ?? ''} onChange={e => setTargetFolder(e.target.value || null)}><option value="">{t.noFolder}</option>{library.folders.filter(item => libraryIndex!.sections.get(item.id) === targetSection).map(f => <option key={f.id} value={f.id}>{f.title}</option>)}</select></label></>}
          <details className={s.notebookPreferences}><summary>{t.notebookSettings}</summary><div className={s.form}>
            <SettingChoices label={t.pageDirection} kind="direction" value={directionDraft} options={[{ value: 'vertical', label: t.vertical }, { value: 'horizontal', label: t.horizontal }]} onChange={setDirectionDraft} />
            <SettingChoices label={t.toolbarPosition} kind="dock" value={documentDraft.toolbarPosition} options={[{ value: 'top', label: t.top }, { value: 'bottom', label: t.bottom }, { value: 'left', label: t.left }, { value: 'right', label: t.right }]} onChange={value => setDocumentDraft(current => ({ ...current, toolbarPosition: value }))} />
            <label className={s.toggle}><span><SettingDiagram kind="pageNumber" />{t.showPageNumbers}</span><input type="checkbox" checked={documentDraft.showPageNumbers} onChange={event => setDocumentDraft(current => ({ ...current, showPageNumbers: event.target.checked }))} /></label>
            <label className={s.toggle}><span><SettingDiagram kind="status" />{t.showStatusBar}</span><input type="checkbox" checked={documentDraft.showStatusBar !== false} onChange={event => setDocumentDraft(current => ({ ...current, showStatusBar: event.target.checked }))} /></label>
            <label className={s.toggle}><span><SettingDiagram kind="recenter" /><span className={s.toggleText}><strong>{t.fullscreenFitWidth}</strong><small>{t.fullscreenFitWidthHint}</small></span></span><input type="checkbox" checked={documentDraft.fullscreenFitWidth !== false} onChange={event => setDocumentDraft(current => ({ ...current, fullscreenFitWidth: event.target.checked }))} /></label>
            <label className={s.toggle}><span><SettingDiagram kind="lock" />{t.lockDocument}</span><input type="checkbox" checked={documentDraft.locked} onChange={event => setDocumentDraft(current => ({ ...current, locked: event.target.checked }))} /></label>
            <label className={s.toggle}><span><SettingDiagram kind="favorite" />{t.favorites}</span><input type="checkbox" checked={starredDraft} onChange={event => setStarredDraft(event.target.checked)} /></label>
          </div></details>
        </> : dialog?.type === 'folder' && activeDivider !== 'shared' && <>
          <label>{t.course}<select value={courseId ?? ''} onChange={e => setCourseId(e.target.value || null)}><option value="">{t.noCourse}</option>{courses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          {!courseId && <FolderAppointmentSettings appointments={folderAppointments} language={language} onChange={setFolderAppointments} />}
        </>}
        <button className={s.primaryButton} type="submit" disabled={coverBusy || sharedSaving || (dialog?.type !== 'note' && !name.trim())}>{sharedSaving ? <Loader2 size={16} className={s.spinner} /> : dialog?.id ? t.save : t.create}</button>
        {sharedActionError && <p role="alert" className={s.formHint}>{st.failed}</p>}
        {dialog?.id && dialog.type === 'note' && <div className={s.manageActions}>{shared.available && <button type="button" onClick={() => { setShareId(dialog.id!); setDialog(null); }}><Users size={16} />{st.share}</button>}<button type="button" onClick={() => showMove({ kind: 'notebook', id: dialog.id! })}><Move size={16} />{t.moveItem}</button><button type="button" onClick={() => duplicate(dialog.id!)}><FileText size={16} />{t.duplicate}</button><button type="button" onClick={() => void exportCurrent(dialog.id!)}><Download size={16} />{t.export}</button><button type="button" className={s.danger} onClick={() => trash(dialog.id!)}><Trash2 size={16} />{t.moveTrash}</button></div>}
        {dialog?.id && dialog.type === 'folder' && <div className={s.manageActions}><button type="button" onClick={() => showMove({ kind: 'folder', id: dialog.id! })}><Move size={16} />{t.moveItem}</button><button type="button" className={s.danger} onClick={() => setDialog({ type: 'removeFolder', id: dialog.id })}>{t.deleteFolder}</button></div>}
      </form>
    </>}</Modal>
    <Modal tone={modalTone} open={!!moveItems} onClose={() => setMoveItems(null)} title={t.moveItem}>{() => <>
      <div className={s.form}><p className={s.formHint}>{t.moveHint}</p><label>{t.section}<select value={moveDestination.dividerId} onChange={event => setMoveDestination({ dividerId: event.target.value, folderId: null })}>{sections.map(section => <option key={section.id} value={section.id}>{section.title}</option>)}</select></label>
        <div className={s.destinationList} role="group" aria-label={t.destination}>
          <button type="button" aria-pressed={!moveDestination.folderId} onClick={() => setMoveDestination(current => ({ ...current, folderId: null }))}><BookOpen size={18} /><span>{sections.find(section => section.id === moveDestination.dividerId)?.title}</span></button>
          {library.folders.filter(folder => libraryIndex!.sections.get(folder.id) === moveDestination.dividerId).sort((a, b) => folderPath(a).localeCompare(folderPath(b), language)).map(folder => <button type="button" key={folder.id} aria-pressed={moveDestination.folderId === folder.id} disabled={!!moveItems && !moveItems.every(item => canMoveLibraryItem(library, item, { dividerId: moveDestination.dividerId, folderId: folder.id }))} onClick={() => setMoveDestination(current => ({ ...current, folderId: folder.id }))}><Folder size={18} /><span>{folderPath(folder)}</span></button>)}
        </div>{!!moveItems?.some(item => item.kind === 'folder') && <p className={s.formHint}>{t.moveBlockedHint}</p>}<button className={s.primaryButton} disabled={!moveItems || !moveItems.every(item => canMoveLibraryItem(library, item, moveDestination))} onClick={() => { if (moveItems) { update(old => moveLibraryItems(old, moveItems, moveDestination)); setMoveItems(null); setMoveAnnouncement(t.moved); endSelection(); } }}>{t.moveHere}</button>
      </div>
    </>}</Modal>
    <ShareDialog open={!!shareId} onClose={() => setShareId(null)} note={shareNote} shared={shared} language={language} modalTone={modalTone} displayName={profileName}
      onShared={note => update(old => ({ ...old, notebooks: old.notebooks.map(n => n.id === note.id ? purgedNotebook(n, Date.now()) : n) }))}
      onSaveCopy={note => update(old => ({ ...old, notebooks: [...old.notebooks, { ...copyNotebook(note, { title: note.title }), folderId: null, dividerId: 'personal', deletedAt: null, starred: false }] }))}
      onGone={closeTab} />
    <span className={s.screenReaderStatus} role="status">{moveAnnouncement}</span>
    {drag.point && drag.dragging && createPortal(<div className={s.libraryDragGhost} style={{ left: drag.point.x + 18, top: drag.point.y + 14 }}><FolderOpen size={20} /><span>{drag.target?.valid ? t.dragToFolder : t.moveItem}</span></div>, document.body)}
    <Modal tone={modalTone} open={dialog?.type === 'removeFolder'} onClose={() => setDialog(null)} title={t.deleteFolder}>{() => <><p>{t.folderDeleteHint}</p><div className={s.dialogActions}><button onClick={() => setDialog(null)}>{t.cancel}</button><button className={s.dangerButton} onClick={() => { const folder = library.folders.find(f => f.id === dialog?.id); if (folder) { update(old => removeLibraryFolder(old, folder.id)); goView('all'); } setDialog(null); }}>{t.confirm}</button></div></>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'bulkDelete'} onClose={() => setDialog(null)} title={t.bulkDeleteTitle}>{() => <><p>{t.bulkDeleteHint}</p><div className={s.dialogActions}><button onClick={() => setDialog(null)}>{t.cancel}</button><button className={s.dangerButton} onClick={() => { update(old => trashLibraryItems(old, selectedItems)); selectedItems.forEach(item => { if (item.kind === 'notebook') closeTab(item.id); }); setDialog(null); endSelection(); }}>{t.confirm}</button></div></>}</Modal>
    <Modal tone={modalTone} open={dialog?.type === 'info'} onClose={() => setDialog(null)} title={t.deviceStorage}>{() => <><div className={s.form}><HardDrive size={28} /><p>{cloudStatus === 'off' ? t.localHint : t.cloudHint}</p>{cloudStatus === 'error' && <p className={s.formHint}>{notesLibraryTooLarge(cloudError) ? t.cloudTooLarge : cloudLabel}</p>}<p className={s.formHint}>{preview ? t.localVersion : 'Haven Notes'}</p>{cloudStatus !== 'off' && <NotesCloudHistory scope={scope} language={language} t={t} disabled={status !== 'saved' || cloudStatus === 'syncing'} onRestore={restoreCloud} />}</div></>}</Modal>
  </div>;
}
function PenLine() { return <><span /><span /><span /><BookOpen size={27} strokeWidth={1.2} /></>; }
