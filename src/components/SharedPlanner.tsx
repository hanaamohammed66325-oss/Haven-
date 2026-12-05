"use client";
import { publicAppOrigin } from "@/lib/native/platform";

// The semester planner with sharing: the student's own planner, or one of the
// shared copies they belong to. The grid is the very same Planner component;
// this file only adds the row above it (which planner, Share, PDF), the share
// window and the PDF export.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileDown } from "lucide-react";
import { Check, Copy, Plus, Users } from "@/components/motion/icons";
import { InteractionButton } from "@/components/motion/Interaction";
import { Modal } from "./Modal";
import { Planner, type PlannerSource } from "./Planner";
import { useStore, type MutationResult } from "@/store";
import { useT } from "@/i18n";
import { FriendInvitePicker } from "@/components/FriendInvitePicker";
import { weeksFromDates } from "@/lib/grades";
import {
  addSharedItem, addSharedMember, addSharedPlannerFriend, createSharedPlanner, deleteSharedItem, deleteSharedPlanner, getSharedPlanner,
  listSharedPlanners, removeSharedMember, setSharedRole, setSharedWeekMark, sharedGroupMates, sharedInviteToken,
  updateSharedItem, type GroupMate, type SharedPlanner, type SharedPlannerSummary,
} from "@/lib/sharedPlanner";
import { copyOwnPlanner, copySharedPlanner } from "@/lib/plannerCopy";
import type { PlannerData, PlannerNote, Semester } from "@/types";
import { exportPlannerPdf, type PdfWeek } from "@/lib/plannerPdf";
import { openPlannerRoom, plannerItemEditingTarget, type PlannerEditorSignal, type PlannerRoom } from "@/lib/plannerRoom";
import { overlayLocalPlanner, type LocalPlannerChanges } from "@/lib/sharedPlannerOverlay";
import { editorColorAt, type EditingByTarget, type EditorMark } from "./workspaceHub/EditingMarks";
import { WorkspaceTasks } from "./workspaceHub/WorkspaceTasks";

const POLL_MS = 15_000;
/** With the live room connected, the timer is only a safety net. */
const POLL_LIVE_EVERY = 4; // one check a minute
const segOn = { background: "var(--color-surface)", color: "var(--color-primary)", boxShadow: "var(--shadow-card)" };
const segOff = { color: "var(--color-muted)" };
const outlineBtn = "inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition-colors";
const outlineStyle = { borderColor: "var(--color-border)", color: "var(--color-ink)", background: "var(--color-surface)" };

/** The selected planner from the address (?planner=<id>), kept there so a reload stays on it. */
function readSelected(): string | null {
  return new URLSearchParams(window.location.search).get("planner");
}
function writeSelected(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("planner", id); else url.searchParams.delete("planner");
  window.history.replaceState(window.history.state, "", url);
}

/** Typing pauses this long before a renamed item is saved (one save per pause, not per key). */
const TEXT_SAVE_MS = 120;
/** Change signals from other members that arrive together are answered by one fetch. */
const GATHER_MS = 150;
/** After this page's own saves land, one unhurried check confirms the server copy. */
const SETTLE_MS = 1_500;

function newSyncState() {
  return {
    pending: 0, // local changes not yet confirmed by the server
    clock: 0, // ticks on every local change and every landed write
    touched: new Map<string, number>(), // write key -> clock of its last local change or landed write
    queues: new Map<string, Promise<unknown>>(), // per item: the chain of its writes
    patches: new Map<string, { patch: Partial<PlannerNote>; timer: number }>(), // merged, unsent edits
    realIds: new Map<string, Promise<string>>(), // temp id of a new item -> its server id
    serverIds: new Map<string, string>(), // temp id -> server id, once the item exists on the server
    hidden: new Set<string>(), // deleted, waiting for undo to close / the delete to land
    fetching: false, // one fetch at a time, so answers arrive in order
    again: false, // asked for while a fetch was running: one more follows it
    againAll: false,
    wake: 0, // the timer of the next scheduled fetch
    wakeAt: 0,
  };
}
type SyncState = ReturnType<typeof newSyncState>;

/** Notes a local change or a landed write; a fetch that began before it may not show it. */
function touchKey(st: SyncState, key: string) {
  const tick = ++st.clock;
  st.touched.set(key, tick);
  const serverId = st.serverIds.get(key);
  if (serverId) st.touched.set(serverId, tick);
}

