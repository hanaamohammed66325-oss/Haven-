import { normalizeReferralCode, validReferralCode } from "./referrals";
const KEY = "haven-referral-invite";
const MAX_AGE = 14 * 24 * 60 * 60 * 1000; // the invited account's activation window
export function referralCodeFromSearch(search: string): string | null {
  const values = new URLSearchParams(search).getAll("ref");
  if (values.length !== 1 || !validReferralCode(values[0])) return null;
  return normalizeReferralCode(values[0]);
}
// Kept on the device, not in one tab: the email confirmation link usually opens a
// new tab, and the code from the invite link must still be there.
export function captureReferralInvite(search: string): void {
  const code = referralCodeFromSearch(search);
  if (!code || typeof window === "undefined") return;
  try { window.localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() })); } catch { /* Private storage can be unavailable. */ }
}
export function pendingReferralInvite(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) || "null") as { code?: unknown; at?: unknown } | null;
    if (!saved || typeof saved.code !== "string" || typeof saved.at !== "number" || Date.now() - saved.at > MAX_AGE) return null;
    return validReferralCode(saved.code) ? normalizeReferralCode(saved.code) : null;
  } catch { return null; }
}
export function clearReferralInvite(): void {
  if (typeof window !== "undefined") try { window.localStorage.removeItem(KEY); } catch { /* Nothing to clear. */ }
}
export function referralInviteUrl(siteUrl: string, code: string): string | null {
  if (!validReferralCode(code)) return null;
  try {
    const url = new URL("/signup/", siteUrl);
    if (url.username || url.password) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return null;
    url.searchParams.set("ref", normalizeReferralCode(code));
    return url.toString();
  } catch { return null; }
}
