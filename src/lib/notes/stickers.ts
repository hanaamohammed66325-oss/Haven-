import type { NoteSticker } from './types';
/** Owner-supplied assets whose background-removal result passed review. */
export const NOTE_STICKERS = [
  { id: '01', width: 1254, height: 1254, ar: 'ورقة زرقاء', en: 'Blue paper' },
  { id: '02', width: 1254, height: 1254, ar: 'ورقة زرقاء بشريط', en: 'Blue taped paper' },
  { id: '03', width: 1430, height: 1100, ar: 'ورقة زرقاء ممزقة', en: 'Torn blue paper' },
  { id: '05', width: 1261, height: 1247, ar: 'ورقة وردية بدبوس', en: 'Pink pinned paper' },
  { id: '06', width: 1254, height: 1254, ar: 'ورقة وردية بشريط', en: 'Pink taped paper' },
  { id: '07', width: 1254, height: 1254, ar: 'ورقة مربعات', en: 'Grid paper' },
  { id: '08', width: 1448, height: 1086, ar: 'ورقة بقلوب', en: 'Heart paper' },
  { id: '11', width: 1296, height: 1214, ar: 'ورقة بمشبك قلب', en: 'Heart clip paper' },
  { id: '13', width: 1254, height: 1254, ar: 'ورقة بإطار أسود', en: 'Black framed paper' },
] as const;

/** Light gallery image; the original file is only used on the page. */
export const stickerThumbnail = (id: string) => `/notes-stickers/thumbs/${id}.webp`;
const stickerFiles = new Map<string, Promise<Blob>>();
/** One download per sticker: the gallery prepares it and the insert reuses it. A failure can be retried. */
export function builtinStickerFile(id: string): Promise<Blob> {
  const known = stickerFiles.get(id);
  if (known) return known;
  const file = fetch(`/notes-stickers/${id}.png`).then(async response => {
    if (!response.ok) throw new Error('missingAsset');
    return new Blob([await response.blob()], { type: 'image/png' });
  });
  stickerFiles.set(id, file);
  file.catch(() => { if (stickerFiles.get(id) === file) stickerFiles.delete(id); });
  return file;
}

/** Once saved on this device the file lives in storage; memory does not need to keep it for the session. */
export const releaseBuiltinStickerFile = (id: string) => { stickerFiles.delete(id); };

export function builtinSticker(id: string): NoteSticker {
  const source = NOTE_STICKERS.find(item => item.id === id);
  if (!source) throw new Error('missingAsset');
  return { id: `builtin:${id}`, builtinId: id, title: source.en, createdAt: 0, updatedAt: 0, deletedAt: null, favorite: false, favoriteUpdatedAt: 0, lastUsedAt: 0 };
}
/** Missing records/fields from older app copies never delete a saved sticker. */
export function mergeStickerLibraries(...collections: (readonly NoteSticker[] | undefined)[]): NoteSticker[] {
  const result = new Map<string, NoteSticker>();
  for (const collection of collections) for (const entry of collection ?? []) {
    const prior = result.get(entry.id);
    if (!prior) { result.set(entry.id, entry); continue; }
    const newer = entry.updatedAt > prior.updatedAt || entry.updatedAt === prior.updatedAt && JSON.stringify(entry) > JSON.stringify(prior) ? entry : prior;
    const asset = newer.assetId ? newer : prior.assetId ? prior : entry;
    const favorite = entry.favoriteUpdatedAt > prior.favoriteUpdatedAt || entry.favoriteUpdatedAt === prior.favoriteUpdatedAt && !entry.favorite ? entry : prior;
    result.set(entry.id, { ...newer,
      ...(asset.assetId ? { assetId: asset.assetId, width: asset.width, height: asset.height } : {}),
      builtinId: newer.builtinId ?? prior.builtinId ?? entry.builtinId,
      favorite: favorite.favorite, favoriteUpdatedAt: favorite.favoriteUpdatedAt,
      lastUsedAt: Math.max(prior.lastUsedAt, entry.lastUsedAt), updatedAt: Math.max(prior.updatedAt, entry.updatedAt),
      deletedAt: prior.deletedAt !== null || entry.deletedAt !== null ? Math.max(prior.deletedAt ?? 0, entry.deletedAt ?? 0) : null,
    });
  }
  return [...result.values()].sort((a, b) => a.id.localeCompare(b.id));
}
export function favoriteSticker(items: NoteSticker[], entry: NoteSticker, favorite: boolean, now = Date.now()): NoteSticker[] {
  const existing = items.find(item => item.id === entry.id) ?? entry;
  if (existing.deletedAt !== null) return items;
  const time = Math.max(now, existing.favoriteUpdatedAt + 1);
  return items.filter(item => item.id !== existing.id).concat({ ...existing, favorite, favoriteUpdatedAt: time, updatedAt: Math.max(time, existing.updatedAt) });
}
export function useSticker(items: NoteSticker[], entry: NoteSticker, now = Date.now()): NoteSticker[] {
  const current = items.find(item => item.id === entry.id);
  if (current?.deletedAt != null) return items;
  const time = Math.max(now, (current?.lastUsedAt ?? 0) + 1);
  return items.filter(item => item.id !== entry.id).concat({ ...entry, ...current,
    ...(entry.assetId ? { assetId: entry.assetId, width: entry.width, height: entry.height } : {}),
    updatedAt: Math.max(time, current?.updatedAt ?? 0), lastUsedAt: time });
}
