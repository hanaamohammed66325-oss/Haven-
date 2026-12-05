"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, Crown, Flame, GraduationCap, Timer, Trophy } from "lucide-react";
import { drawHaviFrame, drawHaviStill, HAVI_DRAW_H, HAVI_GRID_W } from "@/components/HaviMascot";
import { TierMedal } from "@/components/BadgeCrest";
import { InteractionButton, InteractionLink } from "@/components/motion/Interaction";
import { useT } from "@/i18n";
import { useStore } from "@/store";
import type { TranslationKey } from "@/i18n/translations/en";
import { normalizeHaviOutfit } from "@/lib/haviOutfit";
import { friendLeagueParticipation, friendProfile, type FriendProfile, type FriendRanking, type FriendGpaKind, type FriendGpas, type SharedGpa } from "@/lib/social";
import { friendProfileHref, gpaLeagueMetrics, leagueMetrics, orderLeague, safeProfilePhoto, useFriendLeague, type LeagueMetric, type LeaguePeriod } from "./useFriendLeague";
import s from "./friendCards.module.css";

const periods = [["week", "social_leagueWeek"], ["month", "social_leagueMonth"], ["overall", "social_leagueOverall"]] as const;

export function HaviOutfit({ outfit, awake }: { outfit: unknown; awake?: boolean }) {
  const { t } = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  // Polls hand back a new array each time; redraw only when the outfit changes.
  const clothingKey = normalizeHaviOutfit(outfit).join(" ");
  useEffect(() => {
    const image = canvas.current;
    if (!image) return;
    const clothing = clothingKey ? clothingKey.split(" ") : [];
    const activity = awake === false ? "sleep" : "watch";
    drawHaviStill(image, clothing, activity);
    if (awake === undefined || typeof IntersectionObserver === "undefined") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    let timer: number | undefined;
    let frame = 0;
    const sync = () => {
      window.clearInterval(timer);
      if (inView && !document.hidden && !reduced.matches) {
        timer = window.setInterval(() => drawHaviFrame(image, activity, ++frame, clothing), 125);
      }
    };
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); });
    observer.observe(image);
    document.addEventListener("visibilitychange", sync);
    reduced.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      reduced.removeEventListener("change", sync);
    };
  }, [clothingKey, awake]);
  const label = awake === undefined ? "Havi" : t(awake ? "social_haviAwake" : "social_haviAsleep");
  return <canvas ref={canvas} width={HAVI_GRID_W} height={HAVI_DRAW_H} className={s.havi} aria-label={label} title={label} role="img" />;
}

const entryHref = (row: FriendRanking) => row.isMe ? "/profile/" : friendProfileHref(row.username);
const gpaKinds = ["cumulative", "semester"] as const;
const formatGpa = (gpa: SharedGpa, numbers: Intl.NumberFormat) => <bdi dir="ltr">{numbers.format(gpa.value)} / {numbers.format(gpa.scale)}</bdi>;

export function FriendLeaderboard({ revision }: { revision: unknown }) {
  const { accountId } = useStore();
  return <Leaderboard key={accountId} revision={revision} signedIn={Boolean(accountId)} />;
}

