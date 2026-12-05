"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { toISODate } from "@/lib/dates";
import { earnedBadgeCount, MAX_TIER } from "@/lib/gamification";
import { FRIEND_LEAGUE_DETAILS, friendRankings, type FriendRanking } from "@/lib/social";
import { activeStreak } from "@/lib/streak";

export const leagueMetrics = ["social_pomodoroMinutes", "social_badgeCount", "social_currentStreak"] as const;
export const gpaLeagueMetrics = { cumulative: "social_currentCumulativeGpa", semester: "social_currentSemesterGpa" } as const;
export type LeagueMetric = (typeof leagueMetrics)[number] | (typeof gpaLeagueMetrics)[keyof typeof gpaLeagueMetrics] | "gam_xp";
export type LeaguePeriod = "week" | "month" | "overall";
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

export function leagueMedalTier(tier: unknown) {
  return typeof tier === "number" && Number.isInteger(tier) && tier >= 1 && tier <= MAX_TIER ? tier : null;
}

export function leagueXp(row: FriendRanking) {
  return typeof row.xp === "number" && row.xp >= 0 && row.xp <= Number.MAX_SAFE_INTEGER ? row.xp : undefined;
}

export function useFriendLeague(revision: unknown, enabled = true, details = false, refreshKey = 0) {
  const today = toISODate(new Date());
  const [result, setResult] = useState<{ revision: unknown; today: string; refreshKey: number; rows: FriendRanking[] | null }>();
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let refreshing = false;
    let loaded = false;
    const refresh = async () => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        const rows = await friendRankings(today, details);
        if (current) setResult({ revision, today, refreshKey, rows });
        loaded = true;
      } catch {
        if (current && !loaded) setResult({ revision, today, refreshKey, rows: null });
      } finally { refreshing = false; }
    };
    void refresh();
    const watch = details && FRIEND_LEAGUE_DETAILS;
    const timer = watch ? window.setInterval(refresh, 30_000) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      current = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, revision, today, details, refreshKey]);
  const rows = enabled && result?.revision === revision && result?.today === today && result?.refreshKey === refreshKey ? result.rows : undefined;
  return { rows, today, hasPeriods: Boolean(rows?.length && rows.every(row => row.periods?.week && row.periods?.month)) };
}

export function orderLeague(rows: FriendRanking[], period: LeaguePeriod, metric: LeagueMetric, today: string) {
  const gpaKind = period !== "overall" ? null : metric === gpaLeagueMetrics.cumulative ? "cumulative" : metric === gpaLeagueMetrics.semester ? "semester" : null;
  const byXp = period === "overall" && metric === "gam_xp";
  const sorted = rows.filter(row => (!gpaKind || row.currentGpa?.[gpaKind] != null) && (!byXp || leagueXp(row) !== undefined)).map(row => {
    const tier = leagueMedalTier(row.badgeTier);
    const badgeCount = tier && Array.isArray(row.badges) ? earnedBadgeCount(row.badges, tier) : null;
    const medalHistory = [];
    if (tier) {
      for (let previous = 1; previous < tier; previous++) {
        const recorded = row.badgeHistory?.[previous];
        const earned = Array.isArray(recorded) ? earnedBadgeCount(recorded, previous) : 0;
        if (earned) medalHistory.push({ tier: previous, count: earned });
      }
    }
    const streak = activeStreak(count(row.streak), typeof row.lastActive === "string" ? row.lastActive : null, today);
    const activity = period === "overall" ? row : row.periods?.[period];
    const minutes = count(activity?.minutes);
    const sessions = count(activity?.sessions);
    let score = minutes;
    if (gpaKind) score = row.currentGpa![gpaKind]!.value;
    else if (byXp) score = row.xp!;
    else if (period === "overall" && metric === leagueMetrics[1]) score = (badgeCount ?? 0) + medalHistory.reduce((sum, medal) => sum + medal.count, 0);
    else if (period === "overall" && metric === leagueMetrics[2]) score = streak;
    return { row, tier, badgeCount, medalHistory, streak, minutes, sessions, score };
  }).sort((a, b) => b.score - a.score || Number(b.row.isMe) - Number(a.row.isMe) || a.row.username.localeCompare(b.row.username));

  let rank = 1;
  return sorted.map((entry, index) => {
    if (index && sorted[index - 1].score !== entry.score) rank = index + 1;
    const tied = sorted[index - 1]?.score === entry.score || sorted[index + 1]?.score === entry.score;
    return { ...entry, rank, tied };
  });
}

/** A friend's profile photo, only when it is an inline JPEG, PNG or WebP image. */
export const safeProfilePhoto = (photo: string | null | undefined): string | null =>
  photo && /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(photo) ? photo : null;

export const friendProfileHref = (handle: string) => `/workspace/friends/profile/?user=${encodeURIComponent(handle)}`;

const DASHBOARD_LEAGUE_CHANGE = "haven-dashboard-friends-change";
function watchDashboardLeague(change: () => void) {
  window.addEventListener(DASHBOARD_LEAGUE_CHANGE, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(DASHBOARD_LEAGUE_CHANGE, change);
    window.removeEventListener("storage", change);
  };
}

export function useLeagueDashboardPreference(accountId: string | null | undefined) {
  const key = accountId ? `haven-dashboard-friends:${accountId}` : null;
  const read = () => {
    try { return key !== null && window.localStorage.getItem(key) !== "off"; }
    catch { return false; }
  };
  const enabled = useSyncExternalStore(watchDashboardLeague, read, () => false);
  const setEnabled = (next: boolean) => {
    if (!key) return;
    try { window.localStorage.setItem(key, next ? "on" : "off"); }
    catch { return; }
    window.dispatchEvent(new Event(DASHBOARD_LEAGUE_CHANGE));
  };
  return { enabled, setEnabled };
}
