import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the production hook with a minimal mount host. No browser, account,
// network or alternate save path: only React scheduling and services are faked.
function sessionFixture() {
  const effects: (() => void | (() => void))[] = [], cleanups: (() => void)[] = [];
  const timers = new Map<number, { run: () => void; delay: number }>();
  const refs: any[] = []; let nextTimer = 0, now = 0;
  class Clock extends Date { static now() { return now; } }
  const cloudCalls: { at: number; allowDownload: boolean }[] = [];
  const events = new Map<string, () => void>();
  let durable: any = { schema: 1, revision: 0, folders: [], notebooks: [] };
  let changing = false, finish!: (value: any) => void;
  let before!: () => boolean, committed!: (value: any) => void;
  const saveCalls: any[] = [], states: any[] = [];
  const cloud = {
    cloudSyncAvailable: () => true, notesCloudQuietDelay: () => 30_000, notesCloudRetryDelay: () => 5000,
    syncNotes: (_scope: string, _allow: boolean, fence: () => boolean, _transfer: unknown, metadata: (value: any) => void) => {
      cloudCalls.push({ at: now, allowDownload: _allow }); before = fence; committed = metadata; return new Promise(resolve => { finish = resolve; });
    },
  };
  Object.assign(cloud, { mergeNotesConflict: (scope: string, fence: () => boolean, _transfer: unknown, metadata: (v: any) => void) => cloud.syncNotes(scope, true, fence, undefined, metadata), restoreNotesBackup: (scope: string, _backup: any, fence: () => boolean, _transfer: unknown, metadata: (v: any) => void) => cloud.syncNotes(scope, true, fence, undefined, metadata) });
  const modules: Record<string, any> = {
    react: { createContext: () => ({}), createElement: () => null, useContext: () => null,
      useRef: (v: any) => { const r = { current: v }; refs.push(r); return r; },
      useState: (v: any) => { const i = states.length; states.push(v); return [v, (x: any) => { states[i] = x; }]; },
      useCallback: (fn: any) => fn, useEffect: (fn: any) => effects.push(fn) },
    './notesPreferences': { bindNotesPreferences: () => () => {}, announceNotesPreferences: () => {}, migrateNotesToolPreferences: () => ({}) },
    './toolPreferences': {}, '../accountReset': { accountDataChanging: () => changing, onAccountDataQuiesce: () => () => {} },
    './types': { emptyLibrary: () => ({ schema: 1, revision: 0, folders: [], notebooks: [] }) },
    './mergeCloudLibraries': { foldDuplicates: (v: any) => v, coalesceCourseFolders: (v: any) => v },
    './cloudSync': cloud,
    './storage': {
      NotesConflictError: class extends Error {}, NotesStorageError: class extends Error {},
      loadLibrary: async () => structuredClone(durable),
      saveLibraryWithRecovery: async (_scope: string, value: any, expected: number) => {
        assert.equal(expected, durable.revision); saveCalls.push(structuredClone(value));
        durable = { ...structuredClone(value), revision: expected + 1 }; return { library: durable, recovered: false };
      },
    },
  };
  const exports: any = {};
  const host: any = { exports, Date: Clock, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; },
    setTimeout: (run: () => void, delay: number) => { const id = ++nextTimer; timers.set(id, { run, delay }); return id; },
    clearTimeout: (id: number) => timers.delete(id), setInterval: () => 0, clearInterval: () => {},
    document: { visibilityState: 'visible', addEventListener(name: string, fn: () => void) { events.set(name, fn); }, removeEventListener() {} }, navigator: { onLine: true },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/notes/useNotesLibrary.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, host);
  const api = exports.useNotesLibrary('account:11111111-1111-4111-8111-111111111111');
  for (const run of effects) { const cleanup = run(); if (cleanup) cleanups.push(cleanup); }
  const tick = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
  const run = async (delay: number) => { const entry = [...timers].find(([, t]) => t.delay === delay); assert.ok(entry, `timer ${delay}`); timers.delete(entry[0]); now += delay; entry[1].run(); await tick(); };
  return { api, tick, run, saveCalls, states, refs, cloudCalls, timers, hide: () => { host.document.visibilityState = "hidden"; events.get("visibilitychange")!(); }, setChanging: (v: boolean) => { changing = v; },
    fence: () => before(), commit: (value: any) => { durable = structuredClone(value); committed(value); },
    finish: async (status = 'synced') => { finish({ status, library: structuredClone(durable) }); await tick(); },
    durable: () => durable, cleanup: () => cleanups.forEach(fn => fn()) };
}


test('required: normal follow-up sync while writing must respect the new 30-second cloud cadence', async t => {
  const f = sessionFixture(); await f.tick(); await f.run(0); await f.finish();
  try {
    f.api.update((v: any) => ({ ...v, folders: [{ id: 'one', title: 'First' }] })); await f.run(120);
    await f.run(30_000); // first normal upload is now running
    f.api.update((v: any) => ({ ...v, folders: [{ id: 'one', title: 'Second' }] })); await f.run(120);
    // Production completed() reports syncing whenever a new local revision
    // was saved during the network write. This is not an error or conflict.
    await f.finish('syncing');
    const next = [...f.timers.values()].map(v => v.delay);
    // Run the earliest cloud timer, whatever delay it was given.
    await f.run(Math.min(...next));
    const gap = f.cloudCalls.at(-1)!.at - f.cloudCalls.at(-2)!.at;
    t.diagnostic(JSON.stringify({ cloudCalls: f.cloudCalls, scheduledFollowUpMs: next, uploadStartGapMs: gap }));
    assert.ok(gap >= 30_000, 'continued editing during an upload never starts the next upload sooner than 30 seconds');
  } finally { f.cleanup(); }
});

test('hidden-page flush brings an existing upload forward and disallows remote metadata download', async () => {
  const f = sessionFixture(); await f.tick(); await f.run(0); await f.finish();
  try {
    f.api.update((v: any) => ({ ...v, folders: [{ id: 'one', title: 'First' }] })); await f.run(120);
    f.hide(); await f.run(0);
    assert.equal(f.cloudCalls.at(-1)!.allowDownload, false);
    await f.finish();
  } finally { f.cleanup(); }
});

test('an upload that outlives the 30-second deadline still starts the next one at least 30 seconds after it began', async () => {
  const f = sessionFixture(); await f.tick(); await f.run(0); await f.finish();
  try {
    f.api.update((v: any) => ({ ...v, folders: [{ id: 'one', title: 'First' }] })); await f.run(120);
    await f.run(30_000); // first upload starts and stays in flight
    f.api.update((v: any) => ({ ...v, folders: [{ id: 'one', title: 'Second' }] })); await f.run(120);
    await f.run(30_000); // its deadline passes while the first upload is still running
    await f.finish('syncing');
    await f.run(Math.min(...[...f.timers.values()].map(v => v.delay)));
    const gap = f.cloudCalls.at(-1)!.at - f.cloudCalls.at(-2)!.at;
    assert.ok(f.cloudCalls.length >= 3 && gap >= 30_000, `next upload started ${gap} ms after the previous one`);
  } finally { f.cleanup(); }
});
