/**
 * One open shared notebook on this device.
 *
 * - `confirmed` is the notebook as the server has it at sequence number `seq`.
 * - `pending` holds this member's changes the server has not acknowledged yet.
 * - What the editor shows is `confirmed` with `pending` applied on top, so a
 *   classmate's change and an unsent local change never hide each other.
 *
 * Everything is kept on the device (IndexedDB, apart from the personal
 * library) so the notebook opens and accepts writing without a connection;
 * changes are sent when the connection returns. Sync stays silent: no banners,
 * no retry buttons; reconnecting never stops.
 */
import { loadAsset, saveAssetWithId } from './storage';
import { registerNoteAsset } from './assetAvailability';
import type { Notebook, NotePage, NoteDocumentSettings, NoteScrollDirection, NoteZoomLimits } from './types';
import { applyOps, diffNotebooks, notebookAssetIds, opAssetIds, type SharedOp } from './sharedOps';
import { SharedGoneError, type SharedConnection, type SharedRole, type SharedServerMessage, type SharedTransport } from './sharedApi';

export type SharedStatus = 'loading' | 'offline' | 'live' | 'gone';
interface Batch { b: string; ops: SharedOp[]; sent?: boolean }
/** Reading preferences each member keeps for themselves. */
interface Personal { documentSettings?: NoteDocumentSettings; scrollDirection?: NoteScrollDirection; zoomLimits?: NoteZoomLimits; starred?: boolean }
interface Cached { confirmed: Notebook; seq: number; pending: Batch[]; personal: Personal; uploaded: string[] }

const SOCKET_BATCH_CHARS = 512 * 1024;
const RETRY_MS = [1_000, 3_000, 10_000, 30_000, 60_000];
const SAVE_DELAY_MS = 300;
const SEND_DELAY_MS = 60;

// ---------------------------------------------------------------------------
// Device cache (its own database: shared notebooks are not part of the personal library)
// ---------------------------------------------------------------------------

const DB = 'haven-shared-notes-v1', STORE = 'notebooks';
let opening: Promise<IDBDatabase> | null = null;
function database(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}
async function readCache(key: string): Promise<Cached | null> {
  try {
    const db = await database();
    return await new Promise(resolve => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      request.onsuccess = () => resolve((request.result as Cached | undefined) ?? null);
      request.onerror = () => resolve(null);
    });
  } catch { return null; }
}
async function writeCache(key: string, value: Cached | null): Promise<void> {
  try {
    const db = await database();
    await new Promise<void>(resolve => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      if (value) store.put(value, key); else store.delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    });
  } catch { /* The server copy remains; the next change saves again. */ }
}
export const sharedCacheKey = (scope: string, id: string) => `${scope}:${id}`;
/** The last known copy, for library thumbnails before a notebook is opened. */
export async function cachedSharedNotebook(scope: string, id: string): Promise<Notebook | null> {
  const cached = await readCache(sharedCacheKey(scope, id));
  return cached ? withPending(cached.confirmed, cached.pending, cached.personal) : null;
}
export const forgetSharedNotebook = (scope: string, id: string) => writeCache(sharedCacheKey(scope, id), null);
/** Saves a notebook the owner has just shared, so it opens at once without downloading it again. */
export async function seedSharedNotebook(scope: string, note: Notebook): Promise<void> {
  const { documentSettings, scrollDirection, zoomLimits, starred } = note;
  await writeCache(sharedCacheKey(scope, note.id), { confirmed: note, seq: 0, pending: [], personal: { documentSettings, scrollDirection, zoomLimits, starred }, uploaded: notebookAssetIds(note) });
}

function withPending(confirmed: Notebook, pending: Batch[], personal: Personal): Notebook {
  let view = confirmed;
  for (const batch of pending) view = applyOps(view, batch.ops);
  return { ...view, ...personal, folderId: null, deletedAt: null, starred: personal.starred ?? false };
}

const uuid = () => globalThis.crypto.randomUUID();

