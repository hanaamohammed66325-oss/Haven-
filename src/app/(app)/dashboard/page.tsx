"use client";
import { heldPreviousGpa } from "@/lib/gpaSystem";
import { GpaPriorReview } from "@/components/GpaPriorReview";
import { FriendsDashboardCard } from "@/components/workspaceHub/FriendsDashboardCard";
import { InteractionButton, InteractionLink } from "@/components/motion/Interaction";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { Plus, Eye, EyeOff, CalendarClock, BookOpen, ChevronDown, Calculator, Info, ClipboardList, User, Calendar, Palette, Pencil, Flame, Sparkles, Lock, Target, CheckCircle2 } from "@/components/motion/icons";
import { useStore, useScheme } from "@/store";
import { gradeTableStatus } from "@/lib/gradeSchemes";
import { useT, usePageTitle } from "@/i18n";
import { Card } from "@/components/Card";
import { AcademicBanner } from "@/components/AcademicBanner";
import { AmbassadorIdentityBadge } from "@/components/AmbassadorBadge";
import { AttendanceApproxNote } from "@/components/AttendanceApproxNote";
import { ATTENDANCE_CALC_SUSPENDED } from "@/lib/featureFlags";
import { absenceLog } from "@/lib/absenceLog";
import { CircularProgress } from "@/components/CircularProgress";
import { InfoPopover } from "@/components/InfoPopover";
import { GradeBadge } from "@/components/GradeBadge";
import { AttendanceBadge } from "@/components/AttendanceBadge";
import { useSubscription } from "@/lib/subscription";
import { hasActiveAccess } from "@/lib/premium";
import { getLevel, getNextLevel, levelProgress, XP_REWARDS, STREAK_MILESTONES, type ChallengeItem } from "@/lib/gamification";
import { TierMedal } from "@/components/BadgeCrest";

import { CountUp } from "@/components/CountUp";
import { MiniCalendar } from "@/components/MiniCalendar";
import { UpcomingPanel } from "@/components/UpcomingPanel";
import { buildUpcoming } from "@/lib/upcoming";
import { GpaGoalCard } from "@/components/GpaGoalCard";
import { TermCheckCard } from "@/components/TermCheckCard";
import { DEFAULT_SEMESTER_NAME } from "@/lib/db";
import { WhatIfCard } from "@/components/WhatIfCard";
import { SmartSuggestions } from "@/components/SmartSuggestions";
import { NotifNudge } from "@/components/NotifNudge";
import { GpaCheckNudge } from "@/components/GpaCheckNudge";
import { CumulativeGpaModal } from "@/components/CumulativeGpaModal";
import {
  semesterGPA,
  semesterProgress,
  courseCurrentPct,
  gpaIsApprox,
  attendanceInfo,
  fmtPct,
  projectedCumulativeGpa,
  STATUS_COLOR,
} from "@/lib/grades";
import { creditHoursLabel } from "@/lib/format";
import { courseCutoffs, courseScheme } from "@/lib/curves";
import { toISODate } from "@/lib/dates";
import type { Course } from "@/types";
import type { TranslationKey } from "@/i18n/translations/en";
import { holidayCalendar } from "@/lib/universityCountry";

const CARD_PALETTE = [
  "#477680", "#5fa98c", "#e89b4a", "#8a6fb0", "#3b6ea5",
  "#b8975a", "#d9534f", "#6b8e9b", "#c06068", "#7b9e3b",
  "#d48cb7", "#4a90a4", "#e8a040", "#6c757d",
];

