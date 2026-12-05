"use client";

// Workspace (Hanaa, 2026-11-14): one place for everything done with others or
// for oneself — four environments. Study and Calendar open in place to two
// choices; Friends opens its directory.

import { useEffect, useRef, useState, type ComponentType } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { InteractionButton } from "@/components/motion/Interaction";
import { CalendarCheck, ChevronLeft, ChevronRight, Timer, Users, X } from "@/components/motion/icons";
import { useT } from "@/i18n";
import type { TranslationKey } from "@/i18n/translations/en";
import { POMODORO_ENABLED } from "@/lib/featureFlags";
import { useGroupStudyEnabled } from "@/components/useGroupStudyEnabled";
import { CalendarScene, FriendsScene, GroupScene, StudyScene } from "./scenes";
import s from "./hub.module.css";

interface Choice {
  key: string;
  href: string;
  label: TranslationKey;
  desc: TranslationKey;
  icon: LucideIcon;
  available: boolean;
}

interface Environment {
  key: "study" | "calendar" | "group" | "friends";
  title: TranslationKey;
  desc: TranslationKey;
  Scene: ComponentType;
  choices: Choice[];
}

/** Where the app tour points on each card. */
const TOUR_ANCHOR: Record<Environment["key"], string> = { study: "hub-study", calendar: "hub-calendar", group: "hub-group", friends: "hub-friends" };

export function WorkspaceHub() {
  const { t } = useT();
  const groupsAvailable = useGroupStudyEnabled();
  const [open, setOpen] = useState<Environment["key"] | null>(null);

  const environments: Environment[] = [
    {
      key: "study", title: "hub_study", desc: "hub_studyDesc", Scene: StudyScene,
      choices: [
        { key: "solo", href: "/pomodoro/", label: "hub_solo", desc: "hub_soloDesc", icon: Timer, available: POMODORO_ENABLED },
        { key: "group", href: "/study/", label: "hub_group", desc: "hub_groupDesc", icon: Users, available: groupsAvailable },
      ],
    },
    {
      key: "calendar", title: "hub_calendar", desc: "hub_calendarDesc", Scene: CalendarScene,
      choices: [
        { key: "mine", href: "/schedule/", label: "hub_myPlanner", desc: "hub_myPlannerDesc", icon: CalendarCheck, available: true },
        { key: "shared", href: "/schedule/?planner=shared", label: "hub_sharedPlanner", desc: "hub_sharedPlannerDesc", icon: Users, available: true },
      ],
    },
    { key: "group", title: "hub_groupSpace", desc: "hub_groupSpaceDesc", Scene: GroupScene, choices: [
      { key: "workspaces", href: "/workspace/projects/", label: "hub_groupSpace", desc: "hub_groupSpaceDesc", icon: Users, available: false },
    ] },
    {
      key: "friends", title: "hub_friends", desc: "hub_friendsDesc", Scene: FriendsScene,
      choices: [
        { key: "directory", href: "/workspace/friends/", label: "social_open", desc: "hub_friendsDesc", icon: Users, available: true },
      ],
    },
  ];

  // A tap anywhere outside the opened card closes it.
  const openCard = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (openCard.current && !openCard.current.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div className="haven-fade-in">
      <h1 className="font-display text-[34px] leading-tight" style={{ color: "var(--color-ink)" }}>
        {t("nav_workspace")}
      </h1>
      <p className="text-[15px] mt-3 mb-8" style={{ color: "var(--color-muted)" }}>
        {t("hub_subtitle")}
      </p>
      <div className={s.wrap}>
        <div className={s.grid}>
          {environments.map((environment, index) => (
            <EnvironmentCard
              key={environment.key}
              environment={environment}
              index={index}
              open={open === environment.key}
              cardRef={open === environment.key ? openCard : undefined}
              onOpen={() => setOpen(environment.key)}
              onClose={() => setOpen(null)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function EnvironmentCard({ environment, index, open, cardRef, onOpen, onClose }: {
  environment: Environment;
  index: number;
  open: boolean;
  cardRef?: React.RefObject<HTMLDivElement | null>;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { t, lang } = useT();
  const { key, title, desc, Scene, choices } = environment;
  const self = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstChoice = useRef<HTMLAnchorElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const Chevron = lang === "ar" ? ChevronLeft : ChevronRight;
  // A card with nothing to open yet says so on its face, like a closed page in the sidebar.
  const soon = !choices.some((choice) => choice.available);
  const panelId = `workspace-${key}-choices`;
  const titleId = `workspace-${key}-title`;

  // Opening moves focus to the first choice; closing returns it to the card.
  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => (firstChoice.current ?? closeButton.current)?.focus({ preventScroll: true }));
      wasOpen.current = true;
      return () => cancelAnimationFrame(frame);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      // Only when focus was inside this card (Escape, close button); a tap elsewhere keeps its own focus.
      const active = document.activeElement;
      if (!active || active === document.body || self.current?.contains(active)) trigger.current?.focus({ preventScroll: true });
    }
  }, [open]);

  return (
    <div
      ref={(element) => { self.current = element; if (cardRef) cardRef.current = element; }}
      className={`haven-card ${s.card}`}
      data-open={open || undefined}
      data-soon={soon || undefined}
      data-tour={TOUR_ANCHOR[key]}
      style={{ ["--i" as string]: index }}
      onKeyDown={(event) => { if (open && event.key === "Escape") { event.stopPropagation(); onClose(); } }}
    >
      <button
        ref={trigger}
        type="button"
        className={s.trigger}
        tabIndex={open ? -1 : 0}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onOpen}
      >
        <span className={s.triggerFace}>
          <span className={s.scene}><Scene /></span>
          <span className={s.text}>
            <span className={s.titleRow}>
              <span id={titleId} className={`font-display ${s.title}`}>{t(title)}</span>
            </span>
            <span className={s.desc}>{t(desc)}</span>
            {soon
              ? <span className={s.hint}>{t("nav_comingSoonNote")}</span>
              : <span className={s.hint}>{t("hub_choose")}<Chevron size={15} /></span>}
          </span>
        </span>
      </button>

      <div id={panelId} role="group" aria-labelledby={titleId} className={s.options} inert={!open}>
        <div className={s.optionsHead}>
          <span className={s.optionsTitle}>{t(title)}</span>
          <InteractionButton ref={closeButton} type="button" className={s.close} onClick={onClose} aria-label={t("hub_back")}>
            <X size={18} />
          </InteractionButton>
        </div>
        <div className={s.optionList}>
          {choices.map((choice, order) => {
            const Icon = choice.icon;
            const body = (
              <>
                <span className={s.optionIcon}><Icon size={22} /></span>
                <span className={s.optionText}>
                  <strong>{t(choice.label)}</strong>
                  <small>{choice.available ? t(choice.desc) : t("nav_comingSoonNote")}</small>
                </span>
                {choice.available && <Chevron size={18} className={s.chev} />}
              </>
            );
            const style = { ["--o" as string]: order };
            return choice.available ? (
              <Link key={choice.key} ref={order === 0 ? firstChoice : undefined} href={choice.href} className={s.option} style={style}>{body}</Link>
            ) : (
              <div key={choice.key} className={s.option} style={style} aria-disabled="true">{body}</div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