function Leaderboard({ revision, signedIn }: { revision: unknown; signedIn: boolean }) {
  const { t, lang } = useT();
  const [refreshKey, setRefreshKey] = useState(0);
  const { rows, today, hasPeriods } = useFriendLeague(revision, true, true, refreshKey);
  const [participates, setParticipates] = useState<boolean>();
  const [updating, setUpdating] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void friendLeagueParticipation().then(value => {
      if (active && typeof value === "boolean") setParticipates(value);
    }, () => {});
    return () => { active = false; };
  }, [signedIn]);

  async function changeParticipation() {
    if (participates === undefined || updating) return;
    setUpdating(true);
    setUpdateFailed(false);
    try {
      const value = await friendLeagueParticipation(!participates);
      if (typeof value !== "boolean") throw new Error("Invalid participation response");
      setParticipates(value);
      setRefreshKey(key => key + 1);
    } catch {
      setUpdateFailed(true);
    } finally {
      setUpdating(false);
    }
  }
  const [choice, setChoice] = useState<LeaguePeriod>("week");
  const [metric, setMetric] = useState<LeagueMetric>("social_pomodoroMinutes");
  const period = hasPeriods ? choice : "overall";
  const ownMetrics = rows?.find(row => row.isMe)?.currentGpa;
  const availableGpas = gpaKinds.filter(kind => ownMetrics?.[kind] != null);
  const metrics: readonly LeagueMetric[] = [...leagueMetrics, ...availableGpas.map(kind => gpaLeagueMetrics[kind])];
  const scoreLabel = period === "overall" && metrics.includes(metric) ? metric : "social_pomodoroMinutes";
  const numbers = new Intl.NumberFormat(lang);
  const ranked = rows ? orderLeague(rows, period, scoreLabel, today) : [];
  const gpaKind: FriendGpaKind | undefined = availableGpas.find(kind => gpaLeagueMetrics[kind] === scoreLabel);
  const scoreGpa = (row: FriendRanking) => gpaKind ? row.currentGpa?.[gpaKind] : undefined;
  const own = ranked.find(entry => entry.row.isMe);
  const leaders = ranked.filter(entry => entry.score > 0).slice(0, 3);
  return <section className={`${s.panel} ${s.league}`} aria-labelledby="friends-leaderboard" data-tour="friends-board">
    <header className={s.header}>
      <div className={s.title}>
        <span className={s.leagueIcon}><Trophy size={23} aria-hidden /></span>
        <h2 id="friends-leaderboard" className="font-display">{t("social_leaderboard")}</h2>
      </div>
      {hasPeriods && <div className={s.filters} role="group" aria-label={t("social_leaguePeriod")}>
        {periods.map(([id, label]) => <InteractionButton key={id} aria-pressed={choice === id}
          onClick={() => setChoice(id)}>{t(label)}</InteractionButton>)}
      </div>}
    </header>
    {participates !== undefined && <div className={s.participation} data-tour="friends-participation">
      <p className={s.muted} role="status">{t(updateFailed ? "social_error" : participates ? "social_leagueParticipationOn" : "social_leagueParticipationOff")}</p>
      <div className={s.filters}>
        <InteractionButton type="button" disabled={updating} onClick={() => void changeParticipation()}>
          {t(participates ? "social_leagueLeave" : "social_leagueJoin")}
        </InteractionButton>
      </div>
    </div>}
    {rows === null ? <p className={s.muted} role="status">{t("social_offline")}</p>
      : !rows ? <p className={s.muted} role="status">{t("social_loading")}</p>
      : !ranked.length ? <p className={s.muted}>{t("social_empty")}</p>
      : <>
        {leaders.length >= 2 && <div className={s.podium} data-size={leaders.length}>
          {leaders.map(({ row, rank, score }) => <Link className={s.leader} key={row.username} data-rank={rank}
            href={entryHref(row)} aria-label={t("social_leaguePodiumUser", { n: numbers.format(rank), user: `@${row.username}` })}>
            <span className={s.leaderOutfit}><HaviOutfit outfit={row.outfit} awake={row.awake} /></span>
            <span className={s.leaderRank}>{rank === 1 && <Crown size={15} aria-hidden />}{numbers.format(rank)}</span>
            <bdi>{row.displayName || `@${row.username}`}</bdi>
            <strong>{scoreGpa(row) ? formatGpa(scoreGpa(row)!, numbers) : numbers.format(score)}</strong>
            <small>{t(scoreLabel)}</small>
          </Link>)}
        </div>}
        <div className={s.rankingBar}>
          {own && <p className={s.ownPlace}>{t(own.tied ? "social_leagueTiedPlace" : "social_leaguePlace", { n: numbers.format(own.rank) })}</p>}
          {period === "overall" && <div className={s.filters} role="group" aria-label={t("social_leagueSort")}>
            {metrics.map(option => <InteractionButton key={option} aria-pressed={scoreLabel === option}
              onClick={() => setMetric(option)}>{t(option)}</InteractionButton>)}
          </div>}
        </div>
        <ol className={s.rankings} aria-label={t("social_leaderboard")}>
          {ranked.map(({ row, tier, rank, tied, streak, minutes, sessions }) =>
            <li className={s.rank} key={row.username} data-own={row.isMe}>
            <div className={s.identity}>
              <span className={s.position} title={tied ? t("social_leagueTiedRank", { n: numbers.format(rank) }) : undefined}>{numbers.format(rank)}</span>
              <span className={s.rowOutfit}><HaviOutfit outfit={row.outfit} awake={row.awake} /></span>
              <div className={s.person}>
                {row.displayName && <strong><bdi>{row.displayName}</bdi></strong>}
                <InteractionLink href={entryHref(row)}><bdi>@{row.username}</bdi><ChevronRight size={15} className={s.next} aria-hidden /></InteractionLink>
              </div>
            </div>
            <dl className={s.stats}>
              <div>
                <dt>{t("social_badgeLevel")}</dt>
                <dd className={s.badgeCount}>
                  {tier ? <span className={s.medal} role="img" aria-label={t(`gam_tierLabel_${tier}` as TranslationKey)}><TierMedal tier={tier} size={20} />{t(`gam_tierLabel_${tier}` as TranslationKey)}</span> : "—"}
                </dd>
              </div>
              <div><dt><Flame size={14} aria-hidden />{t("social_currentStreak")}</dt><dd>{numbers.format(streak)}</dd></div>
              <div><dt><Timer size={14} aria-hidden />{t("social_pomodoroMinutes")}</dt><dd>{numbers.format(minutes)}</dd></div>
              {gpaKind && scoreGpa(row)
                ? <div><dt>{t(gpaLeagueMetrics[gpaKind])}</dt><dd>{formatGpa(scoreGpa(row)!, numbers)}</dd></div>
                : <div><dt>{t("social_pomodoroSessions")}</dt><dd>{numbers.format(sessions)}</dd></div>}
            </dl>
          </li>)}
        </ol>
      </>}
  </section>;
}

