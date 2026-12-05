"use client";
import { InteractionButton, InteractionLink } from "@/components/motion/Interaction";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  BookOpen,
  ClipboardList,
  CalendarDays,
  Shield,
  Timer,
  Settings,
  NotebookPen,
  Globe,
  User,
  ChevronsLeft,
  ChevronsRight,
  Shapes,
  GraduationCap,
  X,
} from "@/components/motion/icons";
import { Logo } from "./Logo";
import { RewardThemeMotion, isRewardTheme } from "./RewardThemeMotion";
import { selectedRewardMotion } from "@/lib/rewardMotions";
import { useStore } from "@/store";
import { useT } from "@/i18n";
import { NOTES_ENABLED, POMODORO_ENABLED } from "@/lib/featureFlags";
import { SCHOLAR_CHECKOUT_ENABLED, SCHOLAR_CHECKOUT_PREVIEW } from "@/lib/premium";
import { StudyReturnBar } from "./study/StudyReturnBar";
import type { TranslationKey } from "@/i18n/translations/en";

interface NavItem {
  href: string;
  labelKey: TranslationKey;
  icon: typeof LayoutDashboard;
  locked?: boolean;
}

const MENU: NavItem[] = [
  { href: "/dashboard", labelKey: "nav_dashboard", icon: LayoutDashboard },
  { href: "/courses", labelKey: "nav_courses", icon: BookOpen },
  { href: "/assignments", labelKey: "nav_assignments", icon: ClipboardList },
  { href: "/schedule", labelKey: "nav_schedule", icon: CalendarDays },
  { href: "/notes", labelKey: "nav_notes", icon: NotebookPen, locked: !NOTES_ENABLED },
  { href: "/attendance", labelKey: "nav_attendance", icon: Shield },
  { href: "/pomodoro", labelKey: "nav_pomodoro", icon: Timer, locked: !POMODORO_ENABLED },
  // Workspace (Hanaa, 2026-11-14) gathers study, calendars, groups and friends;
  // it replaces the old group-sessions row, whose pages still open from it.
  { href: "/workspace", labelKey: "nav_workspace", icon: Shapes },
];

/** Group sessions (/study) live under Workspace, so its row stays lit there. */
function isActive(pathname: string, href: string) {
  const path = pathname.replace(/\/$/, "") || "/";
  return path === href || (href === "/workspace" && (path === "/study" || path.startsWith("/workspace/")));
}

const ACCOUNT: NavItem[] = [
  // Haven Scholar stays out of the public menu until its launch.
  ...(SCHOLAR_CHECKOUT_ENABLED || SCHOLAR_CHECKOUT_PREVIEW ? [{ href: "/premium", labelKey: "subscriptionPaidTitle" as TranslationKey, icon: GraduationCap }] : []),
  { href: "/settings", labelKey: "nav_settings", icon: Settings },
];

function Tooltip({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="pointer-events-none absolute start-full top-1/2 -translate-y-1/2 ms-3 z-50 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover:opacity-100"
      style={{ background: "var(--color-ink)", color: "#fff", boxShadow: "var(--shadow-card)" }}
      role="tooltip"
    >
      {children}
    </span>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="px-3.5 mb-2 text-[10.5px] font-semibold uppercase tracking-[0.16em]"
      style={{ color: "rgba(231,239,240,0.38)" }}
    >
      {children}
    </div>
  );
}

