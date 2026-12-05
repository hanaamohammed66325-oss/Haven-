'use client';

import { useState } from 'react';
import { CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react';
import { notesCopy } from '@/lib/notes/copy';
import { validMeetingDate, validMeetingTime } from '@/lib/notes/schedule';
import { newId, type FolderAppointment } from '@/lib/notes/types';
import s from './notes.module.css';

type Draft = { id?: string; title: string; time: string; weekly: boolean; date: string; day: number };
const blank: Draft = { title: '', time: '', weekly: false, date: '', day: 0 };

export function FolderAppointmentSettings({ appointments, language, onChange }: {
  appointments: FolderAppointment[]; language: 'ar' | 'en'; onChange: (appointments: FolderAppointment[]) => void;
}) {
  const t = notesCopy(language);
  const [draft, setDraft] = useState<Draft | null>(null);
  const weekdays = Array.from({ length: 7 }, (_, day) => new Intl.DateTimeFormat(language, { weekday: 'long' }).format(new Date(2024, 0, 7 + day)));
  const active = appointments.filter(item => item.deletedAt === undefined);
  const edit = (item: FolderAppointment) => setDraft({
    id: item.id, title: item.title, time: item.time, weekly: item.day !== undefined, day: item.day ?? 0, date: item.date ?? '',
  });
  const remove = (item: FolderAppointment) => {
    const updatedAt = Math.max(Date.now(), item.updatedAt + 1);
    onChange(appointments.map(entry => entry.id === item.id ? { ...entry, updatedAt, deletedAt: updatedAt } : entry));
    if (draft?.id === item.id) setDraft(null);
  };
  const valid = !!draft && validMeetingTime(draft.time) && (draft.weekly || validMeetingDate(draft.date));
  const save = () => {
    if (!draft || !valid) return;
    const original = active.find(item => item.id === draft.id);
    const item: FolderAppointment = {
      id: draft.id ?? newId(), title: draft.title.trim(), time: draft.time,
      updatedAt: Math.max(Date.now(), (original?.updatedAt ?? 0) + 1),
      ...(draft.weekly ? { day: draft.day } : { date: draft.date }),
    };
    onChange(draft.id ? appointments.map(entry => entry.id === draft.id ? item : entry) : [...appointments, item]);
    setDraft(null);
  };

  return <section className={s.folderAppointmentSettings} aria-label={t.folderAppointments}>
    <h3><CalendarDays size={17} aria-hidden />{t.folderAppointments}</h3>
    {active.length > 0 && <ul className={s.folderAppointmentList}>{active.map(item => <li key={item.id}>
      <div>
        {item.title && <strong><bdi>{item.title}</bdi></strong>}
        <span>{item.day === undefined ? new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(`${item.date}T12:00`)) : weekdays[item.day]} · <bdi>{item.time}</bdi></span>
      </div>
      <button type="button" className={s.iconButton} aria-label={t.editAppointment} onClick={() => edit(item)}><Pencil size={16} /></button>
      <button type="button" className={s.iconButton} aria-label={t.removeAppointment} onClick={() => remove(item)}><Trash2 size={16} /></button>
    </li>)}</ul>}
    {draft ? <div className={s.folderAppointmentFields}>
      <label>{t.appointmentTitle}<input value={draft.title} maxLength={100} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>{t.appointmentRepeat}<select aria-label={t.appointmentRepeat} value={draft.weekly ? 'weekly' : 'once'} onChange={event => setDraft({ ...draft, weekly: event.target.value === 'weekly' })}>
        <option value="once">{t.appointmentOnce}</option><option value="weekly">{t.appointmentWeekly}</option>
      </select></label>
      {draft.weekly ? <label>{t.appointmentDay}<select aria-label={t.appointmentDay} value={draft.day} onChange={event => setDraft({ ...draft, day: Number(event.target.value) })}>
        {weekdays.map((day, index) => <option value={index} key={day}>{day}</option>)}
      </select></label> : <label>{t.appointmentDate}<input type="date" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })} /></label>}
      <label>{t.appointmentTime}<input type="time" value={draft.time} onChange={event => setDraft({ ...draft, time: event.target.value })} /></label>
      <div className={s.folderAppointmentActions}>
        <button type="button" onClick={() => setDraft(null)}>{t.cancel}</button>
        <button type="button" className={s.primaryButton} disabled={!valid} onClick={save}>{draft.id ? t.saveAppointment : t.addAppointment}</button>
      </div>
    </div> : <button type="button" className={s.optionButton} onClick={() => setDraft(blank)}><Plus size={16} />{t.addAppointment}</button>}
  </section>;
}
