'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { loadAsset } from '@/lib/notes/storage';
import { onNoteAssetAvailable } from '@/lib/notes/assetAvailability';
import { trimmedCoverCrop } from '@/lib/notes/coverImage';
import type { NoteCoverImage } from '@/lib/notes/types';

function coverFit(image: HTMLImageElement): CSSProperties | undefined {
  const crop = trimmedCoverCrop(image);
  if (!crop) return;
  // Fill the shell with the chosen rectangle without resizing the saved pixels.
  return {
    width: `${100 * image.naturalWidth / crop.width}%`,
    height: `${100 * image.naturalHeight / crop.height}%`,
    left: `${-100 * crop.left / crop.width}%`,
    top: `${-100 * crop.top / crop.height}%`,
  };
}

export function CoverPhoto({ scope, cover, draft, className, lazy = false, sharedId, loadShared }: {
  scope: string;
  cover: NoteCoverImage;
  draft?: Blob;
  className?: string;
  lazy?: boolean;
  sharedId?: string;
  loadShared?: (notebook: string, asset: string) => Promise<Blob | null>;
}) {
  const image = useRef<HTMLImageElement>(null);
  const assetId = cover.assetId;
  const [resolved, setResolved] = useState<{ scope: string; assetId?: string; draft?: Blob; url: string; fit?: CSSProperties }>();
  const [previewFit, setPreviewFit] = useState<{ source: string; fit: CSSProperties }>();
  useEffect(() => {
    if (!assetId && !draft) return;
    let active = true;
    let url: string | undefined;
    let loading = false;
    let unsubscribe: (() => void) | undefined;
    const show = async () => {
      const blob = draft ?? (assetId ? await (sharedId && loadShared ? loadShared(sharedId, assetId) : loadAsset(scope, assetId)) : null);
      if (!active || !blob) return;
      url = URL.createObjectURL(blob);
      const decoded = new Image();
      decoded.src = url;
      await decoded.decode();
      if (active) {
        setResolved({ scope, assetId, draft, url, fit: coverFit(decoded) });
        unsubscribe?.();
      }
    };
    const load = () => {
      if (loading || url) return;
      loading = true;
      void show().catch(() => {
        if (url) URL.revokeObjectURL(url);
        url = undefined;
      }).finally(() => { loading = false; });
    };
    const start = () => {
      if (!draft && assetId) unsubscribe = onNoteAssetAvailable(scope, assetId, load);
      if (sharedId) window.addEventListener('online', load);
      load();
    };
    let observer: IntersectionObserver | undefined;
    if (lazy && image.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        observer?.disconnect();
        start();
      }, { rootMargin: '160px' });
      observer.observe(image.current);
    } else start();
    return () => {
      active = false;
      observer?.disconnect();
      unsubscribe?.();
      window.removeEventListener('online', load);
      if (url) URL.revokeObjectURL(url);
    };
  }, [scope, assetId, draft, lazy, sharedId, loadShared]);
  const detailed = resolved && resolved.scope === scope && resolved.assetId === assetId && resolved.draft === draft;
  const fit = detailed ? resolved.fit : previewFit && previewFit.source === cover.src ? previewFit.fit : undefined;
  return <img ref={image} src={(detailed ? resolved.url : cover.src) ?? undefined} alt="" className={className} style={fit}
    onLoad={event => {
      if (detailed || !cover.src) return;
      const measured = coverFit(event.currentTarget);
      if (measured) setPreviewFit({ source: cover.src, fit: measured });
    }} draggable={false} loading={lazy ? 'lazy' : undefined} />;
}