function NavRow({ item, active, collapsed }: { item: NavItem; active: boolean; collapsed: boolean }) {
  const { t } = useT();
  const Icon = item.icon;
  const label = t(item.labelKey);
  const base = collapsed
    ? "justify-center h-11 w-11 mx-auto"
    : "gap-3 px-3.5 py-2.5";
  // A closed page goes nowhere. Pointing at it or tapping it says it is coming, right beside its name.
  const [soon, setSoon] = useState<CSSProperties | null>(null);
  const tapped = useRef(false);
  useEffect(() => {
    if (!soon || !tapped.current) return;
    const timer = setTimeout(() => { tapped.current = false; setSoon(null); }, 3000);
    return () => clearTimeout(timer);
  }, [soon]);
  const showSoon = (row: HTMLElement) => {
    const box = row.getBoundingClientRect(), room = 8, width = window.innerWidth;
    // The name's own text, or the icon when the sidebar is collapsed; the name's box fills the row.
    const name = row.querySelector("span"), range = document.createRange();
    if (name) range.selectNodeContents(name);
    const anchor = name ? range.getBoundingClientRect() : (row.querySelector("svg") ?? row).getBoundingClientRect();
    const top = box.top + box.height / 2;
    setSoon(getComputedStyle(row).direction === "rtl"
      ? { top, right: Math.min(width - anchor.left + room, width - 100) }
      : { top, left: Math.min(anchor.right + room, width - 100) });
  };

  if (item.locked) {
    return (
      <button
        type="button"
        onClick={(event) => { tapped.current = true; showSoon(event.currentTarget); }}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") showSoon(event.currentTarget); }}
        onPointerLeave={(event) => { if (event.pointerType === "mouse" && !tapped.current) setSoon(null); }}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) showSoon(event.currentTarget); }}
        onBlur={() => { if (!tapped.current) setSoon(null); }}
        aria-label={`${label}: ${t("nav_comingSoonNote")}`}
        className={`group relative flex items-center rounded-xl text-sm text-start select-none ${collapsed ? "" : "w-full"} ${base}`}
        style={{ color: "rgba(231,239,240,0.36)" }}
      >
        <Icon size={18} />
        {!collapsed && <span className="flex-1 min-w-0">{label}</span>}
        {soon && createPortal(
          <span role="status" className="pointer-events-none fixed z-[80] -translate-y-1/2 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap" style={{ ...soon, background: "var(--color-ink)", color: "#fff", boxShadow: "var(--shadow-card)" }}>{t("nav_comingSoonNote")}</span>,
          document.body,
        )}
      </button>
    );
  }

  return (
    <InteractionLink
      href={item.href}
      data-tour-nav={item.href}
      aria-label={collapsed ? label : undefined}
      aria-current={active ? "page" : undefined}
      className={`haven-nav-item relative flex items-center rounded-xl text-sm font-medium ${base} ${
        active ? "haven-nav-active text-white" : "text-[rgba(231,239,240,0.7)] hover:text-white"
      } group`}
    >
      {active && (
        <span
          className="absolute start-0 top-1/2 -translate-y-1/2 h-[18px] w-[3px] rounded-e-full"
          style={{ background: "var(--color-brass)", boxShadow: "0 0 10px rgba(184,151,90,0.7)" }}
        />
      )}
      <Icon size={18} style={active ? { color: "var(--color-brass)" } : undefined} />
      {!collapsed && <span>{label}</span>}
      {collapsed && <Tooltip>{label}</Tooltip>}
    </InteractionLink>
  );
}

