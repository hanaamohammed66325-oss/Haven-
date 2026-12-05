/**
 * Preview stand-in for shared notebooks: the same interfaces as sharedApi.ts,
 * served from memory in this page, with two demo classmates. Used only by
 * the Notes preview (demo data); it never reaches a server.
 * Browser tests drive it through window.__havenSharedFake.
 */
import type { Notebook } from './types';
import { applyOps, validOp, validSharedNotebook, type SharedOp } from './sharedOps';
import { SharedGoneError, type GroupMate, type SharedConnection, type SharedConnectionEvents, type SharedDirectory, type SharedMember, type SharedRole, type SharedSummary, type SharedTransport } from './sharedApi';

const ME = '00000000-0000-4000-8000-000000000001';
const CLASSMATES = [
  { userId: '00000000-0000-4000-8000-000000000002', name: 'Sara', groupName: 'Biology 101' },
  { userId: '00000000-0000-4000-8000-000000000003', name: 'Omar', groupName: 'Biology 101' },
];
const FRIEND = { id: '00000000-0000-4000-8000-000000000004', name: 'campus_friend' };

interface Room { doc: Notebook; seq: number; log: { seq: number; a: string; b: string; ops: SharedOp[] }[]; members: SharedMember[]; assets: Map<string, Blob>; tokens: Map<string, 'editor' | 'viewer'>; batches: Map<string, number>; updatedAt: number; kind?: SharedSummary['kind']; parentId?: string | null; accessId?: string | null; coverImage?: string | null; coverAssetId?: string | null; ready?: boolean }
const rooms = new Map<string, Room>();
const sockets = new Set<{ id: string; events: SharedConnectionEvents; open: boolean }>();
let offline = false;
const later = (fn: () => void, ms = 40) => setTimeout(fn, ms);
const room = (id: string) => { const value = rooms.get(id); if (!value) throw new SharedGoneError(); return value; };
const roomMembers = (value: Room) => (value.accessId ? room(value.accessId) : value).members;
const myRole = (value: Room): SharedRole => roomMembers(value).find(member => member.userId === ME)?.role ?? 'viewer';

function deliver(id: string, message: object, except?: unknown) {
  for (const socket of sockets) if (socket.id === id && socket.open && socket !== except) later(() => socket.events.message(message as never), 30);
}
function presence(id: string) {
  const here = new Set<string>();
  for (const socket of sockets) if (socket.id === id && socket.open) here.add(ME);
  if (rooms.has(id)) here.add(CLASSMATES[0].userId);
  return [...here];
}
function apply(id: string, author: string, b: string, ops: SharedOp[]) {
  const value = room(id);
  const done = value.batches.get(b);
  if (done !== undefined) return { seq: done, duplicate: true };
  if (!ops.every(validOp)) return { error: 'invalid_ops' };
  value.doc = { ...applyOps(value.doc, ops, author), updatedAt: Date.now() };
  value.seq += 1;
  value.log.push({ seq: value.seq, a: author, b, ops });
  value.batches.set(b, value.seq);
  value.updatedAt = Date.now();
  return { seq: value.seq };
}

export const fakeDirectory: SharedDirectory = {
  async friends() { return [FRIEND]; },
  async addFriend(id, userId, role) {
    const value = room(id);
    if (userId !== FRIEND.id || myRole(value) !== 'owner') throw Error('not_authorized');
    if (!value.members.some(member => member.userId === userId)) {
      value.members.push({ userId, name: '@' + FRIEND.name, role, isMe: false });
    }
  },
  async list(): Promise<SharedSummary[]> {
    return [...rooms].filter(([, value]) => value.ready !== false && roomMembers(value).some(member => member.userId === ME)).map(([id, value]) => ({
      id, title: value.doc.title, role: myRole(value), ownerName: roomMembers(value).find(member => member.role === 'owner')?.name ?? '—',
      memberCount: roomMembers(value).length, updatedAt: value.updatedAt,
      kind: value.kind, parentId: value.parentId, accessId: value.accessId, coverImage: value.coverImage, coverAssetId: value.coverAssetId,
    }));
  },
  async entries() { return { items: await fakeDirectory.list(), coverDetails: true }; },
  async createEntry(id, title, displayName, kind, parentId) {
    const parent = parentId ? room(parentId) : null;
    if (parent && (parent.kind !== 'folder' || myRole(parent) === 'viewer')) throw Error('not_authorized');
    if (rooms.has(id)) return;
    await fakeDirectory.create(id, title, displayName);
    Object.assign(room(id), { kind, parentId, accessId: parent?.accessId ?? parentId, ready: kind === 'folder' });
  },
  async publish(id) { room(id).ready = true; },
  async setCover(id, coverImage, coverAssetId = null) {
    Object.assign(room(id), { coverImage, coverAssetId, updatedAt: Date.now() });
  },
  async removeFolder(id) {
    if ([...rooms.values()].some(value => value.parentId === id)) throw Error('folder_not_empty');
    rooms.delete(id);
  },
  async create(id, title, displayName) {
    if (rooms.has(id)) return;
    rooms.set(id, { doc: { id, title, color: '#42766c', cover: 'none', pages: [], createdAt: Date.now(), updatedAt: Date.now(), deletedAt: null, starred: false, folderId: null }, seq: 0, log: [],
      members: [{ userId: ME, name: displayName || '—', role: 'owner', isMe: true }], assets: new Map(), tokens: new Map(), batches: new Map(), updatedAt: Date.now() });
  },
  async rename(id, title) { room(id).doc = { ...room(id).doc, title }; },
  async members(id) { return roomMembers(room(id)); },
  async invite(id, role) {
    const value = room(id);
    const known = [...value.tokens].find(([, current]) => current === role)?.[0];
    if (known) return known;
    const token = globalThis.crypto.randomUUID().replace(/-/g, '');
    value.tokens.set(token, role);
    return token;
  },
  async join(token) {
    for (const [id, value] of rooms) if (value.tokens.has(token)) return id;
    throw Error('invite_not_found');
  },
  async groupMates(id): Promise<GroupMate[]> { const value = room(id); return CLASSMATES.filter(mate => !value.members.some(member => member.userId === mate.userId)); },
  async addMember(id, userId, role) {
    const mate = CLASSMATES.find(item => item.userId === userId);
    if (mate && !room(id).members.some(member => member.userId === userId)) room(id).members.push({ userId, name: mate.name, role, isMe: false });
  },
  async setRole(id, userId, role) { room(id).members = room(id).members.map(member => member.userId === userId && member.role !== 'owner' ? { ...member, role } : member); },
  async removeMember(id, userId) {
    room(id).members = room(id).members.filter(member => member.userId !== userId || member.role === 'owner');
    if (userId === ME) for (const socket of sockets) if (socket.id === id) { socket.open = false; socket.events.close(true); }
  },
  async remove(id) { rooms.delete(id); },
};

