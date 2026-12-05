'use client';
import { useEffect, useId, useState } from 'react';
import { ImagePlus, Star } from 'lucide-react';
import type { NoteSticker } from '@/lib/notes/types';
import { builtinSticker, builtinStickerFile, favoriteSticker, NOTE_STICKERS, stickerThumbnail } from '@/lib/notes/stickers';
import { loadAsset } from '@/lib/notes/storage';
import { imageFromBlob } from '@/lib/notes/media';
import s from './notes.module.css';

function StickerImage({ entry, scope }: { entry: NoteSticker; scope: string }) {
  const builtin = NOTE_STICKERS.find(item => item.id === entry.builtinId);
  const [source, setSource] = useState('');
  useEffect(() => {
    if (builtin || !entry.assetId) return;
    let stale = false;
    setSource('');
    void loadAsset(scope, entry.assetId).then(blob => blob ? imageFromBlob(blob) : null).then(image => { if (!stale) setSource(image?.src ?? ''); }).catch(() => {});
    return () => { stale = true; };
  }, [scope, entry.assetId, builtin]);
  const url = builtin ? stickerThumbnail(builtin.id) : source;
  return url ? <img src={url} alt="" loading={builtin ? 'eager' : 'lazy'} width="140" height="140" /> : <ImagePlus size={28} aria-hidden="true" />;
}

export function StickerPicker({ items, scope, language, disabled, onUpload, onInsert, onChange }: {
  items: readonly NoteSticker[]; scope: string; language: 'ar' | 'en'; disabled: boolean;
  onUpload: () => void; onInsert: (entry: NoteSticker) => void; onChange: (change: (items: NoteSticker[]) => NoteSticker[]) => void;
}) {
  const ar = language === 'ar';
  const panelId = useId();
  const [tab, setTab] = useState<'ready' | 'mine' | 'favorites' | 'recent'>('ready');
  const live = items.filter(item => item.deletedAt === null);
  const ready = NOTE_STICKERS.map(item => live.find(entry => entry.id === `builtin:${item.id}`) ?? builtinSticker(item.id));
  const entries = tab === 'ready' ? ready : tab === 'mine' ? live.filter(item => !item.builtinId).sort((a, b) => b.createdAt - a.createdAt)
    : tab === 'favorites' ? live.filter(item => item.favorite).sort((a, b) => b.favoriteUpdatedAt - a.favoriteUpdatedAt)
    : live.filter(item => item.lastUsedAt > 0).sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.id.localeCompare(b.id));
  const tabs = { ready: ar ? 'الجاهزة' : 'Ready-made', mine: ar ? 'ملصقاتي' : 'My stickers', favorites: ar ? 'المفضلة' : 'Favorites', recent: ar ? 'الحديثة' : 'Recent' };
  return <div className={s.form}>
    <button type="button" className={s.optionButton} disabled={disabled} onClick={onUpload}><ImagePlus size={19} />{ar ? 'رفع ملصق من الجهاز' : 'Upload a sticker'}</button>
    <p className={s.formHint}>{ar ? 'تُحفظ الصور المرفوعة في ملصقاتك. أضف ما تفضله بالنجمة.' : 'Uploaded images stay in your stickers. Star the ones you like.'}</p>
    <div className={s.stickerTabs} role="tablist" aria-label={ar ? 'أقسام الملصقات' : 'Sticker sections'}>{(Object.keys(tabs) as (keyof typeof tabs)[]).map(id => <button key={id} type="button" role="tab" id={`${panelId}-${id}`} aria-selected={tab === id} aria-controls={panelId} onClick={() => setTab(id)}>{tabs[id]}</button>)}</div>
    <div id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${tab}`}>
      {entries.length ? <div className={s.stickerGrid} data-note-stickers data-sticker-section={tab}>{entries.map(entry => {
        const builtin = NOTE_STICKERS.find(item => item.id === entry.builtinId), label = builtin?.[language] ?? entry.title;
        return <div key={entry.id} className={s.stickerCard} data-sticker-id={entry.id}>
          <button type="button" className={s.stickerInsert} disabled={disabled} aria-label={label} onPointerDown={() => { if (entry.builtinId && !entry.assetId) void builtinStickerFile(entry.builtinId).catch(() => {}); }} onClick={() => onInsert(entry)}><StickerImage entry={entry} scope={scope} /></button>
          <button type="button" className={s.stickerFavorite} aria-pressed={entry.favorite} disabled={disabled} aria-label={`${ar ? entry.favorite ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة' : entry.favorite ? 'Remove from favorites' : 'Add to favorites'}: ${label}`} onClick={() => onChange(current => favoriteSticker(current, entry, !current.find(item => item.id === entry.id)?.favorite))}><Star size={17} fill={entry.favorite ? 'currentColor' : 'none'} /></button>
        </div>;
      })}</div> : <p className={s.stickerEmpty}>{ar ? tab === 'mine' ? 'ستظهر الصور التي ترفعها هنا.' : tab === 'favorites' ? 'أضف ملصقًا إلى المفضلة بالضغط على النجمة.' : 'ستظهر الملصقات هنا بعد استخدامها.' : tab === 'mine' ? 'Images you upload will appear here.' : tab === 'favorites' ? 'Star a sticker to add it to Favorites.' : 'Stickers will appear here after you use them.'}</p>}
    </div>
  </div>;
}
