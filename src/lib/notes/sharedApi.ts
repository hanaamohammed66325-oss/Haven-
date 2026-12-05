/**
 * Shared notebooks: who may open them (Supabase, locked shared_notebook_* RPCs,
 * supabase/migrations/20261113120000_shared_notebooks.sql) and their content
 * (the Cloudflare Worker's SharedNotebook object, cloudflare/haven-edge/src/sharedNotebook.mjs).
 * The preview page uses an in-memory stand-in with the same interface (sharedFake.ts).
 */
import { currentDataGeneration } from '../accountReset';
import { CLOUDFLARE_API_URL, NOTES_CLOUD_SYNC_ENABLED } from '../cloudflareConfig';
import { supabase } from '../supabase';
import { acceptedFriends, type AcceptedFriend } from '../social';
import type { Notebook, NoteCoverImage } from './types';
import type { SharedOp } from './sharedOps';
import { validSharedNotebook } from './sharedOps';

export type SharedRole = 'owner' | 'editor' | 'viewer';
export interface SharedSummary {
  id: string; title: string; role: SharedRole; ownerName: string; memberCount: number; updatedAt: number;
  kind?: 'notebook' | 'folder'; parentId?: string | null; accessId?: string | null; coverImage?: string | null;
  coverAssetId?: string | null;
}
export interface SharedMember { userId: string; name: string; username?: string; role: SharedRole; isMe: boolean }
export interface GroupMate { userId: string; name: string; groupName: string }

export function sharedCoverImage(entry: SharedSummary): NoteCoverImage | undefined {
  return entry.coverImage ? { src: entry.coverImage, assetId: entry.coverAssetId ?? undefined, updatedAt: entry.updatedAt } : undefined;
}

/** Membership and invitations. */
export interface SharedDirectory {
  list(): Promise<SharedSummary[]>;
  entries(): Promise<{ items: SharedSummary[]; coverDetails: boolean } | null>;
  createEntry(id: string, title: string, displayName: string, kind: 'notebook' | 'folder', parentId: string | null): Promise<void>;
  publish(id: string): Promise<void>;
  setCover(id: string, source: string | null, assetId?: string | null): Promise<void>;
  removeFolder(id: string): Promise<void>;
  create(id: string, title: string, displayName: string): Promise<void>;
  rename(id: string, title: string): Promise<void>;
  members(id: string): Promise<SharedMember[]>;
  invite(id: string, role: 'editor' | 'viewer'): Promise<string>;
  join(token: string, displayName: string): Promise<string>;
  groupMates(id: string): Promise<GroupMate[]>;
  friends(): Promise<AcceptedFriend[]>;
  addFriend(id: string, userId: string, role: 'editor' | 'viewer'): Promise<void>;
  addMember(id: string, userId: string, role: 'editor' | 'viewer'): Promise<void>;
  setRole(id: string, userId: string, role: 'editor' | 'viewer'): Promise<void>;
  removeMember(id: string, userId: string): Promise<void>;
  remove(id: string): Promise<void>;
}

export type SharedServerMessage =
  | { type: 'ops'; seq: number; a: string; b: string; ops: SharedOp[] }
  | { type: 'ack'; b: string; seq: number; a?: string }
  | { type: 'error'; b?: string; error: string }
  | { type: 'synced'; seq: number; members?: string[] }
  | { type: 'reset'; seq: number }
  | { type: 'presence'; members: string[] }
  | { type: 'reauthorized'; role: SharedRole }
  | { type: 'missing' } | { type: 'deleted' };

export interface SharedConnection { send(message: object): boolean; close(): void }
export interface SharedConnectionEvents { open(): void; message(message: SharedServerMessage): void; close(permanent: boolean): void }

/** Thrown when a notebook is gone for this member (deleted, or they were removed). */
export class SharedGoneError extends Error { constructor() { super('shared_gone'); } }

