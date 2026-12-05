// Havi's message dismissals use the account's seen flags, under a version no
// release uses. Keep existing message IDs stable across devices and releases.

import { whatsNewPrefKey, type WhatsNewSeen } from "./whatsNew";

export type FeatureNoteId = "groups" | "referral";
export const FEATURE_NOTE_VERSION = 900;
export type HaviNoteId = FeatureNoteId | "gpa";
export const featureNoteSeenPage = (id: HaviNoteId) => `note-${id}`;

export function isHaviNoteDismissed(seen: WhatsNewSeen, id: HaviNoteId): boolean {
  return seen[whatsNewPrefKey(FEATURE_NOTE_VERSION, featureNoteSeenPage(id))] === true;
}

export const FEATURE_NOTES: Record<FeatureNoteId, { chapter: string; titleAr: string; titleEn: string; bodyAr: string; bodyEn: string }> = {
  groups: {
    chapter: "groups",
    titleAr: "هل جرّبت الجلسات الجماعية؟",
    titleEn: "Have you tried group sessions?",
    bodyAr: "ادعُ صديقًا وذاكرا معًا على بحيرة واحدة، حتى لو كان كل منكما في مكان.",
    bodyEn: "Invite a friend and study together at one lake, wherever each of you is.",
  },
  referral: {
    chapter: "referral",
    titleAr: "ادعُ أصدقاءك إلى Haven",
    titleEn: "Invite your friends to Haven",
    bodyAr: "لكل حساب رمز إحالة، وكل دعوة محتسبة تقربك من أزياء Havi ورفاقه وسمات خاصة.",
    bodyEn: "Every account has a referral code. Each counted referral brings you closer to Havi's outfits, companions and special themes.",
  },
};

export function dueFeatureNote({ seen, groups, referral }: { seen: WhatsNewSeen; groups: boolean; referral: boolean }): FeatureNoteId | null {
  if (groups && !isHaviNoteDismissed(seen, "groups")) return "groups";
  if (referral && !isHaviNoteDismissed(seen, "referral")) return "referral";
  return null;
}
