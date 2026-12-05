"use client";

// The app tour. The student's real page stays in place and dims; Havi, his arrow
// and the explained element stay bright. The student moves with Next and Back, or
// jumps from the strip. Pages run on the in-memory copy in TourSandbox, and a
// blocking layer keeps every press away from the page, so only the steps' own
// actions touch it. Content lives in lib/tour/chapters.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { useStore } from "@/store";
import { useT } from "@/i18n";
import { InteractionButton } from "@/components/motion/Interaction";
import { useGroupStudyEnabled } from "@/components/useGroupStudyEnabled";
import { logEvent } from "@/lib/db";
import { ATTENDANCE_CALC_SUSPENDED, NOTES_ENABLED } from "@/lib/featureFlags";
import { SCHOLAR_CHECKOUT_ENABLED, SCHOLAR_CHECKOUT_PREVIEW } from "@/lib/premium";
import { flattenTour, stepActions, visibleChapters, type FlatStep, type TourAction, type TourContext, type TourCta } from "@/lib/tour/chapters";
import { arrowFor, placeGuide, type Box } from "@/lib/tour/placement";
import { setTourState, tourNavigator, useTourState } from "@/lib/tour/state";
import { TourHavi } from "./TourHavi";
import styles from "./tour.module.css";

const COMPACT = 640;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const box = (r: DOMRect | Box): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

/** A step's own element: what an exit click without a target presses (the step's button opens its form only on Next, so the form never covers it while it is explained). */
function ownElement(step: FlatStep): HTMLElement | null {
  return step.target ? find(step.target, step.pick) : null;
}

/** The top edge the tour keeps clear: the phone's top bar, whose menu stays usable. */
function topEdge(): number {
  const bar = document.querySelector<HTMLElement>(".haven-topbar")?.getBoundingClientRect();
  return bar && bar.height > 0 ? Math.max(0, bar.bottom) : 0;
}

function find(name: string, pick: "first" | "last" = "first"): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)).filter((el) => el.getClientRects().length > 0);
  return (pick === "last" ? all[all.length - 1] : all[0]) ?? null;
}

async function waitFor(name: string, pick: "first" | "last" | undefined, timeout: number, alive: () => boolean) {
  const start = performance.now();
  while (alive() && performance.now() - start < timeout) {
    const el = find(name, pick);
    if (el) return el;
    await sleep(60);
  }
  return null;
}