/** Content of shared notebooks. */
export interface SharedTransport {
  userId(): string | null;
  snapshot(id: string): Promise<{ seq: number; notebook: Notebook }>;
  init(note: Notebook): Promise<{ missing: string[] }>;
  postOps(id: string, batch: string, ops: SharedOp[]): Promise<number>;
  hasAsset(id: string, asset: string): Promise<boolean>;
  putAsset(id: string, asset: string, blob: Blob): Promise<void>;
  getAsset(id: string, asset: string): Promise<Blob>;
  connect(id: string, events: SharedConnectionEvents): SharedConnection;
  remove(id: string): Promise<void>;
}

export const SHARED_NOTES_ENABLED = process.env.NEXT_PUBLIC_SHARED_NOTES_ENABLED === 'true';
const SHARED_COVER_DETAILS = process.env.NEXT_PUBLIC_SHARED_COVER_DETAILS === 'true';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function sharedNotesAvailable(scope: string): boolean {
  return SHARED_NOTES_ENABLED && NOTES_CLOUD_SYNC_ENABLED && !!CLOUDFLARE_API_URL && scope.startsWith('account:') && UUID.test(scope.slice(8));
}

const fail = (error: { message: string } | null) => { if (error) throw new Error(error.message); };
const cleanName = (name: string) => name.trim().slice(0, 40) || '—';
type SharedRow = {
  id: string; title: string; role: SharedRole; owner_name: string | null; member_count: number; updated_at: string;
  entry_kind?: SharedSummary['kind']; parent_id?: string | null; access_id?: string | null; cover_image?: string | null; cover_asset_id?: string | null;
};
const summary = (row: SharedRow): SharedSummary => ({
  id: row.id, title: row.title, role: row.role, ownerName: row.owner_name ?? '—',
  memberCount: row.member_count, updatedAt: Date.parse(row.updated_at) || 0,
  kind: row.entry_kind, parentId: row.parent_id, accessId: row.access_id, coverImage: row.cover_image,
  coverAssetId: row.cover_asset_id && UUID.test(row.cover_asset_id) ? row.cover_asset_id : null,
});