const samePage = (a: NotePage, b: NotePage) => {
  if (a === b) return true;
  if (a.elements.length !== b.elements.length || a.elements.some((element, index) => element !== b.elements[index])) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete('elements');
  return [...keys].every(key => JSON.stringify(a[key as keyof NotePage]) === JSON.stringify(b[key as keyof NotePage]));
};
/** Pages that did not change keep the objects the editor already has, so only changed pages draw again. */
function preserve(previous: Notebook | null, next: Notebook): Notebook {
  if (!previous) return next;
  const old = new Map([...previous.pages, ...(previous.pageTrash ?? []).map(entry => entry.page)].map(page => [page.id, page]));
  const keep = (page: NotePage) => { const prior = old.get(page.id); return prior && samePage(prior, page) ? prior : page; };
  const pages = next.pages.map(keep);
  const samePages = pages.length === previous.pages.length && pages.every((page, index) => page === previous.pages[index]);
  const pageTrash = next.pageTrash?.map(entry => { const page = keep(entry.page); return page === entry.page ? entry : { ...entry, page }; });
  return { ...next, pages: samePages ? previous.pages : pages, pageTrash };
}

export interface SharedNoteEdit { pageId: string; ids: string[]; userId: string }

export class SharedSession {
  readonly id: string;
  status: SharedStatus = 'loading';
  role: SharedRole;
  view: Notebook | null = null;
  /** People with this notebook open right now (user IDs). */
  present: string[] = [];
  edits: readonly SharedNoteEdit[] = [];
  private editTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The notebook ran out of space; changes stay on this device. */
  full = false;
  private confirmed: Notebook | null = null;
  private seq = 0;
  private pending: Batch[] = [];
  private personal: Personal = {};
  private uploaded = new Set<string>();
  /** Large changes sent over HTTP, with the number the server gave them. */
  private httpDone = new Map<string, number>();
  private downloading = new Set<string>();
  private connection: SharedConnection | null = null;
  private synced = false;
  private resetting: SharedServerMessage[] | null = null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private sending = false;
  private closed = false;
  private listeners = new Set<() => void>();
  private readonly cacheKey: string;
  private readonly onOnline = () => { if (!this.connection && !this.closed && this.status !== 'gone') { this.attempt = 0; this.connect(); } };

  constructor(private readonly scope: string, id: string, private readonly transport: SharedTransport, role: SharedRole) {
    this.id = id;
    this.role = role;
    this.cacheKey = sharedCacheKey(scope, id);
  }

  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private notify() { for (const listener of this.listeners) listener(); }

  async start(): Promise<void> {
    if (typeof window !== 'undefined') window.addEventListener('online', this.onOnline);
    const cached = await readCache(this.cacheKey);
    if (this.closed) return;
    if (cached) {
      this.confirmed = cached.confirmed; this.seq = cached.seq; this.personal = cached.personal ?? {};
      this.pending = (cached.pending ?? []).map(({ b, ops }) => ({ b, ops }));
      this.uploaded = new Set(cached.uploaded ?? []);
      this.rebuild(); this.status = 'offline'; this.notify();
    } else {
      try { await this.loadSnapshot(); }
      catch (error) {
        if (error instanceof SharedGoneError) { this.markGone(); return; }
        this.status = 'offline'; this.notify();
        this.scheduleRetry();
        return;
      }
    }
    this.connect();
  }

  close() {
    this.closed = true;
    if (typeof window !== 'undefined') window.removeEventListener('online', this.onOnline);
    [this.retryTimer, this.sendTimer].forEach(timer => { if (timer) clearTimeout(timer); });
    this.editTimers.forEach(timer => clearTimeout(timer));
    this.editTimers.clear();
    if (this.saveTimer) { clearTimeout(this.saveTimer); void this.save(); }
    this.connection?.close(); this.connection = null;
    this.listeners.clear();
  }

  /** The editor changed the notebook. */
  change(next: Notebook) {
    if (!this.view || this.status === 'gone') return;
    const { documentSettings, scrollDirection, zoomLimits, starred } = next;
    this.personal = { documentSettings, scrollDirection, zoomLimits, starred };
    if (this.role !== 'viewer') {
      const ops = diffNotebooks(this.view, next);
      if (ops.length) {
        const last = this.pending.at(-1);
        // Changes made in quick succession travel together.
        if (last && !last.sent && JSON.stringify(last.ops).length < SOCKET_BATCH_CHARS / 2) last.ops = [...last.ops, ...ops];
        else this.pending.push({ b: uuid(), ops });
        this.scheduleSend();
      }
    }
    // The editor's own object is kept, so it knows the change as its own.
    this.view = next;
    this.scheduleSave();
    this.notify();
  }

  private rebuild() {
    if (!this.confirmed) return;
    this.view = preserve(this.view, withPending(this.confirmed, this.pending, this.personal));
  }

