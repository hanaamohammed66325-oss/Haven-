import type { CSSProperties } from "react";
import type { PlannerEditorSignal } from "@/lib/plannerRoom";
import styles from "./editingMarks.module.css";

export type EditorMark = PlannerEditorSignal & { color?: string };
export type EditingByTarget = Readonly<Record<string, readonly EditorMark[]>>;

export function editorColorAt(index: number): string {
  const hue = Math.round((25 + index * 137.508) % 360);
  return `hsl(${hue} 58% 30%)`;
}

export function editorColor(userId: string): string {
  let hue = 0;
  for (const letter of userId) hue = (hue * 31 + letter.charCodeAt(0)) % 360;
  return `hsl(${hue} 52% 41%)`;
}

export function editorMarkColor(mark: EditorMark): string {
  return mark.color ?? editorColor(mark.userId);
}

export function EditingMarks({ editors }: { editors?: readonly EditorMark[] }) {
  if (!editors?.length) return null;
  return <span className={styles.editors} aria-live="off">{editors.map(editor => (
    <bdi key={editor.userId} style={{ "--editor-color": editorMarkColor(editor) } as CSSProperties}>
      {editor.username}
    </bdi>
  ))}</span>;
}
