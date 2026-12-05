'use client';

import { useEffect, useRef, useState } from 'react';
import { BookOpen, Download, Pencil, Plus } from 'lucide-react';
import { collectionEntries, courseCollection, createCourseCollection, saveHighlightGroup } from '@/lib/notes/studyOrganisation';
import { type NotesLibrary, newId, newNotebook } from '@/lib/notes/types';
import { exportHighlightReviewPdf, type ReviewEntry } from '@/lib/notes/highlightReview';
import { importPdf } from '@/lib/notes/media';
import { reorderHighlightEntries } from '@/lib/notes/highlights';
import { HighlightList } from './StudyHighlights';
import { HighlightReview } from './HighlightReview';
import { NoteColorButton } from './NoteColorPicker';
import s from './studyOrganisation.module.css';

export function CourseHighlights({ library, courseId, courseName, scope, language, readOnly, darkMode, initialGroupId, onChange, onSource }: {
  library: NotesLibrary; courseId: string; courseName: string; scope: string; language: 'ar' | 'en';
  readOnly: boolean; darkMode?: boolean | 'black'; initialGroupId?: string;
  onChange: (change: (library: NotesLibrary) => NotesLibrary) => void; onSource: (entry: ReviewEntry) => void;
}) {
  const ar = language === 'ar';
  const collection = courseCollection(library, courseId);
  const [groupId, setGroupId] = useState(initialGroupId ?? collection?.activeGroupId ?? '');
  const [draft, setDraft] = useState<{ id?: string; title: string; color: string } | null>(null);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const operation = useRef(0);
  useEffect(() => { if (initialGroupId) setGroupId(initialGroupId); }, [initialGroupId]);
  useEffect(() => () => { operation.current++; }, [scope, courseId]);
  const groups = collection?.groups.filter(group => !group.deletedAt) ?? [];
  const selected = groups.find(group => group.id === groupId);
  const entries = collection ? collectionEntries(library, collection, selected?.id) : [];
  const title = selected?.title ?? collection?.title ?? (ar ? `تحديدات ${courseName}` : `${courseName} highlights`);

  const saveSnapshot = async () => {
    if (busy || readOnly || !entries.length) return;
    const ticket = ++operation.current;
    const current = () => operation.current === ticket;
    setBusy(true); setError(false);
    try {
      const folder = library.folders.find(item => item.courseId === courseId);
      if (!folder) throw Error('missing_course');
      const blob = await exportHighlightReviewPdf(scope, entries, language, () => {}, current, title);
      if (!current()) return;
      const pages = await importPdf(scope, new File([blob], `${title}.pdf`, { type: 'application/pdf' }));
      if (!current()) return;
      const note = { ...newNotebook(ar ? `${title} (نسخة PDF)` : `${title} (PDF snapshot)`, folder.id), pages };
      onChange(old => ({ ...old, notebooks: [...old.notebooks, note] }));
    } catch { if (current()) setError(true); }
    finally { if (current()) setBusy(false); }
  };

  return <section className={s.panel} dir={ar ? 'rtl' : 'ltr'} data-course-highlights={courseId}
    data-notes-theme={darkMode ? 'dark' : 'light'} data-notes-appearance={darkMode === 'black' ? 'black' : undefined}>
    {!collection ? <div className={s.row}>
      <button type="button" disabled={readOnly} onClick={() => onChange(old => createCourseCollection(old, courseId, title))}>
        <Plus size={16} />{ar ? 'إنشاء ملف التحديدات' : 'Create highlight file'}
      </button>
    </div> : <>
      <label>{ar ? 'اسم الملف' : 'File name'}<input maxLength={100} defaultValue={collection.title} disabled={readOnly}
        onBlur={event => {
          const nextTitle = event.target.value.trim();
          if (nextTitle && nextTitle !== collection.title) onChange(old => ({
            ...old, highlightCollections: old.highlightCollections?.map(item => item.id === collection.id ? { ...item, title: nextTitle, updatedAt: Date.now() } : item),
          }));
        }} /></label>
      <div className={s.groupPicker}>
        <label>{ar ? 'المجموعة' : 'Group'}
          <select value={selected?.id ?? ''} onChange={event => { setGroupId(event.target.value); setDraft(null); }}>
            <option value="">{ar ? 'جميع المجموعات' : 'All groups'}</option>
            {groups.map(group => <option key={group.id} value={group.id}>{group.title}</option>)}
          </select>
        </label>
        {!readOnly && <div className={s.row}>
          <button type="button" onClick={() => setDraft({ title: '', color: '#477680' })}><Plus size={16} />{ar ? 'مجموعة جديدة' : 'New group'}</button>
          {selected && <button type="button" onClick={() => setDraft({ id: selected.id, title: selected.title, color: selected.color })}>
            <Pencil size={15} />{ar ? 'تعديل المجموعة' : 'Edit group'}
          </button>}
        </div>}
      </div>
      {draft && !readOnly && <form className={s.group} onSubmit={event => {
        event.preventDefault();
        if (!draft.title.trim()) return;
        const id = draft.id ?? newId();
        onChange(old => saveHighlightGroup(old, collection.id, draft.title, draft.color, id));
        setGroupId(id); setDraft(null);
      }}>
        <label>{ar ? 'اسم المجموعة' : 'Group name'}<input autoFocus maxLength={80} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <div className={s.row}>
          <span className={s.groupColor} style={{ background: draft.color }} aria-hidden="true" />
          <NoteColorButton label={ar ? 'لون المجموعة' : 'Group color'} language={language} value={draft.color}
            onChange={color => setDraft(current => current && { ...current, color })} />
          <button type="submit" disabled={!draft.title.trim()}>{ar ? 'حفظ المجموعة' : 'Save group'}</button>
          <button type="button" onClick={() => setDraft(null)}>{ar ? 'إلغاء' : 'Cancel'}</button>
        </div>
      </form>}
      <div className={`${s.row} ${s.reviewTools}`}>
        <button type="button" className={s.primary} disabled={!entries.length} onClick={() => setReview(true)}>
          <BookOpen size={16} />{ar ? 'فتح ملف المراجعة' : 'Open review'}
        </button>
        {!readOnly && <button type="button" disabled={busy || !entries.length} onClick={() => void saveSnapshot()}>
          <Download size={16} />{busy ? (ar ? 'جارٍ إعداد النسخة…' : 'Preparing snapshot…') : (ar ? 'حفظ نسخة PDF في المقرر' : 'Save PDF to course')}
        </button>}
      </div>
      {error && <p role="alert" className={s.error}>{ar ? 'تعذّر حفظ نسخة PDF. يرجى المحاولة مجددًا.' : 'Could not save the PDF snapshot. Please try again.'}</p>}
      <HighlightList entries={entries} scope={scope} language={language} collection locked={readOnly} reviewButton={false} onOpen={onSource}
        onOrder={ordered => { if (!readOnly) onChange(old => ({ ...old, notebooks: reorderHighlightEntries(old.notebooks, ordered, 'collectionOrder') })); }} />
      <HighlightReview open={review} entries={entries} scope={scope} language={language} darkMode={darkMode ?? false} title={title} onClose={() => setReview(false)} onSource={onSource} />
    </>}
  </section>;
}