/** What this page has that a fetch begun at `started` may not show (write keys: item id, `add:…`, `mark:<kind>:<key>`). */
function localChanges(st: SyncState, started: number, screen: PlannerData): LocalPlannerChanges {
  const items = new Set<string>();
  const marks = new Set<string>();
  const keep = (key: string) => {
    if (key.startsWith("add:")) return;
    if (key.startsWith("mark:")) { marks.add(key.slice(5)); return; }
    items.add(key);
    const serverId = st.serverIds.get(key);
    if (serverId) items.add(serverId);
  };
  st.patches.forEach((_, key) => keep(key));
  st.queues.forEach((_, key) => keep(key));
  st.touched.forEach((at, key) => { if (at > started) keep(key); });
  const shownAsTemp = new Set<string>();
  st.serverIds.forEach((serverId, tempId) => { if (screen.notes.some((n) => n.id === tempId)) shownAsTemp.add(serverId); });
  return { items, marks, hidden: st.hidden, shownAsTemp };
}

/**
 * A shared planner as a PlannerSource: local changes show at once, then reach
 * the server. Four rules keep members' screens and the server in step:
 *  - each item's writes go out one after another (never two at once), and
 *    rapid edits to one item merge into one save, so the last text wins;
 *  - every server copy is applied, with this page's unconfirmed changes kept
 *    on top item by item, so other members' edits show while this one types;
 *  - fetches never overlap, and change signals arriving together share one;
 *  - an item deleted with undo stays hidden until the undo window has closed
 *    and the delete has reached the server.
 */
