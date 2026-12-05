/**
 * Typed entry points for the shared-notebook operations in sharedOpsCore.js,
 * which the Cloudflare Worker runs too. See that file for the rules.
 */
import type { Notebook, NoteElement, NotePage } from './types';
import * as core from './sharedOpsCore.js';

export type SharedPageProps = Omit<NotePage, 'elements'>;
export type SharedMeta = Partial<Pick<Notebook, 'title' | 'color' | 'cover' | 'kind'>>;
export type SharedOp =
  | { t: 'meta'; meta: SharedMeta }
  | { t: 'page'; page: SharedPageProps; after: string | null }
  | { t: 'pageOrder'; ids: string[] }
  | { t: 'pageTrash'; id: string; index: number; deletedAt: number }
  | { t: 'pageRestore'; id: string; index: number }
  | { t: 'pagePurge'; id: string; purgedAt: number }
  | { t: 'el'; page: string; el: NoteElement; after: string | null }
  | { t: 'elDel'; page: string; id: string }
  | { t: 'elOrder'; page: string; ids: string[] };

/** What the editor keeps for undo: whole pages and the page trash. */
export interface HistorySnapshot { pages: NotePage[]; pageTrash?: Notebook['pageTrash'] }

// The core is plain JavaScript; its inferred types are looser than these, so each call is typed here once.
const js = core as unknown as {
  diffNotebooks(prev: Notebook, next: Notebook, now?: number): SharedOp[];
  applyOps(note: Notebook, ops: readonly SharedOp[], author?: string): Notebook;
  validOp(op: unknown): boolean;
  validSharedNotebook(note: unknown): boolean;
  notebookAssetIds(note: Notebook): string[];
  opAssetIds(ops: readonly SharedOp[]): string[];
  notebookMeta(note: Notebook): SharedMeta;
};
export const diffNotebooks = (prev: Notebook, next: Notebook, now?: number): SharedOp[] => js.diffNotebooks(prev, next, now);
export const applyOps = (note: Notebook, ops: readonly SharedOp[], author?: string): Notebook => js.applyOps(note, ops, author);
export const validOp = (op: unknown): op is SharedOp => js.validOp(op);
export const validSharedNotebook = (note: unknown): note is Notebook => js.validSharedNotebook(note);
export const notebookAssetIds = (note: Notebook): string[] => js.notebookAssetIds(note);
export const opAssetIds = (ops: readonly SharedOp[]): string[] => js.opAssetIds(ops);
export const notebookMeta = (note: Notebook): SharedMeta => js.notebookMeta(note);

function historyElement(snapshot: HistorySnapshot, pageId: string, elementId: string) {
  const page = snapshot.pages.find(item => item.id === pageId)
    ?? snapshot.pageTrash?.find(entry => entry.page.id === pageId)?.page;
  return page?.elements.find(element => element.id === elementId);
}

/**
 * Undo in a shared notebook: a change that arrived from someone else is carried
 * into every saved undo step, so undoing restores only this member's own work and
 * never takes back another member's lines.
 */
export function rebaseHistory(entry: HistorySnapshot, before: Notebook, after: Notebook): HistorySnapshot {
  const ops = diffNotebooks(before, after).flatMap(op => {
    if (op.t === 'meta') return [];
    if (op.t !== 'el' || !op.el.createdBy) return [op];
    const prior = historyElement(before, op.page, op.el.id);
    if (!prior || prior.createdBy === op.el.createdBy) return [op];
    const { createdBy: _previous, ...previousInk } = prior;
    const { createdBy, ...currentInk } = op.el;
    if (JSON.stringify(previousInk) !== JSON.stringify(currentInk)) return [op];
    // A server acknowledgement identifies existing ink. It must never put
    // that ink back into earlier undo steps or replace older geometry.
    const history = historyElement(entry, op.page, op.el.id);
    return history ? [{ ...op, el: { ...history, createdBy } }] : [];
  });
  if (!ops.length) return entry;
  const rebased = applyOps({ ...before, pages: entry.pages, pageTrash: entry.pageTrash }, ops);
  return { pages: rebased.pages, pageTrash: rebased.pageTrash };
}
