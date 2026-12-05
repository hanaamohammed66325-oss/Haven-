"use client";
import { useGroupStudyEnabled } from "@/components/useGroupStudyEnabled";
import { InteractionButton } from "@/components/motion/Interaction";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, X, Trees, Check, BarChart3, Maximize2, Minimize2 } from "@/components/motion/icons";
import { useStore } from "@/store";
import { useT, usePageTitle } from "@/i18n";
import { useSubscription } from "@/lib/subscription";
import { canUseHavi } from "@/lib/premium";
import { PondScene } from "@/components/pomodoro/PondScene";
import { GroveModal } from "@/components/pomodoro/GroveModal";
import { TimerControls } from "@/components/pomodoro/TimerControls";
import { TaskPicker } from "@/components/pomodoro/TaskPicker";
import { PomodoroSettings } from "@/components/pomodoro/PomodoroSettings";
import { PomodoroStats } from "@/components/pomodoro/PomodoroStats";
import { StudyAudioControls } from "@/components/pomodoro/StudyAudioControls";
import { PomodoroSessionBoundary, usePomodoroSession } from "@/components/pomodoro/PomodoroSessionProvider";
import { useStudyWorkspace, WorkspaceSplitButton, WorkspaceBackgroundButton } from "@/components/workspace/StudyWorkspace";
import { Modal } from "@/components/Modal";
import { GLASS, ACTION } from "@/components/pomodoro/glass";
import type { HudBox } from "@/lib/pomodoro/pondView";
import {
  formatClock,
  phaseOf,
  progress as timerProgress,
} from "@/lib/pomodoro/timerEngine";
import { type FocusTaskKind } from "@/lib/pomodoro/focusTasks";
import { fallbackColor } from "@/lib/pomodoro/colors";
import type { TranslationKey } from "@/i18n/translations/en";
import { spokenDuration } from "@/lib/format";
import { POMODORO_ENABLED } from "@/lib/featureFlags";
import { StudyGroupsMenu } from "@/components/study/StudyGroupsMenu";
import { WorldPicker } from "@/components/pomodoro/WorldPicker";
import { shownWorld, worldInfo } from "@/lib/pomodoro/worlds";

import { ComingSoon } from "@/components/ComingSoon";
import layoutCss from "@/components/pomodoro/PomodoroLayout.module.css";

// The line under the timer on a break: the calm green of rest.
const BREAK_COLOR = "#7fd6a8";

// After a session on a task: "is it done?", by the kind of task.
const ASK: Record<FocusTaskKind, { q: TranslationKey; yes: TranslationKey; later: TranslationKey }> = {
  assignment: { q: "pom_askAssignment", yes: "pom_askAssignmentYes", later: "pom_askLater" },
  exam: { q: "pom_askExam", yes: "pom_askExamYes", later: "pom_askExamMore" },
  planner: { q: "pom_askPlanner", yes: "pom_askPlannerYes", later: "pom_askLater" },
};

// Deterministic per-course identity: a stable hash → fallback bloom colour, plus
// the pad species + flower type (so every subject always grows the same plant).

export default function PomodoroPage() {
  return <PomodoroSessionBoundary><PomodoroContent /></PomodoroSessionBoundary>;
}