export const supabaseDirectory: SharedDirectory = {
  friends: acceptedFriends,
  async addFriend(id, userId, role) {
    const { error } = await supabase.rpc('shared_notebook_add_friend', { p_notebook: id, p_user: userId, p_role: role });
    if (error) throw new Error(error.code === 'PGRST202' ? 'offline' : error.message);
  },
  async list() {
    const { data, error } = await supabase.rpc('shared_notebook_list');
    fail(error);
    return ((data ?? []) as SharedRow[]).map(summary);
  },
  async entries() {
    if (SHARED_COVER_DETAILS) {
      const { data, error } = await supabase.rpc('shared_entry_list_v2');
      if (error?.code !== 'PGRST202') {
        fail(error);
        return { items: ((data ?? []) as SharedRow[]).map(summary), coverDetails: true };
      }
    }
    const { data, error } = await supabase.rpc('shared_entry_list');
    if (error?.code === 'PGRST202') return null;
    fail(error);
    return { items: ((data ?? []) as SharedRow[]).map(summary), coverDetails: false };
  },
  async createEntry(id, title, displayName, kind, parentId) {
    fail((await supabase.rpc('shared_entry_create', { p_id: id, p_title: title, p_display_name: cleanName(displayName), p_kind: kind, p_parent: parentId })).error);
  },
  async publish(id) { fail((await supabase.rpc('shared_entry_publish', { p_id: id })).error); },
  async setCover(id, source, assetId) {
    const result = assetId === undefined
      ? await supabase.rpc('shared_entry_set_cover', { p_id: id, p_cover: source })
      : await supabase.rpc('shared_entry_set_cover_v2', { p_id: id, p_cover: source, p_asset: assetId });
    fail(result.error);
  },
  async removeFolder(id) { fail((await supabase.rpc('shared_folder_remove', { p_id: id })).error); },
  async create(id, title, displayName) {
    const { error } = await supabase.rpc('shared_notebook_create', { p_notebook: id, p_title: title.slice(0, 100), p_display_name: cleanName(displayName) });
    fail(error);
  },
  async rename(id, title) { fail((await supabase.rpc('shared_notebook_rename', { p_notebook: id, p_title: title.slice(0, 100) })).error); },
  async members(id) {
    const args = { p_notebook: id };
    const result = await supabase.rpc('haven_shared_notebook_member_handles', args);
    const { data, error } = result.error?.code === 'PGRST202'
      ? await supabase.rpc('shared_notebook_members', args) : result;
    fail(error);
    return ((data ?? []) as { user_id: string; display_name: string; username?: string; role: SharedRole; is_me: boolean }[]).map(row => ({
      userId: row.user_id, name: row.display_name, username: row.username, role: row.role, isMe: row.is_me,
    }));
  },
  async invite(id, role) {
    const { data, error } = await supabase.rpc('shared_notebook_invite', { p_notebook: id, p_role: role });
    fail(error);
    return String(data);
  },
  async join(token, displayName) {
    const { data, error } = await supabase.rpc('shared_notebook_join', { p_token: token, p_display_name: cleanName(displayName) });
    fail(error);
    return String(data);
  },
  async groupMates(id) {
    const { data, error } = await supabase.rpc('shared_notebook_group_mates', { p_notebook: id });
    fail(error);
    return ((data ?? []) as { user_id: string; display_name: string; group_name: string }[]).map(row => ({ userId: row.user_id, name: row.display_name, groupName: row.group_name }));
  },
  async addMember(id, userId, role) { fail((await supabase.rpc('shared_notebook_add_member', { p_notebook: id, p_user: userId, p_role: role })).error); },
  async setRole(id, userId, role) { fail((await supabase.rpc('shared_notebook_set_role', { p_notebook: id, p_user: userId, p_role: role })).error); },
  async removeMember(id, userId) { fail((await supabase.rpc('shared_notebook_remove_member', { p_notebook: id, p_user: userId })).error); },
  async remove(id) { fail((await supabase.rpc('shared_notebook_delete', { p_notebook: id })).error); },
};

const PACKED = 'application/x-haven-gzip';
const RENEW_MS = 30_000;
const PING_MS = 25_000;

async function unpack(answer: Response): Promise<unknown> {
  if (answer.headers.get('content-type') !== PACKED || !answer.body) return answer.json();
  return new Response(answer.body.pipeThrough(new DecompressionStream('gzip'))).json();
}
async function pack(value: unknown): Promise<{ body: BodyInit; type: string }> {
  const text = JSON.stringify(value);
  if (typeof CompressionStream !== 'function') return { body: text, type: 'application/json' };
  return { body: await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob(), type: PACKED };
}

