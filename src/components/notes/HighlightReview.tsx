'use client';
import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { NotesPaneModal as Modal } from '@/components/workspace/StudyWorkspace';
import { highlightCopy, highlightEntryKey } from '@/lib/notes/highlights';
import { exportHighlightReviewPdf, renderHighlightExcerpt, type ReviewEntry } from '@/lib/notes/highlightReview';
import { downloadBlob, safeFilename } from '@/lib/notes/media';
import { noteRenderScheduler } from '@/lib/notes/renderScheduler';
import s from './highlightReview.module.css';

export function HighlightReview({ open, entries, scope, language, darkMode, onClose, onSource, title }: {
  open: boolean; entries: ReviewEntry[]; scope: string; language: 'ar' | 'en'; darkMode: boolean | 'black';
  title?: string; onClose: () => void; onSource: (entry: ReviewEntry) => void;
}) {
  const t = highlightCopy(language), operation = useRef(0);
  const [progress, setProgress] = useState<number | null>(null), [error, setError] = useState(false);
  useEffect(() => { if (!open) { operation.current++; setProgress(null); setError(false); } }, [open]);
  useEffect(() => () => { operation.current++; }, []);
  const exportPdf = async () => {
    if (progress !== null || !entries.length) return;
    const request = ++operation.current;
    setProgress(0); setError(false);
    try {
      const blob = await exportHighlightReviewPdf(scope, entries, language, value => { if (operation.current === request) setProgress(value); }, () => operation.current === request, title);
      if (operation.current === request) await downloadBlob(blob, `${safeFilename(title ?? t.reviewTitle)}.pdf`);
    } catch { if (operation.current === request) setError(true); }
    finally { if (operation.current === request) setProgress(null); }
  };
  return <Modal open={open} wide tone={darkMode === 'black' ? 'black' : darkMode ? 'notes' : undefined} title={title ?? t.reviewTitle} onClose={onClose}>{() => <>
    <section className={s.review} dir={language === 'ar' ? 'rtl' : 'ltr'} aria-label={title ?? t.reviewTitle}>
      <div className={s.toolbar}><p>{t.liveReview}</p><button type="button" disabled={!entries.length || progress !== null} onClick={() => void exportPdf()}>{progress !== null ? <Loader2 className={s.spinning} size={17} /> : <Download size={17} />}{t.exportPdf}{progress !== null && <span aria-live="polite">{new Intl.NumberFormat(language).format(progress)}%</span>}</button></div>
      {error && <p className={s.error} role="alert">{t.reviewFailed}</p>}
      {!entries.length ? <p className={s.empty}>{t.empty}</p> : <div className={s.document}>{entries.map(entry => <article key={highlightEntryKey(entry)} className={s.excerpt} data-highlight-review-item>
        <header><small><i style={{ background: entry.highlight.color }} />{entry.highlight.category}</small><h3>{entry.highlight.title || entry.highlight.category}</h3><button type="button" onClick={() => { onClose(); onSource(entry); }} aria-label={`${t.source}: ${entry.notebook.title}`}><span>{entry.notebook.title} · {t.page} {new Intl.NumberFormat(language).format(entry.pageIndex + 1)}</span><ExternalLink size={14} /></button></header>
        <HighlightExcerpt scope={scope} entry={entry} language={language} />
      </article>)}</div>}
    </section>
  </>}</Modal>;
}

export function HighlightExcerpt({ scope, entry, language, thumbnail = false }: {
  scope: string; entry: ReviewEntry; language: 'ar' | 'en'; thumbnail?: boolean;
}) {
  const t = highlightCopy(language), host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading'), [retry, setRetry] = useState(0);
  useEffect(() => {
    const target = canvas.current!, element = host.current!; let stale = false, started = false;
    target.width = 0; target.height = 0; setStatus('loading');
    const observer = new IntersectionObserver(events => {
      if (started || !events.some(event => event.isIntersecting)) return;
      started = true; observer.disconnect();
      void noteRenderScheduler.schedule(async () => {
        const targetPixels = element.clientWidth * Math.min(3, window.devicePixelRatio || 1);
        const excerpt = await renderHighlightExcerpt(scope, entry, () => !stale, targetPixels);
        try {
          if (stale) return;
          target.width = excerpt.width; target.height = excerpt.height;
          target.style.maxWidth = thumbnail ? '' : `${excerpt.width}px`;
          target.getContext('2d')!.drawImage(excerpt, 0, 0); setStatus('ready');
        } finally { excerpt.width = 0; excerpt.height = 0; }
      }, () => 1, () => !stale).catch(() => { if (!stale) setStatus('error'); });
    });
    observer.observe(element);
    return () => { stale = true; observer.disconnect(); target.width = 0; target.height = 0; };
  }, [scope, entry.page, entry.highlight, retry, thumbnail]);
  return <div ref={host} className={`${s.canvasHost} ${thumbnail ? s.thumbnail : ''}`} aria-busy={status === 'loading'}>
    {status === 'loading' && <span className={s.loading} role="status">{t.preparingReview}</span>}
    {status === 'error' && <button type="button" onClick={() => setRetry(value => value + 1)}><RefreshCw size={16} />{t.retryReview}</button>}
    <canvas ref={canvas} hidden={status !== 'ready'} role="img" aria-label={entry.highlight.title || entry.highlight.category} />
  </div>;
}