function useSharedSource(id: string | null, onError: () => void) {
  const [shared, setShared] = useState<SharedPlanner | null>(null);
  const [missing, setMissing] = useState(false);
  const [editors, setEditors] = useState<Record<string, PlannerEditorSignal>>({});
  const lastEditing = useRef({ target: "", at: 0 });
  const live = useRef<SharedPlanner | null>(null);
  live.current = shared;
  const activeId = useRef(id);
  activeId.current = id;
  const sync = useRef(newSyncState());
  const room = useRef<PlannerRoom | null>(null);

  const apply = useCallback((next: SharedPlanner, started: number) => {
    const st = sync.current;
    setShared((screen) => {
      if (screen?.id === next.id) {
        return { ...next, planner: overlayLocalPlanner(next.planner, screen.planner, localChanges(st, started, screen.planner)) };
      }
      return st.hidden.size ? { ...next, planner: { ...next.planner, notes: next.planner.notes.filter((n) => !st.hidden.has(n.id)) } } : next;
    });
    // Changes made before this fetch began are in the server copy now.
    st.touched.forEach((at, key) => { if (at <= started) st.touched.delete(key); });
  }, []);

  const refresh = useCallback(async (all = false) => {
    if (!id) return;
    const st = sync.current;
    if (st.fetching) { st.again = true; st.againAll ||= all; return; }
    st.fetching = true;
    const started = st.clock;
    try {
      const known = all ? undefined : live.current?.id === id ? live.current.version : undefined;
      const next = await getSharedPlanner(id, known);
      // Dropped when another planner is now open.
      if (activeId.current === id) {
        if (next && (live.current?.id !== id || next.version >= live.current.version)) {
          live.current = next;
          apply(next, started);
        }
        setMissing(false);
      }
    } catch {
      if (!live.current || live.current.id !== id) setMissing(true);
    } finally {
      st.fetching = false;
      if (st.again) {
        const again = st.againAll;
        st.again = false; st.againAll = false;
        void latestRefresh.current(again);
      }
    }
  }, [id, apply]);
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;

  /** Fetches the planner after `ms`, unless a fetch is already due sooner. */
  const schedule = useCallback((ms: number) => {
    const st = sync.current;
    const at = Date.now() + ms;
    if (st.wake && st.wakeAt <= at) return;
    window.clearTimeout(st.wake);
    st.wakeAt = at;
    st.wake = window.setTimeout(() => { st.wake = 0; void latestRefresh.current(); }, ms);
  }, []);

  /** Runs one server write for an item, after that item's earlier writes. */
  const enqueue = useCallback((key: string, write: () => Promise<unknown>, target?: string) => {
    const st = sync.current;
    st.pending++;
    touchKey(st, key);
    const prev = st.queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(write);
    st.queues.set(key, next);
    return next.then(
      () => {
        if (activeId.current === id) room.current?.notifyChanged(target ?? key);
        return true;
      },
      () => { onError(); return false; },
    ).finally(() => {
      if (st.queues.get(key) === next) st.queues.delete(key);
      touchKey(st, key);
      st.pending--;
      // The screen already shows these changes; one later check confirms them (and undoes a failed one).
      if (st.pending === 0) schedule(SETTLE_MS);
    });
  }, [id, onError, schedule]);

  const flushPatch = useCallback((noteId: string) => {
    const st = sync.current;
    const entry = st.patches.get(noteId);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    st.patches.delete(noteId);
    st.pending--; // the unsent edit becomes a queued write (which counts itself)
    void enqueue(noteId, async () => updateSharedItem(await (st.realIds.get(noteId) ?? noteId), entry.patch));
  }, [enqueue]);

  useEffect(() => {
    setShared(null); setMissing(false);
    setEditors({});
    lastEditing.current = { target: "", at: 0 };
    if (!id) return;
    void refresh(true);
    const timers = new Map<string, number>();
    const handle = openPlannerRoom(id, () => schedule(GATHER_MS), () => {}, event => {
      const member = live.current?.members.find(candidate => candidate.userId === event.userId);
      const username = event.username ? `@${event.username}` : member?.name;
      if (!username || member?.isMe) return;
      setEditors(previous => ({ ...previous, [event.userId]: { ...event, username } }));
      window.clearTimeout(timers.get(event.userId));
      timers.set(event.userId, window.setTimeout(() => {
        timers.delete(event.userId);
        setEditors(previous => {
          const next = { ...previous };
          delete next[event.userId];
          return next;
        });
      }, 3_000));
    });
    room.current = handle;
    let ticks = 0;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (handle.connected() && ++ticks % POLL_LIVE_EVERY !== 0) return;
      void refresh();
    };
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = window.setInterval(tick, POLL_MS);
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    const st = sync.current;
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(st.wake);
      st.wake = 0;
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
      timers.forEach(timer => window.clearTimeout(timer));
      handle.close();
      if (room.current === handle) room.current = null;
      // Leaving this planner: send edits still waiting for a typing pause.
      [...st.patches.keys()].forEach(flushPatch);
    };
  }, [id, refresh, schedule, flushPatch]);

  const showEditing = (id: string) => {
    if (!shared || shared.role === "viewer") return;
    const optimisticItem = id.startsWith("temp-") ? shared.planner.notes.find(note => note.id === id) : undefined;
    if (!optimisticItem && id.startsWith("temp-")) return;
    const target = optimisticItem ? plannerItemEditingTarget(optimisticItem, shared.semester.purpose === "workspace") : id;
    const now = Date.now();
    if (lastEditing.current.target === target && now - lastEditing.current.at < 260) return;
    lastEditing.current = { target, at: now };
    room.current?.notifyEditing(target);
  };
  const editing = useMemo<EditingByTarget>(() => {
    const byTarget: Record<string, EditorMark[]> = {};
    // All members see the same colors, regardless of who starts editing first.
    const accounts = (shared?.members ?? []).map(member => member.userId).sort();
    for (const entry of Object.values(editors)) {
      const index = accounts.indexOf(entry.userId);
      const mark = index < 0 ? entry : { ...entry, color: editorColorAt(index) };
      (byTarget[entry.target] ??= []).push(mark);
    }
    return byTarget;
  }, [editors, shared?.members]);

  const patchNotes = (fn: (notes: PlannerNote[]) => PlannerNote[]) =>
    setShared((s) => (s ? { ...s, planner: { ...s.planner, notes: fn(s.planner.notes) } } : s));
  const mark = (kind: "completedWeeks" | "weekIcons" | "weekStrikes", key: string, value: string | null) => {
    if (!shared) return;
    setShared((s) => {
      if (!s) return s;
      const current = { ...(s.planner[kind] ?? {}) } as Record<string, string>;
      if (value == null) delete current[key]; else current[key] = value;
      return { ...s, planner: { ...s.planner, [kind]: current } };
    });
    void enqueue(`mark:${kind}:${key}`, () => setSharedWeekMark(shared.id, kind, key, value), `week:${Number(key.slice(5)) + 1}`);
  };

  const source: PlannerSource | null = shared ? {
    semester: shared.semester,
    academic: shared.academic,
    courses: [],
    planner: shared.planner,
    readOnly: shared.role === "viewer",
    editing,
    showEditing,
    addPlannerNote: async (note): Promise<MutationResult> => {
      const st = sync.current;
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      patchNotes((ns) => [...ns, { ...note, id: tempId }]);
      // New items are created one after another, so they keep the order they were typed in.
      let resolveId!: (v: string) => void, rejectId!: (e: unknown) => void;
      const created = new Promise<string>((res, rej) => { resolveId = res; rejectId = rej; });
      created.catch(() => {});
      st.realIds.set(tempId, created);
      let realId: string | null = null;
      const ok = await enqueue(`add:${shared.id}`, async () => {
        try {
          realId = await addSharedItem(shared.id, note);
          st.serverIds.set(tempId, realId);
          touchKey(st, tempId);
          resolveId(realId);
        }
        catch (e) { rejectId(e); throw e; }
      }, plannerItemEditingTarget(note, shared.semester.purpose === "workspace"));
      if (ok && realId) {
        const rid: string = realId;
        patchNotes((ns) => ns.map((n) => (n.id === tempId ? { ...n, id: rid } : n)));
        // An undo-hidden temp item stays hidden under its server id.
        if (st.hidden.delete(tempId)) st.hidden.add(rid);
        return { ok: true };
      }
      st.realIds.delete(tempId);
      patchNotes((ns) => ns.filter((n) => n.id !== tempId));
      return { ok: false, error: "save failed" };
    },
    updatePlannerNote: (noteId, patch) => {
      showEditing(noteId);
      patchNotes((ns) => ns.map((n) => (n.id === noteId ? { ...n, ...patch } : n)));
      const st = sync.current;
      const waiting = st.patches.get(noteId);
      if (waiting) window.clearTimeout(waiting.timer); else st.pending++;
      touchKey(st, noteId);
      const merged = { ...(waiting?.patch ?? {}), ...patch };
      // Text waits for a pause in typing; a colour, tag, time or tick is sent at once.
      const timer = window.setTimeout(() => flushPatch(noteId), merged.text !== undefined ? TEXT_SAVE_MS : 0);
      st.patches.set(noteId, { patch: merged, timer });
    },
    deletePlannerNote: (noteId) => {
      const st = sync.current;
      flushPatch(noteId);
      void enqueue(noteId, async () => deleteSharedItem(await (st.realIds.get(noteId) ?? noteId))).then(() => {
        st.hidden.delete(noteId);
      });
    },
    softDeletePlannerNote: (noteId) => {
      const removed = shared.planner.notes.find((n) => n.id === noteId);
      if (removed) {
        sync.current.hidden.add(noteId);
        patchNotes((ns) => ns.filter((n) => n.id !== noteId));
      }
      return removed;
    },
    restorePlannerNote: (note) => {
      sync.current.hidden.delete(note.id);
      patchNotes((ns) => (ns.some((n) => n.id === note.id) ? ns : [...ns, note]));
    },
    setPlannerAutoEdit: () => {},
    setPlannerWeekDone: (key, color) => mark("completedWeeks", key, color),
    setPlannerWeekIcon: (key, icon) => mark("weekIcons", key, icon),
    setPlannerWeekStrike: (key, strike) => mark("weekStrikes", key, strike === "none" ? null : strike),
  } : null;

  /** After a member or role change from the share window. */
  const notify = useCallback(() => { room.current?.notifyChanged(); }, []);

  return { shared, source, missing, refresh, notify };
}

