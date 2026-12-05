'use client';
import { useState } from 'react';
import type { Course } from '@/types';
import { newId, type DocumentStudyCoverage, type Notebook } from '@/lib/notes/types';
import { coveredPageIds, pageSelectionLabel, parsePageSelection } from '@/lib/notes/studyOrganisation';
import s from './studyOrganisation.module.css';

export function StudyCoverage({ note, course, language, value, options, onChange, onValidityChange }: {
  note: Notebook; course: Course | undefined; language: 'ar' | 'en'; value: DocumentStudyCoverage[];
  onValidityChange?: (valid: boolean) => void; options: DocumentStudyCoverage[]; onChange: (value: DocumentStudyCoverage[]) => void;
}) {
  const ar = language === 'ar', [custom, setCustom] = useState(''), [selected, setSelected] = useState(''), [error, setError] = useState('');
  const labels = ar ? { title:'محتوى الاختبارات', hint:'يمكن أن يشمل الملف أكثر من اختبار. حدّد الصفحات المشمولة واستبعد الشرائح غير المطلوبة.', choose:'اختر اختبارًا من المقرر', custom:'اسم اختبار أو تصنيف مخصص', add:'إضافة النطاق', all:'الملف كاملًا', pages:'صفحات محددة', include:'الصفحات المشمولة', exclude:'الصفحات المستبعدة', range:'مثال: 1–10، 15، 20–24', invalid:'يرجى إدخال أرقام صفحات أو نطاقات صحيحة من هذا الملف.', empty:'اختر صفحة مشمولة واحدة على الأقل.', remove:'إزالة النطاق', missing:'اربط الملف بمجلد مقرر أولًا لاختيار الاختبارات.', count:'الصفحات المشمولة:' } : { title:'Exam coverage', hint:'A file can belong to more than one exam. Choose included pages and exclude slides that are not required.', choose:'Choose a course assessment', custom:'Custom exam or category name', add:'Add coverage', all:'Entire document', pages:'Selected pages', include:'Included pages', exclude:'Excluded pages', range:'For example: 1–10, 15, 20–24', invalid:'Enter valid page numbers or ranges from this document.', empty:'Include at least one page.', remove:'Remove coverage', missing:'Move this file into a course folder to choose assessments.', count:'Included pages:' };
  const items = new Map<string, { id: string; name: string; componentId?: string; type: DocumentStudyCoverage['type'] }>();
  for (const component of course?.components ?? []) items.set(`component:${component.id}`, { id:`component:${component.id}`, name:component.name, componentId:component.id, type:component.type });
  for (const item of options) if (!item.deletedAt && item.courseId === course?.id && !items.has(item.id)) items.set(item.id, item);
  const reportError = (error: string) => { setError(error); onValidityChange?.(!error); };
  const set = (id: string, patch: Partial<DocumentStudyCoverage>) => { reportError(''); onChange(value.map(item => item.id === id ? { ...item, ...patch, updatedAt:Date.now() } : item)); };
  return <section className={`${s.panel} ${s.coverage}`} dir={ar?'rtl':'ltr'} aria-label={labels.title}>
    <strong>{labels.title}</strong><p className={s.muted}>{course ? labels.hint : labels.missing}</p>
    {course && <>
      <div className={s.row}><label className={s.grow}>{labels.choose}<select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">—</option>{[...items.values()].map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      <label>{labels.custom}<input maxLength={80} value={custom} onChange={e=>setCustom(e.target.value)} /></label>
      <div className={s.row}><button type="button" disabled={!custom.trim() && !selected} onClick={()=>{
        const chosen=custom.trim() ? {id:newId(),name:custom.trim(),type:'custom' as const} : items.get(selected);
        if (!chosen || value.some(item => item.id === chosen.id && !item.deletedAt)) return;
        const entry:DocumentStudyCoverage={...chosen,courseId:course.id,mode:'all',pageIds:[],excludedPageIds:[],updatedAt:Date.now(),deletedAt:null};
        onChange([...value.filter(item=>item.id!==entry.id),entry]);reportError('');setCustom('');setSelected('');
      }}>{labels.add}</button></div>
    </>}
    {value.filter(item=>!item.deletedAt).map(item=><CoverageRow key={item.id} note={note} item={{ ...item, name: course?.components.find(component => component.id === item.componentId)?.name ?? item.name }} labels={labels} language={language} onChange={patch=>set(item.id,patch)} onError={reportError} />)}
    {error && <p className={s.error} role="alert">{error}</p>}
  </section>;
}

function CoverageRow({ note,item,labels,language,onChange,onError }: {
  note:Notebook;item:DocumentStudyCoverage; labels:Record<string,string>;language:'ar'|'en';
  onChange:(patch:Partial<DocumentStudyCoverage>)=>void;onError:(error:string)=>void;
}) {
  const [include,setInclude]=useState(()=>pageSelectionLabel(item.pageIds,note));
  const [exclude,setExclude]=useState(()=>pageSelectionLabel(item.excludedPageIds,note));
  const commit=(raw:string,excluded:boolean)=>{
    const ids=parsePageSelection(raw,note);if(ids===null){onError(labels.invalid);return;}
    const patch=excluded?{excludedPageIds:ids}:{pageIds:ids};
    if(!coveredPageIds(note,{...item,...patch}).length){onError(labels.empty);return;}
    onError('');onChange(patch);
  };
  return <div className={s.group}><strong>{item.name}</strong>
    <div className={s.row}><button type="button" aria-pressed={item.mode==='all'} onClick={()=>onChange({mode:'all'})}>{labels.all}</button><button type="button" aria-pressed={item.mode==='pages'} onClick={()=>{const ids=item.pageIds.length?item.pageIds:note.pages.map(p=>p.id);onChange({mode:'pages',pageIds:ids});setInclude(pageSelectionLabel(ids,note));}}>{labels.pages}</button></div>
    {item.mode==='pages'&&<label>{labels.include}<input dir="ltr" inputMode="text" value={include} placeholder={labels.range} onChange={e=>setInclude(e.target.value)} onBlur={()=>commit(include,false)} /></label>}
    <label>{labels.exclude}<input dir="ltr" inputMode="text" value={exclude} placeholder={labels.range} onChange={e=>setExclude(e.target.value)} onBlur={()=>commit(exclude,true)} /></label>
    <p className={`${s.muted} ${s.summary}`}>{labels.count} {new Intl.NumberFormat(language).format(coveredPageIds(note,item).length)} / {new Intl.NumberFormat(language).format(note.pages.length)}</p>
    <div className={s.row}><button type="button" onClick={()=>onChange({deletedAt:Date.now()})}>{labels.remove}</button></div>
  </div>;
}