export default function DashboardPage() {
  const { t } = useT();
  usePageTitle("nav_dashboard");
  const store = useStore();
  const {
    hydrated,
    profileName,
    semester,
    courses,
    planner,
    gpaMode,
    cumulativeGpa,
    cumulativeHours,
    setGpaMode,
    setCumulativeGpa,
    setCumulativeHours,
  } = store;
  const gradeScheme = useScheme();
  // The university's points table still needs the student: an unverified one
  // to confirm, one they said is wrong, or none at all (GPA on 5.0 only by
  // assumption). Point them at the Profile page, where it's handled.
  const tableStatus = gradeTableStatus(store.academic);
  const tableNudge =
    tableStatus === "confirm"
      ? "gpaSchemeCheckNudge"
      : tableStatus === "rejected"
      ? "gpaSchemeRejectedNudge"
      : tableStatus === "unknown"
      ? "gpaSchemeNudge"
      : null;
  const { gamification, displayXp, recordAppOpen, doCheckIn, refreshGamChallenges, holidayDays, holidayCalendarReady } = store;
  const today = toISODate(new Date());
  const isHoliday = holidayDays.has(today);
  const { daily, weekly } = gamification.challenges;
  const dailyChallenges = daily.date !== today ? [] : isHoliday
    ? daily.items.filter(item => item.type === "due-today")
    : daily.items;
  const { profile, sub } = useSubscription();
  const isPremium = hasActiveAccess(profile, sub);

  const [revealGpa, setRevealGpa] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);

  const appOpenDate = useRef("");
  useEffect(() => {
    if (!hydrated || !holidayCalendarReady || isHoliday) return;
    const record = () => {
      if (document.visibilityState !== "visible" || appOpenDate.current === today || toISODate(new Date()) !== today) return;
      appOpenDate.current = today;
      const r = recordAppOpen();
      if (!window.havi || !r.xpEarned) return;
      if (r.streakBroke) {
        window.havi.poke();
      } else if (STREAK_MILESTONES.includes(r.streakCurrent as (typeof STREAK_MILESTONES)[number])) {
        window.havi.celebrate(1);
      }
    };
    record();
    document.addEventListener("visibilitychange", record);
    return () => document.removeEventListener("visibilitychange", record);
  }, [hydrated, holidayCalendarReady, isHoliday, recordAppOpen, today]);
  useEffect(() => {
    if (hydrated && holidayCalendarReady) refreshGamChallenges();
  }, [hydrated, holidayCalendarReady, today, holidayDays, courses, planner, semester, refreshGamChallenges]);

  const handleCheckIn = useCallback(() => {
    const r = doCheckIn();
    if (r.alreadyDone) return;
    refreshGamChallenges();
    if (!window.havi) return;
    if (r.tierAdvanced) {
      window.havi.celebrate(1);
    } else if (r.newBadges.length > 0) {
      window.havi.celebrate(0.8);
    } else {
      window.havi.celebrate(0.5);
    }
  }, [doCheckIn, refreshGamChallenges]);

  const progress = useMemo(() => semesterProgress(semester), [semester]);
  const gpa = useMemo(() => semesterGPA(courses, gradeScheme), [courses, gradeScheme]);
  const projected = useMemo(
    () => projectedCumulativeGpa(courses, cumulativeGpa, cumulativeHours, gradeScheme, store.academic, store.cumulativeGpaSystem),
    [courses, cumulativeGpa, cumulativeHours, gradeScheme, store.academic, store.cumulativeGpaSystem]
  );
  const shownGpa = gpaMode === "cumulative" ? projected : gpa;
  const heldGpa = heldPreviousGpa(shownGpa, gpaMode, cumulativeGpa, cumulativeHours, gradeScheme, store.cumulativeGpaSystem);
  // A course graded on the cohort average still waiting for (some of) its cutoffs.
  const gpaApprox = useMemo(() => gpaIsApprox(courses, gradeScheme), [courses, gradeScheme]);

  // Time-of-day greeting + the profile name (gender-neutral Arabic). Falls back
  // to a name-less greeting when the profile has no name set.
  const greeting = (() => {
    const h = new Date().getHours();
    const part = h < 5 || h >= 23 ? "Default" : h < 12 ? "Morning" : "Evening";
    const name = profileName.trim();
    return name
      ? t(`greet${part}` as TranslationKey, { name })
      : t(`greet${part}NoName` as TranslationKey);
  })();

  // The SAME builder the Upcoming card renders from, so this count always
  // matches the rows in that list (real date required; exams within 14 days,
  // tasks within 7; undated items never counted).
  const upcoming = useMemo(
    () => buildUpcoming(courses, planner, semester),
    [courses, planner, semester]
  );

  // Whether Havi should "watch" the Upcoming card — true when it has anything
  // near-due, i.e. exactly when the list above is non-empty.
  const hasNearDue = upcoming.length > 0;

  // Cards mount/unmount as courses load and change — nudge Havi to re-place.
  useEffect(() => {
    if (!hydrated) return;
    const id = window.setTimeout(() => window.havi?.refresh(), 120);
    return () => window.clearTimeout(id);
  }, [hydrated, courses.length, hasNearDue]);

  if (!hydrated) {
    return <div className="h-40" />;
  }

  const divider = { borderColor: "var(--color-border)" };

  return (
    <div className="haven-fade-in">
      {/* Header */}
      <header
        className="haven-fade-up flex flex-col items-start gap-6 md:flex-row md:items-center md:justify-between mb-12"
        style={{ animationDelay: "0.02s" }}
      >
        <div className="min-w-0">
          <h1
            className="font-display text-[34px] leading-tight flex items-center gap-3 flex-wrap"
            style={{ color: "var(--color-ink)" }}
          >
            {greeting}
            {isPremium && gamification.badgeTier >= 1 && (
              <span
                className="inline-flex items-center gap-1 text-base font-medium px-3 py-1 rounded-full"
                style={{ background: "var(--color-surface-alt)", color: "var(--color-brass)" }}
              >
                <TierMedal tier={gamification.badgeTier} size={26} />
                {t(`gam_tierLabel_${gamification.badgeTier}` as TranslationKey)}
              </span>
            )}
          </h1>
          <p className="text-[15px] mt-2.5" style={{ color: "var(--color-muted)" }}>
            {semester.name === DEFAULT_SEMESTER_NAME ? t("semesterDefaultName") : semester.name}
          </p>
          {/* Academic identity — a light, seamless line that personalises the page.
              Editing lives on the profile, so no edit control is shown here. */}
          <div className="flex flex-wrap items-center gap-x-2">
            <AcademicBanner />
            <span className="inline-flex mt-3"><AmbassadorIdentityBadge /></span>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <GpaCheckNudge />
          <NotifNudge />
          <InteractionLink
            href="/courses"
            className="haven-btn inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl text-sm font-medium"
          >
            <Plus size={17} />
            {t("addCourse")}
          </InteractionLink>
        </div>
      </header>

      <TermCheckCard className="haven-fade-up mb-8" />

      {/* ── Gamification strip ─────────────────────────────────── */}
      <div
        className="haven-fade-up grid grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))] gap-4 mb-10"
        style={{ animationDelay: "0.06s" }}
      >
        {/* Check-in card (free) */}
        {(() => {
          const checkedIn = gamification.checkedInToday === today;
          const streak = gamification.streak.current;
          return (
            <Card padding="p-5" className="flex items-center gap-4" data-tour="dash-checkin">
              <div className="relative shrink-0">
                <InteractionButton
                  onClick={handleCheckIn}
                  disabled={checkedIn}
                  className="w-12 h-12 rounded-2xl flex items-center justify-center text-lg transition-transform "
                  style={{
                    background: checkedIn ? "var(--color-surface-alt)" : "var(--color-brass)",
                    color: checkedIn ? "var(--color-muted)" : "#fff",
                  }}
                >
                  {checkedIn ? "✓" : "☀️"}
                </InteractionButton>
                {!isHoliday && !checkedIn && gamification.totalCheckIns === 0 && (
                  <span
                    className="absolute -top-1 -end-1 w-3 h-3 rounded-full animate-ping"
                    style={{ background: "var(--color-brass)" }}
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-medium text-sm" style={{ color: "var(--color-ink)" }}>
                  {t("gam_checkin")}
                </div>
                <div className="text-xs mt-0.5" style={{ color: "var(--color-muted)" }}>
                  {isHoliday
                    ? streak > 0 ? t("gam_checkinHolidayStreak", { n: String(streak) }) : t("gam_checkinHoliday")
                    : checkedIn
                    ? streak > 1
                      ? t("gam_checkinStreak", { n: String(streak) })
                      : t("gam_checkinDone")
                    : gamification.totalCheckIns === 0
                      ? t("gam_checkinTap")
                      : streak > 0
                        ? t("gam_checkinReward", { n: String(XP_REWARDS.CHECK_IN) })
                        : t("gam_checkinStartStreak")}
                </div>
                {gamification.totalCheckIns > 0 && (
                  <div className="text-[10px] mt-1" style={{ color: "var(--color-muted)", opacity: 0.7 }}>
                    {t("gam_checkinTotal", { n: String(gamification.totalCheckIns) })}
                  </div>
                )}
              </div>
            </Card>
          );
        })()}

        {/* Streak card (free) */}
        <Card padding="p-5" className="flex items-center gap-4">
          <div
            className="shrink-0 w-12 h-12 rounded-2xl flex items-center justify-center"
            style={{ background: "var(--color-surface-alt)" }}
          >
            <Flame size={22} style={{ color: gamification.streak.current > 0 ? "#f59e0b" : "var(--color-muted)" }} />
          </div>
          <div className="min-w-0">
            <div className="font-medium text-sm" style={{ color: "var(--color-ink)" }}>
              {t("gam_streak")}
            </div>
            <div className="text-lg font-display" style={{ color: "var(--color-ink)" }}>
              {t("gam_streakDays", { n: String(gamification.streak.current) })}
            </div>
          </div>
        </Card>

        {/* XP / Level card (premium-gated) */}
        <Card padding="p-5" className="flex items-center gap-4">
          {isPremium ? (() => {
            const lvl = getLevel(displayXp);
            const next = getNextLevel(displayXp);
            const pct = levelProgress(displayXp);
            return (
              <>
                <div
                  className="shrink-0 w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{ background: "var(--color-surface-alt)" }}
                >
                  <Sparkles size={22} style={{ color: "var(--color-brass)" }} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="font-medium text-sm" style={{ color: "var(--color-ink)" }}>
                      {t(`gam_level_${lvl.name}` as TranslationKey)}
                    </span>
                    <span className="text-xs" style={{ color: "var(--color-muted)" }}>
                      {t("gam_level")} {lvl.level}
                    </span>
                  </div>
                  <div
                    className="mt-2 h-2 rounded-full overflow-hidden"
                    style={{ background: "var(--color-surface-alt)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${Math.round(pct * 100)}%`, background: "var(--color-brass)" }}
                    />
                  </div>
                  <div className="text-xs mt-1" style={{ color: "var(--color-muted)" }}>
                    {next
                      ? t("gam_xpProgress", { current: String(displayXp), next: String(next.xp) })
                      : t("gam_maxLevel")}
                  </div>
                </div>
              </>
            );
          })() : (
            <>
              <div
                className="shrink-0 w-12 h-12 rounded-2xl flex items-center justify-center"
                style={{ background: "var(--color-surface-alt)" }}
              >
                <Lock size={20} style={{ color: "var(--color-muted)" }} />
              </div>
              <div className="min-w-0">
                <div className="font-medium text-sm" style={{ color: "var(--color-muted)" }}>
                  {t("gam_xp")}
                </div>
                <div className="text-xs mt-0.5" style={{ color: "var(--color-muted)" }}>
                  {t("gam_premiumOnly")}
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      <FriendsDashboardCard />

      {/* ── Challenges card (premium) ──────────────────────── */}
      {isPremium && holidayCalendarReady && dailyChallenges.length > 0 && (
        <ChallengesCard
          daily={dailyChallenges}
          weekly={isHoliday ? [] : weekly.items}
        />
      )}

      {/* Two-column: main content + right panel */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_352px] gap-8">
        {/* Main column */}
        <div className="min-w-0">
          {/* Overview card */}
          <Card
            padding="p-0"
            className="haven-fade-up mb-12 overflow-hidden"
            style={{ animationDelay: "0.08s" }}
            data-havi-role="generic"
            data-havi-card
            data-tour="dash-overview"
          >
            <div
              className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x"
              style={divider}
            >
              {/* Progress gauge */}
              <div className="flex flex-col items-center justify-center gap-4 p-8">
                <CircularProgress value={progress.pct} size={116} color="gradient">
                  <div className="flex flex-col items-center gap-0.5 leading-none">
                    <span className="font-display text-2xl" style={{ color: "var(--color-ink)" }}>
                      <CountUp value={Math.round(progress.pct)} decimals={0} suffix="%" />
                    </span>
                    <InfoPopover
                      label={t("progressInfo")}
                      trigger={
                        <ChevronDown size={16} className="haven-nudge" style={{ color: "var(--color-brass)" }} />
                      }
                    >
                      {t("progressInfo")}
                    </InfoPopover>
                  </div>
                </CircularProgress>
                <div className="text-center">
                  <div className="haven-label">{t("semesterProgress")}</div>
                  <div className="text-sm mt-2" style={{ color: "var(--color-ink)" }}>
                    {t("weekOf", { current: progress.currentWeek, total: progress.totalWeeks })}
                  </div>
                </div>
              </div>

              {/* GPA — live Semester / Cumulative modes, hidden by default */}
              {/* Top padding clears the corner calculator button so the mode toggle never touches it. */}
              <div data-haven-widget="gpa" data-widget-visible={revealGpa} className="relative flex flex-col items-center justify-center gap-3 px-8 pb-8 pt-12">
                {/* Cumulative GPA calculator trigger (one-time modal) */}
                <InteractionButton
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setCalcOpen(true); }}
                  aria-label={t("calcCumGpa")}
                  title={t("calcCumGpa")}
                  className="absolute top-3 end-3 z-[2] inline-flex items-center justify-center h-8 w-8 rounded-lg transition-colors hover:bg-[var(--color-primary-soft)]"
                  style={{ color: "var(--color-primary)" }}
                >
                  <Calculator size={16} />
                </InteractionButton>

                {/* Live mode toggle: Semester (out of 5) vs Cumulative (from current) */}
                <div data-tour="dash-gpa" className="inline-flex rounded-lg p-0.5" style={{ background: "var(--color-primary-soft)" }}>
                  {(["semester", "cumulative"] as const).map((m) => (
                    <InteractionButton
                      key={m}
                      type="button"
                      onClick={() => setGpaMode(m)}
                      aria-pressed={gpaMode === m}
                      className="rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors"
                      style={
                        gpaMode === m
                          ? { background: "var(--color-surface)", color: "var(--color-primary)", boxShadow: "var(--shadow-card)" }
                          : { color: "var(--color-muted)" }
                      }
                    >
                      {t(m === "semester" ? "gpaModeSemester" : "gpaModeCumulative")}
                    </InteractionButton>
                  ))}
                </div>

                <div className="flex flex-col items-center gap-2">
                  {/* Label + rounding-note info icon (outside the reveal button so
                      we don't nest buttons; the icon covers both GPA readings). */}
                  <div className="inline-flex items-center gap-1">
                    <span className="haven-label">
                      {t(heldGpa != null ? "gpaReviewSavedValue" : gpaMode === "cumulative" ? "gpaProjectedCumulative" : "semesterGpa")}
                    </span>
                    <InfoPopover
                      label={t("gpaRoundingInfo")}
                      trigger={
                        <Info size={13} className="haven-nudge" style={{ color: "var(--color-muted)" }} />
                      }
                    >
                      {t("gpaRoundingNote")}
                    </InfoPopover>
                  </div>

                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setRevealGpa((v) => !v)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setRevealGpa((v) => !v);
                      }
                    }}
                    className="flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
                  >
                    {heldGpa != null ? (
                      <>
                        <div className={revealGpa ? "haven-clear" : "haven-blur"}>
                          <span className="font-display text-[40px] leading-none" style={{ color: "var(--color-brass)" }}>{String(heldGpa)}</span>
                        </div>
                      </>
                    ) : shownGpa == null ? (
                    gpaMode === "cumulative" ? (
                    <>
                      <div className="font-display text-4xl" style={{ color: "var(--color-muted)" }}>—</div>
                      <div className="text-xs max-w-[11rem]" style={{ color: "var(--color-muted)" }}>
                        {t("gpaEnterCumulative")}
                      </div>
                    </>
                    ) : (
                    <>
                      <div className={revealGpa ? "haven-clear" : "haven-blur"}>
                        <span className="inline-flex items-center gap-1">
                          <span className="font-display text-[40px] leading-none" style={{ color: "var(--color-brass)", opacity: 0.6 }}>
                            {gradeScheme.max.toFixed(2)}
                          </span>
                          <span className="text-base" style={{ color: "var(--color-muted)" }}>/ {gradeScheme.max}</span>
                          <InfoPopover
                            label={t("gradeDescNote")}
                            trigger={
                              <Info size={14} className="haven-nudge" style={{ color: "var(--color-muted)" }} />
                            }
                          >
                            {t("gradeDescNote")}
                          </InfoPopover>
                        </span>
                      </div>
                      <div className="inline-flex items-center gap-1.5 text-xs" style={{ color: "var(--color-muted)" }}>
                        {revealGpa ? <EyeOff size={12} /> : <Eye size={12} />}
                        {revealGpa ? t("clickHide") : t("clickReveal")}
                      </div>
                    </>
                    )
                  ) : (
                    <>
                      <div className={revealGpa ? "haven-clear" : "haven-blur"}>
                        <span className="font-display text-[40px] leading-none" style={{ color: "var(--color-brass)" }}>
                          <CountUp value={shownGpa} decimals={2} />
                        </span>
                        <span className="text-base ml-1" style={{ color: "var(--color-muted)" }}>/ {gradeScheme.max}</span>
                      </div>
                      {gpaMode === "semester" && (
                        <div className="text-[10px] leading-none" style={{ color: "var(--color-muted)" }}>
                          {t("gpaProvisional")}
                        </div>
                      )}
                      {gpaApprox && (
                        <div className="text-[10px] leading-snug max-w-[14rem]" style={{ color: "var(--color-warning)" }}>
                          {t("curve_gpaApprox")}
                        </div>
                      )}
                      <div className="inline-flex items-center gap-1.5 text-xs" style={{ color: "var(--color-muted)" }}>
                        {revealGpa ? <EyeOff size={12} /> : <Eye size={12} />}
                        {revealGpa ? t("clickHide") : t("clickReveal")}
                      </div>
                    </>
                  )}
                  </div>
                  {tableNudge && (
                    <Link
                      href="/profile"
                      className="text-xs font-medium underline underline-offset-2"
                      style={{ color: "var(--color-warning)" }}
                    >
                      {t(tableNudge)}
                    </Link>
                  )}
                </div>

                {/* Cumulative inputs — the current GPA the projection starts from */}
                {gpaMode === "cumulative" && (
                  <div className="flex items-end justify-center gap-2">
                    <label className="flex flex-col items-center gap-1">
                      <span className="text-[10px] leading-tight text-center" style={{ color: "var(--color-muted)" }}>
                        {t("gpaCurrentCumulative")}
                      </span>
                      <input
                        type="number"
                        min="0"
                        max={gradeScheme.max}
                        step="0.01"
                        inputMode="decimal"
                        placeholder="0.00"
                        id="gpa-previous"
                        value={cumulativeGpa || ""}
                        onChange={(e) => setCumulativeGpa(Number(e.target.value) || 0)}
                        className="w-20 rounded-lg border px-2 py-1 text-sm text-center outline-none transition-colors focus:border-[var(--color-primary)]"
                        style={{ borderColor: "var(--color-border)" }}
                      />
                    </label>
                    <label className="flex flex-col items-center gap-1" title={t("gpaHoursHint")}>
                      <span className="text-[10px] leading-tight text-center max-w-[5.5rem]" style={{ color: "var(--color-muted)" }}>
                        {t("gpaCompletedHours")}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        placeholder="0"
                        value={cumulativeHours || ""}
                        onChange={(e) => setCumulativeHours(Number(e.target.value) || 0)}
                        className="w-16 rounded-lg border px-2 py-1 text-sm text-center outline-none transition-colors focus:border-[var(--color-primary)]"
                        style={{ borderColor: "var(--color-border)" }}
                      />
                    </label>
                  </div>
                )}
                <GpaPriorReview enableDeepLink />
                {/* Which hours: shown until they're entered (easy to confuse with earned hours). */}
                {gpaMode === "cumulative" && !cumulativeHours && (
                  <p className="text-[10px] leading-snug text-center max-w-[15rem] mx-auto" style={{ color: "var(--color-muted)" }}>
                    {t("gpaHoursHint")}
                  </p>
                )}
              </div>

              {/* Upcoming */}
              <div className="flex flex-col items-center justify-center gap-3 p-8 text-center">
                <div className="haven-label">{t("upcoming")}</div>
                <div className="font-display text-[40px] leading-none" style={{ color: "var(--color-ink)" }}>
                  <CountUp value={upcoming.length} decimals={0} />
                </div>
                <div className="inline-flex items-center gap-1.5 text-xs px-2" style={{ color: "var(--color-muted)" }}>
                  <CalendarClock size={12} />
                  {upcoming.length
                    ? t("upcomingNearest", {
                        name: `${upcoming[0].courseName ?? t("tabPlanner")} · ${upcoming[0].name}`,
                      })
                    : t("noUpcoming")}
                </div>
              </div>
            </div>
          </Card>

          {/* Smart suggestions */}
          <div data-tour="dash-smart" className="haven-fade-up mb-8 empty:hidden" style={{ animationDelay: "0.11s" }}>
            <SmartSuggestions />
          </div>

          {/* Courses */}
          <div
            className="haven-fade-up flex items-center justify-between mb-6"
            style={{ animationDelay: "0.14s" }}
          >
            <h2 className="font-display text-[22px]" style={{ color: "var(--color-ink)" }}>
              {t("coursesHeading")}
            </h2>
            {courses.length > 0 && (
              <Link href="/courses" className="text-sm font-medium" style={{ color: "var(--color-primary)" }}>
                {t("viewAll")}
              </Link>
            )}
          </div>

          {courses.length === 0 ? (
            <EmptyCourses />
          ) : (
            <div
              className="grid gap-6"
              style={{ gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" }}
            >
              {courses.map((c, i) => (
                <DashboardCourseCard key={c.id} course={c} index={i} />
              ))}
            </div>
          )}
          {!ATTENDANCE_CALC_SUSPENDED && store.attendanceEnabled && courses.some((c) => c.sessions.length > 0) && <AttendanceApproxNote className="mt-4" compact />}

          {/* What-if simulator */}
          {courses.length > 0 && (
            <div data-tour="dash-whatif" className="haven-fade-up mt-12" style={{ animationDelay: "0.2s" }}>
              <WhatIfCard />
            </div>
          )}
        </div>

        {/* Right panel */}
        <aside className="haven-fade-up flex flex-col gap-6" style={{ animationDelay: "0.12s" }}>
          <Card data-havi-role="generic">
            <MiniCalendar calendar={semester.calendarType} />
          </Card>
          <GpaGoalCard />
          <Card
            data-havi-role="upcoming"
            data-havi-near-due={hasNearDue ? "true" : "false"}
            data-tour="dash-upcoming"
            data-haven-widget="dashboard"
          >
            <h2 className="font-display text-lg mb-6" style={{ color: "var(--color-ink)" }}>
              {t("upcoming")}
            </h2>
            <UpcomingPanel courses={courses} calendar={semester.calendarType} />
          </Card>
        </aside>
      </div>

      <CumulativeGpaModal open={calcOpen} onClose={() => setCalcOpen(false)} />
    </div>
  );
}

function gradeColor(pct: number | null): string {
  if (pct == null) return "var(--color-muted)";
  if (pct >= 90) return "var(--color-success)";
  if (pct >= 80) return "#2E7D32";
  if (pct >= 70) return "#C77E2E";
  if (pct >= 60) return "#E67E22";
  return "var(--color-danger)";
}

function DashboardCourseCard({ course, index }: { course: Course; index: number }) {
  const { t, lang } = useT();
  const { semester, planner, academic, updateCourse, attendanceEnabled } = useStore();
  const baseScheme = useScheme();
  // The course's own cutoffs when it's graded on the cohort average.
  const scheme = courseScheme(course, baseScheme);
  const curve = course.official ? null : courseCutoffs(course, baseScheme);
  const [revealed, setRevealed] = useState(false);
  const [editingInstructor, setEditingInstructor] = useState(false);
  const [instrDraft, setInstrDraft] = useState(course.instructorName ?? "");
  const [colorOpen, setColorOpen] = useState(false);
  const colorRef = useRef<HTMLDivElement>(null);
  const pct = courseCurrentPct(course);
  const att = attendanceEnabled && !ATTENDANCE_CALC_SUSPENDED ? attendanceInfo(course, semester, holidayCalendar(academic)) : null;
  // While the calculation is suspended the card shows only the lectures missed.
  const log = attendanceEnabled && ATTENDANCE_CALC_SUSPENDED && course.sessions.length > 0 ? absenceLog(course) : null;
  const cardColor = course.color;

  useEffect(() => {
    if (!colorOpen) return;
    const close = (e: MouseEvent) => {
      if (colorRef.current && !colorRef.current.contains(e.target as Node)) setColorOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [colorOpen]);

  const currentWeek = useMemo(() => semesterProgress(semester).currentWeek, [semester]);
  const weekTasks = useMemo(() => {
    return planner.notes.filter(
      (n) => n.week === currentWeek && !n.done
    ).length;
  }, [planner.notes, currentWeek]);

  const lectureDays = useMemo(() => {
    const days = [...new Set(course.sessions.map((s) => s.day))].sort();
    return days.map((d) => t(`day${d}Short` as TranslationKey));
  }, [course.sessions, t]);

  const toggleGrade = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setRevealed((v) => !v);
  };

  const saveInstructor = () => {
    const name = instrDraft.trim();
    updateCourse(course.id, { instructorName: name || undefined });
    setEditingInstructor(false);
  };

  const gc = gradeColor(pct);

  return (
    <div
      className="haven-fade-up h-full"
      style={{ animationDelay: `${0.18 + index * 0.07}s` }}
    >
      <Card hover className="group relative h-full" style={cardColor ? { background: `${cardColor}10`, borderColor: `${cardColor}30` } : undefined}>
        <InteractionLink
          href="/courses"
          aria-label={course.name}
          className="absolute inset-0 z-[1] rounded-3xl"
        />
        {/* Color picker */}
        <div ref={colorRef} className="absolute top-2.5 end-2.5 z-[3]">
          <InteractionButton
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setColorOpen((v) => !v); }}
            className="w-6 h-6 rounded-full flex items-center justify-center transition-transform hover:scale-110"
            style={cardColor ? { background: `${cardColor}25`, color: cardColor } : { background: "var(--color-primary-soft)", color: "var(--color-muted)" }}
            aria-label="Pick color"
          >
            <Palette size={13} />
          </InteractionButton>
          {colorOpen && (
            <div
              className="absolute top-8 end-0 p-2 rounded-xl shadow-lg grid grid-cols-7 gap-1.5"
              style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", minWidth: 170 }}
            >
              {CARD_PALETTE.map((c) => (
                <InteractionButton
                  key={c}
                  type="button"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); updateCourse(course.id, { color: c }); setColorOpen(false); }}
                  className="w-5 h-5 rounded-full transition-transform hover:scale-125"
                  style={{
                    background: c,
                    outline: c === course.color ? "2px solid var(--color-ink)" : "none",
                    outlineOffset: 1,
                  }}
                />
              ))}
              <input
                type="color"
                value={course.color ?? "#477680"}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => { e.stopPropagation(); updateCourse(course.id, { color: e.target.value }); }}
                className="w-5 h-5 rounded-full cursor-pointer border-0 p-0"
                style={{ appearance: "none", WebkitAppearance: "none" }}
                title="Custom"
              />
              {course.color && (
                <InteractionButton
                  type="button"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); updateCourse(course.id, { color: undefined }); setColorOpen(false); }}
                  className="col-span-7 text-[10px] mt-1 py-1 rounded-lg transition-colors hover:bg-[var(--color-primary-soft)]"
                  style={{ color: "var(--color-muted)" }}
                >
                  {t("resetColor")}
                </InteractionButton>
              )}
            </div>
          )}
        </div>
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h3 className="font-display text-lg line-clamp-2" style={{ color: "var(--color-ink)" }}>
              {course.name}
            </h3>
            <span className="text-[12px] mt-1 block" style={{ color: "var(--color-muted)" }}>
              {creditHoursLabel(course.creditHours, lang)}
              {course.instructorName && !editingInstructor && (
                <InteractionButton
                  type="button"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); setInstrDraft(course.instructorName ?? ""); setEditingInstructor(true); }}
                  className="relative z-[2] inline-flex items-center gap-0.5 hover:opacity-70 transition-opacity"
                  style={{ color: "var(--color-muted)" }}
                >
                  <span> · {course.instructorName}</span>
                  <Pencil size={10} className="opacity-0 group-hover:opacity-60 transition-opacity" />
                </InteractionButton>
              )}
            </span>
          </div>

          <span
            role="button"
            tabIndex={0}
            aria-label={revealed ? t("clickHide") : t("clickReveal")}
            onClick={toggleGrade}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") toggleGrade(e);
            }}
            className="relative z-[2] shrink-0 flex flex-col items-end gap-1.5 cursor-pointer select-none"
          >
            <span className={revealed ? "haven-clear" : "haven-blur"}>
              <GradeBadge scheme={scheme} pct={pct} size="md" official={course.official} curve={curve?.status} />
            </span>
            {revealed ? <EyeOff size={14} color="var(--color-muted)" /> : <Eye size={14} color="var(--color-muted)" />}
          </span>
        </div>

        {/* Grade + Attendance chips */}
        <div className="flex gap-2 mb-3">
          {pct != null && (
            <div
              className="flex-1 rounded-lg px-2.5 py-2 text-center"
              style={{ background: `${gc}12` }}
            >
              <div className="text-sm font-semibold" style={{ color: gc }}>
                {Math.round(pct)}<span className="text-[11px] font-normal opacity-60">/100</span>
              </div>
              <div className="text-[10px]" style={{ color: gc, opacity: 0.7 }}>
                {t("currentTotal")}
              </div>
            </div>
          )}
          {att && (
            <div
              className="flex-1 rounded-lg px-2.5 py-2 text-center"
              style={{ background: `${STATUS_COLOR[att.status]}12` }}
            >
              <div className="text-sm font-semibold" style={{ color: STATUS_COLOR[att.status] }}>
                {att.limitKnown ? `${fmtPct(att.absence)}%` : t("attMissedLectures", { n: att.missedLectures })}
              </div>
              <div className="text-[10px]" style={{ color: STATUS_COLOR[att.status], opacity: 0.7 }}>
                {t("attendance")}
              </div>
            </div>
          )}
          {log && (
            <div className="flex-1 rounded-lg px-2.5 py-2 text-center" style={{ background: "var(--color-primary-soft)" }}>
              <div className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                {t("attMissedLectures", { n: log.lectures })}
              </div>
              <div className="text-[10px]" style={{ color: "var(--color-muted)" }}>
                {t("attendance")}
              </div>
            </div>
          )}
        </div>

        {/* Attendance badge */}
        {att?.limitKnown && (
          <div className="relative z-[2] mb-2">
            <AttendanceBadge status={att.status} explain limit={att.limit} atLimit={att.atLimit} />
          </div>
        )}

        {/* Lecture days */}
        {lectureDays.length > 0 && (
          <div className="flex items-center gap-1.5 mt-1 text-[11px]" style={{ color: "var(--color-muted)" }}>
            <Calendar size={12} />
            <span>{lectureDays.join(" · ")}</span>
          </div>
        )}

        {/* Tasks this week */}
        {weekTasks > 0 && (
          <div
            className="flex items-center gap-1.5 mt-2 text-[11px]"
            style={{ color: "var(--color-muted)" }}
          >
            <ClipboardList size={12} />
            <span>{t("tasksThisWeek")}</span>
            <span
              className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
              style={{ background: "#C77E2E18", color: "#C77E2E" }}
            >
              {weekTasks}
            </span>
          </div>
        )}

        {/* Instructor hint */}
        {!course.instructorName && !editingInstructor && (
          <InteractionButton
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setEditingInstructor(true); }}
            className="relative z-[2] flex items-center gap-1 mt-2 text-[11px] transition-opacity hover:opacity-70"
            style={{ color: "var(--color-muted)" }}
          >
            <User size={12} />
            {t("addInstructor")}
          </InteractionButton>
        )}
        {editingInstructor && (
          <div
            className="relative z-[2] flex items-center gap-1.5 mt-2"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              value={instrDraft}
              onChange={(e) => setInstrDraft(e.target.value)}
              placeholder={t("instructorName")}
              className="flex-1 text-[12px] rounded border px-2 py-1"
              style={{ borderColor: "var(--color-border)", minWidth: 0 }}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") saveInstructor();
                else if (e.key === "Escape") setEditingInstructor(false);
              }}
            />
            <InteractionButton
              onClick={saveInstructor}
              className="text-[10px] px-2 py-1 rounded font-medium"
              style={{ background: "var(--color-primary)", color: "#fff" }}
            >
              {t("save")}
            </InteractionButton>
          </div>
        )}
      </Card>
    </div>
  );
}