  private async loadSnapshot() {
    const { seq, notebook } = await this.transport.snapshot(this.id);
    this.confirmed = notebook; this.seq = seq;
    // Changes the downloaded copy already contains are confirmed.
    this.pending = this.pending.filter(batch => !((this.httpDone.get(batch.b) ?? Infinity) <= seq));
    this.rebuild();
    this.scheduleSave();
    void this.ensureAssets(notebookAssetIds(this.view!));
    this.notify();
  }

  private markGone() {
    this.status = 'gone';
    this.connection?.close(); this.connection = null;
    void writeCache(this.cacheKey, null);
    this.notify();
  }

  private connect() {
    if (this.closed || this.connection || this.status === 'gone') return;
    this.synced = false;
    this.connection = this.transport.connect(this.id, {
      open: () => { this.attempt = 0; this.connection?.send({ type: 'hello', since: this.seq }); },
      message: message => this.receive(message),
      close: permanent => {
        this.connection = null; this.synced = false;
        for (const batch of this.pending) batch.sent = false;
        if (this.closed) return;
        if (permanent) { this.markGone(); return; }
        if (this.status === 'live') { this.status = 'offline'; this.notify(); }
        this.scheduleRetry();
      },
    });
  }

  private scheduleRetry() {
    if (this.closed || this.retryTimer) return;
    const delay = RETRY_MS[Math.min(this.attempt++, RETRY_MS.length - 1)];
    this.retryTimer = setTimeout(async () => {
      this.retryTimer = null;
      if (!this.confirmed) {
        try { await this.loadSnapshot(); } catch (error) { if (error instanceof SharedGoneError) { this.markGone(); return; } this.scheduleRetry(); return; }
      }
      this.connect();
    }, delay);
  }

  private receive(message: SharedServerMessage) {
    if (this.resetting && message.type === 'ops') { this.resetting.push(message); return; }
    switch (message.type) {
      case 'ops': this.remoteOps(message.seq, message.b, message.ops, message.a); break;
      case 'ack': this.acknowledged(message.b, message.seq, message.a); break;
      case 'synced':
        this.synced = true; this.status = 'live';
        if (message.members) this.present = message.members;
        this.notify(); this.scheduleSend(0);
        break;
      case 'reset': void this.reset(); break;
      case 'presence': this.present = message.members; this.notify(); break;
      case 'reauthorized':
        if (message.role !== this.role) { this.role = message.role; if (message.role === 'viewer') { this.pending = []; this.rebuild(); this.scheduleSave(); } this.notify(); }
        break;
      case 'error':
        if (message.error === 'read_only') { this.role = 'viewer'; this.pending = []; this.rebuild(); this.scheduleSave(); this.notify(); break; }
        if (message.error === 'notebook_full') { this.full = true; this.notify(); break; }
        // A change the server can never accept is dropped, so it does not block the ones after it.
        if (message.b && this.pending[0]?.b === message.b) { this.pending.shift(); this.rebuild(); this.scheduleSave(); this.notify(); this.scheduleSend(); }
        break;
      case 'missing': case 'deleted': this.markGone(); break;
    }
  }

  private remoteOps(seq: number, batch: string, ops: SharedOp[], author: string) {
    if (!this.confirmed || seq <= this.seq) return;
    if (seq !== this.seq + 1) { this.connection?.send({ type: 'hello', since: this.seq }); return; }
    this.seq = seq;
    this.confirmed = applyOps(this.confirmed, ops, author);
    // Our own change, seen again after reconnecting or sent over HTTP: it is confirmed, not new.
    const own = this.pending.findIndex(item => item.b === batch);
    if (own >= 0) {
      this.pending.splice(own, 1); this.httpDone.delete(batch); this.rebuild(); this.scheduleSave(); this.notify();
      return;
    }
    if (this.synced && author) this.markEdited(author, ops);
    this.rebuild();
    void this.ensureAssets(opAssetIds(ops));
    this.scheduleSave();
    this.notify();
  }

  private markEdited(userId: string, ops: SharedOp[]) {
    const byPage = new Map<string, string[]>();
    for (const op of ops) {
      if (op.t !== 'el') continue;
      const ids = byPage.get(op.page) ?? [];
      ids.push(op.el.id);
      byPage.set(op.page, ids);
    }
    if (!byPage.size) return;
    this.edits = [
      ...this.edits.filter(edit => edit.userId !== userId),
      ...Array.from(byPage, ([pageId, ids]) => ({ pageId, ids, userId })),
    ];
    clearTimeout(this.editTimers.get(userId));
    this.editTimers.set(userId, setTimeout(() => {
      this.editTimers.delete(userId);
      this.edits = this.edits.filter(edit => edit.userId !== userId);
      this.notify();
    }, 2800));
  }