function PomodoroContent() {
  const groupsAvailable = useGroupStudyEnabled();
  const { timer, audio, focusKey, setFocusKey, currentWeek, tasks, focusTask, focusCourseId,
    ask, setAsk, doneNote, setDoneNote, skipEstimate, setSkipEstimate, celebrateSignal, witherSignal,
    onStart, onPause, onResume, onAbandon, onSkipBreak, markDone, undoDone } = usePomodoroSession();
  const workspace = useStudyWorkspace();
  const [groupsOpen, setGroupsOpen] = useState(false);
  const store = useStore();
  const {
    hydrated,
    courses,
    semester,
    pomodoroSettings,
    pomodoroStats,
    taskFocus,
    setPomodoroSettings,
    setTaskFocus,
  } = store;
  const { t } = useT();
  const { sub, profile } = useSubscription();
  const showHavi = canUseHavi(profile, sub);

  const { idle, onBreak, pausedFocus, breakWaiting, inSession } = phaseOf(timer);
  // the time left shows in the browser tab while a session or break is on
  usePageTitle("nav_pomodoro", { prefix: idle ? null : formatClock(timer.secondsRemaining) });
  const [notifBanner, setNotifBanner] = useState(false);
  const [groveOpen, setGroveOpen] = useState(false);
  // "your lake" opens once the pond's camera has risen into the clouds
  const [lifted, setLifted] = useState(false);
  const openLake = useCallback(() => setGroveOpen(true), []);
  // where the sky draws the timer (the task chip goes under it)
  const [hudBox, setHudBox] = useState<HudBox | null>(null);
  // The pads stay above the start button and session settings, even in a short
  // split pane (Hanaa, 2026-11-12); a tall window keeps its usual layout.
  const bottomControls = useRef<HTMLDivElement>(null);
  const [bottomClear, setBottomClear] = useState(0);
  useEffect(() => {
    const el = bottomControls.current;
    if (!el) return;
    const measure = () => setBottomClear(Math.round(el.offsetHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hydrated]);
  const [statsOpen, setStatsOpen] = useState(false);
  // the pond over the whole screen (and the browser's full screen, where it can)
  const [immersive, setImmersive] = useState(false);
  // Full screen means the expanded pane in split view, the immersive scene otherwise.
  const filled = workspace?.split ? workspace.expanded === 'page' : immersive;
  const [awake, setAwake] = useState(true);

  // Colour of the bloom each earned pad carries (by the course it was spent on),
  // plus a legend of subjects → colours + counts. This turns the pond into a map
  // of what the student actually studied.
  const padColorsMap = pomodoroSettings.padColors;
  const courseColor = useCallback(
    (id: string | null): string | null => {
      if (!id) return null;
      if (padColorsMap?.[id]) return padColorsMap[id];
      const c = courses.find((x) => x.id === id);
      if (!c) return null;
      return c.color || fallbackColor(id);
    },
    [courses, padColorsMap],
  );
  // For now every pad is the same shape + bloom; only the COLOUR varies by subject.
  // New leaf shapes / flowers / creatures unlock later via challenge rewards.
  const padSpecs = useMemo(
    () =>
      pomodoroStats.pads.map((p) =>
        p.courseId
          ? { key: p.courseId, color: courseColor(p.courseId), species: 0, flower: 0 }
          : { key: "__general", color: null, species: 0, flower: 0 },
      ),
    [pomodoroStats.pads, courseColor],
  );
  const lakeLegend = useMemo(() => {
    const m = new Map<string, { key: string; name: string; color: string; count: number }>();
    for (const p of pomodoroStats.pads) {
      if (!p.courseId) continue; // "General" sessions have no colour to chart
      const c = courses.find((x) => x.id === p.courseId);
      const entry = m.get(p.courseId) ?? { key: p.courseId, name: c ? c.name : t("pom_generalFocus"), color: courseColor(p.courseId) || "#9fb0a5", count: 0 };
      entry.count += 1;
      m.set(p.courseId, entry);
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [pomodoroStats.pads, courses, courseColor, t]);

  const setCourseColor = useCallback(
    (courseId: string, color: string) => {
      setPomodoroSettings({ padColors: { ...(padColorsMap ?? {}), [courseId]: color } });
    },
    [setPomodoroSettings, padColorsMap],
  );

  // "/pomodoro?task=component:<id>" (the assignments page's "focus on it")
  // picks that task once the data is in. Read from the URL directly: the static
  // export has no server to hand the search params over.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!hydrated || deepLinked.current) return;
    deepLinked.current = true;
    const key = new URLSearchParams(window.location.search).get("task");
    if (!key) return;
    if (tasks.some((x) => x.key === key)) setFocusKey(key);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [hydrated, tasks]);

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      setNotifBanner(true);
    }
  }, []);

  // While a session runs, the buttons step aside after a few still seconds and
  // come back with any movement, tap or key.
  useEffect(() => {
    if (timer.phase !== "focus") return;
    let id = 0;
    const wake = () => {
      setAwake(true);
      window.clearTimeout(id);
      id = window.setTimeout(() => setAwake(false), 4000);
    };
    wake();
    const evs = ["pointermove", "pointerdown", "keydown", "touchstart"] as const;
    evs.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    return () => {
      window.clearTimeout(id);
      evs.forEach((e) => window.removeEventListener(e, wake));
    };
  }, [timer.phase]);

  // Full screen ends with the browser's own (Esc), or Esc where there is none.
  useEffect(() => {
    if (!immersive) return;
    const onFs = () => {
      if (!document.fullscreenElement) setImmersive(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement) setImmersive(false);
    };
    document.addEventListener("fullscreenchange", onFs);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("keydown", onKey);
    };
  }, [immersive]);
  useEffect(
    () => () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    },
    [],
  );
  const toggleImmersive = () => {
    if (workspace?.split) { workspace.expand(workspace.expanded === 'page' ? null : 'page'); return; }
    if (immersive) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setImmersive(false);
      return;
    }
    setImmersive(true);
    if (document.fullscreenEnabled) document.documentElement.requestFullscreen().catch(() => {});
  };

  const requestNotif = async () => {
    setNotifBanner(false);
    try {
      await Notification.requestPermission();
    } catch {
      // ignore
    }
  };

  if (!hydrated) return <div className="h-40" />;

  // Held behind a "coming soon" lock for the initial launch. The route stays so
  // the built experience is one flag flip from going live.
  if (!POMODORO_ENABLED) {
    return <ComingSoon title={t("pom_title")} tag={t("pom_soonTag")} desc={t("pom_soonBody")} />;
  }

  const baseMood: "idle" | "studying" | "resting" = timer.phase === "focus" ? "studying" : onBreak ? "resting" : "idle";
  // the next pad grows with the focus session, running or paused
  const focusProgress = inSession ? timerProgress(timer) : null;
  const dur = (min: number) => spokenDuration(min, t);
  const askTask = ask ? (tasks.find((x) => x.key === ask) ?? null) : null;
  const focusStats = focusTask ? taskFocus[focusTask.key] : undefined;
  // "Session 2 of 4" before and during a session; "2 of 4 done" on its break
  const sessionTotal = pomodoroSettings.sessionsBeforeLong;
  const mapLabel = t(worldInfo(shownWorld(pomodoroSettings.biome)).map.button);
  const sessionLabel =
    idle || inSession
      ? t("pom_sessionOf", { current: (timer.sessionsInSet % sessionTotal) + 1, total: sessionTotal })
      : t("pom_sessionsDone", { current: ((timer.sessionsInSet - 1) % sessionTotal) + 1, total: sessionTotal });
  // before a start, the clock shows the session's length
  const clock = formatClock(idle ? pomodoroSettings.focusMinutes * 60 : timer.secondsRemaining);
  const accent = courseColor(focusCourseId);
  const hud = {
    clock,
    progress: idle || breakWaiting ? 0 : timerProgress(timer),
    label: pausedFocus
      ? t("pom_paused")
      : breakWaiting
        ? t("pom_breakReady")
        : onBreak
          ? `${t(timer.phase === "longBreak" ? "pom_longBreak" : "pom_shortBreak")} · ${sessionLabel}`
          : sessionLabel,
    color: onBreak ? BREAK_COLOR : accent,
    dim: pausedFocus,
  };
  // under the chip, between sessions: the time spent on the chosen task
  const taskLine =
    focusTask && idle
      ? focusStats?.estimate
        ? focusStats.minutes > 0
          ? t("pom_taskOfEstimate", { time: dur(focusStats.minutes), estimate: dur(focusStats.estimate) })
          : t("pom_taskExpected", { estimate: dur(focusStats.estimate) })
        : focusStats?.minutes
          ? t("pom_taskSoFar", { time: dur(focusStats.minutes) })
          : null
      : null;
  // a running session: after a few still seconds the buttons (and the pointer) rest
  const quiet = timer.phase === "focus" && !awake;
  const show = (on: boolean) => `transition-opacity duration-500 ${on ? "opacity-100" : "pointer-events-none opacity-0"}`;
  const glassBtn = "pointer-events-auto grid h-10 w-10 place-items-center rounded-full transition-colors hover:bg-white/10";

  return (
    <div data-pomodoro-page className={`${layoutCss.page} haven-fade-in flex min-h-0 flex-1 flex-col`}>
      {/* The page is the lake: the pond fills the screen, the timer is written
          into its sky, and everything else floats over it as glass. */}
      <div
        data-tour="pom-pond"
        data-workspace-scene
        // Havi already lives in the pond: the roaming mascot never perches here
        data-havi-avoid
        className={
          immersive
            ? "fixed inset-0 z-40 overflow-hidden"
            : "relative min-h-[520px] flex-1 overflow-hidden"
        }
        style={{ cursor: quiet ? "none" : undefined }}
      >
        {(!workspace || workspace.pageVisible) && <PondScene
          cosmetics={store.haviCosmetics}
          lilyPadCount={pomodoroStats.lilyPadCount}
          padSpecs={padSpecs}
          baseMood={baseMood}
          longBreak={timer.phase === "longBreak" || (timer.phase === "paused" && timer.pausedPhase === "longBreak")}
          focusProgress={focusProgress}
          focusColor={accent}
          showHavi={showHavi}
          biome={pomodoroSettings.biome}
          celebrateSignal={celebrateSignal}
          witherSignal={witherSignal}
          lifted={lifted}
          onLifted={openLake}
          hud={hud}
          onHudLayout={setHudBox}
          bottomClear={bottomClear}
        />}
        {/* the sky draws the timer; this is it for screen readers */}
        <p role="timer" className="sr-only">
          {clock} · {hud.label}
        </p>

        <div className={`pointer-events-none absolute inset-0 ${show(!lifted)}`}>
          {/* top: your lake · your progress, notifications, full screen */}
          <div
            data-pomodoro-hud className={`${layoutCss.hud} absolute inset-x-0 top-0 flex items-start justify-between gap-2 px-3 sm:px-5`}
            style={{ paddingTop: immersive ? "max(14px, env(safe-area-inset-top))" : "max(14px, var(--haven-content-top, 0px))" }}
          >
            <div data-pomodoro-actions className={`${layoutCss.actions} flex items-center gap-2`}>
            <StudyGroupsMenu soon={!groupsAvailable} open={groupsOpen} onToggle={() => setGroupsOpen((v) => !v)} onClose={() => setGroupsOpen(false)} disabled={inSession} />
            <div className={show(!inSession)} inert={inSession}>
              <WorldPicker value={pomodoroSettings.biome} onChange={(biome) => setPomodoroSettings({ biome })} disabled={inSession} />
            </div>
            <InteractionButton
              data-tour="pom-grove"
              onClick={() => setLifted(true)}
              aria-label={mapLabel}
              className={`pointer-events-auto flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors hover:bg-white/10 ${show(!inSession)}`}
              style={GLASS}
              inert={inSession}
            >
              <Trees size={16} />
              <span className="hidden sm:inline">{mapLabel}</span>
            </InteractionButton>
            </div>
            <div data-pomodoro-actions className={`${layoutCss.actions} flex items-center gap-2`}>
              <StudyAudioControls player={audio.player} state={audio.state} className={`${glassBtn} ${show(!quiet)}`}
                alertsEnabled={pomodoroSettings.soundEnabled && audio.state.alerts}
                onAlertsChange={(enabled) => setPomodoroSettings({ soundEnabled: enabled })} />
              <WorkspaceSplitButton className={`${glassBtn} ${show(!quiet)}`} style={GLASS} />
              <WorkspaceBackgroundButton className={`${glassBtn} ${show(!quiet)}`} style={GLASS} />
              <div className={`flex items-center gap-2 ${show(!inSession)}`} inert={inSession}>
                {notifBanner && (
                  <InteractionButton onClick={requestNotif} aria-label={t("pom_notifEnable")} title={t("pom_notifEnable")} className={`${glassBtn} relative`} style={GLASS}>
                    <Bell size={17} />
                    <span className="absolute end-2.5 top-2.5 h-1.5 w-1.5 rounded-full" style={{ background: "#f4c74e" }} />
                  </InteractionButton>
                )}
                <InteractionButton
                  onClick={() => setStatsOpen(true)}
                  aria-label={t("pom_stats")}
                  className="pointer-events-auto flex h-10 items-center gap-2 rounded-full px-3 text-sm font-medium transition-colors hover:bg-white/10 sm:px-4"
                  style={GLASS}
                >
                  <BarChart3 size={17} />
                  <span className="hidden sm:inline">{t("pom_stats")}</span>
                </InteractionButton>
              </div>
              <InteractionButton
                onClick={toggleImmersive}
                aria-label={t(filled ? "pom_fullscreenExit" : "pom_fullscreen")}
                title={t(filled ? "pom_fullscreenExit" : "pom_fullscreen")}
                className={`${glassBtn} ${show(!quiet)}`}
                style={GLASS}
              >
                {filled ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
              </InteractionButton>
            </div>
          </div>

          {/* under the timer: what the session is spent on — or, after one on a
              task, whether it's done (once Havi has landed on the new pad) */}
          <div
            className={`absolute inset-x-0 flex justify-center px-4 ${show(!!hudBox)}`}
            style={{ top: hudBox ? hudBox.chipTop : "40%" }}
            data-tour="pom-timer"
          >
            {askTask ? (
              <div className="pointer-events-auto w-full max-w-sm rounded-2xl px-5 py-4 text-center" style={{ ...GLASS, animation: "haven-fade-up 0.5s ease-out 2s backwards" }}>
                <p className="text-[15px] font-semibold">
                  {/* the name isolated, so a name in the other script keeps the quotes around it */}
                  {t(ASK[askTask.kind].q, { name: `⁨${askTask.name}⁩` })}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <InteractionButton
                    onClick={() => markDone(askTask)}
                    className="rounded-full px-5 py-2 text-sm font-semibold"
                    style={ACTION}
                  >
                    {t(ASK[askTask.kind].yes)}
                  </InteractionButton>
                  <InteractionButton
                    onClick={() => setAsk(null)}
                    className="rounded-full px-5 py-2 text-sm font-medium transition-colors hover:bg-white/10"
                    style={{ border: "1px solid rgba(255,255,255,0.22)" }}
                  >
                    {t(ASK[askTask.kind].later)}
                  </InteractionButton>
                </div>
              </div>
            ) : doneNote ? (
              // it was marked done: how long it took (next to the estimate), undo
              <div className="haven-fade-up pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-2xl px-4 py-3 text-sm" style={GLASS}>
                <Check size={17} className="shrink-0" style={{ color: BREAK_COLOR }} />
                <span className="flex-1">
                  {t("pom_doneSaved")}{" "}
                  {doneNote.estimate
                    ? t("pom_doneCompare", { estimate: dur(doneNote.estimate), actual: dur(doneNote.actual) })
                    : doneNote.actual > 0
                      ? t("pom_doneTotal", { actual: dur(doneNote.actual) })
                      : null}
                </span>
                <InteractionButton onClick={() => undoDone(doneNote.task)} className="shrink-0 font-semibold" style={{ color: "#f4d58a" }}>
                  {t("undo")}
                </InteractionButton>
                <InteractionButton onClick={() => setDoneNote(null)} aria-label={t("close")} className="shrink-0" style={{ opacity: 0.7 }}>
                  <X size={16} />
                </InteractionButton>
              </div>
            ) : (
              <div className="pointer-events-auto flex max-w-full justify-center">
                <TaskPicker
                  value={focusKey}
                  onChange={setFocusKey}
                  courses={courses}
                  tasks={tasks}
                  taskFocus={taskFocus}
                  currentWeek={currentWeek}
                  courseColor={courseColor}
                  locked={inSession}
                  line={taskLine}
                  onEstimate={(key, m) => setTaskFocus(key, { estimate: m })}
                  skipped={skipEstimate}
                  onSkipEstimate={(key) => setSkipEstimate((k) => [...k, key])}
                />
              </div>
            )}
          </div>

          {/* bottom, over the water: the one action, then the session's settings */}
          <div
            ref={bottomControls}
            className={`${layoutCss.bottom} absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 px-4 ${show(!quiet)}`}
            style={{ paddingBottom: "max(22px, env(safe-area-inset-bottom))" }}
          >
            <div className="pointer-events-auto">
              {store.historicalSemesterId ? <p className="rounded-full px-3 py-2 text-sm" style={GLASS}>
                {t("semesterHistoryPomodoroUnavailable")}
              </p> : <TimerControls
                timer={timer}
                onStart={onStart}
                onPause={onPause}
                onResume={onResume}
                onAbandon={onAbandon}
                onSkipBreak={onSkipBreak}
              />}
            </div>
            {idle && !store.historicalSemesterId && (
              <div className="pointer-events-auto flex flex-col items-center gap-2">
                <PomodoroSettings settings={{ ...pomodoroSettings, soundEnabled: pomodoroSettings.soundEnabled && audio.state.alerts }} onChange={(patch) => {
                  if (patch.soundEnabled !== undefined) audio.player.preferences({ alerts: patch.soundEnabled });
                  setPomodoroSettings(patch);
                }} />
                {!showHavi && (
                  <p className="rounded-full px-3 py-1 text-xs" style={GLASS}>
                    {t("pom_haviPremium")}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <GroveModal
        cosmetics={store.haviCosmetics}
        onGroups={!inSession ? () => { setGroveOpen(false); setLifted(false); setGroupsOpen(true); } : undefined}
        open={groveOpen}
        onClose={() => {
          setGroveOpen(false);
          setLifted(false);
        }}
        lilyPadCount={pomodoroStats.lilyPadCount}
        showHavi={showHavi}
        padSpecs={padSpecs}
        legend={lakeLegend}
        onSetColor={setCourseColor}
        biome={pomodoroSettings.biome}
      />

      <Modal open={statsOpen} onClose={() => setStatsOpen(false)} title={t("pom_stats")} variant="sheet">
        <PomodoroStats stats={pomodoroStats} semester={semester} />
      </Modal>
    </div>
  );
}
