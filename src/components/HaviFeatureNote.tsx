"use client";

// Havi's invitation to the features students miss (group sessions, referrals),
// for students who already finished the first tour. It waits longer than the GPA
// note, which always comes first, never opens with it, shows at most once per
// launch and once in three days, and "do not show again" follows the account.
// Students already using the feature never see its note.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { useStore } from "@/store";
import { useT } from "@/i18n";
import { logEvent } from "@/lib/db";
import { myStudyGroups } from "@/lib/study/client";
import { acquireHaviNote, haviNoteIdleMs, releaseHaviNote } from "@/lib/haviNoteSlot";
import { dueFeatureNote, featureNoteSeenPage, FEATURE_NOTE_VERSION, FEATURE_NOTES, type FeatureNoteId } from "@/lib/haviFeatureNotes";
import { useGroupStudyEnabled } from "./useGroupStudyEnabled";
import { haviRect } from "./HaviGpaNote";
import styles from "./HaviGpaNote.module.css";

const DWELL_MS = 120_000; // the GPA note waits 45 seconds
const AFTER_OTHER_NOTE_MS = 10 * 60 * 1000;
const EDGE = 12;
const lastShownKey = (account: string) => `haven-havi-feature:${account}`;
let shownThisLaunch = false;

function readLastShown(account: string): number {
  try { return Number(localStorage.getItem(lastShownKey(account))) || 0; } catch { return Date.now(); }
}

export function HaviFeatureNote() {
  const pathname = usePathname();
  const { hydrated, accountId, onboardingSeen, historicalSemesterId, whatsNewSeen = {}, markWhatsNewSeen, referralProgram } = useStore();
  const groupsAvailable = useGroupStudyEnabled();
  const { lang, t } = useT();
  const ar = lang === "ar";
  const [note, setNote] = useState<FeatureNoteId | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const noteRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLSpanElement>(null);

  const profile = referralProgram.profile;
  const referralOpen = !!profile?.available && profile.activatedCount === 0 && profile.pendingCount === 0;
  const candidate = dueFeatureNote({ seen: whatsNewSeen, groups: groupsAvailable, referral: referralOpen });
  const quietPage = /^\/(study|pomodoro|notes|join|admin)(\/|$)/.test(pathname ?? "");
  const ready = hydrated && !!accountId && onboardingSeen && !historicalSemesterId && !quietPage && !!candidate && !note && !shownThisLaunch;

  useEffect(() => {
    if (!ready || !accountId) return;
    let stayed = 0, checking = false, stopped = false;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible" || !haviRect() || checking) return;
      stayed += 1000;
      if (stayed < DWELL_MS || haviNoteIdleMs() < AFTER_OTHER_NOTE_MS) return;
      if (Date.now() - readLastShown(accountId) < 3 * 24 * 60 * 60 * 1000) { window.clearInterval(id); return; }
      checking = true;
      const open = () => {
        if (stopped || !candidate || !acquireHaviNote("feature")) { checking = false; return; }
        window.clearInterval(id);
        shownThisLaunch = true;
        try { localStorage.setItem(lastShownKey(accountId), String(Date.now())); } catch { /* the launch cap still holds */ }
        void logEvent("havi_feature_note_shown", { note: candidate });
        setSaveFailed(false);
        setNote(candidate);
      };
      if (candidate !== "groups") { open(); return; }
      // Someone already in a group has nothing to discover here.
      myStudyGroups().then((mine) => {
        if (mine.available && mine.groups.length === 0) open();
        else { window.clearInterval(id); checking = false; }
      }, () => { checking = false; });
    }, 1000);
    return () => { stopped = true; window.clearInterval(id); };
  }, [ready, accountId, candidate, pathname]);

  useEffect(() => { setNote(null); }, [pathname, accountId]);
  useEffect(() => {
    if (!note) return;
    return () => releaseHaviNote("feature");
  }, [note]);

  // Follow Havi, like the GPA note.
  useEffect(() => {
    if (!note) return;
    let raf = 0, missing = 0;
    const place = () => {
      const el = noteRef.current, r = haviRect();
      if (!r) { if (++missing > 30) setNote(null); }
      else if (el) {
        missing = 0;
        const cx = r.left + r.width / 2, w = el.offsetWidth, h = el.offsetHeight;
        const left = Math.min(Math.max(cx - w / 2, EDGE), window.innerWidth - w - EDGE);
        const below = r.top - 14 - h < EDGE;
        el.style.transform = `translate(${Math.round(left)}px, ${Math.round(below ? r.bottom + 14 : r.top - 14 - h)}px)`;
        el.dataset.below = below ? "1" : "";
        if (tailRef.current) tailRef.current.style.left = `${Math.round(Math.min(Math.max(cx - left, 18), w - 18))}px`;
        el.style.visibility = "visible";
      }
      raf = requestAnimationFrame(place);
    };
    raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [note]);

  if (!note) return null;
  const copy = FEATURE_NOTES[note];
  const show = () => {
    void logEvent("havi_feature_note_open", { note });
    setNote(null);
    window.dispatchEvent(new CustomEvent("haven:onboarding", { detail: { chapter: copy.chapter } }));
  };
  const never = async () => {
    if (!accountId || saving) return;
    setSaving(true);
    setSaveFailed(false);
    const saved = await markWhatsNewSeen(FEATURE_NOTE_VERSION, featureNoteSeenPage(note));
    setSaving(false);
    if (!saved) {
      setSaveFailed(true);
      return;
    }
    void logEvent("havi_feature_note_never", { note }, accountId);
    setNote(null);
  };

  return createPortal(
    <div ref={noteRef} data-havi-avoid role="dialog" aria-live="polite" aria-label={ar ? copy.titleAr : copy.titleEn} className={`${styles.note} ${styles.speech}`} style={{ visibility: "hidden" }}>
      <div className={styles.inner}>
        <div className={styles.head}>
          <p className={styles.title}>{ar ? copy.titleAr : copy.titleEn}</p>
          <button type="button" className={styles.close} onClick={() => setNote(null)} aria-label={t("close")}><X size={14} /></button>
        </div>
        <p className={styles.body}>{ar ? copy.bodyAr : copy.bodyEn}</p>
        <div className={styles.actions}>
          <button type="button" className={`${styles.link} ${styles.later}`} disabled={saving} onClick={show}>{ar ? "اعرض لي" : "Show me"}</button>
          <button type="button" className={styles.dismiss} disabled={saving} onClick={never}>{t("haviNote_never")}</button>
        </div>
        {saving && <p className={styles.dismissStatus} role="status">{t("haviNote_savingDismissal")}</p>}
        {saveFailed && <p className={styles.dismissStatus} role="alert">{t("haviNote_dismissFailed")}</p>}
      </div>
      <span ref={tailRef} className={styles.tail} aria-hidden />
    </div>,
    document.body,
  );
}
