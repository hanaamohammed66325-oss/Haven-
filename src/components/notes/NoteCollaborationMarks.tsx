import type { CSSProperties } from "react";
import type { SharedMember } from "@/lib/notes/sharedApi";
import type { SharedNoteEdit } from "@/lib/notes/sharedSession";
import type { NotePage } from "@/lib/notes/types";
import { selectionBounds } from "@/lib/notes/ink";
import { editorColor } from "@/components/workspaceHub/EditingMarks";
import s from "./noteCollaborationMarks.module.css";

export interface NoteCollaboration {
  members: readonly SharedMember[];
  edits: readonly SharedNoteEdit[];
}

export function NoteCollaborationMarks({ page, scale, selected, collaboration }: {
  page: NotePage; scale: number; selected: readonly string[]; collaboration?: NoteCollaboration;
}) {
  if (!collaboration || (!selected.length && !collaboration.edits.length)) return null;
  const marks = new Map<string, Set<string>>();
  const assign = (author: string, ids: readonly string[]) => {
    const existing = marks.get(author) ?? new Set<string>();
    ids.forEach(id => existing.add(id));
    marks.set(author, existing);
  };
  for (const edit of collaboration.edits) if (edit.pageId === page.id) assign(edit.userId, edit.ids);
  if (selected.length) {
    const ids = new Set(selected);
    for (const element of page.elements) if (ids.has(element.id) && element.createdBy) assign(element.createdBy, [element.id]);
  }
  return <div className={s.layer}>{[...marks].map(([author, ids]) => {
    const member = collaboration.members.find(person => person.userId === author);
    const bounds = selectionBounds(page.elements, [...ids]);
    if (!member || !bounds) return null;
    const x = Math.max(0, bounds.x * scale - 3);
    const y = Math.max(0, bounds.y * scale - 3);
    const width = Math.max(8, bounds.w * scale + 6);
    const height = Math.max(8, bounds.h * scale + 6);
    const insideLabel = y < 22;
    const labelLeft = Math.min(0, Math.max(0, page.width * scale - 145) - x);
    return <div className={s.mark} key={author} data-note-collaborator={author} style={{
      "--author-color": editorColor(author),
      left: x, top: y, width, height,
    } as CSSProperties}><bdi style={{ top: insideLabel ? 0 : -21, left: labelLeft }}>
      {member.username ? `@${member.username}` : member.name}
    </bdi></div>;
  })}</div>;
}