  private acknowledged(batch: string, seq: number, author?: string) {
    const at = this.pending.findIndex(item => item.b === batch);
    if (at < 0) return;
    const [done] = this.pending.splice(at, 1);
    // An acknowledgement older than our copy belongs to a notebook downloaded after the change reached the server.
    if (this.confirmed && seq === this.seq + 1) {
      this.confirmed = applyOps(this.confirmed, done.ops, author);
      this.seq = seq;
      if (author) { this.rebuild(); this.notify(); }
    }
    this.full = false;
    this.scheduleSave();
  }

  private async reset() {
    if (this.resetting) return;
    this.resetting = [];
    try { await this.loadSnapshot(); }
    catch (error) { if (error instanceof SharedGoneError) { this.resetting = null; this.markGone(); return; } }
    const queued = this.resetting ?? [];
    this.resetting = null;
    for (const message of queued) this.receive(message);
    this.connection?.send({ type: 'hello', since: this.seq });
  }

  private scheduleSend(delay = SEND_DELAY_MS) {
    if (this.sendTimer || this.closed) return;
    this.sendTimer = setTimeout(() => { this.sendTimer = null; void this.send(); }, delay);
  }

  private async send() {
    if (this.sending || !this.synced || !this.connection || this.role === 'viewer') return;
    this.sending = true;
    let retry = 1000;
    try {
      for (const batch of [...this.pending]) {
        if (batch.sent) continue;
        if (!this.connection || !this.synced) break;
        try { await this.uploadAssets(opAssetIds(batch.ops)); } catch { retry = 5000; break; }
        if (!this.pending.includes(batch)) continue;
        batch.sent = true;
        if (JSON.stringify(batch.ops).length > SOCKET_BATCH_CHARS) {
          try { this.httpDone.set(batch.b, await this.transport.postOps(this.id, batch.b, batch.ops)); }
          catch (error) { batch.sent = false; retry = 5000; if (error instanceof Error && error.message === 'notebook_full') { this.full = true; this.notify(); } break; }
        } else if (!this.connection.send({ type: 'ops', b: batch.b, ops: batch.ops })) { batch.sent = false; break; }
      }
    } finally { this.sending = false; }
    if (this.pending.some(batch => !batch.sent) && this.synced && !this.full) this.scheduleSend(retry);
  }

  /** Files a change starts to use are uploaded before the change itself, so nobody receives a page without its file. */
  private async uploadAssets(ids: string[]) {
    for (const asset of ids) {
      if (this.uploaded.has(asset)) continue;
      try {
        if (!await this.transport.hasAsset(this.id, asset)) {
          const blob = await loadAsset(this.scope, asset, false);
          if (blob) await this.transport.putAsset(this.id, asset, blob);
        }
        this.uploaded.add(asset);
      } catch (error) {
        if (error instanceof Error && error.message === 'storage_full') { this.full = true; this.notify(); }
        throw error;
      }
    }
  }

  /** Files from other members are fetched in the background; a page waiting for one shows it as soon as it arrives. */
  private async ensureAssets(ids: string[]) {
    for (const asset of ids) {
      if (this.downloading.has(asset)) continue;
      if (await loadAsset(this.scope, asset, false).catch(() => null)) { this.uploaded.add(asset); continue; }
      this.downloading.add(asset);
      const registration = registerNoteAsset(this.scope, asset);
      try {
        const blob = await this.transport.getAsset(this.id, asset);
        await saveAssetWithId(this.scope, asset, blob);
        this.uploaded.add(asset);
        registration.finish();
      } catch (error) { registration.finish(error); }
      finally { this.downloading.delete(asset); }
    }
  }

  /** Files the owner's device holds that the server could not copy from the owner's storage. */
  async uploadMissing(ids: string[]) {
    for (const asset of ids) {
      const blob = await loadAsset(this.scope, asset, false).catch(() => null);
      if (blob) { await this.transport.putAsset(this.id, asset, blob); this.uploaded.add(asset); }
    }
    this.scheduleSave();
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.save(); }, SAVE_DELAY_MS);
  }
  private async save() {
    if (!this.confirmed || this.status === 'gone') return;
    await writeCache(this.cacheKey, { confirmed: this.confirmed, seq: this.seq, pending: this.pending.map(({ b, ops }) => ({ b, ops })), personal: this.personal, uploaded: [...this.uploaded] });
  }
}
