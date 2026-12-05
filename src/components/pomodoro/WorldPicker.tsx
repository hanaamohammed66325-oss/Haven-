"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { Check, ChevronDown, Map as MapIcon } from "@/components/motion/icons";
import { useT } from "@/i18n";
import { GLASS } from "./glass";
import { MotionRoot, Press } from "@/components/motion/Press";
import { EXIT, POP, SURFACE } from "@/components/motion/springs";
import { WORLDS, shownWorld, worldInfo } from "@/lib/pomodoro/worlds";
import type { PomodoroBiome } from "@/types";

interface Place { left: number; top: number; width: number; maxHeight: number; origin: string }

// The worlds menu on the Pomodoro page: the lake and the worlds beside it, each
// with a little swatch of its sky over its ground. It grows out of its button
// and folds back into it, like the groups menu next to it.
/** Nothing to pick while the lake is the only world (the public app). */
export function WorldPicker(props: { value: PomodoroBiome | undefined; onChange: (id: PomodoroBiome) => void; disabled: boolean }) {
  return WORLDS.length > 1 ? <WorldMenu {...props} /> : null;
}

function WorldMenu({ value, onChange, disabled }: { value: PomodoroBiome | undefined; onChange: (id: PomodoroBiome) => void; disabled: boolean }) {
  const { t, dir } = useT();
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const shown = open && !disabled;
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [position, setPosition] = useState<Place | null>(null);
  const current = worldInfo(shownWorld(value));

  useEffect(() => {
    if (!shown) return;
    let frame = 0;
    const fit = () => {
      const r = trigger.current?.getBoundingClientRect();
      if (!r) return;
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
      const panelWidth = Math.min(320, width - 24);
      const x = Math.max(left + 12, Math.min(dir === "rtl" ? r.right - panelWidth : r.left, left + width - panelWidth - 12));
      const y = Math.min(r.bottom + 8, top + height - 100);
      setPosition({ left: x, top: y, width: panelWidth, maxHeight: Math.max(76, Math.min(height * 0.7, top + height - r.bottom - 20)),
        origin: `${Math.round(Math.max(0, Math.min(panelWidth, r.left + r.width / 2 - x)))}px 0px` });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; fit(); }); };
    const outside = (event: PointerEvent) => {
      const el = event.target;
      if (el instanceof Node && !trigger.current?.contains(el) && !panel.current?.contains(el)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    fit();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, [shown, dir]);

  return <MotionRoot><div className="pointer-events-auto relative">
    <Press ref={trigger} disabled={disabled} aria-label={t("pom_chooseWorld")} aria-expanded={shown} aria-controls="pom-world-menu"
      onClick={() => setOpen((o) => !o)} className="flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-full text-sm disabled:opacity-50 sm:w-auto sm:px-3" style={GLASS}>
      <span aria-hidden className="hidden h-5 w-5 shrink-0 rounded-full sm:block" style={{ background: current.swatch, boxShadow: "0 0 0 1.5px rgba(255,255,255,0.55)" }} />
      <MapIcon size={17} className="sm:hidden" />
      <span className="hidden whitespace-nowrap md:inline">{t(current.name)}</span>
      <motion.span className="hidden sm:grid" animate={{ rotate: shown ? 180 : 0 }} transition={POP}><ChevronDown size={15} /></motion.span>
    </Press>
    {mounted && createPortal(<MotionRoot><AnimatePresence>
      {shown && position && <Menu key="menu" panel={panel} place={position} dir={dir} value={current.id}
        onSelect={(id) => { setOpen(false); onChange(id); }} />}
    </AnimatePresence></MotionRoot>, document.body)}
  </div></MotionRoot>;
}

function Menu({ panel, place, dir, value, onSelect }: {
  panel: RefObject<HTMLDivElement | null>; place: Place; dir: "rtl" | "ltr"; value: PomodoroBiome; onSelect: (id: PomodoroBiome) => void;
}) {
  const { t } = useT();
  const present = useIsPresent();
  const { origin, ...box } = place;
  return (
    <motion.div ref={panel} id="pom-world-menu" dir={dir} role="region" aria-label={t("pom_chooseWorld")} inert={!present}
      className="fixed z-40 overflow-auto overscroll-contain rounded-2xl p-2 shadow-xl"
      style={{ ...box, transformOrigin: origin, background: "var(--color-surface)", color: "var(--color-ink)" }}
      initial={{ opacity: 0, scale: 0.88, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: -6, transition: EXIT }} transition={SURFACE}>
      <p className="px-2 pb-2 pt-1 text-xs font-medium" style={{ color: "var(--color-muted)" }}>{t("pom_chooseWorld")}</p>
      <div className="grid gap-1">
        {WORLDS.map((w, i) => {
          const chosen = w.id === value;
          return (
            <motion.div key={w.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SURFACE, delay: 0.03 * i }}>
              <Press
                aria-pressed={chosen}
                onClick={() => onSelect(w.id)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-start transition-colors hover:bg-black/5"
              >
                <span aria-hidden className="h-11 w-11 shrink-0 rounded-xl" style={{ background: w.swatch, boxShadow: chosen ? "0 0 0 2px var(--color-primary)" : "inset 0 0 0 1px rgba(0,0,0,0.08)" }} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                    <span className="truncate">{t(w.name)}</span>
                    {chosen && <Check size={15} style={{ color: "var(--color-primary)" }} />}
                  </span>
                  <span className="mt-0.5 block text-xs" style={{ color: "var(--color-muted)" }}>{t(w.detail)}</span>
                </span>
              </Press>
            </motion.div>
          );
        })}
      </div>
    </motion.div>
  );
}
