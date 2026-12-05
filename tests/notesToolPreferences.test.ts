import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyToolPreferences, mergeToolPreferences, patchToolPreferences, validToolPreferences } from '../src/lib/notes/toolPreferences';
import { emptyLibrary } from '../src/lib/notes/types';
import { mergeLibraries } from '../src/lib/notes/mergeCloudLibraries';
import { validateNotesLibrary } from '../src/lib/notes/storage';
import { bindNotesPreferences, readNotesPreferences, saveNotesPreferences, migrateNotesToolPreferences } from '../src/lib/notes/notesPreferences';

test('independent tool fields merge in both directions without overwriting one another', () => {
  const base = patchToolPreferences(undefined, { toolLooks: { pen: { color: '#111111', width: 2 } }, highlighter: { opacity: .5 } }, 10);
  const a = patchToolPreferences(base, { toolLooks: { pen: { color: '#aa0000' } } }, 20);
  const b = patchToolPreferences(base, { toolLooks: { pen: { width: 5 } } }, 21);
  const merged = mergeToolPreferences(a, b);
  assert.deepEqual(merged, mergeToolPreferences(b, a));
  const values = applyToolPreferences({}, merged) as any;
  assert.equal(values.toolLooks.pen.color, '#aa0000');
  assert.equal(values.toolLooks.pen.width, 5);
  assert.equal(values.highlighter.opacity, .5);
});

test('old clients and missing fields cannot erase a synced choice, even without an agreed base', () => {
  const current = { ...emptyLibrary(), toolPreferences: patchToolPreferences(undefined, { textSize: 31 }, 100) };
  for (const [local, remote] of [[current, emptyLibrary()], [emptyLibrary(), current]]) {
    const merged = mergeLibraries(null, local, remote);
    assert.deepEqual(merged.toolPreferences, current.toolPreferences);
    validateNotesLibrary(merged);
  }
  assert.deepEqual(mergeLibraries(current, emptyLibrary(), emptyLibrary()).toolPreferences, current.toolPreferences);
});

test('legacy migration is lower priority than existing cloud settings and idempotent', () => {
  const legacy = patchToolPreferences(undefined, { textSize: 22, toolLooks: { pen: { color: '#aa0000' } } }, 0);
  const cloud = patchToolPreferences(undefined, { textSize: 37 }, 50);
  const merged = mergeToolPreferences(legacy, cloud);
  assert.equal(merged?.textSize.value, 37);
  assert.deepEqual(mergeToolPreferences(merged, legacy), merged);
});

test('equal timestamps converge deterministically; explicit resets survive; device settings stay local', () => {
  const a = patchToolPreferences(undefined, { textSize: 30, colorPresets: { pen: [] }, appearance: 'dark', clockFormat: '12' }, 10);
  const b = patchToolPreferences(undefined, { textSize: 40 }, 10);
  assert.deepEqual(mergeToolPreferences(a, b), mergeToolPreferences(b, a));
  assert.deepEqual(a['colorPresets.pen'].value, []);
  assert.equal(a.appearance, undefined);
  assert.equal(a.clockFormat, undefined);
});

test('validation rejects corrupt values, unsafe paths and timestamps while old libraries remain valid', () => {
  validateNotesLibrary(emptyLibrary());
  assert.ok(validToolPreferences({ textSize: { value: 30, updatedAt: 1 } }));
  for (const record of [
    { textSize: { value: Infinity, updatedAt: 1 } },
    { textSize: { value: 30, updatedAt: -1 } },
    { 'toolLooks.constructor.polluted': { value: true, updatedAt: 1 } },
    { appearance: { value: 'dark', updatedAt: 1 } },
  ]) {
    assert.equal(validToolPreferences(record), false);
    assert.throws(() => validateNotesLibrary({ ...emptyLibrary(), toolPreferences: record }));
  }
  assert.equal(({} as any).polluted, undefined);
});

test('existing preferences migrate and new choices save through the library rather than a second device copy', () => {
  const storage = new Map<string, string>();
  const key = 'haven-notes-preferences:notes-preview-preferences';
  storage.set(key, JSON.stringify({ textSize: 26, toolLooks: { pen: { color: '#aa0000', width: 4 } }, clockFormat: '12' }));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  }, dispatchEvent: () => true } });
  let record = migrateNotesToolPreferences('notes-preview-preferences');
  const stop = bindNotesPreferences('notes-preview-preferences', {
    read: () => record,
    write: change => { record = patchToolPreferences(record, change, 100); return true; },
  });
  try {
    assert.equal(readNotesPreferences('notes-preview-preferences').textSize, 26);
    assert.equal(saveNotesPreferences('notes-preview-preferences', { textSize: 33 }), true);
    assert.equal(readNotesPreferences('notes-preview-preferences').textSize, 33);
    assert.equal(JSON.parse(storage.get(key)!).textSize, 26, 'the legacy copy is never updated with new synced choices');
    assert.equal(readNotesPreferences('notes-preview-preferences').clockFormat, '12');
    assert.equal(saveNotesPreferences('notes-preview-preferences', { clockFormat: '24' }), true);
    assert.equal(readNotesPreferences('notes-preview-preferences').textSize, 33);
    assert.equal(JSON.parse(storage.get(key)!).clockFormat, '24');
    const otherDevice = applyToolPreferences({}, mergeLibraries(null, { ...emptyLibrary(), toolPreferences: record }, emptyLibrary()).toolPreferences);
    assert.equal(otherDevice.textSize, 33);
  } finally {
    stop();
    if (original) Object.defineProperty(globalThis, 'window', original); else Reflect.deleteProperty(globalThis, 'window');
  }
});


test('reapplying the same choice neither changes its timestamp nor schedules a new snapshot', () => {
  const saved = patchToolPreferences(undefined, { textSize: 30 }, 20);
  assert.equal(patchToolPreferences(saved, { textSize: 30 }, 100), saved);
  assert.equal(saved.textSize.updatedAt, 20);
});
