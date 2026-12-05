"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Crown, Flame, Timer, Trophy } from "lucide-react";
import { Card } from "@/components/Card";
import { InteractionButton, InteractionLink } from "@/components/motion/Interaction";
import { useT } from "@/i18n";
import { useStore } from "@/store";
import { HaviOutfit } from "./FriendLeaderboard";
import { friendProfileHref, leagueXp, orderLeague, safeProfilePhoto, useFriendLeague, useLeagueDashboardPreference } from "./useFriendLeague";
import s from "./friendCards.module.css";

const metrics = [
  ["social_pomodoroMinutes", "nav_pomodoro", "social_leagueGapMinutes"],
  ["gam_xp", "gam_xp", "social_leagueGapPoints"],
  ["social_currentStreak", "social_leagueStreakMetric", "social_leagueGapDays"],
] as const;
type DashboardMetric = (typeof metrics)[number][0];

export function FriendsDashboardCard() {
  const { t, lang } = useT();
  const { accountId, authStatus, profilePhoto } = useStore();
  const [expanded, setExpanded] = useState(true);
  const [choice, setChoice] = useState<DashboardMetric>("social_pomodoroMinutes");
  const contentId = useId();
  const { enabled } = useLeagueDashboardPreference(accountId);
  const { rows, today } = useFriendLeague(accountId, enabled && authStatus === "signedIn");
  const viewer = rows?.find(row => row.isMe);
  const xp = viewer ? leagueXp(viewer) : undefined;
  const selected = metrics.find(([metric]) => metric === choice && (metric !== "gam_xp" || xp !== undefined)) ?? metrics[0];
  const [metric, metricLabel, unit] = selected;
  const ranked = useMemo(() => rows ? orderLeague(rows, "overall", metric, today) : [], [rows, metric, today]);
  const own = ranked.find(entry => entry.row.isMe);
  if (!enabled || !own) return null;

  const friends = ranked.filter(entry => entry.score > own.score).slice(-3).reverse();
  const closest = friends[0];
  const leaders = [...friends].reverse();
  const podium = leaders.length === 3 ? [leaders[1], leaders[0], leaders[2]] : leaders;
  const numbers = new Intl.NumberFormat(lang);
  const byStreak = metric === "social_currentStreak";
  const byPomodoro = metric === "social_pomodoroMinutes";
  const formatScore = (score: number) => t(unit, { n: String(score) });
  const gapTo = (score: number) => byStreak ? score - own.score : Math.floor(score - own.score) + 1;
  const rankLabel = t(own.tied ? "social_leagueTiedPlace" : "social_leaguePlace", { n: numbers.format(own.rank) });
  const ownPhoto = safeProfilePhoto(profilePhoto);

  return <Card padding="p-5" className={`mb-10 flex min-w-0 flex-col gap-3 ${s.dashboardLeague}`} data-tour="dash-friends">
    <div className={`flex flex-wrap items-center gap-3 ${s.dashboardHeader}`} data-expanded={expanded}>
      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${s.dashboardIcon}`}
        style={{ background: "var(--color-surface-alt)", color: "var(--color-primary)" }}>
        <Trophy size={22} aria-hidden />
      </div>
      <div className="min-w-0">
        <h2 className="text-sm font-medium">{t("social_leaderboard")}</h2>
        <p className="mt-0.5 text-xs" style={{ color: "var(--color-muted)" }}>
          {rankLabel} · {t(byStreak ? metricLabel : "social_leagueOverall")}
        </p>
      </div>
      <div className={s.dashboardActions}>
        <InteractionLink href="/workspace/friends/#friends-leaderboard" className={s.dashboardOpen} aria-label={t("social_openLeaderboard")}>{t(expanded ? "viewAll" : "social_openLeaderboard")}</InteractionLink>
        <InteractionButton type="button" className={s.dashboardToggle} aria-expanded={expanded} aria-controls={contentId}
          aria-label={t(expanded ? "social_collapseLeague" : "social_expandLeague")} onClick={() => setExpanded(value => !value)}>
          <ChevronDown size={18} aria-hidden />
        </InteractionButton>
      </div>
    </div>
    <div id={contentId} hidden={!expanded} className={s.dashboardExpanded}>
      <div className={`${s.filters} ${s.dashboardMetrics}`} role="group" aria-label={t("social_leagueSort")}>
        {metrics.filter(([id]) => id !== "gam_xp" || xp !== undefined).map(([id, label]) => <InteractionButton key={id}
          type="button" aria-pressed={metric === id} onClick={() => setChoice(id)}>{t(label)}</InteractionButton>)}
      </div>
      {podium.length > 0 && <ul className={s.dashboardPodium} data-count={podium.length} aria-label={t("social_friendsAhead")}>
        {podium.map(({ row, rank, score }) => <li key={row.username} data-tone={row === leaders[0].row ? "gold" : row === leaders[1]?.row ? "silver" : "bronze"}>
          <Link href={friendProfileHref(row.username)} prefetch={false} className={s.dashboardLeader}>
            {row === leaders[0].row && <Crown className={s.podiumCrown} size={17} aria-hidden />}
            <span className={s.podiumAvatar} aria-hidden><HaviOutfit outfit={row.outfit} /></span>
            <bdi className={s.podiumName}>{row.displayName || `@${row.username}`}</bdi>
            <span className={s.podiumScore}>{formatScore(score)}</span>
            <span className={s.podiumStep}>{numbers.format(rank)}</span>
          </Link>
        </li>)}
      </ul>}
      <div className={s.dashboardOwn}>
        <div className={s.dashboardOwnIdentity}>
          <span className={s.position}>{numbers.format(own.rank)}</span>
          {ownPhoto ? <img className={s.dashboardOwnPhoto} src={ownPhoto} alt="" /> : null}
          <strong>{t("social_leagueYou")}</strong>
        </div>
        <dl className={s.dashboardOwnStats}>
          <div><dt>{t("social_pomodoroMinutes")}</dt><dd>{numbers.format(own.minutes)}</dd></div>
          {xp === undefined
            ? <div><dt><Timer size={14} aria-hidden />{t("social_pomodoroSessions")}</dt><dd>{numbers.format(own.sessions)}</dd></div>
            : <div><dt>{t("gam_xp")}</dt><dd>{numbers.format(xp)}</dd></div>}
          <div><dt><Flame size={14} aria-hidden />{t("social_currentStreak")}</dt><dd>{numbers.format(own.streak)}</dd></div>
        </dl>
      </div>
      {closest ? <div className={s.dashboardGap}>
        <p>{t(byStreak ? "social_leagueStreakAhead" : "social_leagueToPassFriend", { amount: formatScore(gapTo(closest.score)), user: closest.row.displayName || `@${closest.row.username}` })}</p>
        <progress value={own.score} max={own.score + gapTo(closest.score)} aria-label={t("social_leagueProgress")} />
      </div> : <p className={s.dashboardGap}><Crown size={17} aria-hidden />{rankLabel}</p>}
    </div>
    {friends.length > 0 && <ul aria-label={t("social_friendsAhead")} hidden={expanded} className={`${s.dashboardCompact} grid grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] gap-x-4 gap-y-2`}>
      {friends.map(({ row, rank, sessions, score }) => <li key={row.username}
        className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2 border-t pt-2"
        style={{ borderColor: "var(--color-border)" }}>
        <span className="text-xs tabular-nums" style={{ color: "var(--color-muted)" }}>{numbers.format(rank)}</span>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <Link href={friendProfileHref(row.username)} prefetch={false} className="text-sm font-semibold hover:underline"
            style={{ color: "var(--color-primary)" }}><bdi>@{row.username}</bdi></Link>
          <p className="text-xs" style={{ color: "var(--color-muted)" }}>
            {formatScore(score)}{byPomodoro && <> · {t("social_leagueSessionCount", { n: String(sessions) })}</>}
          </p>
          <p className="text-xs">{t(byStreak ? "social_leagueGap" : "social_leagueToPass", { amount: formatScore(gapTo(score)) })}</p>
        </div>
      </li>)}
    </ul>}
  </Card>;
}