export function SharedPlannerView({ purpose }: { purpose?: "workspace" } = {}) {
  const { t } = useT();
  const store = useStore();
  const [list, setList] = useState<SharedPlannerSummary[]>([]);
  // Read from the address after mounting: the static page is rendered without it.
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [directoryReady, setDirectoryReady] = useState(false);
  const [directoryUnavailable, setDirectoryUnavailable] = useState(false);
  useEffect(() => {
    const wanted = readSelected();
    if (wanted !== "shared") { setSelected(wanted); return; }
    // ?planner=shared (Workspace > Calendar > Shared planner): open the most
    // recently changed shared planner, or offer to create one when there is none.
    writeSelected(null);
    listSharedPlanners(purpose).then((rows) => {
      setList(rows);
      const latest = rows.reduce<SharedPlannerSummary | null>((a, b) => (!a || Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? b : a), null);
      if (latest) { setSelected(latest.id); writeSelected(latest.id); } else setCreateOpen(true);
    }, () => { /* Offline or not signed in: stay on the student's own planner. */ });
  }, [purpose]);
  const [shareOpen, setShareOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const failTimer = useRef<number | null>(null);
  const pdfRef = useRef<(() => PdfWeek[]) | null>(null);

  const showError = useCallback(() => {
    setFailed(true);
    if (failTimer.current) window.clearTimeout(failTimer.current);
    failTimer.current = window.setTimeout(() => setFailed(false), 4000);
  }, []);
  const { shared, source, missing, refresh, notify } = useSharedSource(selected, showError);

  const loadList = useCallback(() => listSharedPlanners(purpose).then(rows => {
    setList(rows);
    setDirectoryReady(true);
    setDirectoryUnavailable(false);
  }, () => { setDirectoryUnavailable(true); }), [purpose]);
  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => {
    // A planner the student no longer belongs to (removed, deleted) falls back to their own.
    if (selected && missing) { setSelected(null); writeSelected(null); void loadList(); }
  }, [selected, missing, loadList]);

  const choose = (id: string | null) => { setSelected(id); writeSelected(id); };
  const semester = source?.semester ?? store.semester;
  const weekCount = Math.max(1, Math.min(40, weeksFromDates(semester as Semester)));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <div className="inline-flex flex-wrap rounded-xl p-1" style={{ background: "var(--color-primary-soft)" }} data-tour="planner-switch">
          {!purpose && <InteractionButton aria-pressed={!selected} onClick={() => choose(null)}
            className="rounded-lg px-4 py-2 text-sm font-medium transition-colors" style={!selected ? segOn : segOff}>
            {t("sharedMyPlanner")}
          </InteractionButton>}
          {list.map((p) => (
            <InteractionButton key={p.id} aria-pressed={selected === p.id} onClick={() => choose(p.id)}
              className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition-colors"
              style={selected === p.id ? segOn : segOff}>
              <Users size={14} className="shrink-0" /><span className="min-w-0 break-words">{p.title}</span>
            </InteractionButton>
          ))}
          <InteractionButton onClick={() => setCreateOpen(true)} disabled={purpose === "workspace" && !directoryReady}
            aria-label={t(purpose ? "workspaceProjectsCreate" : "sharedCreateTitle")}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium" style={segOff}>
            <Plus size={14} />{t(purpose ? "workspaceProjectsCreate" : "sharedCreate")}
          </InteractionButton>
        </div>
        <div className="ms-auto flex items-center gap-2" data-tour="planner-share">
          {shared?.role === "viewer" && <span className="text-xs" style={{ color: "var(--color-muted)" }}>{t("sharedViewOnly")}</span>}
          {shared && (
            <InteractionButton onClick={() => setShareOpen(true)} className={outlineBtn} style={outlineStyle}>
              <Users size={15} />{shared.isOwner ? t("sharedShare") : t("sharedMembers")}
            </InteractionButton>
          )}
          {!purpose && <InteractionButton onClick={() => setPdfOpen(true)} className={outlineBtn} style={outlineStyle}>
            <FileDown size={15} />{t("sharedPdf")}
          </InteractionButton>}
        </div>
      </div>
      {failed && <p className="text-xs -mt-4 mb-4" style={{ color: "var(--color-danger)" }}>{t("sharedFailed")}</p>}

      {purpose ? (source && source.semester.purpose === purpose ? <WorkspaceTasks key={selected} source={source} />
        : <p role="status">{t(directoryUnavailable ? "social_offline" : selected || !directoryReady ? "social_loading" : "workspaceProjectsEmpty")}</p>)
        : selected ? (source ? <Planner key={selected} source={source} pdfRef={pdfRef} /> : <div className="h-40" />) : <Planner pdfRef={pdfRef} />}

      <CreateModal open={createOpen} purpose={purpose} planners={purpose ? [] : list} current={selected} onClose={() => setCreateOpen(false)}
        onCreated={(id) => { setCreateOpen(false); choose(id); void loadList(); }} />
      {shared && (
        <ShareModal open={shareOpen} onClose={() => setShareOpen(false)} planner={shared}
          onChanged={() => { notify(); void refresh(true); }}
          onGone={() => { setShareOpen(false); choose(null); void loadList(); }} />
      )}
      <PdfModal open={pdfOpen} onClose={() => setPdfOpen(false)} weekCount={weekCount} pdfRef={pdfRef}
        title={shared?.title ?? (store.semester.name || t("sharedMyPlanner"))} />
    </div>
  );
}