export const fakeTransport: SharedTransport = {
  userId: () => ME,
  async snapshot(id) {
    if (offline) throw Error('offline');
    const value = room(id);
    return { seq: value.seq, notebook: structuredClone(value.doc) };
  },
  async init(note) {
    const value = room(note.id);
    if (!validSharedNotebook(note)) throw Error('shared_init_400');
    const { title, color, cover, kind, pages, pageTrash, createdAt } = structuredClone(note);
    value.doc = { ...value.doc, title, color, cover, kind, pages, pageTrash, createdAt };
    return { missing: [] };
  },
  async postOps(id, b, ops) {
    const result = apply(id, ME, b, ops);
    if ('error' in result) throw Error(String(result.error));
    if (!result.duplicate) deliver(id, { type: 'ops', seq: result.seq, a: ME, b, ops });
    return result.seq;
  },
  async hasAsset(id, asset) { return room(id).assets.has(asset); },
  async putAsset(id, asset, blob) { room(id).assets.set(asset, blob); },
  async getAsset(id, asset) { const blob = room(id).assets.get(asset); if (!blob) throw Error('missing'); return blob; },
  async remove(id) { if (myRole(room(id)) !== 'owner') throw new SharedGoneError(); for (const socket of sockets) if (socket.id === id) deliver(id, { type: 'deleted' }); },
  connect(id, events): SharedConnection {
    const socket = { id, events, open: false };
    sockets.add(socket);
    later(() => {
      if (offline || !rooms.has(id)) { sockets.delete(socket); events.close(!rooms.has(id)); return; }
      socket.open = true; events.open();
      for (const other of sockets) if (other.id === id && other.open) later(() => other.events.message({ type: 'presence', members: presence(id) }));
    });
    return {
      send(message: { type?: string; since?: number; b?: string; ops?: SharedOp[] }) {
        if (!socket.open) return false;
        if (message.type === 'hello') {
          const value = rooms.get(id);
          if (!value) { later(() => events.message({ type: 'missing' })); return true; }
          const since = message.since ?? 0;
          if (since > value.seq) { later(() => events.message({ type: 'reset', seq: value.seq })); return true; }
          for (const entry of value.log.filter(item => item.seq > since)) later(() => events.message({ type: 'ops', ...entry }));
          later(() => events.message({ type: 'synced', seq: value.seq, members: presence(id) }), 60);
        }
        if (message.type === 'ops' && message.b && message.ops) {
          if (myRole(room(id)) === 'viewer') { later(() => events.message({ type: 'error', b: message.b, error: 'read_only' })); return true; }
          const result = apply(id, ME, message.b, message.ops);
          if ('error' in result) later(() => events.message({ type: 'error', b: message.b, error: String(result.error) }));
          else {
            later(() => events.message({ type: 'ack', b: message.b!, seq: result.seq, a: ME }));
            if (!result.duplicate) deliver(id, { type: 'ops', seq: result.seq, a: ME, b: message.b, ops: message.ops }, socket);
          }
        }
        return true;
      },
      close() { socket.open = false; sockets.delete(socket); },
    };
  },
};

/** Hooks for browser tests and the preview: a classmate writing, the connection dropping and returning. */
export function installFakeControls() {
  if (typeof window === 'undefined') return;
  (window as unknown as { __havenSharedFake: unknown }).__havenSharedFake = {
    classmate: (id: string, ops: SharedOp[]) => {
      const b = globalThis.crypto.randomUUID();
      const result = apply(id, CLASSMATES[0].userId, b, ops);
      if (!('error' in result)) deliver(id, { type: 'ops', seq: result.seq, a: CLASSMATES[0].userId, b, ops });
      return result;
    },
    offline: (value: boolean) => {
      offline = value;
      if (value) for (const socket of [...sockets]) { socket.open = false; sockets.delete(socket); socket.events.close(false); }
      else window.dispatchEvent(new Event('online'));
    },
    server: (id: string) => rooms.get(id) && structuredClone({ seq: rooms.get(id)!.seq, doc: rooms.get(id)!.doc, members: rooms.get(id)!.members }),
    rooms: () => [...rooms.keys()],
  };
}
