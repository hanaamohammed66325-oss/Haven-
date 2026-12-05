/** Tool choices belong to the Notes library; missing older-device fields never delete them. */
export type ToolPreferenceRecord = Record<string, { value: unknown; updatedAt: number }>;
export const TOOL_PREFERENCE_KEYS = new Set([
  'selection', 'handwriting', 'ink', 'penProfiles', 'pencilInk', 'highlighter', 'shapeHold',
  'eraser', 'toolLooks', 'textSize', 'textFormatting', 'savedColors', 'colorPresets',
  'sizePresets', 'shapeAppearance', 'activeTool', 'preferredShape', 'selectionResolution', 'aspectLocked',
]);
const safePath = (path: string) => path.length < 180 && /^[a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*$/.test(path)
  && TOOL_PREFERENCE_KEYS.has(path.split('.')[0]) && !path.split('.').some(key => ['__proto__', 'constructor', 'prototype'].includes(key));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function validToolPreferences(value: unknown): value is ToolPreferenceRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= 500 && entries.every(([path, entry]) => {
    if (!safePath(path) || !entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const { value, updatedAt } = entry as ToolPreferenceRecord[string];
    if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) return false;
    const leaf = (v: unknown): boolean => v === null || typeof v === 'boolean' || typeof v === 'string' && v.length <= 10000
      || typeof v === 'number' && Number.isFinite(v) || Array.isArray(v) && v.length <= 100 && v.every(item => !Array.isArray(item) && leaf(item));
    return leaf(value);
  });
}

export function patchToolPreferences(current: ToolPreferenceRecord | undefined, changes: Record<string, unknown>, now: number): ToolPreferenceRecord {
  const next = { ...current };
  let changed = false;
  const visit = (path: string, value: unknown) => {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, child] of Object.entries(value)) visit(path + '.' + key, child);
    } else if (safePath(path) && value !== undefined && (!next[path] || !same(next[path].value, value))) {
      changed = true;
      next[path] = { value, updatedAt: Math.max(now, (next[path]?.updatedAt ?? -1) + 1) };
    }
  };
  for (const [key, value] of Object.entries(changes)) if (TOOL_PREFERENCE_KEYS.has(key)) visit(key, value);
  return changed || current === undefined ? next : current;
}

export function mergeToolPreferences(local: ToolPreferenceRecord | undefined, remote: ToolPreferenceRecord | undefined): ToolPreferenceRecord | undefined {
  if (!local && !remote) return undefined;
  const merged = { ...local };
  for (const [key, theirs] of Object.entries(remote ?? {})) {
    const mine = merged[key];
    if (!mine || theirs.updatedAt > mine.updatedAt || theirs.updatedAt === mine.updatedAt && JSON.stringify(theirs.value) > JSON.stringify(mine.value)) merged[key] = theirs;
  }
  return merged;
}

export function applyToolPreferences(saved: Record<string, unknown>, record: ToolPreferenceRecord | undefined): Record<string, unknown> {
  const result = JSON.parse(JSON.stringify(saved)) as Record<string, unknown>;
  for (const [path, entry] of Object.entries(record ?? {}).sort((a, b) => a[1].updatedAt - b[1].updatedAt)) {
    if (!safePath(path)) continue;
    const keys = path.split('.');
    let target = result;
    for (const key of keys.slice(0, -1)) {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
      target = target[key] as Record<string, unknown>;
    }
    target[keys[keys.length - 1]] = entry.value;
  }
  return result;
}