/** How a new shared planner starts: empty, empty with the university's holidays, or a copy. */
type StartingContent = "empty" | "holidays" | "copy";
/** The planner a copy is made from: the student's own (MINE) or a shared planner's id. */
const MINE = "mine";

function CreateModal({ open, purpose, planners = [], current = null, onClose, onCreated }: {
  open: boolean; purpose?: "workspace"; planners?: SharedPlannerSummary[]; current?: string | null;
  onClose: () => void; onCreated: (id: string) => void;
}) {
  const { t } = useT();
  const { semester, academic, profileName, courses, planner } = useStore();
  const [name, setName] = useState("");
  const [start, setStart] = useState<StartingContent>("empty");
  const [from, setFrom] = useState(MINE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(purpose ? "" : semester.name || ""); setStart("empty"); setError(false);
    // A copy starts from the planner being viewed.
    setFrom(current && planners.some((p) => p.id === current) ? current : MINE);
  }, [open, purpose, semester.name, current, planners]);

  const submit = async () => {
    const title = name.trim();
    if (!title || busy) return;
    setBusy(true); setError(false);
    try {
      const displayName = profileName || title;
      let id: string;
      if (start !== "copy") {
        id = await createSharedPlanner({ title, displayName, semester, academic, includeUniversityHolidays: start === "holidays", purpose });
      } else if (from === MINE) {
        // The own planner always shows the university's holidays, so its copy does too.
        const copy = copyOwnPlanner({ semester, courses, planner });
        id = await createSharedPlanner({ title, displayName, semester, academic, includeUniversityHolidays: true, copy });
      } else {
        const source = await getSharedPlanner(from);
        if (!source) throw new Error("unavailable");
        const copy = copySharedPlanner({ semester: source.semester, planner: source.planner });
        id = await createSharedPlanner({ title, displayName, semester: source.semester, academic: source.academic,
          includeUniversityHolidays: source.semester.includeUniversityHolidays !== false, copy });
      }
      onCreated(id);
    } catch { setError(true); }
    finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(purpose ? "workspaceProjectsCreate" : "sharedCreateTitle")}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {!purpose && <p className="text-sm" style={{ color: "var(--color-muted)" }}>{t("sharedCreateHint")}</p>}
        <label className="flex flex-col gap-1.5 text-xs" style={{ color: "var(--color-muted)" }}>
          {t("sharedNameLabel")}
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus
            className="rounded-xl border px-3 py-2 text-sm outline-none focus:border-[var(--color-primary)]"
            style={{ borderColor: "var(--color-border)", background: "var(--color-surface)", color: "var(--color-ink)" }} />
        </label>
        {!purpose && <fieldset className="grid gap-2">
          <legend className="mb-2 text-xs font-medium">{t("sharedStartingContent")}</legend>
          {(["empty", "holidays", "copy"] as const).map(option => (
            <label key={option} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm"
              style={{ borderColor: option === start ? "var(--color-primary)" : "var(--color-border)" }}>
              <input type="radio" name="shared-start" checked={option === start} onChange={() => setStart(option)} />
              {t(option === "copy" ? "sharedCopyExisting" : option === "holidays" ? "sharedWithHolidays" : "sharedEmpty")}
            </label>
          ))}
        </fieldset>}
        {!purpose && start === "copy" && (
          <label className="flex flex-col gap-1.5 text-xs" style={{ color: "var(--color-muted)" }}>
            {t("sharedCopyFrom")}
            <select value={from} onChange={(e) => setFrom(e.target.value)}
              className="min-h-11 min-w-0 rounded-xl border px-3 py-2 text-sm outline-none focus:border-[var(--color-primary)]"
              style={{ borderColor: "var(--color-border)", background: "var(--color-surface)", color: "var(--color-ink)" }}>
              <option value={MINE}>{t("sharedMyPlanner")}</option>
              {planners.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <span>{t(from === MINE ? "sharedCopyMineHint" : "sharedCopySharedHint")}</span>
          </label>
        )}
        {error && <p className="text-xs" style={{ color: "var(--color-danger)" }}>{t("sharedFailed")}</p>}
        <div className="flex justify-end">
          <InteractionButton type="submit" disabled={busy || !name.trim()} className="haven-btn rounded-xl px-5 py-2 text-sm font-medium disabled:opacity-60">
            {t(purpose ? "workspaceProjectsCreate" : "sharedCreateGo")}
          </InteractionButton>
        </div>
      </form>
    </Modal>
  );
}

