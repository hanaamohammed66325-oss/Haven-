import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';

const user = randomUUID(), scope = `account:${user}`;
const state = { library: { schema: 1, revision: 1, folders: [], notebooks: [] } as any, preferences: { importedFonts: [], fontOrder: [] }, assets: new Map<string, Blob>() };
(globalThis as any).__notesPerformance = { state, user };
const values = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };
process.env.NEXT_PUBLIC_CLOUDFLARE_API_URL = 'http://notes.invalid';
process.env.NEXT_PUBLIC_NOTES_CLOUD_SYNC_ENABLED = 'true';
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(ctx,env){this.ctx=ctx;this.env=env;} }', shortCircuit: true };
    return next(name, context);
  },
  load(url, context, next) {
    let source: string | undefined;
    if (url.endsWith('/src/lib/accountReset.ts')) source = 'export const currentDataGeneration=()=>0;';
    if (url.endsWith('/src/lib/supabase.ts')) source = 'export const supabase={auth:{getSession:async()=>({data:{session:{user:{id:globalThis.__notesPerformance.user},access_token:"fixture"}}})}};';
    if (url.endsWith('/src/lib/notes/notesPreferences.ts')) source = 'const s=globalThis.__notesPerformance.state;export const readNotesPreferences=()=>s.preferences;export const saveNotesPreferences=(_,p)=>{Object.assign(s.preferences,p);return true;};';
    if (url.endsWith('/src/lib/notes/storage.ts')) source = `const s=globalThis.__notesPerformance.state;
      export const loadLibrary=async()=>structuredClone(s.library);
      export const validateNotesLibrary=()=>{};
      export const saveLibrary=async(_,v,r)=>{if(s.library.revision!==r)throw Error('conflict');s.library={...structuredClone(v),revision:r+1};return r+1;};
      export const loadAsset=async(_,id)=>s.assets.get(id)||null;
      export const saveAssetWithId=async(_,id,blob)=>s.assets.set(id,blob);
      export const saveSyncBase=async()=>{};export const loadSyncBase=async()=>null;`;
    return source ? { format: 'module', source, shortCircuit: true } : next(url, context);
  },
});
const { syncNotes } = await import('../src/lib/notes/cloudSync');
hooks.deregister();


test('tool preferences upload, download, merge and survive an older client publishing no preferences', async () => {
  const { patchToolPreferences, applyToolPreferences } = await import('../src/lib/notes/toolPreferences');
  const initial = patchToolPreferences(undefined, { toolLooks: { pen: { color: '#aa0000', width: 5 } } }, 10);
  state.library = { schema: 1, revision: 1, folders: [], notebooks: [], toolPreferences: initial };
  let remote: any = null, etag = '"1"', writes = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname, method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    if (path === '/notes/backups') return new Response('{}');
    if (method === 'GET') {
      if (!remote) return new Response(null, { status: 404 });
      if (headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { 'x-haven-notes-revision': etag } });
      return new Response(JSON.stringify(remote), { headers: { 'x-haven-notes-revision': etag } });
    }
    remote = JSON.parse(String(init?.body)); etag = `"written-${++writes}"`;
    return new Response('{}', { headers: { 'x-haven-notes-revision': etag } });
  };
  try {
    assert.equal((await syncNotes(scope, true)).status, 'synced');
    assert.deepEqual(remote.toolPreferences, initial, 'actual upload carries the new library field');
    values.clear();
    state.library = { schema: 1, revision: 0, folders: [], notebooks: [] };
    assert.equal((await syncNotes(scope, true)).status, 'synced');
    assert.deepEqual(state.library.toolPreferences, initial, 'a different device receives the choices');
    state.library = { ...state.library, revision: state.library.revision + 1,
      toolPreferences: patchToolPreferences(state.library.toolPreferences, { toolLooks: { pen: { width: 3 } } }, 50) };
    remote = { ...remote, toolPreferences: patchToolPreferences(remote.toolPreferences, { textSize: 34 }, 60) }; etag = '"other-device"';
    assert.equal((await syncNotes(scope, true)).status, 'synced');
    const merged = applyToolPreferences({}, state.library.toolPreferences) as any;
    assert.equal(merged.textSize, 34); assert.equal(merged.toolLooks.pen.width, 3); assert.equal(merged.toolLooks.pen.color, '#aa0000');
    assert.deepEqual(remote.toolPreferences, state.library.toolPreferences);
    const kept = structuredClone(state.library.toolPreferences);
    delete remote.toolPreferences; etag = '"old-client"';
    assert.equal((await syncNotes(scope, true)).status, 'synced');
    assert.deepEqual(state.library.toolPreferences, kept);
    assert.deepEqual(remote.toolPreferences, kept, 'the fast download must not erase new preferences from either copy');
  } finally { globalThis.fetch = original; }
});
