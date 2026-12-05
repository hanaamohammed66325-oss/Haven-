export type WorkspacePane = 'page' | 'notes';
export type WorkspaceAxis = 'columns' | 'rows';

/** Keep both panes useful, including when an iPad's sidebar changes width. */
export function clampSplit(value: number, extent: number, axis: WorkspaceAxis): number {
  const minimum = Math.max(20, Math.min(45, (axis === 'rows' ? 170 : 260) / Math.max(1, extent) * 100));
  return Math.max(minimum, Math.min(100 - minimum, Number.isFinite(value) ? value : 50));
}

export function splitAtPointer(position: number, origin: number, extent: number, axis: WorkspaceAxis): number {
  return clampSplit((position - origin) / Math.max(1, extent) * 100, extent, axis);
}

export function isNotesPath(path: string | null): boolean {
  return !!path && /^\/notes(?:\/|$)/.test(path);
}

export function isSessionPath(path: string | null): boolean {
  return !!path && /^\/(?:pomodoro|study)(?:\/|$)/.test(path);
}