function RoleToggle({ value, onChange }: { value: "editor" | "viewer"; onChange: (r: "editor" | "viewer") => void }) {
  const { t } = useT();
  return (
    <div className="inline-flex rounded-lg p-0.5" style={{ background: "var(--color-primary-soft)" }}>
      {(["editor", "viewer"] as const).map((r) => (
        <InteractionButton key={r} type="button" aria-pressed={value === r} onClick={() => onChange(r)}
          className="rounded-md px-2.5 py-1 text-xs font-medium" style={value === r ? segOn : segOff}>
          {t(r === "editor" ? "sharedRoleEditor" : "sharedRoleViewer")}
        </InteractionButton>
      ))}
    </div>
  );
}

function ShareModal({ open, onClose, planner, onChanged, onGone }: {
  open: boolean; onClose: () => void; planner: SharedPlanner; onChanged: () => void; onGone: () => void;
}) {
  const { t } = useT();
  const owner = planner.isOwner;
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [mates, setMates] = useState<GroupMate[] | null>(null);
  const [mateRole, setMateRole] = useState<"editor" | "viewer">("editor");
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open || !owner) return;
    let alive = true;
    setLink(null);
    sharedInviteToken(planner.id, inviteRole).then(
      (tok) => { if (alive) setLink(`${publicAppOrigin()}/planner-join/?code=${tok}`); },
      () => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [open, owner, planner.id, inviteRole]);

  useEffect(() => {
    if (!open || !owner) return;
    let alive = true;
    sharedGroupMates(planner.id).then((m) => { if (alive) setMates(m); }, () => { if (alive) setMates([]); });
    return () => { alive = false; };
  }, [open, owner, planner.id, planner.members.length]);

  const act = async (p: Promise<unknown>, after?: () => void) => {
    setError(false);
    try { await p; after?.(); onChanged(); } catch { setError(true); }
  };
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { /* the link is shown */ }
  };
  const me = planner.members.find((m) => m.isMe);
  const muted = { color: "var(--color-muted)" };

  return (
    <Modal open={open} onClose={onClose} title={owner ? t("sharedShare") : t("sharedMembers")}>
      <div className="flex flex-col gap-5">
        {owner && (
          <section className="flex flex-col gap-2">
            <div className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>{t("sharedInviteTitle")}</div>
            <div className="flex flex-wrap items-center gap-2 text-xs" style={muted}>
              {t("sharedInviteRole")}<RoleToggle value={inviteRole} onChange={setInviteRole} />
            </div>
            <div className="flex items-center gap-2">
              <input readOnly value={link ?? ""} dir="ltr" onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-xs outline-none"
                style={{ borderColor: "var(--color-border)", background: "var(--color-surface)", color: "var(--color-ink)" }} />
              <InteractionButton type="button" disabled={!link} onClick={() => void copy()}
                className="haven-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium disabled:opacity-60">
                {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? t("sharedCopied") : t("sharedCopyLink")}
              </InteractionButton>
            </div>
          </section>
        )}

        {owner && (
          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>{t("friendInvite_role")}</span>
              <span className="ms-auto"><RoleToggle value={mateRole} onChange={setMateRole} /></span>
            </div>
            {open && <FriendInvitePicker key={planner.id} action="add" exclude={planner.members.map(member => member.userId)}
              onChoose={async id => { await addSharedPlannerFriend(planner.id, id, mateRole); onChanged(); }} />}
            <h3 className="mt-1 text-sm font-medium">{t("sharedFromGroups")}</h3>
            {mates && mates.length === 0 && <p className="text-xs" style={muted}>{t("sharedNoMates")}</p>}
            {mates?.map((m) => (
              <div key={m.userId} className="flex items-center gap-2 text-sm" style={{ color: "var(--color-ink)" }}>
                <span className="truncate">{m.name}</span>
                <span className="truncate text-xs" style={muted}>· {m.groupName}</span>
                <InteractionButton type="button" onClick={() => void act(addSharedMember(planner.id, m.userId, mateRole), () => setMates((x) => x?.filter((y) => y.userId !== m.userId) ?? null))}
                  className="ms-auto text-xs font-medium" style={{ color: "var(--color-primary)" }}>
                  {t("sharedAdd")}
                </InteractionButton>
              </div>
            ))}
          </section>
        )}

        <section className="flex flex-col gap-2">
          <div className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>{t("sharedMembers")}</div>
          {planner.members.map((m) => (
            <div key={m.userId} className="flex items-center gap-2 text-sm" style={{ color: "var(--color-ink)" }}>
              <span className="truncate">{m.name}</span>
              {m.role === "owner" || !owner ? (
                <span className="ms-auto text-xs" style={muted}>
                  {t(m.role === "owner" ? "sharedRoleOwner" : m.role === "editor" ? "sharedRoleEditor" : "sharedRoleViewer")}
                </span>
              ) : (
                <span className="ms-auto flex items-center gap-2">
                  <RoleToggle value={m.role as "editor" | "viewer"} onChange={(r) => void act(setSharedRole(planner.id, m.userId, r))} />
                  <InteractionButton type="button" onClick={() => void act(removeSharedMember(planner.id, m.userId))}
                    className="text-xs font-medium" style={{ color: "var(--color-danger)" }}>{t("sharedRemove")}</InteractionButton>
                </span>
              )}
            </div>
          ))}
        </section>

        {error && <p className="text-xs" style={{ color: "var(--color-danger)" }}>{t("sharedFailed")}</p>}

        <div className="flex justify-end">
          {owner ? (
            <InteractionButton type="button" className="text-xs font-medium" style={{ color: "var(--color-danger)" }}
              onClick={() => { if (window.confirm(t("sharedDeleteConfirm"))) void act(deleteSharedPlanner(planner.id), onGone); }}>
              {t("sharedDelete")}
            </InteractionButton>
          ) : me && (
            <InteractionButton type="button" className="text-xs font-medium" style={{ color: "var(--color-danger)" }}
              onClick={() => void act(removeSharedMember(planner.id, me.userId), onGone)}>
              {t("sharedLeave")}
            </InteractionButton>
          )}
        </div>
      </div>
    </Modal>
  );
}