/** The Cloudflare Worker, signed in as the account that owns `scope`. */
export function workerTransport(scope: string): SharedTransport {
  const account = scope.slice(8);
  const authorized = async (path: string, init: RequestInit = {}, timeout = 20_000) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || session.user.id !== account) throw Error('shared_auth_unavailable');
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${session.access_token}`);
    const generation = currentDataGeneration(account);
    if (generation !== null) headers.set('x-haven-data-generation', String(generation));
    const answer = await fetch(`${CLOUDFLARE_API_URL}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeout) });
    if (answer.status === 410) throw new SharedGoneError();
    if (answer.status === 403) {
      // Only "not a member" means the notebook is gone for this student; other refusals (Notes not enabled yet) are retried later.
      const body = await answer.clone().json().catch(() => null) as { error?: string } | null;
      if (body?.error === 'not_a_member') throw new SharedGoneError();
      throw Error(`shared_refused_${body?.error ?? 403}`);
    }
    return answer;
  };
  const ticket = async (id: string) => {
    const answer = await authorized('/shared/ticket', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ notebook: id }) }, 8000);
    if (!answer.ok) throw Error(`shared_ticket_${answer.status}`);
    const body = await answer.json() as { ticket?: unknown };
    if (typeof body.ticket !== 'string') throw Error('shared_ticket');
    return body.ticket;
  };
  return {
    userId: () => account,
    async snapshot(id) {
      const answer = await authorized(`/shared/${id}/snapshot`);
      if (answer.status === 404) throw new SharedGoneError();
      if (!answer.ok) throw Error(`shared_snapshot_${answer.status}`);
      const body = await unpack(answer) as { seq?: unknown; notebook?: unknown };
      if (!Number.isSafeInteger(body.seq) || !validSharedNotebook(body.notebook)) throw Error('shared_snapshot_invalid');
      return { seq: body.seq as number, notebook: body.notebook };
    },
    async init(note) {
      const { body, type } = await pack(note);
      const answer = await authorized(`/shared/${note.id}/init`, { method: 'POST', headers: { 'content-type': type }, body }, 120_000);
      if (answer.status === 409) return { missing: [] };
      if (!answer.ok) throw Error(`shared_init_${answer.status}`);
      const result = await answer.json() as { missing?: unknown };
      return { missing: Array.isArray(result.missing) ? result.missing.filter((asset): asset is string => typeof asset === 'string') : [] };
    },
    async postOps(id, batch, ops) {
      const answer = await authorized(`/shared/${id}/ops`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ b: batch, ops }) }, 60_000);
      if (!answer.ok) throw Error(answer.status === 507 ? 'notebook_full' : `shared_ops_${answer.status}`);
      return (await answer.json() as { seq: number }).seq;
    },
    async hasAsset(id, asset) { return (await authorized(`/shared/${id}/assets/${asset}`, { method: 'HEAD' })).ok; },
    async putAsset(id, asset, blob) {
      const answer = await authorized(`/shared/${id}/assets/${asset}`, { method: 'PUT', headers: { 'content-type': blob.type || 'application/octet-stream' }, body: blob }, 120_000);
      if (!answer.ok) throw Error(answer.status === 507 ? 'storage_full' : `shared_asset_${answer.status}`);
    },
    async getAsset(id, asset) {
      const answer = await authorized(`/shared/${id}/assets/${asset}`, {}, 120_000);
      if (!answer.ok) throw Error(`shared_asset_${answer.status}`);
      return answer.blob();
    },
    async remove(id) {
      const answer = await authorized(`/shared/${id}/delete`, { method: 'POST' }).catch(error => { if (error instanceof SharedGoneError) return null; throw error; });
      if (answer && !answer.ok) throw Error(`shared_delete_${answer.status}`);
    },
    connect(id, events) {
      let socket: WebSocket | null = null;
      let closed = false;
      const timers: ReturnType<typeof setInterval>[] = [];
      const stop = () => { timers.forEach(clearInterval); timers.length = 0; };
      void (async () => {
        let first: string;
        try { first = await ticket(id); } catch (error) { if (!closed) events.close(error instanceof SharedGoneError); return; }
        if (closed) return;
        socket = new WebSocket(`${CLOUDFLARE_API_URL.replace(/^http/, 'ws')}/shared/room?ticket=${encodeURIComponent(first)}`);
        socket.addEventListener('open', () => {
          events.open();
          timers.push(setInterval(() => { if (socket?.readyState === WebSocket.OPEN) socket.send('ping'); }, PING_MS));
          timers.push(setInterval(() => { void ticket(id).then(next => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'reauthorize', ticket: next })); }, error => { if (error instanceof SharedGoneError) socket?.close(4002, 'gone'); }); }, RENEW_MS));
        });
        socket.addEventListener('message', event => {
          if (typeof event.data !== 'string' || event.data === 'pong') return;
          try { events.message(JSON.parse(event.data) as SharedServerMessage); } catch { /* A malformed message is ignored. */ }
        });
        socket.addEventListener('close', event => { stop(); if (!closed) events.close(event.code === 4002); });
      })();
      return {
        send: message => { if (socket?.readyState !== WebSocket.OPEN) return false; socket.send(JSON.stringify(message)); return true; },
        close: () => { closed = true; stop(); socket?.close(); },
      };
    },
  };
}
