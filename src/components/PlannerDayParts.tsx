"use client";

import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";
import { InteractionButton } from "@/components/motion/Interaction";
import { Check, X } from "@/components/motion/icons";
import { useT } from "@/i18n";
import type { TranslationKey } from "@/i18n/translations/en";
import { formatTime } from "@/lib/dates";
import type { PlannerNote } from "@/types";
import type { MutationResult } from "@/store";
import { EditingMarks, editorMarkColor, type EditorMark } from "./workspaceHub/EditingMarks";

export function PlannerDayGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 items-start">{children}</div>;
}

export function PlannerDayRow({
  day, date, active, activeStyle, backgroundImage, editors, children, onSelect, onFocus, onTyping, onAdd, animatedDraft,
}: {
  day: number;
  date?: string | null;
  active?: boolean;
  activeStyle?: CSSProperties;
  backgroundImage?: string;
  editors?: readonly EditorMark[];
  children?: ReactNode;
  onSelect?: () => void;
  onFocus?: () => void;
  onTyping?: () => void;
  onAdd?: (text: string) => void | Promise<MutationResult | void>;
  animatedDraft?: string;
}) {
  const { t } = useT();
  return <>
    <InteractionButton type="button" onClick={onSelect} className="text-[11px] leading-6 pt-0.5 text-start whitespace-nowrap"
      style={{ color: active ? "var(--color-primary)" : "var(--color-muted)", fontWeight: active ? 600 : 400 }}>
      {t(`day${day}` as TranslationKey)}
      {date && <span className="ms-1 opacity-60">{date}</span>}
    </InteractionButton>
    <div className="flex flex-wrap items-center gap-1.5 min-w-0 p-0.5 rounded-lg" data-planner-day-row={day}
      style={{ ...(active ? activeStyle : undefined), backgroundImage,
        outline: editors?.[0] ? `1px solid ${editorMarkColor(editors[0])}` : undefined }}>
      <EditingMarks editors={editors} />
      {children}
      <DayAddInput placeholder={t("plannerDayAdd")} onFocus={onFocus} onTyping={onTyping} onAdd={onAdd} animatedDraft={animatedDraft} />
    </div>
  </>;
}

export function PlannerNoteChip({ note: n, editors, canHaveTime, onToggleDone, onEdit, onDelete }: {
  note: Pick<PlannerNote, "text" | "color" | "done" | "tag" | "dueTime">;
  editors?: readonly EditorMark[];
  canHaveTime?: boolean;
  onToggleDone?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { t, lang } = useT();
  const done = !!n.done;
  return (
    <span
      className="group/note inline-flex flex-wrap items-center gap-1.5 rounded-lg px-2 py-1 text-xs max-w-full"
      style={{ background: `${n.color}1A`, border: `1px solid ${editors?.[0] ? editorMarkColor(editors[0]) : "transparent"}` }}
    >
      <EditingMarks editors={editors} />
      <InteractionButton
        type="button"
        onClick={(e) => { e.stopPropagation(); onToggleDone?.(); }}
        aria-label={t("plannerToggleDone")}
        aria-pressed={done}
        className="h-3.5 w-3.5 rounded-full shrink-0 inline-flex items-center justify-center transition-colors"
        style={done ? { background: n.color, border: `1px solid ${n.color}` } : { border: `1.5px solid ${n.color}` }}
      >
        {done && <Check size={9} color="#fff" strokeWidth={3} />}
      </InteractionButton>
      <span
        {...(n.tag === "tagDeadline" && n.dueTime ? { "data-tour": "planner-note" } : {})}
        onClick={(e) => { e.stopPropagation(); onEdit?.(); }}
        className="cursor-text truncate"
        style={{ color: "var(--color-ink)", textDecoration: done ? "line-through" : "none", opacity: done ? 0.5 : 1 }}
      >
        {n.text}
      </span>
      {canHaveTime && n.dueTime && (
        <span
          className="shrink-0 text-[10px]"
          style={{ color: "var(--color-muted)", textDecoration: done ? "line-through" : "none", opacity: done ? 0.5 : 1 }}
        >
          · {formatTime(n.dueTime, lang)}
        </span>
      )}
      <InteractionButton
        type="button"
        onClick={(e) => { e.stopPropagation(); onDelete?.(); }}
        // pointer-events-none until hover: on touch devices (no hover) this
        // inline X is invisible AND untappable, so tapping a chip can never
        // silently delete it — the item only leaves via the edit panel's
        // Delete button. Was the iPad "items disappear on tap" bug.
        className="opacity-0 pointer-events-none group-hover/note:opacity-100 group-hover/note:pointer-events-auto transition-opacity shrink-0"
        aria-label={t("delete")}
      >
        <X size={11} style={{ color: "var(--color-muted)" }} />
      </InteractionButton>
    </span>
  );
}

export function DayAddInput({
  placeholder,
  onFocus,
  onTyping,
  onAdd,
  animatedDraft,
}: {
  placeholder: string;
  onFocus?: () => void;
  onTyping?: () => void;
  onAdd?: (text: string) => void | Promise<MutationResult | void>;
  animatedDraft?: string;
}) {
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState(false);
  const submit = async () => {
    const text = draft.trim();
    if (!text || !onAdd) return;
    // Clear optimistically for a snappy feel, but restore the text (and flag the
    // field) if the save fails, so a dropped note is never silently lost.
    setDraft("");
    setFailed(false);
    const res = await onAdd(text);
    if (res && res.ok === false) {
      setDraft(text);
      setFailed(true);
    }
  };
  return (
    <input
      value={animatedDraft ?? draft}
      readOnly={animatedDraft !== undefined}
      onChange={(e) => {
        setDraft(e.target.value);
        onTyping?.();
        if (failed) setFailed(false);
      }}
      onFocus={onFocus}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter" && draft.trim()) void submit();
      }}
      placeholder={placeholder}
      className="flex-1 min-w-[70px] rounded-lg border px-2 py-1 text-xs outline-none transition-colors focus:border-[var(--color-primary)]"
      style={{ borderColor: failed ? "var(--color-danger)" : "var(--color-border)", background: "transparent", color: "var(--color-ink)" }}
    />
  );
}
