'use client';
import { useEffect, useState } from 'react';
import { listNotesBackups, readNotesBackup, type NotesCloudBackup } from '@/lib/notes/cloudSync';
import type { NotesCopy } from '@/lib/notes/copy';
import s from './notes.module.css';

export function NotesCloudHistory({ scope, language, t, disabled, onRestore }: {
  scope: string; language: string; t: NotesCopy; disabled: boolean; onRestore: (backup: NotesCloudBackup) => void;
}) {
  const [backups, setBackups] = useState<NotesCloudBackup[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<{ backup: NotesCloudBackup; titles: string[] } | null>(null);
  useEffect(() => {
    let active = true;
    listNotesBackups(scope).then(result => {
      if (!active) return;
      setBackups(result.backups); setCursor(result.cursor);
    }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [scope]);
  const more = async () => {
    if (!cursor || loading) return;
    setLoading(true); setError(false);
    try {
      const result = await listNotesBackups(scope, cursor);
      setBackups(current => [...current, ...result.backups]); setCursor(result.cursor);
    } catch { setError(true); } finally { setLoading(false); }
  };
  const inspect = async (backup: NotesCloudBackup) => {
    setLoading(true); setError(false); setPreview(null);
    try {
      const document = await readNotesBackup(scope, backup);
      setPreview({ backup, titles: document.notebooks.filter(notebook => notebook.purgedAt === undefined).map(notebook => notebook.title) });
    } catch { setError(true); } finally { setLoading(false); }
  };
  return <section className={s.form} aria-label={t.cloudHistory}>
    <h3>{t.cloudHistory}</h3><p className={s.formHint}>{t.cloudHistoryHint}</p>
    {loading && <p role="status">{t.loading}</p>}
    {error && <p role="alert">{t.cloudHistoryError}</p>}
    {!loading && !error && !backups.length && <p>{t.cloudHistoryEmpty}</p>}
    {[...backups].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(backup => <div key={`${backup.generation}:${backup.id}`}>
      <time dateTime={backup.createdAt}>{new Date(backup.createdAt).toLocaleString(language === 'ar' ? 'ar-SA' : 'en-GB')}</time>{' '}
      <button type="button" data-backup-id={backup.id} disabled={loading} onClick={() => { void inspect(backup); }}>{t.cloudPreview}</button>
    </div>)}
    {cursor && <button type="button" disabled={loading} onClick={() => { void more(); }}>{t.cloudHistoryMore}</button>}
    {preview && <div>
      <p>{t.cloudRestoreHint}</p>
      {preview.titles.length ? <ul>{preview.titles.map((title, index) => <li key={index}>{title}</li>)}</ul> : <p>{t.cloudHistoryEmpty}</p>}
      <button type="button" disabled={disabled || loading} onClick={() => { onRestore(preview.backup); setPreview(null); }}>{t.cloudRestore}</button>
    </div>}
  </section>;
}
