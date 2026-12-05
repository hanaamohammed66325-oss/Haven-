"use client";

import { createContext, createElement, useContext, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { bindNotesPreferences, announceNotesPreferences, migrateNotesToolPreferences } from './notesPreferences';
import { patchToolPreferences } from './toolPreferences';
import { accountDataChanging, currentDataGeneration, onAccountDataQuiesce } from "../accountReset";
import { emptyLibrary, type NoteElement, type Notebook, type NotePage, type NotesLibrary } from "./types";
import { loadLibrary, NotesConflictError, NotesStorageError, saveLibraryWithRecovery, validateNotesLibrary, type LocalLibrarySaveResult } from "./storage";
import { coalesceCourseFolders, foldDuplicates, mergeLibraries } from "./mergeCloudLibraries";
import { notesCloudQuietDelay, notesCloudRetryDelay, cloudSyncAvailable, mergeNotesConflict, restoreNotesBackup, syncNotes, type NotesCloudBackup, type NotesCloudStatus } from "./cloudSync";

export type NotesLibraryStatus = "loading" | "saved" | "saving" | "error" | "conflict";

export interface UseNotesLibraryResult {
  library: NotesLibrary | null;
  cloudPreview: NotesLibrary | null;
  update: (change: LibraryChange, inkNotebookId?: string) => void;
  status: NotesLibraryStatus;
  error: string | null;
  retry: () => void;
  cloudStatus: NotesCloudStatus;
  cloudError: string | null;
  resolveCloud: () => void;
  restoreCloud: (backup: NotesCloudBackup) => void;
}

/**
 * Updates are immutable: return a fresh library/root for changed data and
 * preserve references for untouched folders, notebooks, pages and points.
 * The hook keeps that structural sharing through its pending snapshot.
 */
type LibraryChange = (current: NotesLibrary) => NotesLibrary;
type ErrorPhase = "load" | "save" | null;

interface ScopeSession {
  scope: string;
  active: boolean;
  loaded: boolean;
  baseRevision: number;
  library: NotesLibrary | null;
  pending: NotesLibrary | null;
  queuedChanges: LibraryChange[];
  saving: NotesLibrary | null;
  inkNotebooks: Set<string>;
  exitInk: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  conflict: boolean;
  saveBlocked: boolean;
  retryable: boolean;
  errorPhase: ErrorPhase;
  lastError: unknown;
  reload: (() => void) | null;
  cloudTimer: ReturnType<typeof setTimeout> | null;
  cloudPromise: Promise<void> | null;
  manualCloud: boolean;
  cloudConflicts: number;
  cloudFailures: number;
  cloudDue: number;
  /** The library as last saved or loaded here: the shared starting point when another tab saved first. */
  durable: NotesLibrary | null;
  /** The account is not offered cloud sync; stop asking until the page reloads. */
  cloudOff: boolean;
  /** Tells other windows of this scope on the same device that a newer copy was saved. */
  channel: BroadcastChannel | null;
}

/** Other windows of the same scope load the saved copy themselves; the message only names its revision. */
const pageHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
function announce(session: ScopeSession, revision: number) {
  try { session.channel?.postMessage({ revision }); } catch { /* closed while the window unloads */ }
}

function localLibrary(value: NotesLibrary, revision: number): NotesLibrary {
  if (
    value === null ||
    typeof value !== "object" ||
    value.schema !== 1 ||
    !Array.isArray(value.folders) ||
    !Array.isArray(value.notebooks)
  ) {
    throw new TypeError("The Notes update did not return a compatible library.");
  }
  return { ...value, schema: 1, revision, folders: value.folders, notebooks: value.notebooks };
}

type InkExitPage = Omit<NotePage, "elements"> & { elements: (NoteElement | string)[] };
type InkExitNotebook = Omit<Notebook, "pages" | "pageTrash" | "coverImage"> & {
  pages: (InkExitPage | string)[];
  pageTrash?: Notebook["pageTrash"] | "saved";
  coverImage?: Notebook["coverImage"] | "saved";
};
type InkExit = {
  generation: number | null;
  notebooks: { before?: InkExitNotebook; saving?: InkExitNotebook; after: InkExitNotebook }[];
};

const inkExitKey = (scope: string) => "haven-notes:ink-exit:" + scope;
const inkExitGeneration = (scope: string) =>
  scope.startsWith("account:") ? currentDataGeneration(scope.slice(8)) : null;

function compactInkNotebook(note: Notebook, variants: (Notebook | undefined)[]): InkExitNotebook {
  const pageVariants = variants.map(variant => new Map(variant?.pages.map(page => [page.id, page])));
  const pages = note.pages.map(page => {
    const others = pageVariants.map(variant => variant.get(page.id));
    if (others.every(other => other === page)) return page.id;
    const elements = others.map(other => new Map(other?.elements.map(element => [element.id, element])));
    return { ...page, elements: page.elements.map(element =>
      elements.every(items => items.get(element.id) === element) ? element.id : element) };
  });
  return {
    ...note,
    pages,
    pageTrash: variants.every(variant => variant?.pageTrash === note.pageTrash) ? "saved" : note.pageTrash,
    coverImage: variants.every(variant => variant?.coverImage === note.coverImage) ? "saved" : note.coverImage,
  };
}

function expandInkNotebook(note: InkExitNotebook, saved?: Notebook): Notebook {
  const pages = new Map(saved?.pages.map(page => [page.id, page]));
  return {
    ...note,
    pageTrash: note.pageTrash === "saved" ? saved?.pageTrash : note.pageTrash,
    coverImage: note.coverImage === "saved" ? saved?.coverImage : note.coverImage,
    pages: note.pages.flatMap(page => {
      if (typeof page === "string") {
        const existing = pages.get(page);
        return existing ? [existing] : [];
      }
      const elements = new Map(pages.get(page.id)?.elements.map(element => [element.id, element]));
      return [{ ...page, elements: page.elements.flatMap(element =>
        typeof element === "string" ? elements.get(element) ?? [] : element) }];
    }),
  };
}

// This temporary checkpoint belongs to this browser tab. IndexedDB remains the
// library of record. Capture only unsaved editor changes, outside the ink loop.
function checkpointExitInk(session: ScopeSession): boolean {
  if (!session.inkNotebooks.size || !session.library || accountDataChanging()) return false;
  const generation = inkExitGeneration(session.scope);
  if (session.scope.startsWith("account:") && generation === null) return false;
  const notebooks: InkExit["notebooks"] = [];
  for (const id of session.inkNotebooks) {
    const after = session.library.notebooks.find(note => note.id === id);
    if (!after || after.deletedAt !== null) continue;
    const before = session.durable?.notebooks.find(note => note.id === id);
    const saving = session.saving?.notebooks.find(note => note.id === id) ?? before;
    if (after === before && after === saving) continue;
    const variants = [before, saving, after];
    notebooks.push({
      before: before && compactInkNotebook(before, variants),
      saving: saving && saving !== before ? compactInkNotebook(saving, variants) : undefined,
      after: compactInkNotebook(after, variants),
    });
  }
  if (!notebooks.length) return false;
  try {
    const checkpoint = JSON.stringify({ generation, notebooks } satisfies InkExit);
    sessionStorage.setItem(inkExitKey(session.scope), checkpoint);
    session.exitInk = checkpoint;
    return true;
  } catch {
    return false;
  }
}

function clearExitInk(session: ScopeSession) {
  const checkpoint = session.exitInk;
  session.exitInk = null;
  if (!checkpoint) return;
  try {
    const key = inkExitKey(session.scope);
    if (sessionStorage.getItem(key) === checkpoint) sessionStorage.removeItem(key);
  } catch { /* browser storage is unavailable */ }
}

function recoverExitInk(session: ScopeSession, loaded: NotesLibrary): NotesLibrary {
  if (accountDataChanging()) return loaded;
  try {
    const raw = sessionStorage.getItem(inkExitKey(session.scope));
    if (!raw) return loaded;
    session.exitInk = raw;
    const checkpoint: InkExit = JSON.parse(raw);
    if (checkpoint.generation !== inkExitGeneration(session.scope)
      || (session.scope.startsWith("account:") && checkpoint.generation === null)) {
      clearExitInk(session);
      return loaded;
    }
    const savedById = new Map(loaded.notebooks.map(note => [note.id, note]));
    const nextById = new Map(savedById);
    const recoveredIds: string[] = [];
    for (const { before, saving, after } of checkpoint.notebooks) {
      const saved = savedById.get(after.id);
      if (saved ? saved.deletedAt !== null || saved.purgedAt !== undefined : !!before) continue;
      const local = expandInkNotebook(after, saved);
      const savedValue = saved && JSON.stringify(saved);
      if (savedValue === JSON.stringify(local)) continue;
      // One previous write may finish between capturing the checkpoint and reload.
      const inFlight = saving && expandInkNotebook(saving, saved);
      const base = inFlight && JSON.stringify(inFlight) === savedValue
        ? inFlight : before && expandInkNotebook(before, saved);
      // A later write may have reached the same stroke from another tab.
      // Use the Notes merge for both versions, with that newer edit first.
      const merged = saved ? mergeLibraries(
        { ...loaded, notebooks: base ? [base] : [] },
        { ...loaded, notebooks: [saved.updatedAt > local.updatedAt ? saved : local] },
        { ...loaded, notebooks: [saved.updatedAt > local.updatedAt ? local : saved] },
      ).notebooks.find(note => note.id === after.id) : local;
      if (!merged || JSON.stringify(merged) === savedValue) continue;
      nextById.set(after.id, merged);
      recoveredIds.push(after.id);
    }
    if (!recoveredIds.length) {
      clearExitInk(session);
      return loaded;
    }
    const recovered = { ...loaded, notebooks: [...nextById.values()] };
    validateNotesLibrary(recovered);
    for (const id of recoveredIds) session.inkNotebooks.add(id);
    return recovered;
  } catch {
    clearExitInk(session);
    return loaded;
  }
}

function errorText(error: unknown): string {
  if (error instanceof NotesConflictError) return error.message;
  if (error instanceof NotesStorageError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Notes storage failed.";
}

function transientError(error: unknown): boolean {
  if (error instanceof NotesConflictError) return false;
  if (error instanceof NotesStorageError) return error.code === "unavailable" || error.code === "blocked" || error.code === "failed";
  const name = error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name) : "";
  return ["AbortError", "QuotaExceededError", "TimeoutError", "UnknownError"].includes(name);
}

const NotesSessionContext = createContext<{ scope: string; value: UseNotesLibraryResult } | null>(null);

/** One account-owned session starts at app entry and survives Notes navigation. */
export function NotesSessionProvider({ scope, children }: { scope: string; children: ReactNode }) {
  const value = useOwnedNotesLibrary(scope);
  return createElement(NotesSessionContext.Provider, { value: { scope, value } }, children);
}

export function useNotesLibrary(scope: string): UseNotesLibraryResult {
  const shared = useContext(NotesSessionContext);
  const matching = shared?.scope === scope;
  const isolated = useOwnedNotesLibrary(scope, !matching);
  return matching ? shared.value : isolated;
}

function useOwnedNotesLibrary(scope: string, enabled = true): UseNotesLibraryResult {
  const sessionRef = useRef<ScopeSession | null>(null);
  const [library, setLibrary] = useState<NotesLibrary | null>(null);
  const [cloudPreview, setCloudPreview] = useState<NotesLibrary | null>(null);
  const [status, setStatus] = useState<NotesLibraryStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [cloudStatus, setCloudStatus] = useState<NotesCloudStatus>("off");
  const [cloudError, setCloudError] = useState<string | null>(null);

  const isCurrent = useCallback((session: ScopeSession): boolean => {
    return session.active && sessionRef.current === session;
  }, []);

  const setSessionLibrary = useCallback((session: ScopeSession, next: NotesLibrary) => {
    session.library = next;
    if (isCurrent(session)) setLibrary(next);
  }, [isCurrent]);

  /** A newer saved copy (another window's save, or a cloud round) is shown at once, unless this
   * window still has edits of its own to save: that save meets the newer revision and merges it in. */
  const adoptNewer = useCallback((session: ScopeSession, saved: NotesLibrary): boolean => {
    if (!session.loaded || saved.revision <= session.baseRevision) return true;
    if (session.pending || session.saving || session.queuedChanges.length > 0 || session.conflict || accountDataChanging()) return false;
    session.baseRevision = saved.revision;
    session.durable = saved;
    setSessionLibrary(session, saved);
    return true;
  }, [setSessionLibrary]);

  const adoptCommitted = useCallback((session: ScopeSession, metadata: NotesLibrary) => {
    // This callback only receives a successfully committed snapshot. Release
    // the short commit fence now, before any background network work.
    session.baseRevision = metadata.revision;
    session.durable = metadata;
    let next = metadata;
    for (const change of session.queuedChanges) next = localLibrary(change(next), metadata.revision);
    session.queuedChanges = [];
    session.loaded = true;
    setSessionLibrary(session, next);
    session.pending = next === metadata ? null : next;
    if (session.pending) {
      if (session.active) scheduleSave(session, 0); else flushSave(session, true);
    }
    announce(session, metadata.revision);
    if (isCurrent(session)) { setCloudPreview(null); setStatus(session.pending ? 'saving' : 'saved'); }
  }, [isCurrent, setSessionLibrary]);

  const scheduleCloud = useCallback((session: ScopeSession, delay = 600, allowDownload = true) => {
    if (!session.active || session.manualCloud || session.cloudOff || !cloudSyncAvailable(session.scope)) return;
    const due = Date.now() + delay;
    if (session.cloudTimer !== null) {
      // Keep the first autosync deadline while writing continues. Explicit
      // refreshes can still bring it forward and request remote changes, and a
      // new save never waits behind a slow retry.
      if (delay !== 0 && due >= session.cloudDue) return;
      clearTimeout(session.cloudTimer);
    }
    session.cloudDue = due;
    session.cloudTimer = setTimeout(() => {
      session.cloudTimer = null;
      if (!session.active) return;
      // Upload the last durable snapshot even while new ink is being saved.
      // beforeLocalCommit below still fences downloads against unsaved edits.
      if (session.cloudPromise) { scheduleCloud(session, 1000, allowDownload); return; }
      if (isCurrent(session)) { setCloudStatus("syncing"); setCloudError(null); }
      const revision = session.baseRevision;
      let settled = false;
      const operation = syncNotes(session.scope, allowDownload, () => {
        if (!session.active || session.pending || session.saving || session.baseRevision !== revision || accountDataChanging()) return false;
        // Only the short IndexedDB commit queues edits; network transfers never
        // prevent local editing or local autosave.
        session.loaded = false;
        return true;
      }, undefined, metadata => adoptCommitted(session, metadata)
      ).then(result => {
        settled = result.status === 'synced' || result.status === 'off';
        if (result.status === 'off') session.cloudOff = true;
        if (!session.loaded) {
          session.baseRevision = result.library.revision;
          session.durable = result.library;
          let next = result.library;
          for (const change of session.queuedChanges) next = localLibrary(change(next), session.baseRevision);
          session.queuedChanges = [];
          session.loaded = true;
          setSessionLibrary(session, next);
          session.pending = next === result.library ? null : next;
          if (session.pending) {
            if (session.active) scheduleSave(session, 0); else flushSave(session, true);
          }
          if (isCurrent(session)) setStatus(session.pending ? "saving" : "saved");
          announce(session, result.library.revision);
        } else if (!adoptNewer(session, result.library)) settled = false;
        if (isCurrent(session)) { setCloudStatus(session.pending && result.status === 'synced' ? 'syncing' : result.status); setCloudError(result.error ?? null); }
        if (result.status === 'synced') { session.cloudConflicts = 0; session.cloudFailures = 0; }
        if (result.status === 'error') {
          const delay = notesCloudRetryDelay(session.cloudFailures, result.error);
          if (delay !== null) { session.cloudFailures++; scheduleCloud(session, delay); }
        }
        // Edits saved during this upload wait for the normal quiet delay, never a fast loop.
        if (result.status === 'syncing') scheduleCloud(session, pageHidden() ? 0 : notesCloudQuietDelay(session.scope), !pageHidden());
        if (allowDownload && result.status === 'conflict') {
          const delay = Math.min(15_000,1000*2**Math.min(session.cloudConflicts++,4));
          scheduleCloud(session,delay);
        }
      }).catch(() => {
        session.loaded = true;
        if (isCurrent(session)) { setCloudStatus("error"); setCloudError('notes_cloud_unavailable'); }
        if (session.pending) scheduleSave(session, 0);
        const delay = notesCloudRetryDelay(session.cloudFailures, 'notes_cloud_unavailable');
        if (delay !== null) { session.cloudFailures++; scheduleCloud(session, delay); }
      });
      const pending = operation.finally(() => {
        // Incoming notes stay on screen until they are saved on this device: a round that could not
        // save them yet (writing, offline, a conflict) must not make them vanish until the next one.
        if (isCurrent(session) && settled) setCloudPreview(null);
        if (session.cloudPromise === pending) session.cloudPromise = null;
      });
      session.cloudPromise = pending;
    }, delay);
  }, [isCurrent, setSessionLibrary, adoptNewer, adoptCommitted]);

  const scheduleSave = useCallback((session: ScopeSession, delay = 120) => {
    if (!session.active || !session.loaded || !session.pending || session.saving || session.conflict || session.saveBlocked) return;
    if (session.timer !== null) {
      // Continuous edits must not postpone durability until writing stops.
      if (delay !== 0) return;
      clearTimeout(session.timer);
    }
    session.timer = setTimeout(() => {
      session.timer = null;
      void flushSave(session);
    }, delay);
  }, []);

  const flushSave = useCallback((session: ScopeSession, allowInactive = false): void => {
    if ((!session.active && !allowInactive) || !session.loaded || !session.pending || session.saving || session.conflict || session.saveBlocked) return;

    const snapshot = session.pending;
    session.pending = null;
    session.saving = snapshot;
    session.saveBlocked = false;
    session.retryable = false;
    session.errorPhase = null;
    session.lastError = null;
    if (isCurrent(session)) {
      setStatus("saving");
      setError(null);
    }

    let operation: Promise<LocalLibrarySaveResult>;
    try {
      operation = saveLibraryWithRecovery(session.scope, snapshot, session.baseRevision, session.durable);
    } catch (caught) {
      operation = Promise.reject(caught);
    }

    operation.then(({ library: saved, recovered }) => {
      const nextRevision = saved.revision;
      session.saving = null;
      session.baseRevision = nextRevision;
      session.durable = saved;
      scheduleCloud(session, pageHidden() ? 0 : notesCloudQuietDelay(session.scope), !pageHidden());
      session.lastError = null;
      session.retryable = false;
      session.saveBlocked = false;
      if (session.pending) {
        // The pending snapshot was created against the previous revision. The
        // next CAS still uses the revision returned by this committed write.
        session.pending = recovered ? { ...mergeLibraries(snapshot, session.pending, saved), revision: nextRevision } : { ...session.pending, revision: nextRevision };
        if (session.library) setSessionLibrary(session, recovered ? session.pending : { ...session.library, revision: nextRevision });
        if (session.active) scheduleSave(session, session.exitInk ? 0 : undefined);
        else flushSave(session, true);
        return;
      }
      session.inkNotebooks.clear();
      clearExitInk(session);
      const committed = recovered ? saved : { ...(session.library ?? snapshot), revision: nextRevision };
      setSessionLibrary(session, committed);
      announce(session, nextRevision);
      if (isCurrent(session)) {
        setStatus("saved");
        setError(null);
      }
    }).catch((caught) => {
      session.saving = null;
      if (!session.pending) session.pending = snapshot;
      session.lastError = caught;
      session.errorPhase = "save";
      if (caught instanceof NotesConflictError) {
        session.conflict = true;
        session.retryable = false;
        session.saveBlocked = false;
        if (isCurrent(session)) {
          setStatus("conflict");
          setError(errorText(caught));
        }
        return;
      }
      session.retryable = transientError(caught);
      session.saveBlocked = !session.retryable;
      if (isCurrent(session)) {
        setStatus("error");
        setError(errorText(caught));
      }
    });
  }, [isCurrent, scheduleCloud, scheduleSave, setSessionLibrary]);

  useEffect(() => {
    if (!enabled) return;
    const session: ScopeSession = {
      scope,
      active: true,
      loaded: false,
      baseRevision: 0,
      library: null,
      pending: null,
      queuedChanges: [],
      saving: null,
      inkNotebooks: new Set(),
      exitInk: null,
      timer: null,
      conflict: false,
      saveBlocked: false,
      retryable: false,
      errorPhase: null,
      lastError: null,
      reload: null,
      cloudTimer: null,
      cloudPromise: null,
      manualCloud: false,
      cloudConflicts: 0,
      cloudFailures: 0,
      cloudDue: 0,
      durable: null,
      cloudOff: false,
      channel: typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(`haven-notes:${scope}`),
    };
    sessionRef.current = session;
    setLibrary(null);
    setCloudPreview(null);
    setStatus("loading");
    setError(null);
    setCloudStatus(cloudSyncAvailable(scope) ? "syncing" : "off");
    setCloudError(null);

    const loadForSession = () => {
      if (!session.active) return;
      session.loaded = false;
      session.retryable = false;
      session.errorPhase = null;
      session.lastError = null;
      if (isCurrent(session)) {
        setStatus(session.pending ? "saving" : "loading");
        setError(null);
      }

      Promise.resolve().then(() => loadLibrary(session.scope)).then((loaded) => {
        session.loaded = true;
        session.baseRevision = loaded.revision;
        session.durable = loaded;
        session.conflict = false;
        session.retryable = false;
        session.lastError = null;

        let merged = foldDuplicates(coalesceCourseFolders(recoverExitInk(session, loaded)));
        if (merged !== loaded) session.pending = merged;
        try {
          if (session.queuedChanges.length > 0) {
            for (const change of session.queuedChanges) {
              merged = localLibrary(change(merged), loaded.revision);
            }
            session.queuedChanges = [];
            session.pending = merged;
          }
        } catch (caught) {
          session.lastError = caught;
          session.errorPhase = "load";
          session.retryable = false;
          if (isCurrent(session)) {
            setStatus("error");
            setError(errorText(caught));
          }
          return;
        }

        session.library = merged;
        if (!session.active) {
          if (session.pending) flushSave(session, true);
          return;
        }
        setLibrary(merged);
        if (session.pending) {
          setStatus("saving");
          scheduleSave(session, 0);
        } else {
          setStatus("saved");
        }
        setError(null);
        scheduleCloud(session, 0, true);
      }).catch((caught) => {
        session.loaded = false;
        session.lastError = caught;
        session.errorPhase = "load";
        session.retryable = transientError(caught);
        if (isCurrent(session)) {
          setStatus("error");
          setError(errorText(caught));
        }
      });
    };
    session.reload = loadForSession;

    const uploadNow = () => {
      checkpointExitInk(session);
      flushSave(session);
      if (session.cloudTimer !== null) scheduleCloud(session, 0, false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") uploadNow();
      else scheduleCloud(session, 0, true);
    };
    const onPageHide = uploadNow;
    const onOnline = () => scheduleCloud(session, 0, true);
    // Another window of this scope saved: show its copy here too, so both windows stay in step.
    if (session.channel) session.channel.onmessage = (event: MessageEvent<{ revision?: unknown }>) => {
      const revision = Number(event.data?.revision);
      if (!session.active || !session.loaded || !(revision > session.baseRevision)) return;
      loadLibrary(session.scope).then(saved => { if (session.active) adoptNewer(session, saved); }).catch(() => {});
    };
    const refreshTimer = cloudSyncAvailable(scope) ? setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false && !session.cloudPromise) scheduleCloud(session,0,true);
    }, 60_000) : null;
    const onFontsChange = (event: Event) => {
      if ((event as CustomEvent<{ scope?: string }>).detail?.scope === session.scope) scheduleCloud(session, 0);
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!session.pending && !session.saving && !session.queuedChanges.length) return;
      if (checkpointExitInk(session)) {
        flushSave(session);
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibilityChange);
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", onPageHide);
      window.addEventListener("beforeunload", onBeforeUnload);
      window.addEventListener("online", onOnline);
      window.addEventListener("focus", onOnline);
      window.addEventListener("haven-notes-fonts-change", onFontsChange);
    }
    const unregister = scope.startsWith("account:") ? onAccountDataQuiesce(async () => {
      if (session.cloudTimer !== null) { clearTimeout(session.cloudTimer); session.cloudTimer = null; }
      await session.cloudPromise;
      const deadline = Date.now() + 15_000;
      while (session.pending || session.saving || session.queuedChanges.length) {
        if (session.conflict || session.lastError || Date.now() > deadline) throw Error("notes_not_saved");
        if (session.timer !== null) clearTimeout(session.timer);
        session.timer = null;
        flushSave(session);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }) : () => {};
    loadForSession();

    return () => {
      unregister();
      if (refreshTimer !== null) clearInterval(refreshTimer);
      session.active = false;
      if (session.timer !== null) clearTimeout(session.timer);
      session.timer = null;
      if (session.cloudTimer !== null) clearTimeout(session.cloudTimer);
      session.cloudTimer = null;
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibilityChange);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("beforeunload", onBeforeUnload);
        window.removeEventListener("online", onOnline);
        window.removeEventListener("focus", onOnline);
        window.removeEventListener("haven-notes-fonts-change", onFontsChange);
      }
      // A scope switch must not let an old promise update the new scope, but
      // its own pending snapshot is still flushed against its own scope.
      flushSave(session, true);
      session.channel?.close();
    };
  }, [flushSave, isCurrent, scheduleCloud, scheduleSave, adoptNewer, scope, enabled]);

  const update = useCallback((change: LibraryChange, inkNotebookId?: string) => {
    if (accountDataChanging()) return;
    const session = sessionRef.current;
    if (!session || !session.active) return;
    const base = session.library ?? emptyLibrary();
    try {
      const next = localLibrary(change(base), session.baseRevision);
      const persistentError = !session.conflict && session.errorPhase === "save" && !session.retryable && session.lastError !== null;
      // A new user edit is an explicit opportunity to try a previously
      // persistent failure again. Keep the error visible during the debounce;
      // flushSave clears it only when the write actually starts.
      if (persistentError) session.saveBlocked = false;
      session.library = next;
      session.pending = next;
      if (inkNotebookId) session.inkNotebooks.add(inkNotebookId);
      if (!session.loaded) session.queuedChanges.push(change);
      if (isCurrent(session)) {
        setLibrary(next);
        if (session.conflict) {
          setStatus("conflict");
          setError(errorText(session.lastError));
        } else if (persistentError) {
          setStatus("error");
          setError(errorText(session.lastError));
        } else {
          session.lastError = null;
          session.errorPhase = null;
          session.retryable = false;
          setError(null);
          setStatus("saving");
        }
      }
      if (!session.conflict && !persistentError) {
        session.lastError = null;
        session.errorPhase = null;
        session.retryable = false;
      }
      if (session.loaded && !session.conflict && !session.saveBlocked) scheduleSave(session);
      if (cloudSyncAvailable(session.scope) && isCurrent(session)) { setCloudStatus("syncing"); setCloudError(null); }
    } catch (caught) {
      session.lastError = caught;
      session.retryable = false;
      session.errorPhase = null;
      if (isCurrent(session)) {
        setStatus("error");
        setError(errorText(caught));
      }
    }
  }, [isCurrent, scheduleSave]);

  useEffect(() => {
    if (!enabled || !scope) return;
    return bindNotesPreferences(scope, {
      read: () => sessionRef.current?.scope === scope ? sessionRef.current.library?.toolPreferences : undefined,
      write: changes => {
        const session = sessionRef.current;
        if (!session?.active || session.scope !== scope || !session.library || accountDataChanging()) return false;
        const updatedAt = Date.now();
        if (patchToolPreferences(session.library.toolPreferences, changes, updatedAt) === session.library.toolPreferences) return true;
        update(current => ({ ...current, toolPreferences: patchToolPreferences(current.toolPreferences, changes, updatedAt) }));
        return true;
      },
    });
  }, [enabled, scope, update]);
  const preferenceSignature = useRef('');
  useEffect(() => {
    if (!enabled || !library) return;
    if (library.toolPreferences === undefined) {
      const legacy = migrateNotesToolPreferences(scope);
      update(current => current.toolPreferences === undefined ? { ...current, toolPreferences: legacy } : current);
      return;
    }
    const signature = scope + JSON.stringify(library.toolPreferences);
    if (signature !== preferenceSignature.current) {
      preferenceSignature.current = signature;
      announceNotesPreferences(scope);
    }
  }, [enabled, scope, library, update]);

  const retry = useCallback(() => {
    const session = sessionRef.current;
    if (!session || !session.active || !session.retryable || session.conflict) return;
    session.retryable = false;
    session.lastError = null;
    if (session.errorPhase === "save" && session.loaded && session.pending) {
      setStatus("saving");
      setError(null);
      scheduleSave(session, 0);
      return;
    }
    if (session.errorPhase === "load" && session.reload) session.reload();
  }, [scheduleSave]);

  const applyCloudOperation = useCallback((backup?: NotesCloudBackup) => {
    const session = sessionRef.current;
    if (accountDataChanging() || !session?.active || !session.loaded || session.manualCloud) return;
    const previous = session.cloudPromise;
    session.manualCloud = true;
    if (session.cloudTimer !== null) clearTimeout(session.cloudTimer);
    session.cloudTimer = null;
    setCloudStatus("syncing");
    setCloudError(null);
    let resumeCloud = false;
    const operation = (async () => {
      await previous;
      const deadline = Date.now() + 15_000;
      while (session.pending || session.saving) {
        if (!session.active || accountDataChanging()) return;
        if (session.conflict || session.saveBlocked || Date.now() > deadline) throw Error('notes_local_save_pending');
        flushSave(session);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if (!session.active || accountDataChanging()) return;
      const revision = session.baseRevision;
      const beforeCommit = () => {
        if (!session.active || accountDataChanging() || session.pending || session.saving || session.baseRevision !== revision) return false;
        session.loaded = false;
        return true;
      };
      const onCommit = (metadata: NotesLibrary) => adoptCommitted(session, metadata);
      const result = await (backup ? restoreNotesBackup(session.scope, backup, beforeCommit, undefined, onCommit) : mergeNotesConflict(session.scope, beforeCommit, undefined, onCommit));
      resumeCloud = result.status === 'syncing';
      if (!session.loaded) {
        session.baseRevision = result.library.revision;
        session.durable = result.library;
        let next = result.library;
        for (const change of session.queuedChanges) next = localLibrary(change(next), session.baseRevision);
        session.queuedChanges = [];
        session.pending = next === result.library ? null : next;
        session.loaded = true;
        setSessionLibrary(session, next);
      }
      if (isCurrent(session)) {
        setCloudStatus(session.pending && result.status === 'synced' ? 'syncing' : result.status);
        setCloudError(result.error ?? null);
        setStatus(session.pending ? "saving" : "saved");
      }
      if (session.pending) {
        if (session.active) scheduleSave(session, 0);
        else flushSave(session, true);
      }
    })().catch(caught => {
      session.loaded = true;
      if (isCurrent(session)) { setCloudStatus("error"); setCloudError(caught instanceof Error && /^[a-z0-9_]{1,100}$/i.test(caught.message) ? caught.message : 'notes_cloud_unavailable'); }
      if (session.pending) scheduleSave(session, 0);
    });
    const pending = operation.finally(() => {
      session.manualCloud = false;
      if (session.cloudPromise === pending) session.cloudPromise = null;
      if (resumeCloud) scheduleCloud(session, 1000);
    });
    session.cloudPromise = pending;
  }, [flushSave, isCurrent, scheduleCloud, scheduleSave, setSessionLibrary, adoptCommitted]);

  const resolveCloud = useCallback(() => applyCloudOperation(), [applyCloudOperation]);
  const restoreCloud = useCallback((backup: NotesCloudBackup) => applyCloudOperation(backup), [applyCloudOperation]);

  return { library, cloudPreview, update, status, error, retry, cloudStatus, cloudError, resolveCloud, restoreCloud };
}