export function SharedGpaCards({ gpas }: { gpas?: FriendGpas }) {
  const { t, lang } = useT();
  const numbers = new Intl.NumberFormat(lang);
  const shared = gpaKinds.flatMap(kind => {
    const gpa = gpas?.[kind];
    return gpa ? [{ kind, gpa }] : [];
  });
  if (!shared.length) return null;
  return <dl className={s.profileGpas} data-shared-gpa>
    {shared.map(({ kind, gpa }) => <div key={kind}><dt>{t(gpaLeagueMetrics[kind])}</dt><dd>{formatGpa(gpa, numbers)}</dd></div>)}
  </dl>;
}

export function FriendProfileView() {
  const { t } = useT();
  const [profile, setProfile] = useState<FriendProfile | null>();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let current = true;
    const handle = new URLSearchParams(window.location.search).get("user")?.toLowerCase() ?? "";
    void friendProfile(handle).then(row => { if (current) setProfile(row ?? null); }, () => { if (current) setUnavailable(true); });
    return () => { current = false; };
  }, []);
  const photo = safeProfilePhoto(profile?.photo);
  return <main className={s.page}>
    <InteractionLink className={s.back} href="/workspace/friends/#friends-leaderboard">{t("hub_friends")}</InteractionLink>
    <section className={`${s.panel} ${s.profilePanel}`}>
      {unavailable || profile === null
        ? <p role="status">{t(unavailable ? "social_offline" : "social_noMatch")}</p>
        : !profile ? <p role="status">{t("social_loading")}</p>
        : <>
          <header className={s.profileHeader}>
            {photo ? <img src={photo} alt="" className={s.avatar} />
              : <span aria-hidden className={s.avatar}>{(profile.name || profile.username).slice(0, 1).toLocaleUpperCase()}</span>}
            <div className={s.profileIdentity}>
              <h1 className="font-display text-2xl">{profile.name || profile.username}</h1>
              <bdi className={s.muted}>@{profile.username}</bdi>
            </div>
          </header>
          <SharedGpaCards gpas={profile.currentGpa} />
          <h2 className={s.academicTitle}><GraduationCap size={19} aria-hidden />{t("social_academicProfile")}</h2>
          <dl className={s.profileDetails}>
            <div><dt>{t("semesterName")}</dt><dd>{profile.term || "—"}</dd></div>
            <div><dt>{t("universityLabel")}</dt><dd>{profile.university || "—"}</dd></div>
            <div><dt>{t("levelLabel")}</dt><dd>{profile.level || "—"}</dd></div>
            <div><dt>{t("majorLabel")}</dt><dd>{profile.major || "—"}</dd></div>
          </dl>
        </>}
    </section>
  </main>;
}