function setValue(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

export function TourHost() {
  const { hydrated, onboardingSeen, completeOnboarding, courses, referralProgram } = useStore();
  const { lang } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const groups = useGroupStudyEnabled();
  const tour = useTourState();
  const ar = lang === "ar";

  const [steps, setSteps] = useState<FlatStep[]>([]);
  const [idx, setIdx] = useState(0);
  const [ctx, setCtx] = useState<TourContext | null>(null);
  const [ready, setReady] = useState(false);
  const [acting, setActing] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [compact, setCompact] = useState(false);
  const [mounted, setMounted] = useState(false);

  const token = useRef(0);
  const fast = useRef(false);
  const running = useRef<Promise<void>>(Promise.resolve());
  const target = useRef<HTMLElement | null>(null);
  const route = useRef<string | null>(null);
  const scene = useRef<FlatStep["scene"] | null>(null);
  const idxRef = useRef(0);
  const startPath = useRef("/dashboard/");
  const onlyChapter = useRef<string | null>(null);
  const firstRun = useRef(false);
  const autoStarted = useRef(false);
  const stepsRef = useRef<FlatStep[]>([]);
  const modeRef = useRef<TourContext["mode"]>("own");
  const generation = useRef(0);

  const spotlight = useRef<HTMLDivElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const havi = useRef<HTMLDivElement>(null);
  const arrow = useRef<SVGLineElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => { setReduced(motion.matches); setCompact(window.innerWidth < COMPACT); };
    update();
    motion.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => { motion.removeEventListener("change", update); window.removeEventListener("resize", update); };
  }, []);

  const navigate = useCallback((to: string) => {
    const custom = tourNavigator();
    if (custom) custom(to); else router.push(to);
  }, [router]);

  const perform = useCallback(async (action: TourAction, fallback: HTMLElement | null, alive: () => boolean) => {
    const el = action.target ? await waitFor(action.target, undefined, 1500, alive) : fallback;
    if (!el || !alive()) return;
    if (action.kind === "click") {
      // A button can be waiting for the page's first load.
      for (let i = 0; i < 25 && (el as HTMLButtonElement).disabled && alive(); i++) await sleep(60);
      el.click();
    } else {
      const input = (el.matches("input,select") ? el : el.querySelector("input,select")) as HTMLInputElement | HTMLSelectElement | null;
      if (!input) return;
      if (action.kind === "selectFirst") {
        const option = Array.from((input as HTMLSelectElement).options ?? []).find((o) => o.value !== "");
        if (option) setValue(input, option.value);
      } else {
        const value = ar ? action.ar : action.en;
        for (let i = fast.current ? value.length : 1; i <= value.length && alive(); i++) {
          setValue(input, value.slice(0, i));
          if (!fast.current) await sleep(55);
        }
      }
    }
    await sleep(fast.current ? 60 : 320);
  }, [ar]);

  const enter = useCallback(async (step: FlatStep, alive: () => boolean) => {
    if ((step.scene ?? null) !== scene.current) { scene.current = step.scene ?? null; setTourState({ scene: scene.current }); }
    if (route.current !== step.route) { route.current = step.route; navigate(step.route); await sleep(420); }
  }, [navigate]);

  const show = useCallback(async (i: number, alive: () => boolean) => {
    const step = stepsRef.current[i];
    setReady(false); setActing(true);
    target.current = null;
    await enter(step, alive);
    const actions = stepActions(step, modeRef.current);
    // A step's actions may be what reveals its own anchor (they open a form or a tab).
    const first = actions[0];
    const revealedLater = !!first && first.kind === "click" && !!first.target && first.target !== step.target;
    if (revealedLater) await perform(first, null, alive);
    const el = step.target ? await waitFor(step.target, step.pick, step.wait ?? 1500, alive) : null;
    if (!alive()) return;
    target.current = el;
    if (el) {
      // The light glides to it; a phone or a tall card starts right under the strip.
      const fromTop = window.innerWidth < COMPACT || el.getBoundingClientRect().height > window.innerHeight * 0.6;
      if (fromTop) el.style.scrollMarginTop = `${topEdge() + 24}px`;
      el.scrollIntoView({ block: fromTop ? "start" : "center", behavior: "auto" });
      await sleep(fast.current ? 40 : 240);
    }
    if (!alive()) return;
    setReady(true);
    for (const action of revealedLater ? actions.slice(1) : actions) {
      if (!alive()) return;
      await sleep(fast.current ? 0 : 240);
      await perform(action, el, alive);
    }
    if (alive()) setActing(false);
  }, [enter, perform]);

  const goTo = useCallback(async (i: number) => {
    const list = stepsRef.current;
    if (!list[i]) return;
    const mine = ++token.current;
    const alive = () => mine === token.current;
    // Let the running step land at once, so its form or tab is really open.
    fast.current = true;
    await running.current;
    if (!alive()) return;
    fast.current = false;
    const from = idxRef.current;
    const continuing = i === from + 1 && list[from]?.chapter === list[i].chapter && route.current !== null;
    if (continuing) {
      fast.current = true;
      for (const action of stepActions(list[from], modeRef.current, "exit")) await perform(action, ownElement(list[from]), alive);
      fast.current = false;
    } else {
      // Everything else starts its chapter fresh: a new copy, then the earlier
      // steps' actions replayed silently up to this one.
      generation.current += 1;
      setTourState({ generation: generation.current, scene: null });
      scene.current = null;
      setReady(false);
      const start = list[i].chapterStart;
      await enter({ ...list[i], scene: list[start]?.scene }, alive);
      await sleep(120);
      fast.current = true;
      for (let k = start; k < i && alive(); k++) {
        await enter(list[k], alive);
        const prior = stepActions(list[k], modeRef.current);
        const own = list[k].target ? find(list[k].target!, list[k].pick) : null;
        for (const action of prior) await perform(action, action.target ? null : own ?? await waitFor(list[k].target ?? "", list[k].pick, 1500, alive), alive);
        for (const action of stepActions(list[k], modeRef.current, "exit")) await perform(action, ownElement(list[k]), alive);
      }
      fast.current = false;
      if (!alive()) return;
    }
    idxRef.current = i;
    setIdx(i);
    running.current = show(i, alive);
  }, [enter, perform, show]);

  /** A page picked from the menu or the strip: its whole explanation, then the tour ends. */
  const explainPage = useCallback((chapter: string) => {
    const i = stepsRef.current.findIndex((s) => s.chapter === chapter);
    if (i < 0) return;
    onlyChapter.current = chapter;
    window.dispatchEvent(new Event("haven:tour-page"));
    void logEvent("tour_page", { chapter });
    void goTo(i);
  }, [goTo]);

  const finish = useCallback((to?: string, completed = false) => {
    const list = stepsRef.current;
    const step = list[idxRef.current];
    void logEvent("tour_finished", { completed, step: step?.id, chapter: step?.chapter, to: to ?? null });
    token.current++;
    target.current = null;
    generation.current += 1;
    setTourState({ active: false, demo: false, scene: null, generation: generation.current });
    window.dispatchEvent(new Event("haven:tour-close"));
    if (firstRun.current) completeOnboarding();
    firstRun.current = false;
    navigate(to ?? startPath.current);
  }, [completeOnboarding, navigate]);

  const start = useCallback((chapter?: string, first = false) => {
    if (tour.active) return;
    const context: TourContext = {
      mode: courses.length ? "own" : "demo",
      groups,
      notes: NOTES_ENABLED,
      referral: referralProgram.phase !== "unavailable",
      attendanceSuspended: ATTENDANCE_CALC_SUSPENDED,
      scholar: SCHOLAR_CHECKOUT_ENABLED || SCHOLAR_CHECKOUT_PREVIEW,
    };
    const list = flattenTour(context);
    stepsRef.current = list;
    modeRef.current = context.mode;
    setSteps(list); setCtx(context);
    startPath.current = window.location.pathname + window.location.hash;
    onlyChapter.current = chapter ?? null;
    firstRun.current = first;
    route.current = null; scene.current = null;
    const begin = chapter ? Math.max(0, list.findIndex((s) => s.chapter === chapter)) : 0;
    idxRef.current = begin; setIdx(begin);
    generation.current += 1;
    setTourState({ active: true, demo: context.mode === "demo", scene: null, generation: generation.current });
    window.dispatchEvent(new Event("haven:tour-open"));
    void logEvent("tour_started", { mode: context.mode, chapter: chapter ?? null, first });
    const mine = ++token.current;
    fast.current = false;
    running.current = show(begin, () => mine === token.current);
  }, [courses.length, groups, referralProgram.phase, show, tour.active]);

  // First run: once, when the account has loaded. An invited student arriving at a
  // group goes there first; the tour starts when they leave it.
  useEffect(() => {
    if (!hydrated || onboardingSeen || autoStarted.current || /^\/(study|join)(\/|$)/.test(pathname ?? "")) return;
    autoStarted.current = true;
    start(undefined, true);
  }, [hydrated, onboardingSeen, pathname, start]);

  useEffect(() => {
    const open = (e: Event) => start((e as CustomEvent<{ chapter?: string } | null>).detail?.chapter);
    window.addEventListener("haven:onboarding", open);
    return () => window.removeEventListener("haven:onboarding", open);
  }, [start]);

  const next = useCallback(() => {
    const list = stepsRef.current, i = idxRef.current;
    // One page asked for: its chapters end where the page does.
    const atPageEnd = list[i + 1]?.route !== list[i]?.route;
    if (i >= list.length - 1 || (onlyChapter.current && atPageEnd)) { finish(undefined, true); return; }
    void goTo(i + 1);
  }, [finish, goTo]);
  const back = useCallback(() => { if (idxRef.current > 0) void goTo(idxRef.current - 1); }, [goTo]);

  // The app menu stays lit and usable during the tour: a page picked there is
  // explained in full right here, without the app navigating on its own.
  useEffect(() => {
    if (!tour.active || !ctx) return;
    const root = document.documentElement;
    root.dataset.tourActive = "1";
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a");
      if (!link?.closest(".haven-sidebar, .haven-topbar")) return;
      // Links do not navigate on their own during the tour; the drawer still closes.
      event.preventDefault();
      const href = link.getAttribute("data-tour-nav");
      const chapter = href ? visibleChapters(ctx).find((c) => c.id !== "finish" && c.route === `${href}/`) : null;
      if (chapter) explainPage(chapter.id);
    };
    document.addEventListener("click", onClick, true);
    return () => { delete root.dataset.tourActive; document.removeEventListener("click", onClick, true); };
  }, [tour.active, ctx, explainPage]);

  useEffect(() => {
    if (!tour.active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); finish(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [tour.active, finish]);

  useEffect(() => { if (ready) nextButton.current?.focus({ preventScroll: true }); }, [ready, idx]);

  // Each frame: the light, Havi and the arrow on the target.
  useEffect(() => {
    if (!tour.active || !mounted) return;
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const vw = window.innerWidth, vh = window.innerHeight;
      const stripBottom = topEdge();
      // A page that loads late, or redraws its element, gets the light back by itself.
      if (!target.current?.isConnected && guide.current?.dataset.ready === "1") {
        const wanted = stepsRef.current[idxRef.current];
        const found = wanted?.target ? find(wanted.target, wanted.pick) : null;
        if (found) { target.current = found; found.scrollIntoView({ block: "center", behavior: "auto" }); }
      }
      const el = target.current?.isConnected ? target.current : null;
      const raw = el ? el.getBoundingClientRect() : null;
      const rect: Box | null = raw && raw.width > 0 ? { left: Math.max(raw.left - 6, 4), top: Math.max(raw.top - 6, stripBottom + 2), right: Math.min(raw.right + 6, vw - 4), bottom: Math.min(raw.bottom + 6, vh - 4) } : null;
      const lit = !!rect && rect.bottom > rect.top;
      if (spotlight.current) {
        const s = spotlight.current;
        const r = lit ? rect! : { left: vw / 2, top: vh / 2, right: vw / 2, bottom: vh / 2 };
        s.style.transform = `translate(${r.left}px, ${r.top}px)`;
        s.style.width = `${r.right - r.left}px`; s.style.height = `${r.bottom - r.top}px`;
        s.dataset.lit = lit ? "1" : "0";
      }
      if (guide.current) {
        const unit = guide.current.getBoundingClientRect();
        const place = placeGuide({ width: vw, height: vh, top: stripBottom }, { width: unit.width, height: unit.height }, lit ? rect : null, vw < COMPACT);
        guide.current.style.transform = `translate(${place.x}px, ${place.y}px)`;
        const line = arrow.current, sprite = havi.current?.getBoundingClientRect();
        if (line && sprite) {
          const a = lit ? arrowFor(box(sprite), rect) : null;
          line.style.display = a ? "" : "none";
          if (a) { line.setAttribute("x1", String(a.x1)); line.setAttribute("y1", String(a.y1)); line.setAttribute("x2", String(a.x2)); line.setAttribute("y2", String(a.y2)); }
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [tour.active, mounted]);

  const step = steps[idx];
  const chapters = useMemo(() => (ctx ? visibleChapters(ctx) : []), [ctx]);
  if (!tour.active || !mounted || !step || !ctx) return null;

  const pickCta = (cta: TourCta) => {
    void logEvent("tour_cta", { href: cta.href });
    finish(cta.href, true);
  };
  const ctas = (step.cta ?? []).filter((c) => !c.when || c.when(ctx));
  const last = idx >= steps.length - 1 || (!!onlyChapter.current && steps[idx + 1]?.route !== step.route);
  const chapter = chapters.find((c) => c.id === step.chapter);
  const count = new Intl.NumberFormat(ar ? "ar-SA" : "en-US");

  return createPortal(
    <div dir={ar ? "rtl" : "ltr"} role="dialog" aria-label={ar ? "شرح التطبيق" : "App tour"}>
      <div className={styles.blocker} />
      <div ref={spotlight} className={`${styles.spotlight} ${styles.gliding}`} />
      <svg className={styles.arrow} width="100%" height="100%" aria-hidden>
        <defs>
          <marker id="tour-arrowhead" markerWidth="8" markerHeight="8" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="var(--color-brass)" /></marker>
        </defs>
        <line ref={arrow} stroke="var(--color-brass)" strokeWidth={2.5} strokeLinecap="round" markerEnd="url(#tour-arrowhead)" style={{ display: "none" }} />
      </svg>

      <div ref={guide} className={`${styles.guide} ${styles.gliding}`} data-compact={compact ? "1" : "0"} data-ready={ready ? "1" : "0"}>
        <div ref={havi} style={{ flex: "none" }}><TourHavi pose={acting ? "write" : "books"} size={compact ? 52 : 72} reduced={reduced} /></div>
        <div className={styles.note}>
          <div className={styles.head}>
            <span className={styles.chapter}>{chapter ? (ar ? chapter.ar : chapter.en) : ""}</span>
            <span className={styles.count}>{ctx.mode === "demo" ? (ar ? "بيانات تجريبية · " : "Sample data · ") : ""}{ar ? `${count.format(idx + 1)} من ${count.format(steps.length)}` : `${idx + 1} of ${steps.length}`}</span>
          </div>
          <p className={styles.text} aria-live="polite">{ar ? step.ar : step.en}</p>
          {ctas.length > 0 && (
            <div className={styles.ctas}>
              {ctas.map((c) => <InteractionButton key={c.href} className={`haven-btn ${styles.cta}`} onClick={() => pickCta(c)}>{ar ? c.ar : c.en}</InteractionButton>)}
            </div>
          )}
          <div className={styles.actions}>
            {!last && <InteractionButton className={styles.stop} onClick={() => finish()}>{ar ? "إيقاف الجولة" : "End tour"}</InteractionButton>}
            <InteractionButton className={styles.back} disabled={idx === 0} onClick={back}>{ar ? "السابق" : "Back"}</InteractionButton>
            <InteractionButton ref={nextButton} className={ctas.length ? styles.back : `haven-btn ${styles.next}`} onClick={next}>
              {last ? (ar ? "إنهاء" : "Finish") : (ar ? "التالي" : "Next")}
            </InteractionButton>
          </div>
        </div>
      </div>

    </div>,
    document.body,
  );
}