function EmptyCourses() {
  const { t } = useT();
  return (
    <Card className="haven-fade-up flex flex-col items-center justify-center text-center py-16">
      <div
        className="flex items-center justify-center rounded-2xl mb-6"
        style={{ width: 60, height: 60, background: "var(--color-primary-soft)", color: "var(--color-primary)" }}
      >
        <BookOpen size={26} />
      </div>
      <h3 className="font-display text-xl mb-2" style={{ color: "var(--color-ink)" }}>
        {t("emptyTitle")}
      </h3>
      <p className="max-w-sm text-[15px]" style={{ color: "var(--color-muted)" }}>
        {t("emptyHint")}
      </p>
    </Card>
  );
}

const CHALLENGE_KEYS: Record<string, string> = {
  "due-today": "gam_ch_dueToday",
  "exam-prep": "gam_ch_examPrep",
  "add-task": "gam_ch_addTask",
  "complete-task": "gam_ch_completeTask",
  "open-streak": "gam_ch_openStreak",
  "complete-n-tasks": "gam_ch_completeNTasks",
  "checkin-week": "gam_ch_checkinWeek",
  "log-marks-course": "gam_ch_logMarksCourse",
  "perfect-attendance-week": "gam_ch_perfectAttendanceWeek",
  "update-grades": "gam_ch_updateGrades",
  "pomodoro-focus": "gam_ch_pomodoroFocus",
  "pomodoro-streak": "gam_ch_pomodoroStreak",
};

