import { toISODate } from '@/lib/dates';
import type { FolderAppointment } from './types';

export interface WeeklyMeeting { id: string; day: number; time?: string | null }
export const validMeetingTime = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
export function validMeetingDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** Sort by the next local occurrence, including the transition to a new week. */
export function upcomingMeetings<T extends WeeklyMeeting>(sessions: readonly T[], now: Date, holidays?: ReadonlySet<string>): { session: T; date: Date }[] {
  return sessions.flatMap(session => {
    if (!Number.isInteger(session.day) || session.day < 0 || session.day > 6 || !validMeetingTime(session.time ?? '')) return [];
    const [hour, minute] = session.time!.split(':').map(Number);
    const date = new Date(now);
    date.setDate(now.getDate() + (session.day - now.getDay() + 7) % 7);
    date.setHours(hour, minute, 0, 0);
    if (date.getTime() < now.getTime()) date.setDate(date.getDate() + 7);
    while (holidays?.has(toISODate(date))) date.setDate(date.getDate() + 7);
    return [{ session, date }];
  }).sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function upcomingFolderAppointments(appointments: readonly FolderAppointment[], now: Date) {
  const active = appointments.filter(item => item.deletedAt === undefined);
  const recurring = active.filter((item): item is FolderAppointment & {day: number} => typeof item.day === 'number');
  const weekly = upcomingMeetings(recurring, now).map(item => ({ item: item.session, date: item.date }));
  const once = active.flatMap(item => {
    if (!item.date || !validMeetingDate(item.date) || !validMeetingTime(item.time)) return [];
    const date = new Date(`${item.date}T${item.time}:00`);
    return date >= now ? [{ item, date }] : [];
  });
  return [...weekly, ...once].sort((a, b) => a.date.getTime() - b.date.getTime() || a.item.id.localeCompare(b.item.id));
}
