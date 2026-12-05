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
  const refs: any[] = []; let nextTimer = 0;
  let durable: any = { schema: 1, revision: 0, folders: [], notebooks: [] };
  let changing = false, finish!: (value: any) => void;
  let before!: () => boolean, committed!: (value: any) => void;
  const saveCalls: any[] = [], states: any[] = [];
  const cloud = {
    cloudSyncAvailable: () => true, notesCloudQuietDelay: () => 600, notesCloudRetryDelay: () => 5000,
    syncNotes: (_scope: string, _allow: boolean, fence: () => boolean, _transfer: unknown, metadata: (value: any) => void) => {
      before = fence; committed = metadata; return new Promise(resolve => { finish = resolve; });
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
  const host: any = { exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; },
    setTimeout: (run: () => void, delay: number) => { const id = ++nextTimer; timers.set(id, { run, delay }); return id; },
    clearTimeout: (id: number) => timers.delete(id), setInterval: () => 0, clearInterval: () => {},
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, navigator: { onLine: true },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/notes/useNotesLibrary.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, host);
  const api = exports.useNotesLibrary('account:11111111-1111-4111-8111-111111111111');
  for (const run of effects) { const cleanup = run(); if (cleanup) cleanups.push(cleanup); }
  const tick = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
  const run = async (delay: number) => { const entry = [...timers].find(([, t]) => t.delay === delay); assert.ok(entry, `timer ${delay}`); timers.delete(entry[0]); entry[1].run(); await tick(); };
  return { api, tick, run, saveCalls, states, refs, setChanging: (v: boolean) => { changing = v; },
    fence: () => before(), commit: (value: any) => { durable = structuredClone(value); committed(value); },
    finish: async (status = 'synced') => { finish({ status, library: structuredClone(durable) }); await tick(); },
    durable: () => durable, cleanup: () => cleanups.forEach(fn => fn()) };
}

test('shared session releases metadata commit fence before network completion, replaying and saving edits exactly once', async () => {
  const f = sessionFixture(); await f.tick(); await f.run(0);
  try {
    assert.equal(f.fence(), true);
    f.api.update((value: any) => ({ ...value, folders: [...value.folders, { id: 'during-commit', title: 'Queued edit' }] }));
    assert.equal(f.saveCalls.length, 0, 'only the short local transaction queues the edit');
    f.commit({ schema: 1, revision: 1, folders: [{ id: 'remote', title: 'Remote' }], notebooks: [] });
    await f.run(0);
    assert.deepEqual(f.durable().folders.map((x: any) => x.id), ['remote', 'during-commit']);
    f.api.update((value: any) => ({ ...value, folders: [...value.folders, { id: 'during-network', title: 'Can write' }] }));
    await f.run(120);
    assert.equal(f.saveCalls.length, 2, 'both saves finish while network promise remains unresolved');
    await f.finish();
    assert.deepEqual(f.durable().folders.map((x: any) => x.id), ['remote', 'during-commit', 'during-network']);
    assert.equal(f.refs[0].current.loaded, true);
    assert.equal(f.refs[0].current.pending, null);
  } finally { f.cleanup(); }
});

test('session download fence rejects pending edits and account changes without freezing local saving', async () => {
  const f = sessionFixture(); await f.tick(); await f.run(0);
  try {
    f.setChanging(true); assert.equal(f.fence(), false); f.setChanging(false);
    f.api.update((v: any) => ({ ...v, folders: [{ id: 'local', title: 'Local' }] }));
    assert.equal(f.fence(), false);
    await f.run(120); assert.equal(f.durable().folders[0].title, 'Local');
    assert.equal(f.fence(), false, 'changed base revision cannot accept stale remote metadata');
    await f.finish('conflict');
    assert.equal(f.refs[0].current.loaded, true);
  } finally { f.cleanup(); }
});


test('manual merge and backup recovery use the same short commit fence as automatic sync', async () => {
  for (const operation of ['merge', 'restore']) {
    const f = sessionFixture(); await f.tick(); await f.run(0); await f.finish();
    try {
      if (operation === 'merge') f.api.resolveCloud(); else f.api.restoreCloud({ id: 'backup' });
      await f.tick(); assert.equal(f.fence(), true);
      f.commit({ schema: 1, revision: 1, folders: [{ id: 'recovered', title: 'Recovered' }], notebooks: [] });
      f.api.update((v: any) => ({ ...v, folders: [...v.folders, { id: 'writing', title: 'Study' }] }));
      await f.run(120);
      assert.equal(f.saveCalls.length, 1, operation + ' must release saving before the network finishes');
      await f.finish('syncing'); assert.equal(f.durable().folders.length, 2);
    } finally { f.cleanup(); }
  }
});
