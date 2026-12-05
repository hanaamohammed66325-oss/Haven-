import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';

// A slow library write that lands after the app stopped waiting must count as written,
// not be sent again (each resend used to cost another full copy of the library).
const user = randomUUID();
const scope = `account:${user}`;
const state = { user, local: { schema: 1 as const, revision: 1, folders: [], notebooks: [] } as any, preferences: { importedFonts: [], fontOrder: [] }, assets: new Map<string, Blob>() };
(globalThis as any).notesCloudTimeoutState = state;
const stored = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } };
process.env.NEXT_PUBLIC_CLOUDFLARE_API_URL = 'https://notes.test';
process.env.NEXT_PUBLIC_NOTES_CLOUD_SYNC_ENABLED = 'true';
const hook = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/src/lib/accountReset.ts')) return { format: 'module', shortCircuit: true, source: 'export const currentDataGeneration = () => 0;' };
    if (url.endsWith('/src/lib/supabase.ts')) return { format: 'module', shortCircuit: true,
      source: 'export const supabase = {auth: {getSession: async () => ({data: {session: {user: {id: globalThis.notesCloudTimeoutState.user}, access_token: "t"}}, error: null})}};' };
    if (url.endsWith('/src/lib/notes/storage.ts')) return { format: 'module', shortCircuit: true, source: `
      export const loadLibrary = async () => globalThis.notesCloudTimeoutState.local;
      export const saveLibrary = async (_, value, expected) => { const s = globalThis.notesCloudTimeoutState; s.local = {...value, revision: expected + 1}; return expected + 1; };
      export const validateNotesLibrary = value => { if (value?.schema !== 1) throw Error('invalid_library'); };
      export const loadAsset = async () => null;
      export const saveAssetWithId = async () => {};
      export const saveSyncBase = async () => {};
      export const loadSyncBase = async () => null;` };
    if (url.endsWith('/src/lib/notes/notesPreferences.ts')) return { format: 'module', shortCircuit: true, source: `
      export const readNotesPreferences = () => globalThis.notesCloudTimeoutState.preferences;
      export const saveNotesPreferences = () => true;` };
    return next(url, context);
  },
});
const { syncNotes } = await import('../src/lib/notes/cloudSync');
hook.deregister();

test('a library write that lands after the wait ends is confirmed from the cloud, not sent twice', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let cloud: string | null = null, puts = 0, pending: () => void = () => {};
  const waiting = new Promise<void>(resolve => { pending = resolve; });
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/notes/library' && (!init?.method || init.method === 'GET'))
      return cloud ? new Response(cloud, { headers: { etag: '"v1"' } }) : new Response('{"error":"missing"}', { status: 404 });
    if (path === '/notes/library' && init?.method === 'PUT') {
      puts++;
      // The server stores the library but its answer never arrives before the app gives up.
      cloud = String(init.body);
      return new Promise((_, reject) => { init.signal!.addEventListener('abort', () => reject(init.signal!.reason)); pending(); });
    }
    return new Response(null, { status: 404 });
  };
  try {
    const result = syncNotes(scope, false);
    await waiting;
    mock.timers.tick(60_000);
    assert.equal((await result).status, 'synced');
    assert.equal(puts, 1, 'the library is written once');
  } finally { globalThis.fetch = nativeFetch; mock.timers.reset(); }
});