function PdfModal({ open, onClose, weekCount, pdfRef, title }: {
  open: boolean; onClose: () => void; weekCount: number; pdfRef: { current: (() => PdfWeek[]) | null }; title: string;
}) {
  const { t, lang } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [all, setAll] = useState(true);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  useEffect(() => { if (open) { setAll(true); setChosen(new Set()); setError(false); } }, [open]);
  const weeks = useMemo(() => Array.from({ length: weekCount }, (_, i) => i), [weekCount]);
  const toggle = (i: number) => setChosen((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const go = async () => {
    const read = pdfRef.current;
    if (busy || !read || (!all && !chosen.size)) return;
    setBusy(true); setError(false);
    try {
      const weeksShown = read().filter((w) => all || chosen.has(w.index));
      await exportPlannerPdf(weeksShown, { title, wholeWeekLabel: t("plannerWholeWeek"), rtl: lang === "ar" });
      onClose();
    } catch { setError(true); }
    finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title={t("sharedPdfTitle")}>
      <div className="flex flex-col gap-4">
        <div className="inline-flex self-start rounded-xl p-1" style={{ background: "var(--color-primary-soft)" }}>
          <InteractionButton type="button" aria-pressed={all} onClick={() => setAll(true)} className="rounded-lg px-4 py-2 text-sm font-medium" style={all ? segOn : segOff}>{t("sharedPdfAll")}</InteractionButton>
          <InteractionButton type="button" aria-pressed={!all} onClick={() => setAll(false)} className="rounded-lg px-4 py-2 text-sm font-medium" style={!all ? segOn : segOff}>{t("sharedPdfWeeks")}</InteractionButton>
        </div>
        {!all && (
          <div className="flex flex-wrap gap-1.5">
            {weeks.map((i) => (
              <InteractionButton key={i} type="button" aria-pressed={chosen.has(i)} onClick={() => toggle(i)}
                className="h-9 min-w-9 rounded-lg border px-2 text-xs font-medium"
                style={chosen.has(i)
                  ? { borderColor: "var(--color-primary)", background: "var(--color-primary-soft)", color: "var(--color-primary)" }
                  : { borderColor: "var(--color-border)", color: "var(--color-ink)" }}>
                {i + 1}
              </InteractionButton>
            ))}
          </div>
        )}
        {error && <p className="text-xs" style={{ color: "var(--color-danger)" }}>{t("sharedFailed")}</p>}
        <div className="flex justify-end">
          <InteractionButton type="button" onClick={() => void go()} disabled={busy || (!all && !chosen.size)}
            className="haven-btn rounded-xl px-5 py-2 text-sm font-medium disabled:opacity-60">{t("sharedPdfGo")}</InteractionButton>
        </div>
      </div>
    </Modal>
  );
}
