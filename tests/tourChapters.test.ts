import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { flattenTour, stepActions, TOUR_CHAPTERS, type TourContext } from "../src/lib/tour/chapters";
import { arrowFor, placeGuide } from "../src/lib/tour/placement";
import { dueFeatureNote, featureNoteSeenPage, FEATURE_NOTE_VERSION } from "../src/lib/haviFeatureNotes";
import { acquireHaviNote, haviNoteIdleMs, releaseHaviNote } from "../src/lib/haviNoteSlot";
import { whatsNewPrefKey } from "../src/lib/whatsNew";

const CTX: TourContext = { mode: "own", groups: true, notes: true, referral: true, attendanceSuspended: true, scholar: true };
const SRC = path.resolve("src");

function source(dir = SRC, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) { if (!/preview|study-demo|[\\/]lib[\\/]tour$/.test(p)) source(p, out); }
    else if (/\.(tsx|jsx)$/.test(name)) out.push(p);
  }
  return out;
}

test("every sidebar page has a chapter", () => {
  const sidebar = readFileSync(path.join(SRC, "components/Sidebar.tsx"), "utf8");
  const menu = sidebar.slice(sidebar.indexOf("const MENU"), sidebar.indexOf("// Plans and the premium"));
  const hrefs = [...menu.matchAll(/href: "(\/[a-z]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 8);
  for (const href of hrefs) assert.ok(TOUR_CHAPTERS.some((c) => c.route === `${href}/`), `no tour chapter for ${href}`);
});

test("every anchor a step uses exists in the app", () => {
  const code = source().map((f) => readFileSync(f, "utf8")).join("\n");
  // Haven Scholar is not in every build: its steps' anchors are checked where its screens are.
  const scholarBuild = existsSync(path.join(process.cwd(), "src/components/SubscriptionPlans.tsx"));
  const shown = new Set(flattenTour({ ...CTX, scholar: scholarBuild }).map((s) => `${s.chapter}/${s.id}`));
  const names = new Set<string>();
  for (const c of TOUR_CHAPTERS) for (const s of c.steps) {
    if (!shown.has(`${c.id}/${s.id}`) && !scholarBuild) continue;
    if (s.target) names.add(s.target);
    for (const a of [...(s.actions ?? []), ...(s.exit ?? [])]) if (a.target) names.add(a.target);
  }
  for (const name of names) assert.ok(code.includes(`"${name}"`), `anchor ${name} is gone`);
});

test("step ids are unique and both languages are written", () => {
  const seen = new Set<string>();
  for (const c of TOUR_CHAPTERS) for (const s of c.steps) {
    const id = `${c.id}/${s.id}`;
    assert.ok(!seen.has(id), id); seen.add(id);
    assert.ok(s.ar.trim() && s.en.trim(), id);
  }
});

test("Arabic copy follows the app's rules", () => {
  const banned = /اللي|عشان|ما فيه|بكرة|كويز|فاينل|ثيم|كورس|هافي|رك[ّ]?ز|تركيز|ما نعرف|ما عندنا/;
  for (const c of TOUR_CHAPTERS) {
    assert.doesNotMatch(c.ar, banned);
    for (const s of c.steps) {
      assert.doesNotMatch(s.ar, banned, s.id);
      for (const cta of s.cta ?? []) assert.doesNotMatch(cta.ar, banned);
    }
  }
});

test("a closed feature leaves the tour by itself", () => {
  const all = flattenTour(CTX);
  for (const chapter of ["groups", "referral", "notes", "plans"]) assert.ok(all.some((s) => s.chapter === chapter), chapter);
  assert.ok(all.some((s) => s.id === "split") && all.some((s) => s.id === "subscription"));
  const none = flattenTour({ ...CTX, groups: false, referral: false, notes: false, scholar: false });
  assert.ok(!none.some((s) => ["groups", "referral", "notes", "plans"].includes(s.chapter)));
  assert.ok(!none.some((s) => s.id === "split" || s.id === "subscription"));
});

test("a student with data never gets a saved row", () => {
  for (const s of flattenTour(CTX)) for (const a of [...stepActions(s, "own"), ...stepActions(s, "own", "exit")]) {
    if (a.kind === "click") assert.ok(!/-save$|add-session|planner-tag/.test(a.target ?? "") || a.target === "planner-save", `${s.id} saves ${a.target}`);
  }
  // The demo copy does add them, in memory.
  assert.ok(flattenTour({ ...CTX, mode: "demo" }).some((s) => stepActions(s, "demo", "exit").some((a) => a.kind === "click" && a.target === "course-save")));
});

test("the guide stays under the strip and inside the window", () => {
  const view = { width: 1280, height: 800, top: 52 }, unit = { width: 372, height: 180 };
  const beside = placeGuide(view, unit, { left: 100, top: 200, right: 500, bottom: 300 }, false);
  assert.ok(beside.x >= 500 && beside.y >= 64);
  const wide = placeGuide(view, unit, { left: 20, top: 100, right: 1260, bottom: 200 }, false);
  assert.ok(wide.y >= 200, "below a full-width target");
  const phone = { width: 360, height: 700, top: 110 }, small = { width: 336, height: 220 };
  assert.equal(placeGuide(phone, small, { left: 10, top: 120, right: 350, bottom: 200 }, true).y, 700 - 220 - 12);
  assert.equal(placeGuide(phone, small, { left: 10, top: 480, right: 350, bottom: 600 }, true).y, 122, "moves up when the target is at the bottom");
  assert.equal(arrowFor({ left: 0, top: 0, right: 80, bottom: 80 }, null), null);
});

test("Havi's notes share one bubble, GPA first by waiting less", () => {
  assert.ok(acquireHaviNote("gpa"));
  assert.ok(!acquireHaviNote("feature"));
  assert.equal(haviNoteIdleMs(), 0);
  releaseHaviNote("gpa");
  assert.ok(acquireHaviNote("feature"));
  releaseHaviNote("feature");
});

test("feature notes respect do-not-show-again and availability", () => {
  const key = (id: "groups" | "referral") => whatsNewPrefKey(FEATURE_NOTE_VERSION, featureNoteSeenPage(id));
  assert.equal(dueFeatureNote({ seen: {}, groups: true, referral: true }), "groups");
  assert.equal(dueFeatureNote({ seen: { [key("groups")]: true }, groups: true, referral: true }), "referral");
  assert.equal(dueFeatureNote({ seen: { [key("groups")]: true, [key("referral")]: true }, groups: true, referral: true }), null);
  assert.equal(dueFeatureNote({ seen: {}, groups: false, referral: false }), null);
  assert.match(key("groups"), /^whatsNewSeen_v[1-9]\d*(?:_[a-z][a-z0-9-]{0,39})?$/);
});
