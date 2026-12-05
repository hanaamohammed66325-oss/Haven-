'use client';
/**
 * Shared notebooks for the Notes workspace: the list of notebooks this student
 * shares or was invited to, and one live session per opened notebook.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Notebook, NoteCoverImage } from './types';
import { fakeDirectory, fakeTransport, installFakeControls } from './sharedFake';
import { sharedNotesAvailable, supabaseDirectory, workerTransport, type SharedDirectory, type SharedMember, type SharedRole, type SharedSummary, type SharedTransport } from './sharedApi';
import { SharedSession, cachedSharedNotebook, forgetSharedNotebook, seedSharedNotebook } from './sharedSession';
import { notebookMeta } from './sharedOps';
import { loadAsset, saveAssetWithId } from './storage';

export interface SharedNotebooks {
  available: boolean;
  directory: SharedDirectory;
  list: SharedSummary[];
  foldersAvailable: boolean;
  coverDetailsAvailable: boolean;
  /** Last known copies of notebooks not opened yet, for the library cards. */
  covers: ReadonlyMap<string, Notebook>;
  has(id: string): boolean;
  session(id: string): SharedSession | undefined;
  members(id: string): readonly SharedMember[];
  notebook(id: string): Notebook | undefined;
  role(id: string): SharedRole | undefined;
  open(id: string): void;
  change(note: Notebook): void;
  share(note: Notebook, displayName: string, parentId?: string | null): Promise<void>;
  createFolder(id: string, title: string, displayName: string, parentId: string | null, cover: string | null): Promise<void>;
  saveCover(id: string, cover?: NoteCoverImage): Promise<void>;
  loadCover(id: string, assetId: string): Promise<Blob | null>;
  leave(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  refresh(): Promise<void>;
}

