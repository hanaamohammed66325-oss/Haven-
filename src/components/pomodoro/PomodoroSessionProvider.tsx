"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '@/store';
import { useT } from '@/i18n';
import { useStudyAudio } from './useStudyAudio';
import { setSoloStudyActive } from '@/lib/study/solo';
import { createInitialTimer, startFocus, startBreak, pause, resume, completeFocus, abandon, phaseOf, type TimerState } from '@/lib/pomodoro/timerEngine';
import { focusTasks, isTaskKey, plannerIdOf, type FocusTask } from '@/lib/pomodoro/focusTasks';
import { semesterProgress } from '@/lib/grades';
import { toISODate } from '@/lib/dates';
import type { AchievementSemester } from '@/lib/pomodoro/achievementHistory';
import { onAccountDataQuiesce } from '@/lib/accountReset';

function fireNotif(title: string, body: string, tag: string) {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(title, { body, tag, icon: '/icons/icon-192.png' }); } catch { /* Optional browser alert. */ }
}

/** Whole seconds left until a wall-clock deadline (never negative). */
const secondsUntil = (deadline: number) => Math.max(0, Math.ceil((deadline - Date.now()) / 1000));

/** The shell owns the session; opening or closing its visual page never owns time. */
function useSessionRuntime() {
  const { courses, planner, semester, historicalSemesterId, pomodoroSettings, taskFocus, recordPomodoroComplete, recordPomodoroAbandon, setTaskFocus, updatePlannerNote } = useStore();
  const { t } = useT();
  const audio = useStudyAudio();
  const [timer, setTimer] = useState<TimerState>(createInitialTimer);
  const { idle, running, inSession } = phaseOf(timer);
  const [focusKey, setFocusKey] = useState('');
  const currentWeek = useMemo(() => semesterProgress(semester).currentWeek, [semester]);
  const tasks = useMemo(() => focusTasks(courses, planner.notes, currentWeek, taskFocus), [courses, planner.notes, currentWeek, taskFocus]);
  const focusTask = isTaskKey(focusKey) ? tasks.find(x => x.key === focusKey) ?? null : null;
  const focusCourseId = focusTask ? focusTask.courseId : focusKey || null;
  const [ask, setAsk] = useState<string | null>(null);
  const [doneNote, setDoneNote] = useState<{ task: FocusTask; estimate?: number; actual: number } | null>(null);
  const [skipEstimate, setSkipEstimate] = useState<string[]>([]);
  const [celebrateSignal, setCelebrateSignal] = useState(0);
  const [witherSignal, setWitherSignal] = useState(0);
  const deadlineRef = useRef<number | null>(null);
  const timerRef = useRef(timer);
  const settingsRef = useRef(pomodoroSettings);
  const semesterRef = useRef(semester);
  const earnedSemesterRef = useRef<AchievementSemester | undefined>(undefined);
  const focusRef = useRef({ courseId: focusCourseId, task: focusTask?.key ?? null });
  timerRef.current = timer;
  settingsRef.current = pomodoroSettings;
  semesterRef.current = semester;
  focusRef.current = { courseId: focusCourseId, task: focusTask?.key ?? null };

  useEffect(() => {
    setSoloStudyActive(inSession);
    return () => setSoloStudyActive(false);
  }, [inSession]);
  useEffect(() => {
    if (isTaskKey(focusKey) && !focusTask && idle) setFocusKey('');
  }, [focusKey, focusTask, idle]);

  // Apply each transition once, outside React state updaters (also in Strict Mode).
  const commit = useCallback((next: TimerState, counting: boolean) => {
    timerRef.current = next;
    deadlineRef.current = counting ? Date.now() + next.secondsRemaining * 1000 : null;
    setTimer(next);
  }, []);
  useEffect(() => onAccountDataQuiesce(() => {
    deadlineRef.current = null;
    earnedSemesterRef.current = undefined;
    audio.player.pause();
    commit(createInitialTimer(), false);
    setAsk(null); setDoneNote(null); setFocusKey('');
  }), [audio.player, commit]);

  const handleFocusComplete = useCallback(() => {
    const settings = settingsRef.current;
    if (settings.soundEnabled) audio.player.notify('study');
    fireNotif(t('pom_title'), t('pom_notifFocusDone'), 'pom-focus-done');
    recordPomodoroComplete(focusRef.current.courseId, focusRef.current.task, earnedSemesterRef.current);
    if (focusRef.current.task) setAsk(focusRef.current.task);
    setCelebrateSignal(n => n + 1);
    const next = startBreak(completeFocus(timerRef.current), settings);
    commit(settings.autoStartBreaks ? next : { ...next, phase: 'paused', pausedPhase: next.phase as 'shortBreak' | 'longBreak' }, settings.autoStartBreaks);
  }, [audio.player, t, recordPomodoroComplete, commit]);

  const endBreak = useCallback(() => {
    const settings = settingsRef.current;
    if (settings.autoStartFocus) {
      earnedSemesterRef.current = { ...semesterRef.current };
      commit(startFocus(timerRef.current, settings), true);
    } else commit(abandon(timerRef.current), false);
  }, [commit]);

  const handleBreakComplete = useCallback(() => {
    if (settingsRef.current.soundEnabled) audio.player.notify('break');
    fireNotif(t('pom_title'), t(timerRef.current.phase === 'longBreak' ? 'pom_notifLongBreakDone' : 'pom_notifBreakDone'), 'pom-break-done');
    endBreak();
  }, [audio.player, t, endBreak]);

  useEffect(() => {
    if (!running || deadlineRef.current == null) return;
    const recompute = () => {
      const deadline = deadlineRef.current;
      if (deadline == null) return;
      const remaining = secondsUntil(deadline);
      if (remaining <= 0) {
        // Claim this deadline before another tick/visibility event can finish it.
        deadlineRef.current = null;
        if (timerRef.current.phase === 'focus') handleFocusComplete();
        else handleBreakComplete();
      } else if (timerRef.current.secondsRemaining !== remaining) {
        const next = { ...timerRef.current, secondsRemaining: remaining };
        timerRef.current = next;
        setTimer(next);
      }
    };
    const onVisible = () => { if (!document.hidden) recompute(); };
    const interval = window.setInterval(recompute, 1000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', recompute);
    recompute();
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', recompute);
    };
  }, [running, handleFocusComplete, handleBreakComplete]);

  const onStart = () => {
    if (historicalSemesterId) return;
    if (!phaseOf(timerRef.current).idle) return;
    earnedSemesterRef.current = { ...semesterRef.current };
    setAsk(null); setDoneNote(null);
    commit(startFocus(timerRef.current, settingsRef.current), true);
    audio.player.arm();
  };
  const onPause = () => {
    if (!phaseOf(timerRef.current).running) return;
    const remaining = deadlineRef.current == null ? timerRef.current.secondsRemaining : secondsUntil(deadlineRef.current);
    if (remaining <= 0) {
      deadlineRef.current = null;
      if (timerRef.current.phase === 'focus') handleFocusComplete(); else handleBreakComplete();
      return;
    }
    commit(pause({ ...timerRef.current, secondsRemaining: remaining }), false);
  };
  const onResume = () => {
    if (timerRef.current.phase !== 'paused') return;
    commit(resume(timerRef.current), true);
    audio.player.arm();
  };
  const onAbandon = () => {
    if (timerRef.current.phase === 'focus' || timerRef.current.pausedPhase === 'focus') {
      recordPomodoroAbandon(); setWitherSignal(n => n + 1);
    }
    commit(abandon(timerRef.current), false);
  };
  const markDone = (task: FocusTask) => {
    const previous = taskFocus[task.key];
    setTaskFocus(task.key, { done: true, doneAt: toISODate(new Date()) });
    if (task.kind === 'planner') updatePlannerNote(plannerIdOf(task.key), { done: true });
    setAsk(null); setFocusKey(task.courseId ?? '');
    setDoneNote({ task, estimate: previous?.estimate, actual: previous?.minutes ?? 0 });
  };
  const undoDone = (task: FocusTask) => {
    setTaskFocus(task.key, { done: false });
    if (task.kind === 'planner') updatePlannerNote(plannerIdOf(task.key), { done: false });
    setFocusKey(task.key); setDoneNote(null);
  };
  return { timer, audio, focusKey, setFocusKey, currentWeek, tasks, focusTask, focusCourseId,
    ask, setAsk, doneNote, setDoneNote, skipEstimate, setSkipEstimate, celebrateSignal, witherSignal,
    onStart, onPause, onResume, onAbandon, onSkipBreak: endBreak, markDone, undoDone };
}

type Session = ReturnType<typeof useSessionRuntime>;
const SessionContext = createContext<Session | null>(null);

/** Key this provider by account in AppShell, so no timer/audio crosses accounts. */
export function PomodoroSessionProvider({ children }: { children: ReactNode }) {
  const session = useSessionRuntime();
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

/** Standalone existing demos can still render the page without AppShell. */
export function PomodoroSessionBoundary({ children }: { children: ReactNode }) {
  const existing = useContext(SessionContext);
  return existing ? children : <PomodoroSessionProvider>{children}</PomodoroSessionProvider>;
}

export function useOptionalPomodoroSession() { return useContext(SessionContext); }
export function usePomodoroSession() {
  const session = useOptionalPomodoroSession();
  if (!session) throw new Error('PomodoroSessionProvider is required');
  return session;
}
