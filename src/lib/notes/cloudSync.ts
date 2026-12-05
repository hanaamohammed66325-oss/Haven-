import { remoteLosesStudyData } from './studyOrganisation';
import { mergeToolPreferences } from './toolPreferences';
import { currentDataGeneration } from "../accountReset";
import { registerNoteAsset, prioritizedNoteAssets } from './assetAvailability';
import { CLOUDFLARE_API_URL, NOTES_CLOUD_SYNC_ENABLED } from "../cloudflareConfig";
import { supabase } from "../supabase";
import { readNotesPreferences, saveNotesPreferences } from "./notesPreferences";
import { loadAsset, loadLibrary, loadSyncBase, saveAssetWithId, saveLibrary, saveSyncBase, validateNotesLibrary } from "./storage";
import { mergeStickerLibraries } from './stickers';
import type { NotePage, NotesLibrary } from "./types";
import { mergeLibraries, remoteNeedsFolderMerge, withoutEndedContent } from "./mergeCloudLibraries";
import { validNoteFont, type ImportedNoteFont } from "./fonts";

export type NotesCloudStatus = "off" | "syncing" | "synced" | "offline" | "conflict" | "error" | "remote_available" | "storage_full";
export interface NotesCapacityDiagnostic { usedBytes: number; limitBytes: number; requestBytes: number; operationId: string }
export interface NotesCloudResult { status: NotesCloudStatus; library: NotesLibrary; error?: string; capacity?: NotesCapacityDiagnostic }
export interface NotesCloudBackup { id: string; generation: number; createdAt: string; bytes: number }
interface Checkpoint { etag: string; localRevision: number; assets?: string[]; fonts?: string }
type CloudLibrary = NotesLibrary & { fontCatalog?: ImportedNoteFont[]; fontOrder?: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
class StorageFullError extends Error {
  readonly capacity?: NotesCapacityDiagnostic;
  constructor(capacity?: NotesCapacityDiagnostic) { super("notes_storage_full"); this.capacity = capacity; }
}
class LocalChangesError extends Error {}

export function cloudSyncAvailable(scope: string): boolean {
  return NOTES_CLOUD_SYNC_ENABLED && !!CLOUDFLARE_API_URL && scope.startsWith("account:") && UUID.test(scope.slice(8));
}
function checkpointKey(scope: string, generation: number) { return `haven-notes-sync:${scope}:g:${generation}`; }
function readCheckpoint(scope: string, generation: number): Checkpoint | null {
  try {
    const value = JSON.parse(localStorage.getItem(checkpointKey(scope, generation)) || "null") as Checkpoint | null;
    return value && typeof value.etag === "string" && value.etag.length > 0 && Number.isSafeInteger(value.localRevision) ? value : null;
  } catch { return null; }
}
function assertGeneration(scope: string, generation: number) {
  if (currentDataGeneration(scope.slice(8)) !== generation) throw Error("account_generation_changed");
}
async function cloudRequest(scope: string, generation: number, path: string, init: RequestInit = {}): Promise<Response> {
  assertGeneration(scope, generation);
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session || session.user.id !== scope.slice(8)) throw Error("notes_auth_unavailable");
  assertGeneration(scope, generation);
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${session.access_token}`);
  headers.set("x-haven-data-generation", String(generation));
  const controller = new AbortController();
  // Attachments and whole-library writes move megabytes and can take a while; reads stay quick.
  const slow = path.startsWith("/notes/assets/") && init.method !== "HEAD" ? 120_000 : path.startsWith("/notes/library") && init.method === "PUT" ? 60_000 : 15_000;
  const timeout = setTimeout(() => controller.abort(), slow);
  let streaming = false;
  try {
    const answer = await fetch(`${CLOUDFLARE_API_URL}${path}`, { ...init, headers, signal: controller.signal });
    notePacking(scope, answer.headers.get("x-haven-compression") === "gzip");
    if (answer.status === 507) {
      let capacity: NotesCapacityDiagnostic | undefined;
      try {
        const value = await answer.json();
        if ([value.usedBytes, value.limitBytes, value.requestBytes].every(n => Number.isSafeInteger(n) && n >= 0) && UUID.test(value.operationId))
          capacity = { usedBytes: value.usedBytes, limitBytes: value.limitBytes, requestBytes: value.requestBytes, operationId: value.operationId };
      } catch { /* Older Workers may return no diagnostic. */ }
      throw new StorageFullError(capacity);
    }
    assertGeneration(scope, generation);
    if (answer.ok && answer.body && path.startsWith("/notes/assets/") && (!init.method || init.method === "GET")) {
      // Stream large attachments into the caller's Blob once, keeping the
      // timeout and generation fence alive without extra 60-MiB copies.
      const reader = answer.body.getReader();
      const body = new ReadableStream({
        async pull(output) {
          try {
            const chunk = await reader.read();
            assertGeneration(scope, generation);
            if (chunk.done) { clearTimeout(timeout); reader.releaseLock(); output.close(); }
            else output.enqueue(chunk.value);
          } catch (caught) {
            clearTimeout(timeout); controller.abort();
            try { await reader.cancel(caught); } catch { /* The aborted reader may already be closed. */ }
            reader.releaseLock(); output.error(caught);
          }
        },
        async cancel(reason) { clearTimeout(timeout); try { await reader.cancel(reason); } finally { reader.releaseLock(); } },
      });
      streaming = true;
      return new Response(body, { status: answer.status, statusText: answer.statusText, headers: answer.headers });
    }
    // A stalled body must not outlive the request's timeout or block reset.
    const body = await answer.arrayBuffer();
    assertGeneration(scope, generation);
    return new Response(init.method === "HEAD" || [204, 205, 304].includes(answer.status) ? null : body,
      { status: answer.status, statusText: answer.statusText, headers: answer.headers });
  } finally { if (!streaming) clearTimeout(timeout); }
}
/**
 * The Worker stores libraries gzip-compressed and says so on every answer. Until one answer has
 * said it, this device sends and asks for plain JSON, so an older Worker never receives bytes it
 * would store unreadably. Browsers without compression streams (before iOS 16.4) stay on JSON.
 */
const packingScopes = new Set<string>();
const PACKED = "application/x-haven-gzip";
const packingKey = (scope: string) => `haven-notes-gzip:${scope}`;
/** Remembered across launches, so the first download of a session is compressed too. Any answer without the header forgets it. */
const loadedPacking = new Set<string>();
function knowsPacking(scope: string): boolean {
  if (!loadedPacking.has(scope)) {
    loadedPacking.add(scope);
    try { if (localStorage.getItem(packingKey(scope)) === "1") packingScopes.add(scope); } catch { /* Memory alone still works. */ }
  }
  return packingScopes.has(scope);
}
function notePacking(scope: string, packing: boolean) {
  if (packing === knowsPacking(scope)) return;
  if (packing) packingScopes.add(scope); else packingScopes.delete(scope);
  try { if (packing) localStorage.setItem(packingKey(scope), "1"); else localStorage.removeItem(packingKey(scope)); } catch { /* Memory alone still works. */ }
}
const packs = (scope: string) => knowsPacking(scope) && typeof CompressionStream === "function" && typeof DecompressionStream === "function";
const libraryPath = (scope: string, path: string) => packs(scope) ? `${path}${path.includes("?") ? "&" : "?"}encoding=gzip` : path;
async function libraryJson(answer: Response): Promise<CloudLibrary> {
  if (answer.headers.get("x-haven-encoding") !== "gzip" || !answer.body) return await answer.json() as CloudLibrary;
  return JSON.parse(await new Response(answer.body.pipeThrough(new DecompressionStream("gzip"))).text()) as CloudLibrary;
}
function localCloudDocument(scope: string, library: NotesLibrary): CloudLibrary {
  const preferences = readNotesPreferences(scope);
  // Library reads are already isolated IndexedDB snapshots; font preferences
  // are parsed into fresh arrays. Sync never mutates either snapshot.
  return { ...library, fontCatalog: preferences.importedFonts ?? [], fontOrder: preferences.fontOrder ?? [] };
}
const fontSignature = (value: CloudLibrary) => JSON.stringify([value.fontCatalog ?? [], value.fontOrder ?? []]);
function validateCloudLibrary(value: CloudLibrary) {
  validateNotesLibrary(value);
  if (value.fontCatalog !== undefined && (!Array.isArray(value.fontCatalog) || value.fontCatalog.some(font =>
    !font || !validNoteFont(font.id) || !font.id.startsWith("font:") || typeof font.title !== "string"))) throw Error("notes_invalid_fonts");
  if (value.fontOrder !== undefined && (!Array.isArray(value.fontOrder) || value.fontOrder.some(id => !validNoteFont(id)))) throw Error("notes_invalid_font_order");
}
/** The server deleted this file for good, so a device stops asking for it. */
const ASSET_RETIRED = "x-haven-asset-retired";
const COVER_ASSETS = "x-haven-note-cover-assets";
function withoutCoverAssets(document: CloudLibrary): CloudLibrary {
  if (!document.notebooks.some(note => note.coverImage?.assetId)) return document;
  return { ...document, notebooks: document.notebooks.map(note => {
    if (!note.coverImage?.assetId) return note;
    const { assetId: _asset, ...coverImage } = note.coverImage;
    return { ...note, coverImage };
  }) };
}

function remoteLosesCoverDetails(local: CloudLibrary, remote: CloudLibrary): boolean {
  const incoming = new Map(remote.notebooks.map(note => [note.id, note]));
  return local.notebooks.some(note => {
    const current = note.coverImage;
    const other = incoming.get(note.id);
    if (!current || !other || other.purgedAt !== undefined) return false;
    const next = other.coverImage;
    return !next || current.updatedAt > next.updatedAt ||
      Boolean(current.assetId && !next.assetId && current.updatedAt === next.updatedAt && current.src === next.src);
  });
}

export function assetIds(library: CloudLibrary): string[] {
  const ids = new Set<string>();
  const page = (value: NotePage) => {
    if (value.background) ids.add(value.background.assetId);
    for (const element of value.elements) {
      if (element.kind === "image") ids.add(element.assetId);
      if (element.kind === "text" && element.fontFamily?.startsWith("font:")) ids.add(element.fontFamily.slice(5));
    }
  };
  for (const notebook of library.notebooks) {
    if (notebook.coverImage?.assetId && notebook.purgedAt === undefined) ids.add(notebook.coverImage.assetId);
    notebook.pages.forEach(page);
    notebook.pageTrash?.forEach(item => page(item.page));
  }
  // A deleted sticker no longer needs its file on any device; pages using that file list it themselves.
  for (const sticker of library.stickers ?? []) if (sticker.assetId && sticker.deletedAt == null) ids.add(sticker.assetId);
  for (const font of library.fontCatalog ?? []) if (font.id.startsWith("font:")) ids.add(font.id.slice(5));
  if ([...ids].some(id => !UUID.test(id))) throw Error("notes_invalid_asset_id");
  return [...ids];
}
async function transferAssets(ids: readonly string[], transfer: (id: string) => Promise<void>, priority: () => readonly string[] = () => [], continueAfterFailure = false) {
  // Bound memory/network use, and settle the whole batch before reporting a
  // failure so no transfer can outlive the operation that owns it.
  let offset = 0, failure: unknown;
  const eligible=new Set(ids),started=new Set<string>();
  const worker = async () => {
    while (started.size < ids.length && (failure === undefined || continueAfterFailure)) {
      let id=priority().find(candidate=>eligible.has(candidate) && !started.has(candidate));
      if(!id){while(offset<ids.length && started.has(ids[offset]))offset++;id=ids[offset++];}
      started.add(id);
      try { await transfer(id); } catch (error) { failure = error; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3,ids.length) },worker));
  if (failure !== undefined) throw failure;
}
async function uploadAssets(scope: string, generation: number, library: CloudLibrary, known: readonly string[] = []) {
  const existing = new Set(known);
  await transferAssets(assetIds(library).filter(id => !existing.has(id)), async id => {
    const present = await cloudRequest(scope, generation, `/notes/assets/${id}`, { method: "HEAD" });
    if (present.ok && present.headers.get("x-haven-backup-ready") === "true") return;
    if (!present.ok && present.status !== 404) throw Error(`notes_asset_check_${present.status}`);
    let blob = await loadAsset(scope, id);
    if (!blob && present.ok) {
      const original = await cloudRequest(scope, generation, `/notes/assets/${id}`);
      if (original.ok) {
        blob = await original.blob();
        await saveAssetWithId(scope, id, blob, generation);
      }
    }
    if (!blob && present.headers.get(ASSET_RETIRED) === "true") return;
    if (!blob) throw Error("notes_asset_missing");
    const answer = await cloudRequest(scope, generation, `/notes/assets/${id}`, { method: "PUT", headers: { "content-type": blob.type || "application/octet-stream" }, body: blob });
    if (!answer.ok) throw Error(`notes_asset_upload_${answer.status}`);
  });
}
// Background rounds can overlap (periodic refresh, recovery, another edit).
// Share the three download slots rather than multiplying them per round.
type DownloadJob = { id: string; run: () => Promise<void>; resolve: () => void; reject: (error: unknown) => void };
const downloadQueues = new Map<string, { active: number; jobs: DownloadJob[] }>();
function limitedDownload(scope: string, generation: number, id: string, run: () => Promise<void>): Promise<void> {
  const key = `${scope}:${generation}`;
  let queue = downloadQueues.get(key);
  if (!queue) { queue = { active: 0, jobs: [] }; downloadQueues.set(key, queue); }
  const current = queue;
  const drain = () => {
    while (current.active < 3 && current.jobs.length) {
      const priorities = prioritizedNoteAssets(scope);
      const next = priorities.map(id => current.jobs.findIndex(job => job.id === id)).find(index => index >= 0) ?? 0;
      const job = current.jobs.splice(next, 1)[0];
      current.active++;
      void Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => {
        current.active--; drain();
        if (!current.active && !current.jobs.length && downloadQueues.get(key) === current) downloadQueues.delete(key);
      });
    }
  };
  return new Promise<void>((resolve, reject) => { current.jobs.push({ id, run, resolve, reject }); drain(); });
}
const assetDownloads = new Map<string, Promise<void>>();
// Files are immutable and only an account reset (a new generation) removes them
// locally, so a file confirmed on this device is never checked again.
const presentAssets = new Map<string, Set<string>>();
function confirmAsset(scope: string, generation: number, id: string) {
  const key = `${scope}:${generation}`;
  let present = presentAssets.get(key);
  if (!present) { present = new Set(); presentAssets.set(key, present); }
  present.add(id);
}
async function downloadAssets(scope: string, generation: number, library: CloudLibrary, source = generation) {
  const present = presentAssets.get(`${scope}:${generation}`);
  const ids = assetIds(library).filter(id => !present?.has(id)), registrations = new Map(ids.map(id => [id,registerNoteAsset(scope,id)]));
  try {
    await transferAssets(ids, async id => {
      const key = `${scope}:${generation}:${source}:${id}`;
      const existing = assetDownloads.get(key);
      if (existing) { await existing; return; }
      const operation = limitedDownload(scope, generation, id, async () => {
        try {
          if (!await loadAsset(scope, id, false)) {
            const answer = await cloudRequest(scope, generation, `/notes/assets/${id}?generation=${source}`);
            if (!answer.ok && answer.headers.get(ASSET_RETIRED) !== "true") throw Error(`notes_asset_download_${answer.status}`);
            if (answer.ok) { await saveAssetWithId(scope, id, await answer.blob(), generation); confirmAsset(scope, generation, id); }
          } else confirmAsset(scope, generation, id);
          registrations.get(id)!.finish();
        } catch (error) { registrations.get(id)!.finish(error); throw error; }
      });
      assetDownloads.set(key, operation);
      try { await operation; } finally { if (assetDownloads.get(key) === operation) assetDownloads.delete(key); }
    },()=>prioritizedNoteAssets(scope), true);
  } catch (error) { for (const registration of registrations.values()) registration.finish(error); throw error; }
}
/** Attachment work never owns the library commit or its edit queue. A later sync
 * retries missing assets; immutable local files are checked before any GET. */
function downloadInBackground(scope: string, generation: number, library: CloudLibrary, source = generation) {
  void downloadAssets(scope, generation, library, source).catch(() => {
    // The session's periodic/online sync retries missing files. One failed
    // unopened asset never stops the other downloads or rolls back notes.
  });
}

function mergeDocuments(base: NotesLibrary | null, local: CloudLibrary, remote: CloudLibrary): CloudLibrary {
  const fonts = new Map((local.fontCatalog ?? []).map(font => [font.id, font]));
  for (const font of remote.fontCatalog ?? []) if (!fonts.has(font.id)) fonts.set(font.id, font);
  return { ...mergeLibraries(base, local, remote), fontCatalog: [...fonts.values()],
    fontOrder: [...new Set([...(local.fontOrder ?? []), ...(remote.fontOrder ?? [])])] };
}
function sameContent(a: CloudLibrary, b: CloudLibrary): boolean {
  const content = (value: CloudLibrary) => ({ schema: value.schema, folders: value.folders, notebooks: value.notebooks,
    folderDeletions: [...(value.folderDeletions ?? [])].sort((a, b) => a.id.localeCompare(b.id)),
    toolPreferences: Object.fromEntries(Object.entries(value.toolPreferences ?? {}).sort(([a], [b]) => a.localeCompare(b))),
    highlightCollections: value.highlightCollections ?? [], dividers: value.dividers ?? [], stickers: value.stickers ?? [], fontCatalog: value.fontCatalog ?? [], fontOrder: value.fontOrder ?? [] });
  return JSON.stringify(content(a)) === JSON.stringify(content(b));
}
/**
 * Writes the library. A write can still land after the wait ends, so on a timeout the cloud
 * copy is checked first: if it already holds this library, that counts as written and nothing
 * is sent twice.
 */
async function writeLibrary(scope: string, generation: number, path: string, headers: Record<string, string>, library: CloudLibrary): Promise<{ ok: boolean; status: number; etag: string | null }> {
  try {
    const payload = await libraryBody(scope, library);
    const write = await cloudRequest(scope, generation, path, { method: "PUT", headers: { ...headers, "content-type": payload.type }, body: payload.body });
    return { ok: write.ok, status: write.status, etag: write.ok ? etagOf(write) : null };
  } catch (caught) {
    if (!(caught instanceof DOMException && caught.name === "AbortError")) throw caught;
    const check = await cloudRequest(scope, generation, libraryPath(scope, "/notes/library"));
    if (check.ok && sameContent(await libraryJson(check), library)) return { ok: true, status: 200, etag: etagOf(check) };
    throw caught;
  }
}
/** The same limit as the Worker, before compression. Past it nothing is uploaded, so no data is sent only to be refused. */
const LIBRARY_LIMIT_BYTES = 32 * 1024 * 1024, HEAVY_LIBRARY_BYTES = 4 * 1024 * 1024;
const lastBodyBytes = new Map<string, number>();
async function libraryBody(scope: string, library: CloudLibrary): Promise<{ text: string; body: BodyInit; type: string }> {
  const text = JSON.stringify(library);
  lastBodyBytes.set(scope, text.length);
  if (text.length > LIBRARY_LIMIT_BYTES) throw Error("notes_library_too_large");
  if (!packs(scope)) return { text, body: text, type: "application/json" };
  const body = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  return { text, body, type: PACKED };
}
/** A large library uploads whole, so while writing it syncs about once a minute instead of after every pause. */
// Every upload writes several cloud copies, so continuous writing uploads at most
// every 30 seconds (60 for a heavy library). Leaving the page uploads at once.
export const notesCloudQuietDelay = (scope: string) => (lastBodyBytes.get(scope) ?? 0) >= HEAVY_LIBRARY_BYTES ? 60_000 : 30_000;
const PERMANENT_FAILURE = /notes_library_too_large|_413$/;
export const notesLibraryTooLarge = (error: string | null | undefined) => !!error && PERMANENT_FAILURE.test(error);
/** Sync recovers on its own, more slowly each time. A library that is too large cannot, until it changes. */
export function notesCloudRetryDelay(failures: number, error: string | null | undefined): number | null {
  return notesLibraryTooLarge(error) ? null : Math.min(300_000, 5000 * 2 ** Math.min(failures, 6));
}
function etagOf(answer: Response): string {
  const etag = answer.headers.get("x-haven-notes-revision") ?? answer.headers.get("etag");
  if (!etag) throw Error("notes_cloud_etag_missing");
  return etag;
}
function acknowledge(scope: string, generation: number, document: CloudLibrary, revision: number, etag: string) {
  assertGeneration(scope, generation);
  if (!etag) throw Error("notes_cloud_etag_missing");
  // Record the transferred snapshot, not preferences edited during its upload.
  localStorage.setItem(checkpointKey(scope, generation), JSON.stringify({ etag, localRevision: revision,
    assets: assetIds(document), fonts: fontSignature(document) } satisfies Checkpoint));
}
async function commitDownload(scope: string, generation: number, before: CloudLibrary, document: CloudLibrary, beforeLocalCommit?: () => boolean) {
  assertGeneration(scope, generation);
  if (beforeLocalCommit && !beforeLocalCommit()) throw new LocalChangesError('notes_local_changed');
  const revision = await saveLibrary(scope, document, before.revision, generation);
  const current = localCloudDocument(scope, document);
  const fonts = fontSignature(current) === fontSignature(before) ? document : mergeDocuments(null, current, document);
  if (!saveNotesPreferences(scope, { importedFonts: fonts.fontCatalog ?? [], fontOrder: fonts.fontOrder ?? [] })) throw Error("notes_fonts_not_saved");
  return revision;
}
const agreedCopies = new Map<string, string>();
async function rememberAgreedCopy(scope: string, generation: number, document: CloudLibrary, etag: string) {
  const key = `${scope}:${generation}`;
  if (agreedCopies.get(key) === etag) return;
  const { fontCatalog: _fonts, fontOrder: _order, ...content } = document;
  // Without this copy a later merge still never duplicates; it only cannot carry deletions.
  try { await saveSyncBase(scope, generation, etag, JSON.stringify(content)); agreedCopies.set(key, etag); }
  catch { agreedCopies.delete(key); }
}
async function completed(scope: string, generation: number, document: CloudLibrary, revision: number, etag: string, transferred = document): Promise<NotesCloudResult> {
  downloadInBackground(scope, generation, document);
  acknowledge(scope, generation, transferred, revision, etag);
  await rememberAgreedCopy(scope, generation, transferred, etag);
  const current = await loadLibrary(scope);
  const unchanged = current.revision === revision && fontSignature(localCloudDocument(scope, current)) === fontSignature(document);
  return { status: unchanged ? "synced" : "syncing", library: current };
}
async function failure(scope: string, caught: unknown): Promise<NotesCloudResult> {
  const message = caught instanceof Error ? caught.message : '';
  const error = caught instanceof Error && caught.name === 'AbortError' ? 'notes_request_timeout'
    : /^[a-z0-9_:-]{1,100}$/i.test(message) ? message : 'notes_cloud_unavailable';
  return { status: caught instanceof LocalChangesError ? "conflict" : caught instanceof StorageFullError ? "storage_full" : typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "error", library: await loadLibrary(scope), error, ...(caught instanceof StorageFullError && caught.capacity ? { capacity: caught.capacity } : {}) };
}
async function mergeAndWrite(scope: string, generation: number, local: CloudLibrary, remote: CloudLibrary, etag: string, coverAssets: boolean, beforeLocalCommit?: () => boolean, onTransfer?: () => void, onMetadata?: (library: NotesLibrary) => void): Promise<NotesCloudResult> {
  const sendLocal = coverAssets ? local : withoutCoverAssets(local);
  if (sameContent(sendLocal, remote)) return completed(scope, generation, local, local.revision, etag, sendLocal);
  onTransfer?.();
  const checkpoint = readCheckpoint(scope, generation);
  const merged = mergeDocuments(checkpoint ? await loadSyncBase(scope, generation, checkpoint.etag) : null, local, remote);
  validateCloudLibrary(merged);
  const revision = await commitDownload(scope, generation, local, merged, beforeLocalCommit);
  downloadInBackground(scope, generation, merged);
  onMetadata?.({ ...merged, revision });
  const sendMerged = coverAssets ? merged : withoutCoverAssets(merged);
  // Remote attachments already exist in the cloud. Only new local assets must
  // finish uploading before the merged cloud pointer can reference them.
  await uploadAssets(scope, generation, sendMerged, assetIds(remote));
  const backupBody = await libraryBody(scope, sendLocal);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(backupBody.text)));
  digest[6] = (digest[6] & 15) | 64;
  digest[8] = (digest[8] & 63) | 128;
  const hex = [...digest.subarray(0, 16)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const backupId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const backup = await cloudRequest(scope, generation, "/notes/backups", { method: "POST", headers: { "content-type": backupBody.type, "x-haven-backup-id": backupId }, body: backupBody.body });
  if (!backup.ok) throw Error(`notes_backup_${backup.status}`);
  const write = await writeLibrary(scope, generation, "/notes/library/resolve", { "if-match": etag }, sendMerged);
  if (write.status === 412) return { status: "conflict", library: await loadLibrary(scope) };
  if (!write.ok) throw Error(`notes_cloud_write_${write.status}`);
  const writtenEtag = write.etag!;
  return completed(scope, generation, merged, revision, writtenEtag, sendMerged);
}

/** Cloud sync not offered to this account (or switched off): notes simply stay on the device. */
async function syncNotEnabled(answer: Response): Promise<boolean> {
  if (answer.status !== 403 && answer.status !== 503) return false;
  try { const { error } = await answer.clone().json() as { error?: string }; return error === "notes_not_enabled_for_account" || error === "disabled"; }
  catch { return false; }
}
/** A concurrent cloud edit never silently replaces the locally saved copy. */
export async function syncNotes(scope: string, allowDownload: boolean, beforeLocalCommit?: () => boolean, onTransfer?: () => void, onMetadata?: (library: NotesLibrary) => void): Promise<NotesCloudResult> {
  const library = await loadLibrary(scope);
  if (!cloudSyncAvailable(scope)) return { status: "off", library };
  const generation = currentDataGeneration(scope.slice(8));
  if (generation === null) return { status: "offline", library };
  const local = localCloudDocument(scope, library);
  try {
    const checkpoint = readCheckpoint(scope, generation);
    const answer = await cloudRequest(scope, generation, libraryPath(scope, "/notes/library"), checkpoint
      ? { headers: { 'if-none-match': checkpoint.etag } } : {});
    const coverAssets = answer.headers.get(COVER_ASSETS) === "1";
    const outgoing = coverAssets ? local : withoutCoverAssets(local);
    if (answer.status === 304) {
      if (!checkpoint || etagOf(answer) !== checkpoint.etag) throw Error('notes_cloud_etag_missing');
      const known = new Set(checkpoint.assets);
      const newCoverAsset = coverAssets && local.notebooks.some(note => note.purgedAt === undefined && note.coverImage?.assetId && !known.has(note.coverImage.assetId));
      if (!newCoverAsset && checkpoint.localRevision === local.revision && checkpoint.fonts === fontSignature(local))
        return await completed(scope, generation, local, local.revision, checkpoint.etag, outgoing);
      onTransfer?.();
      await uploadAssets(scope, generation, outgoing, checkpoint.assets);
      const write = await writeLibrary(scope, generation, '/notes/library', { 'if-match': checkpoint.etag }, outgoing);
      if (write.status === 412) return { status: 'conflict', library: await loadLibrary(scope) };
      if (!write.ok) throw Error(`notes_cloud_write_${write.status}`);
      return await completed(scope, generation, local, local.revision, write.etag!, outgoing);
    }
    if (await syncNotEnabled(answer)) return { status: "off", library };
    if (answer.status !== 404 && !answer.ok) throw Error(`notes_cloud_read_${answer.status}`);
    if (answer.status === 404) {
      onTransfer?.();
      await uploadAssets(scope, generation, outgoing);
      const write = await writeLibrary(scope, generation, "/notes/library", { "if-none-match": "*" }, outgoing);
      if (write.status === 412) return { status: "conflict", library: await loadLibrary(scope) };
      if (!write.ok) throw Error(`notes_cloud_write_${write.status}`);
      return await completed(scope, generation, local, local.revision, write.etag!, outgoing);
    }
    const etag = etagOf(answer);
    const remote = await libraryJson(answer);
    validateCloudLibrary(remote);
    if (sameContent(outgoing, remote)) return await completed(scope, generation, local, local.revision, etag, outgoing);
    const unchanged = checkpoint?.localRevision === local.revision && checkpoint.fonts === fontSignature(local);
    // A client predating the sticker shelf can publish a library without it.
    // Route that download through merge/write so saved stickers survive both locally and remotely.
    const preserveStickers = !!local.stickers?.length && JSON.stringify(mergeStickerLibraries(local.stickers, remote.stickers)) !== JSON.stringify(mergeStickerLibraries(remote.stickers));
    const toolPreferences = mergeToolPreferences(local.toolPreferences, remote.toolPreferences);
    const preserveToolPreferences = Object.entries(toolPreferences ?? {}).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(remote.toolPreferences?.[key]));
    const preserveStudyData = remoteLosesStudyData(local, remote);
    const reconcileFolders = remoteNeedsFolderMerge(local, remote);
    const empty = local.revision === 0 && !local.folderDeletions?.length && !local.folders.length && !local.notebooks.length && !local.dividers?.length && !local.fontCatalog?.length && !local.stickers?.length && !local.highlightCollections?.length;
    if (!reconcileFolders && (empty || (unchanged && checkpoint?.etag !== etag && !preserveStickers)) && !preserveToolPreferences && !preserveStudyData && !remoteLosesCoverDetails(local, remote)) {
      if (!allowDownload) return { status: "remote_available", library: await loadLibrary(scope) };
      onTransfer?.();
      const revision = await commitDownload(scope, generation, local, remote, beforeLocalCommit);
      downloadInBackground(scope, generation, remote);
      onMetadata?.({ ...remote, revision });
      return await completed(scope, generation, remote, revision, etag);
    }
    if (!checkpoint && allowDownload) return await mergeAndWrite(scope, generation, local, remote, etag, coverAssets, beforeLocalCommit, onTransfer, onMetadata);
    if (checkpoint?.etag === etag && !reconcileFolders) {
      onTransfer?.();
      await uploadAssets(scope, generation, outgoing, checkpoint.assets);
      const payload = await libraryBody(scope, outgoing);
      const write = await cloudRequest(scope, generation, "/notes/library", { method: "PUT", headers: { "content-type": payload.type, "if-match": etag }, body: payload.body });
      if (write.status === 412) return { status: "conflict", library: await loadLibrary(scope) };
      if (!write.ok) throw Error(`notes_cloud_write_${write.status}`);
      return await completed(scope, generation, local, local.revision, etagOf(write), outgoing);
    }
    if (allowDownload) return await mergeAndWrite(scope, generation, local, remote, etag, coverAssets, beforeLocalCommit, onTransfer, onMetadata);
    return { status: "conflict", library: await loadLibrary(scope) };
  } catch (caught) { return failure(scope, caught); }
}
/** Compatibility entry point for retrying the same conservative automatic merge. */
export async function mergeNotesConflict(scope: string, beforeLocalCommit?: () => boolean, onTransfer?: () => void, onMetadata?: (library: NotesLibrary) => void): Promise<NotesCloudResult> {
  const library = await loadLibrary(scope);
  if (!cloudSyncAvailable(scope)) return { status: "off", library };
  const generation = currentDataGeneration(scope.slice(8));
  if (generation === null) return { status: "offline", library };
  const local = localCloudDocument(scope, library);
  try {
    const answer = await cloudRequest(scope, generation, libraryPath(scope, "/notes/library"));
    if (!answer.ok) throw Error(`notes_cloud_read_${answer.status}`);
    const remote = await libraryJson(answer);
    validateCloudLibrary(remote);
    return await mergeAndWrite(scope, generation, local, remote, etagOf(answer), answer.headers.get(COVER_ASSETS) === "1", beforeLocalCommit, onTransfer, onMetadata);
  } catch (caught) { return failure(scope, caught); }
}
function backupGeneration(scope: string) {
  const generation = currentDataGeneration(scope.slice(8));
  if (!cloudSyncAvailable(scope) || generation === null) throw Error("notes_cloud_unavailable");
  return generation;
}
export async function listNotesBackups(scope: string, cursor?: string): Promise<{ backups: NotesCloudBackup[]; cursor: string | null }> {
  const generation = backupGeneration(scope);
  const answer = await cloudRequest(scope, generation, `/notes/backups${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
  if (!answer.ok) throw Error(`notes_history_${answer.status}`);
  const result = await answer.json();
  if (!Array.isArray(result.backups) || result.backups.some((item: NotesCloudBackup) => !item || !UUID.test(item.id)
    || !Number.isSafeInteger(item.generation) || item.generation < 0 || item.generation > generation
    || !Number.isFinite(Date.parse(item.createdAt)) || !Number.isSafeInteger(item.bytes) || item.bytes < 0)
    || (result.cursor !== null && typeof result.cursor !== "string")) throw Error("notes_invalid_history");
  return result;
}
export async function readNotesBackup(scope: string, backup: NotesCloudBackup): Promise<CloudLibrary> {
  const generation = backupGeneration(scope);
  if (!UUID.test(backup.id) || !Number.isSafeInteger(backup.generation) || backup.generation < 0 || backup.generation > generation) throw Error("notes_invalid_backup");
  const answer = await cloudRequest(scope, generation, libraryPath(scope, `/notes/backups/${backup.id}?generation=${backup.generation}`));
  if (!answer.ok) throw Error(`notes_backup_${answer.status}`);
  const document = await libraryJson(answer);
  validateCloudLibrary(document);
  return document;
}
/** When the server will end each notebook in the trash. Null when no server answers for this account. */
export async function notesTrashSchedule(scope: string): Promise<{ enforced: boolean; purgeAfter: Record<string, number> } | null> {
  const generation = currentDataGeneration(scope.slice(8));
  if (!cloudSyncAvailable(scope) || generation === null) return null;
  try {
    const answer = await cloudRequest(scope, generation, "/notes/trash");
    if (!answer.ok) return null;
    const result = await answer.json();
    return typeof result?.enforced === "boolean" && result.purgeAfter && typeof result.purgeAfter === "object" ? result : null;
  } catch { return null; }
}
/** Recovery adds a copy; it never deletes current notebooks or old archives. */
export async function restoreNotesBackup(scope: string, backup: NotesCloudBackup, beforeLocalCommit?: () => boolean, onTransfer?: () => void, onMetadata?: (library: NotesLibrary) => void): Promise<NotesCloudResult> {
  try {
    const generation = backupGeneration(scope);
    const local = localCloudDocument(scope, await loadLibrary(scope));
    const document = withoutEndedContent(await readNotesBackup(scope, backup), local);
    onTransfer?.();
    const merged = mergeDocuments(null, local, document);
    const revision = await commitDownload(scope, generation, local, merged, beforeLocalCommit);
    downloadInBackground(scope, generation, document, backup.generation);
    onMetadata?.({ ...merged, revision });
    return { status: "syncing", library: await loadLibrary(scope) };
  } catch (caught) { return failure(scope, caught); }
}
