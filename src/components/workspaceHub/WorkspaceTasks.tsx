"use client";

import { useState, type FormEvent } from "react";
import { Check, Plus } from "lucide-react";
import { useT } from "@/i18n";
import type { PlannerSource } from "@/components/Planner";
import type { PlannerNote } from "@/types";
import { EditingMarks, editorMarkColor } from "./EditingMarks";
import s from "./workspaceTasks.module.css";

export function WorkspaceTasks({ source }: { source: PlannerSource }) {
  const { t } = useT();
  const [title, setTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const newEditors = source.editing?.new;

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = title.trim();
    if (!text || adding || source.readOnly) return;
    setAdding(true);
    try {
      const result = await source.addPlannerNote({ week: 1, text, color: "#477680" });
      if (result.ok) setTitle("");
    } finally {
      setAdding(false);
    }
  }

  return <div className={s.board}>
    {!source.readOnly && <form className={s.add} onSubmit={add}
      style={{ borderColor: newEditors?.[0] ? editorMarkColor(newEditors[0]) : undefined }}>
      <EditingMarks editors={newEditors} />
      <label htmlFor="workspace-task">{t("workspaceTaskAdd")}</label>
      <div className={s.fields}>
        <input id="workspace-task" maxLength={300} value={title}
          onFocus={() => source.showEditing?.("new")}
          onChange={event => { setTitle(event.target.value); source.showEditing?.("new"); }} />
        <button type="submit" disabled={!title.trim() || adding}>
          <Plus size={16} aria-hidden />{t("workspaceTaskAdd")}
        </button>
      </div>
    </form>}
    <div className={s.columns}>
      {[false, true].map(done => <section className={s.column} key={String(done)}>
        <h2 className="font-display text-lg">{t(done ? "workspaceTasksDone" : "workspaceTasksOpen")}</h2>
        <ul>
          {source.planner.notes.filter(note => Boolean(note.done) === done).map(note => (
            <Task key={note.id} note={note} source={source} />
          ))}
        </ul>
      </section>)}
    </div>
  </div>;
}

function Task({ note, source }: { note: PlannerNote; source: PlannerSource }) {
  const { t } = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const editors = source.editing?.[note.id];
  const start = () => { setDraft(note.text); source.showEditing?.(note.id); };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft?.trim()) return;
    if (draft.trim() !== note.text) source.updatePlannerNote(note.id, { text: draft.trim() });
    setDraft(null);
  };
  return <li className={s.task} style={{ borderColor: editors?.[0] ? editorMarkColor(editors[0]) : undefined }}>
    <EditingMarks editors={editors} />
    {draft === null
      ? <p>{note.text}</p>
      : <form className={s.rename} onSubmit={save}>
          <input aria-label={t("edit")} value={draft} autoFocus maxLength={300}
            onChange={event => { setDraft(event.target.value); source.showEditing?.(note.id); }} />
          <div className={s.actions}>
            <button type="submit" disabled={!draft.trim()}>{t("save")}</button>
            <button type="button" onClick={() => setDraft(null)}>{t("cancel")}</button>
          </div>
        </form>}
    {!source.readOnly && draft === null && <div className={s.actions}>
      <button type="button" aria-pressed={Boolean(note.done)}
        onClick={() => source.updatePlannerNote(note.id, { done: !note.done })}>
        <Check size={16} aria-hidden />{t("plannerToggleDone")}
      </button>
      <button type="button" onClick={start}>{t("edit")}</button>
    </div>}
  </li>;
}