export function useSharedNotebooks(scope: string, preview: boolean): SharedNotebooks {
  const available = preview || sharedNotesAvailable(scope);
  const directory = preview ? fakeDirectory : supabaseDirectory;
  const transport: SharedTransport = useMemo(() => preview ? fakeTransport : workerTransport(scope), [preview, scope]);
  const [list, setList] = useState<SharedSummary[]>([]);
  const [foldersAvailable, setFoldersAvailable] = useState(preview);
  const [coverDetailsAvailable, setCoverDetailsAvailable] = useState(preview);
  const [covers, setCovers] = useState<ReadonlyMap<string, Notebook>>(new Map());
  const [, setTick] = useState(0);
  const sessions = useRef(new Map<string, SharedSession>());
  const members = useRef(new Map<string, readonly SharedMember[]>());
  const listRef = useRef(list); listRef.current = list;
  const titles = useRef(new Map<string, string>());
  const downloadingCovers = useMemo(() => new Map<string, Promise<Blob | null>>(), [scope]);

  useEffect(() => { if (preview) installFakeControls(); }, [preview]);

  const refresh = useCallback(async () => {
    if (!available) return;
    try {
      const entries = await directory.entries();
      const next = entries?.items ?? await directory.list();
      setFoldersAvailable(entries !== null);
      setCoverDetailsAvailable(entries?.coverDetails ?? false);
      listRef.current = next;
      setList(next);
      const missing = next.filter(item => item.kind !== 'folder' && !sessions.current.has(item.id));
      const found = await Promise.all(missing.map(async item => [item.id, await cachedSharedNotebook(scope, item.id)] as const));
      setCovers(current => { const map = new Map(current); for (const [id, note] of found) if (note) map.set(id, note); return map; });
    } catch { /* The list stays as it was; the next refresh tries again. */ }
  }, [available, directory, scope]);

  useEffect(() => {
    if (!available) return;
    void refresh();
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onFocus);
    const timer = setInterval(() => void refresh(), 60_000);
    return () => { document.removeEventListener('visibilitychange', onFocus); clearInterval(timer); };
  }, [available, refresh]);

  useEffect(() => () => { for (const session of sessions.current.values()) session.close(); sessions.current.clear(); }, [scope]);

  const start = useCallback((id: string, role: SharedRole) => {
    const existing = sessions.current.get(id);
    if (existing) return existing;
    const session = new SharedSession(scope, id, transport, role);
    sessions.current.set(id, session);
    let presence = '';
    const loadMembers = () => {
      const membership = listRef.current.find(item => item.id === id)?.accessId ?? id;
      void directory.members(membership).then(result => {
        if (sessions.current.get(id) !== session) return;
        members.current.set(id, result);
        setTick(n => n + 1);
      }, () => {});
    };
    session.subscribe(() => {
      const signature = session.present.slice().sort().join(',');
      if (signature && signature !== presence) { presence = signature; loadMembers(); }
      setTick(n => n + 1);
      if (session.status === 'gone') void refresh();
    });
    void session.start();
    loadMembers();
    return session;
  }, [scope, transport, refresh, directory]);

  const open = useCallback((id: string) => {
    const summary = listRef.current.find(item => item.id === id);
    if (summary && summary.kind !== 'folder') start(id, summary.role);
  }, [start]);

  const change = useCallback((note: Notebook) => {
    const session = sessions.current.get(note.id);
    if (!session) return;
    session.change(note);
    // The title in every member's list follows the notebook.
    const title = notebookMeta(note).title;
    if (title && session.role !== 'viewer' && titles.current.get(note.id) !== title) {
      const known = titles.current.has(note.id);
      titles.current.set(note.id, title);
      if (known) void directory.rename(note.id, title).then(refresh, () => {});
    }
  }, [directory, refresh]);

  const writeCover = useCallback(async (id: string, cover?: NoteCoverImage) => {
    const assetId = cover?.src && coverDetailsAvailable ? cover.assetId : undefined;
    if (assetId) {
      const asset = await loadAsset(scope, assetId, false);
      if (!asset) throw new Error('shared_asset_unavailable');
      await transport.putAsset(id, assetId, asset);
    }
    await directory.setCover(id, cover?.src ?? null, coverDetailsAvailable ? assetId ?? null : undefined);
  }, [coverDetailsAvailable, directory, scope, transport]);

  const loadCover = useCallback((id: string, assetId: string) => {
    const key = `${id}/${assetId}`;
    const active = downloadingCovers.get(key);
    if (active) return active;
    const request = (async () => {
      const cached = await loadAsset(scope, assetId, false);
      if (cached) return cached;
      const blob = await transport.getAsset(id, assetId);
      if (blob.type !== 'image/jpeg') return null;
      await saveAssetWithId(scope, assetId, blob);
      return blob;
    })().finally(() => downloadingCovers.delete(key));
    downloadingCovers.set(key, request);
    return request;
  }, [downloadingCovers, scope, transport]);

  const share = useCallback(async (note: Notebook, displayName: string, parentId: string | null = null) => {
    if (foldersAvailable) await directory.createEntry(note.id, note.title, displayName, 'notebook', parentId);
    else {
      if (parentId || note.coverImage?.src) throw new Error('shared_folder_unavailable');
      await directory.create(note.id, note.title, displayName);
    }
    const notebook = { ...note, coverImage: undefined };
    const { missing } = await transport.init(notebook);
    for (const assetId of missing) {
      const asset = await loadAsset(scope, assetId);
      if (!asset) throw new Error('shared_asset_unavailable');
      await transport.putAsset(note.id, assetId, asset);
    }
    if (foldersAvailable) {
      if (note.coverImage?.src) await writeCover(note.id, note.coverImage);
      await directory.publish(note.id);
    }
    await seedSharedNotebook(scope, notebook);
    titles.current.set(note.id, note.title);
    await refresh();
  }, [directory, foldersAvailable, transport, scope, refresh, writeCover]);

  const createFolder = useCallback(async (id: string, title: string, displayName: string, parentId: string | null, cover: string | null) => {
    await directory.createEntry(id, title, displayName, 'folder', parentId);
    if (cover) await directory.setCover(id, cover);
    await refresh();
  }, [directory, refresh]);

  const saveCover = useCallback(async (id: string, cover?: NoteCoverImage) => {
    await writeCover(id, cover);
    await refresh();
  }, [writeCover, refresh]);

  const drop = useCallback(async (id: string) => {
    members.current.delete(id);
    sessions.current.get(id)?.close();
    sessions.current.delete(id);
    await forgetSharedNotebook(scope, id);
    setCovers(current => { const map = new Map(current); map.delete(id); return map; });
    await refresh();
  }, [scope, refresh]);

  const leave = useCallback(async (id: string) => {
    const me = (await directory.members(id)).find(member => member.isMe);
    if (me) await directory.removeMember(id, me.userId);
    await drop(id);
  }, [directory, drop]);

  const remove = useCallback(async (id: string) => {
    if (listRef.current.find(item => item.id === id)?.kind === 'folder') {
      await directory.removeFolder(id);
      await refresh();
      return;
    }
    // The content goes first: the Worker checks the owner role in Supabase, which the next call removes.
    await transport.remove(id);
    await directory.remove(id);
    await drop(id);
  }, [transport, directory, drop, refresh]);

  const has = useCallback((id: string) => sessions.current.has(id) || listRef.current.some(item => item.id === id), []);
  return {
    available, directory, list, covers, foldersAvailable, coverDetailsAvailable, has, refresh, open, change, share, createFolder, saveCover, loadCover, leave, remove,
    session: id => sessions.current.get(id),
    members: id => members.current.get(id) ?? [],
    notebook: id => sessions.current.get(id)?.view ?? undefined,
    role: id => sessions.current.get(id)?.role ?? listRef.current.find(item => item.id === id)?.role,
  };
}