function ChallengesCard({ daily, weekly }: { daily: ChallengeItem[]; weekly: ChallengeItem[] }) {
  const { t } = useT();
  const doneCount = daily.filter((c) => c.done).length;
  const allDone = doneCount === daily.length;

  const renderItem = (item: ChallengeItem, idx: number) => {
    const key = CHALLENGE_KEYS[item.type] ?? item.type;
    const label = t(key as TranslationKey, {
      course: item.params.courseName ?? "",
      n: item.params.displayCount ?? "",
      task: item.params.taskName ?? "",
      exam: item.params.examName ?? "",
    });
    return (
      <div
        key={idx}
        className="flex items-center gap-3 py-2"
        style={{ opacity: item.done ? 0.5 : 1 }}
      >
        {item.done ? (
          <CheckCircle2 size={18} style={{ color: "var(--color-success)", flexShrink: 0 }} />
        ) : (
          <div
            className="w-[18px] h-[18px] rounded-full border-2 shrink-0"
            style={{ borderColor: "var(--color-border)" }}
          />
        )}
        <span
          className="flex-1 text-sm"
          style={{
            color: item.done ? "var(--color-muted)" : "var(--color-ink)",
            textDecoration: item.done ? "line-through" : "none",
          }}
        >
          {label}
        </span>
        <span className="text-xs font-medium shrink-0" style={{ color: "var(--color-brass)" }}>
          +{item.xp}
        </span>
      </div>
    );
  };

  return (
    <Card
      padding="p-5"
      className="haven-fade-up mb-10"
      style={{ animationDelay: "0.08s" }}
      data-tour="dash-challenges"
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Target size={18} style={{ color: "var(--color-brass)" }} />
          <span className="font-medium text-sm" style={{ color: "var(--color-ink)" }}>
            {t("gam_challenges")}
          </span>
        </div>
        <span className="text-xs font-medium" style={{ color: allDone ? "var(--color-success)" : "var(--color-muted)" }}>
          {allDone ? t("gam_challengesDone") : t("gam_challengeProgress", { done: String(doneCount), total: String(daily.length) })}
        </span>
      </div>

      {daily.map((item, i) => renderItem(item, i))}

      {weekly.length > 0 && (
        <>
          <div
            className="mt-3 pt-3 border-t"
            style={{ borderColor: "var(--color-border)" }}
          >
            <span className="text-[10px] font-medium uppercase tracking-wider" style={{ color: "var(--color-muted)" }}>
              {t("gam_challengesWeekly")}
            </span>
          </div>
          {weekly.map((item, i) => renderItem(item, i + daily.length))}
        </>
      )}
    </Card>
  );
}
