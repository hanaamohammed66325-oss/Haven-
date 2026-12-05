"use client";
import { InteractionButton, InteractionLink } from "@/components/motion/Interaction";
import { NavigationDrawer } from "@/components/motion/NavigationDrawer";


import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "@/components/motion/icons";
import { Sidebar } from "./Sidebar";
import { Logo } from "./Logo";
import { HaviLoader } from "./HaviLoader";
import { ReminderToast } from "./ReminderToast";
import { StudyReturnLifecycle } from "./study/StudyReturnBar";
import { GroupStartCard } from "./study/GroupStartCard";
import { StudyAwardSync } from "./study/StudyAwardSync";
import { AchievementToast } from "./AchievementToast";
import { WeeklyReportModal } from "./WeeklyReportModal";
import { NotifScheduler } from "./NotifScheduler";
import { ReturnNudge } from "./ReturnNudge";
import { ReferralSurvey } from "./ReferralSurvey";
import { ReferralRewardModal } from "./ReferralRewardModal";
import { TourHost } from "./tour/TourHost";
import { TourSandbox } from "./tour/TourSandbox";
import { useTourState } from "@/lib/tour/state";
import { WhatsNewModal } from "./WhatsNewModal";
import { SetupCheck } from "./SetupCheck";
import { TermCheck } from "./TermCheck";
import { SemesterEndPrompt } from "./SemesterEndPrompt";
import { HistoricalSemesterBar } from "./HistoricalSemesterBar";
import { TrialBanner } from "./TrialBanner";
import { EarlyAccessBanner } from "./EarlyAccessBanner";
import { Footer } from "./Footer";
import { useT } from "@/i18n";
import { useStore } from "@/store";
import { runPushAutoHeal } from "@/lib/pushHealthCheck";
import { logEvent } from "@/lib/db";
import { NOTES_ENABLED } from "@/lib/featureFlags";
import { StudyWorkspace } from "./workspace/StudyWorkspace";
import { PomodoroSessionProvider } from "./pomodoro/PomodoroSessionProvider";

const STORAGE_KEY = "haven-sidebar-collapsed";