export function Sidebar({
  collapsed,
  onToggle,
  mobile = false,
  workspaceReturn = false,
}: {
  collapsed: boolean;
  onToggle: () => void;
  /** When true the sidebar renders as the mobile drawer body: full-width, never
   *  collapsed, and its top control is a close (X) button instead of the
   *  desktop collapse chevron. The desktop rail hides itself below `lg`. */
  mobile?: boolean;
  workspaceReturn?: boolean;
}) {
  const pathname = usePathname();
  const { t, lang } = useT();
  const { language, setLanguage, profileName, email, profilePhoto, attendanceEnabled, theme, rewardMotionChoices } = useStore();
  const initial = (profileName || "?").trim().charAt(0).toUpperCase();

  const avatar = (size: number) => (
    <span
      className="flex items-center justify-center rounded-full shrink-0 overflow-hidden"
      style={{
        width: size,
        height: size,
        background: "linear-gradient(135deg, rgba(184,151,90,0.32), rgba(255,255,255,0.12))",
        color: "#fff",
        boxShadow: "inset 0 0 0 1px rgba(184,151,90,0.4)",
      }}
    >
      {profilePhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={profilePhoto} alt="" className="h-full w-full object-cover" />
      ) : initial ? (
        <span className="text-sm font-semibold">{initial}</span>
      ) : (
        <User size={18} />
      )}
    </span>
  );

  return (
    <aside
      {...(mobile ? {} : { "data-havi-role": "nav" })}
      className={
        mobile
          ? "haven-sidebar haven-drawer flex flex-col h-dvh w-full overflow-y-auto"
          : "haven-sidebar shrink-0 h-full flex-col z-30 hidden lg:flex"
      }
      style={
        mobile
          ? undefined
          : {
              width: collapsed ? 76 : 272,
              padding: collapsed ? 14 : 26,
              // The installed app paints under the iPad status bar.
              paddingTop: `calc(${collapsed ? 14 : 26}px + env(safe-area-inset-top, 0px))`,
              paddingBottom: `max(${collapsed ? 14 : 26}px, env(safe-area-inset-bottom, 0px))`,
              overflowY: collapsed ? "visible" : "auto",
              transition:
                "width 0.28s cubic-bezier(0.22,1,0.36,1), padding 0.28s cubic-bezier(0.22,1,0.36,1), background 0.45s ease",
            }
      }
    >
      {isRewardTheme(theme) && selectedRewardMotion(theme, rewardMotionChoices) !== "lotus" && <RewardThemeMotion theme={theme} motion={selectedRewardMotion(theme, rewardMotionChoices)} />}
      {/* Brand + toggle */}
      {collapsed ? (
        <div className="flex flex-col items-center gap-3">
          <Logo size={32} mono />
          <InteractionButton
            onClick={onToggle}
            aria-label={t("expandSidebar")}
            className="haven-nav-item flex items-center justify-center h-9 w-9 rounded-lg"
            style={{ color: "rgba(231,239,240,0.65)" }}
          >
            <ChevronsRight size={18} className="rtl:rotate-180" />
          </InteractionButton>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-3 min-w-0">
            <Logo size={34} mono />
            <span className="font-display text-2xl text-white truncate">{t("appName")}</span>
          </div>
          <InteractionButton
            onClick={onToggle}
            aria-label={mobile ? t("closeMenu") : t("collapseSidebar")}
            className="haven-nav-item flex items-center justify-center h-9 w-9 rounded-lg shrink-0"
            style={{ color: "rgba(231,239,240,0.6)" }}
          >
            {mobile ? <X size={20} /> : <ChevronsLeft size={18} className="rtl:rotate-180" />}
          </InteractionButton>
        </div>
      )}

      {!collapsed && (
        <p className="mt-3 px-1 text-[13px] leading-relaxed" style={{ color: "rgba(231,239,240,0.5)" }}>
          {t("tagline")}
        </p>
      )}

      {/* brass hairline accent */}
      <div
        className="mt-6 mb-6 h-px"
        style={{ background: "linear-gradient(90deg, rgba(184,151,90,0.45), rgba(184,151,90,0.05) 60%, transparent)" }}
      />

      {/* Menu */}
      {!collapsed && <SectionLabel>{t("sidebarMenu")}</SectionLabel>}
      <nav className="flex flex-col gap-1">
        {MENU.filter((item) => (attendanceEnabled || item.href !== "/attendance")).map((item) => (
          <NavRow key={item.href} item={item} active={isActive(pathname, item.href)} collapsed={collapsed} />
        ))}
        {!workspaceReturn && <StudyReturnBar collapsed={collapsed} onNavigate={mobile ? onToggle : undefined} />}
      </nav>

      {/* hairline divider */}
      <div className="my-6 h-px" style={{ background: "rgba(255,255,255,0.07)" }} />

      {/* Account */}
      {!collapsed && <SectionLabel>{t("sidebarAccount")}</SectionLabel>}
      <nav className="flex flex-col gap-1">
        {ACCOUNT.map((item) => (
          <NavRow key={item.href} item={item} active={isActive(pathname, item.href)} collapsed={collapsed} />
        ))}
      </nav>

      {/* Bottom group */}
      <div className="mt-auto flex flex-col gap-4 pt-8">
        {/* Language toggle */}
        {collapsed ? (
          <InteractionButton
            onClick={() => setLanguage(language === "en" ? "ar" : "en")}
            aria-label={lang === "en" ? t("switchToArabic") : t("switchToEnglish")}
            className="haven-nav-item group relative mx-auto flex items-center justify-center h-11 w-11 rounded-xl"
            style={{ color: "rgba(231,239,240,0.75)", border: "1px solid rgba(255,255,255,0.1)" }}
          >
            <Globe size={18} />
            <Tooltip>{lang === "en" ? t("switchToArabic") : t("switchToEnglish")}</Tooltip>
          </InteractionButton>
        ) : (
          <InteractionButton
            onClick={() => setLanguage(language === "en" ? "ar" : "en")}
            className="haven-nav-item inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-lg text-xs font-medium"
            style={{ color: "rgba(231,239,240,0.75)", border: "1px solid rgba(255,255,255,0.1)" }}
          >
            <Globe size={14} />
            <span>{lang === "en" ? t("switchToArabic") : t("switchToEnglish")}</span>
          </InteractionButton>
        )}

        {/* Reserve real layout space so the bloom never covers either control. */}
        {isRewardTheme(theme) && selectedRewardMotion(theme, rewardMotionChoices) === "lotus" && (
          <div aria-hidden="true" data-reward-lotus-slot className="relative h-16 w-full shrink-0 overflow-hidden">
            <RewardThemeMotion theme={theme} motion="lotus" />
          </div>
        )}

        {/* Profile area */}
        {collapsed ? (
          <InteractionLink
            href="/profile"
            data-tour-nav="/profile"
            aria-label={profileName || t("nav_profile")}
            className={`haven-nav-item group relative mx-auto flex items-center justify-center rounded-xl ${
              pathname === "/profile" ? "haven-nav-active" : ""
            }`}
            style={{ width: 44, height: 44 }}
          >
            {avatar(40)}
            <Tooltip>{profileName || t("nav_profile")}</Tooltip>
          </InteractionLink>
        ) : (
          <InteractionLink
            href="/profile"
            data-tour-nav="/profile"
            className={`haven-nav-item flex items-center gap-3 px-3 py-2.5 rounded-xl ${
              pathname === "/profile" ? "haven-nav-active" : ""
            }`}
            style={{ border: "1px solid rgba(255,255,255,0.08)" }}
          >
            {avatar(40)}
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold text-white truncate tracking-tight">
                {profileName || t("nav_profile")}
              </span>
              <span className="block text-[11px] truncate mt-0.5" style={{ color: "rgba(231,239,240,0.45)" }}>
                {email || t("nav_profile")}
              </span>
            </span>
          </InteractionLink>
        )}
      </div>
    </aside>
  );
}
