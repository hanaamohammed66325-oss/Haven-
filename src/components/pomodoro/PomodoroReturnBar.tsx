"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowUpRight, Pause, Timer, Users } from 'lucide-react';
import { useOptionalPomodoroSession } from './PomodoroSessionProvider';
import { useT } from '@/i18n';
import { useStore } from '@/store';
import { formatClock } from '@/lib/pomodoro/timerEngine';
import { activeRoomSnapshot, activeRoomServerSnapshot, subscribeActiveRoom } from '@/lib/study/activeRoom';
import { roundClock } from '@/lib/study/rules';
import { RoundAudioAlerts } from '@/lib/studyAudio/roundAlerts';
import styles from '@/components/workspace/StudyWorkspace.module.css';

export function PomodoroReturnBar({ pageVisible = true, onReveal }: { pageVisible?: boolean; onReveal?: () => void }) {
  const solo = useOptionalPomodoroSession();
  const room = useSyncExternalStore(subscribeActiveRoom, activeRoomSnapshot, activeRoomServerSnapshot);
  const { accountId } = useStore();
  const path = usePathname();
  const router = useRouter();
  const { t } = useT();
  return <>
    {solo && (solo.timer.phase !== 'idle' || solo.ask || solo.doneNote) && !(pageVisible && path?.startsWith('/pomodoro')) &&
      <button type="button" className={styles.returnButton} onClick={() => { onReveal?.(); router.push('/pomodoro/'); }} title={t('workspace_returnSolo')} aria-label={`${t('workspace_returnSolo')} · ${formatClock(solo.timer.secondsRemaining)}`}>
        {solo.timer.phase === 'paused' ? <Pause size={16} /> : <Timer size={16} />}<strong dir="ltr">{formatClock(solo.timer.secondsRemaining)}</strong><span>{t('workspace_returnSolo')}</span><ArrowUpRight size={14} />
      </button>}
    {room && room.account === accountId && <GroupReturn room={room} onReveal={onReveal} visible={pageVisible && path?.startsWith('/study') === true} />}
  </>;
}

function GroupReturn({ room, visible, onReveal }: { room: NonNullable<ReturnType<typeof activeRoomSnapshot>>; visible: boolean; onReveal?: () => void }) {
  const view = useSyncExternalStore(room.session.subscribe, room.session.view, room.session.view);
  const [now, setNow] = useState(() => room.session.serverNow());
  const { t } = useT();
  const router = useRouter();
  const audio = useOptionalPomodoroSession()?.audio;
  const alerts = useRef(new RoundAudioAlerts());
  useEffect(() => {
    if (!view.state?.sitting || view.ended) return;
    const update = () => setNow(room.session.serverNow());
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [room, view.state?.sitting, view.ended]);
  const round = view.state?.round ?? null;
  useEffect(() => {
    const alert = alerts.current.observe(round, now);
    if (alert) audio?.player.notify(alert);
  }, [round, now, audio?.player]);
  if (visible || !view.state?.sitting || view.ended) return null;
  const clock = view.state.round ? roundClock(view.state.round, now) : null;
  const remaining = clock ? (clock.phase === 'break' ? clock.breakLeftMs : clock.studyLeftMs) / 1000 : null;
  const label = t('study_returnLabel', { group: view.state.group.name });
  return <button type="button" className={styles.returnButton} onClick={() => { onReveal?.(); router.push(`/study/?g=${room.groupId}`); }} title={label} aria-label={label}>
    <Users size={16} />{remaining !== null && <strong dir="ltr">{formatClock(Math.ceil(remaining))}</strong>}<span>{view.state.group.name}</span><ArrowUpRight size={14} />
  </button>;
}