// Pages that are a full-screen scene (the Pomodoro pond, the group study lake):
// they fill the space under the phone's top bar edge to edge, with no padding,
// banners or footer.
const SCENE_PAGES = ["/pomodoro", "/study"];
const isScenePage = (path: string | null) => !!path && SCENE_PAGES.some((p) => path === p || path.startsWith(p + "/"));

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t, lang } = useT();
  const { hydrated, loadFailed, accountId, historicalSemesterId } = useStore();
  const pathname = usePathname();
  const tour = useTourState();
  const [collapsed, setCollapsed] = useState(false);
  // Mobile nav drawer (< lg). The desktop rail hides itself below lg and this
  // slide-in panel — the same Sidebar content — takes over.
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Restore the collapsed state after mount (avoids SSR/hydration mismatch).
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      // ignore
    }
  }, []);

  // Silently re-validate/repair this device's push subscription once per app
  // session (AppShell only mounts for a signed-in user and stays mounted
  // across route changes within the app, so this empty-deps effect already
  // fires once per launch; pushHealthCheck adds its own multi-hour throttle
  // on top as a defensive backstop). Fire-and-forget — never blocks render,
  // never prompts, and is a no-op for anyone who hasn't enabled notifications.
  useEffect(() => {
    void runPushAutoHeal();
  }, []);

  // Per-user activity tracking (fire-and-forget; no-ops when signed out).
  // `standalone` marks opens from an installed PWA (Home Screen) so the admin
  // dashboard can count real installs going forward.
  useEffect(() => {
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    void logEvent("app_open", { standalone });
  }, []);
  useEffect(() => {
    if (pathname) void logEvent("page_view", { path: pathname }); // no-op during the tour
  }, [pathname]);

  // Close the drawer whenever the route changes, so tapping a nav item both
  // navigates and dismisses the drawer without threading a handler everywhere.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);
  // A page picked from the menu during the tour is explained in place: close the menu.
  useEffect(() => {
    const close = () => setDrawerOpen(false);
    window.addEventListener("haven:tour-page", close);
    return () => window.removeEventListener("haven:tour-page", close);
  }, []);

  // NavigationDrawer owns the scroll lock and keys through its exit animation.

  const toggle = () =>
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });

  if (loadFailed) {
    const lang = typeof document !== "undefined"
      ? document.documentElement.getAttribute("lang") || "en"
      : "en";
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          background: "var(--app-bg, #f3f0ea)",
          zIndex: 9999,
          textAlign: "center",
          padding: 24,
        }}
      >
        <div style={{ fontSize: 48, marginBottom: 8 }}>😔</div>
        <p style={{ color: "var(--color-ink)", fontSize: 16, fontWeight: 500 }}>
          {lang === "ar" ? "تعذّر تحميل بياناتك" : "Couldn’t load your data"}
        </p>
        <p style={{ color: "var(--color-muted)", fontSize: 14, maxWidth: 300 }}>
          {lang === "ar"
            ? "تحقّق من اتصالك بالإنترنت وحاول مرة أخرى"
            : "Check your connection and try again"}
        </p>
        <InteractionButton
          type="button"
          // A fresh page, not an in-place retry: auth caches a refresh that
          // failed on the network for a minute, and only a reload clears it.
          onClick={() => window.location.reload()}
          className="haven-btn rounded-xl px-6 py-2.5 text-sm font-semibold"
          style={{ marginTop: 8 }}
        >
          {lang === "ar" ? "إعادة المحاولة" : "Try again"}
        </InteractionButton>
      </div>
    );
  }

  if (!hydrated) return <HaviLoader />;

  const notes = NOTES_ENABLED && (pathname === '/notes' || !!pathname?.startsWith('/notes/'));
  const scene = notes || isScenePage(pathname);
  return (
    <PomodoroSessionProvider key={accountId ?? 'signed-out'}><div className="haven-app-shell">
      {/* Desktop sidebar rail — hides itself below lg via its own classes */}
      <Sidebar collapsed={collapsed} onToggle={toggle} workspaceReturn />

      {/* Mobile nav drawer (< lg): backdrop + slide-in panel */}
      <NavigationDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} label={t("openMenu")} rtl={lang === "ar"} className="lg:hidden haven-nav-drawer">
        <Sidebar mobile collapsed={false} onToggle={() => setDrawerOpen(false)} workspaceReturn />
      </NavigationDrawer>

      <main data-notes-shell={notes || undefined} className="haven-main flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
        {/* Mobile top bar (< lg) — hamburger + brand */}
        <div className="haven-topbar lg:hidden sticky top-0 z-30 flex items-center gap-2 px-3">
          <InteractionButton
            type="button"
            onClick={() => setDrawerOpen(true)}
            data-tour-menu
            aria-label={t("openMenu")}
            className="inline-flex items-center justify-center h-11 w-11 rounded-xl"
            style={{ color: "var(--color-ink)" }}
          >
            <Menu size={22} />
          </InteractionButton>
          <InteractionLink href="/dashboard" className="flex items-center gap-2 min-w-0">
            <Logo size={26} mono />
            <span className="font-display text-lg truncate" style={{ color: "var(--color-ink)" }}>
              {t("appName")}
            </span>
          </InteractionLink>
        </div>

        <HistoricalSemesterBar />

        <StudyWorkspace overlays={<>{!historicalSemesterId && <><NotifScheduler />
          {!tour.active && <><ReminderToast />
          <GroupStartCard />
          <AchievementToast />
          <WeeklyReportModal />
          <WhatsNewModal />
          <SetupCheck />
          <TermCheck />
          <SemesterEndPrompt />
          <ReturnNudge />
          <ReferralSurvey />
          <ReferralRewardModal /></>}</>}</>}>{scene ? (
          <div className="flex min-h-0 flex-1 flex-col"><TourSandbox>{children}</TourSandbox></div>
        ) : (
          <>
            <div className="haven-page-content mx-auto w-full max-w-[1600px] px-5 pt-6 sm:px-6 sm:pt-8 md:px-10 md:pt-12 pb-12">
              <EarlyAccessBanner />
              <TrialBanner />
              <TourSandbox>{children}</TourSandbox>
            </div>
            <Footer />
          </>
        )}</StudyWorkspace>
        {/* Outside the workspace overlays: those unmount on Notes, and the tour must keep running there. */}
        {!historicalSemesterId && <TourHost />}
      </main>
      <StudyReturnLifecycle />
      {!historicalSemesterId && <StudyAwardSync />}
    </div></PomodoroSessionProvider>
  );
}
