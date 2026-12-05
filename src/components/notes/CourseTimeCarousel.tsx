'use client';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { notesCopy } from '@/lib/notes/copy';
import { upcomingFolderAppointments, upcomingMeetings, type WeeklyMeeting } from '@/lib/notes/schedule';
import type { FolderAppointment } from '@/lib/notes/types';
import s from './notes.module.css';

export function CourseTimeCarousel({ sessions, appointments, now, language, clockFormat, holidays }: {
  sessions?: readonly WeeklyMeeting[]; appointments?: readonly FolderAppointment[];
  holidays?: ReadonlySet<string>; now: Date; language: 'ar' | 'en'; clockFormat: '12' | '24';
}) {
  const t = notesCopy(language);
  const reducedMotion = useReducedMotion();
  const isFolder = appointments !== undefined;
  const meetings: { id: string; date: Date; title?: string }[] = isFolder
    ? upcomingFolderAppointments(appointments, now).map(({ item, date }) => ({ id: item.id, date, title: item.title }))
    : upcomingMeetings(sessions ?? [], now, holidays).map(({ session, date }) => ({ id: session.id, date }));
  const nearestId = meetings[0]?.id;
  const dateFormat: Intl.DateTimeFormatOptions = isFolder
    ? { weekday: 'short', day: 'numeric', month: 'short' }
    : { weekday: 'long', day: 'numeric', month: 'short' };
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [direction, setDirection] = useState(1);
  useEffect(() => setSelectedId(null), [nearestId]);
  const index = Math.max(0, meetings.findIndex(item => item.id === selectedId));
  const meeting = meetings[index];
  if (!meeting) return isFolder ? null : <p className={s.meetingEmpty}>{t.noScheduledTime}</p>;
  const move = (step: number) => { const next = meetings[index + step]; if (next) { setDirection(step * (language === 'ar' ? -1 : 1)); setSelectedId(next.id); } };
  const Previous = language === 'ar' ? ChevronRight : ChevronLeft;
  const Next = language === 'ar' ? ChevronLeft : ChevronRight;
  const label = isFolder ? t.folderAppointments : t.weeklySchedule;
  const previousLabel = isFolder ? t.previousAppointment : t.previousClass;
  const nextLabel = isFolder ? t.nextAppointment : t.nextClass;
  return <section className={s.meetingCarousel} aria-label={label}>
    <div className={s.meetingViewport} aria-live="polite" aria-atomic="true">
      <AnimatePresence initial={false} mode="popLayout" custom={direction}>
        <motion.div key={meeting.id} className={s.meetingSlide} custom={direction} initial={reducedMotion ? false : { opacity: 0, x: direction * 24 }} animate={{ opacity: 1, x: 0 }} exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: direction * -24 }} transition={{ duration: reducedMotion ? 0 : .22, ease: [.22, 1, .36, 1] }}>
          <span className={s.meetingCaption}>{isFolder
            ? (index === 0 ? t.nearestAppointment : t.laterAppointment)
            : (index === 0 ? t.nearestClass : t.laterClass)}</span>
          <div className={s.meetingTime}><strong dir="ltr">{new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hourCycle: clockFormat === '24' ? 'h23' : 'h12' }).format(meeting.date)}</strong><span>{new Intl.DateTimeFormat(language, dateFormat).format(meeting.date)}</span></div>
          {meeting.title && <span className={s.folderAppointmentTitle}><bdi>{meeting.title}</bdi></span>}
        </motion.div>
      </AnimatePresence>
    </div>
    {meetings.length > 1 && <nav className={s.meetingNavigation} aria-label={label}>
      <span className={s.meetingProgress} aria-hidden="true">{meetings.map((item, at) => <i key={item.id} data-active={at === index} />)}</span>
      <button type="button" aria-label={previousLabel} title={previousLabel} disabled={index === 0} onClick={() => move(-1)}><Previous size={17} /></button>
      <button type="button" aria-label={nextLabel} title={nextLabel} disabled={index === meetings.length - 1} onClick={() => move(1)}><Next size={17} /></button>
    </nav>}
  </section>;
}
