import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newNotebook, newPage, type NotesLibrary } from '../src/lib/notes/types';
import { highlightEntries, highlightPath, copyHighlights, saveHighlightMetadata, reorderHighlightEntries, highlightEntryKey, regionHighlightPoints, replaceHighlight, type StudyHighlight } from '../src/lib/notes/highlights';
import { mergeLibraries } from '../src/lib/notes/mergeCloudLibraries';
import { fitReviewImage } from '../src/lib/notes/highlightReview';
import { validateNotesLibrary } from '../src/lib/notes/storage';
import { rotateNotePage } from '../src/lib/notes/pageActions';

const highlight = (id: string, updatedAt = 1): StudyHighlight => ({ id, category: 'Midterm', title: 'Definition', color: '#477680', points: regionHighlightPoints({ x: 40, y: 100, w: 200, h: 50 }), order: 1, collectionOrder: 1, updatedAt });
const library = (): NotesLibrary => ({ schema: 1, revision: 0, folders: [], notebooks: [{ ...newNotebook('Notes'), id: 'book', pages: [{ ...newPage(), id: 'page' }] }] });

test('cross-device additions and edits to separate highlights survive the same page merge', () => {
  const base = library(), local = structuredClone(base), remote = structuredClone(base);
  local.notebooks[0].pages[0].highlights = [highlight('local')];
  remote.notebooks[0].pages[0].highlights = [highlight('remote')];
  const merged = mergeLibraries(base, local, remote);
  assert.deepEqual(new Set(highlightEntries(merged.notebooks).map(e => e.highlight.id)), new Set(['local', 'remote']));
  assert.deepEqual(highlightEntries(mergeLibraries(base, merged, remote).notebooks).map(e => e.highlight.id).sort(), ['local', 'remote']);
});
test('a deleted highlight is not resurrected by an older offline edit', () => {
  const base = library(); base.notebooks[0].pages[0].highlights = [highlight('one')];
  const local = structuredClone(base), remote = structuredClone(base);
  local.notebooks[0].pages[0].highlights = [{ ...highlight('one', 20), deletedAt: 20 }];
  remote.notebooks[0].pages[0].highlights = [{ ...highlight('one', 10), title: 'Offline edit' }];
  assert.equal(highlightEntries(mergeLibraries(base, local, remote).notebooks).length, 0);
});
test('page rotation preserves exact highlight regions through four turns', () => {
  const item = { ...highlight('one'), regions: [[{ x: 40, y: 100 }, { x: 140, y: 100 }, { x: 140, y: 120 }]] };
  let page = replaceHighlight(newPage(), item); const original = structuredClone(page);
  for (let i = 0; i < 4; i++) page = rotateNotePage(page, 'clockwise');
  page.highlights![0].points.forEach((p, i) => { assert.ok(Math.abs(p.x - original.highlights![0].points[i].x) < 1e-8); assert.ok(Math.abs(p.y - original.highlights![0].points[i].y) < 1e-8); });
  assert.deepEqual(page.highlights![0].regions, original.highlights![0].regions);
  assert.equal(highlightPath(item), highlightPath(item));
});
test('replacing highlight metadata leaves original page content intact and collection order independent', () => {
  const page = newPage(), item = highlight('one'); const next = replaceHighlight(page, item);
  const changed = replaceHighlight(next, { ...item, title: 'Renamed', order: 5 });
  assert.equal(changed.elements, page.elements); assert.equal(changed.highlights?.length, 1);
  assert.equal(changed.highlights?.[0].collectionOrder, 1); assert.equal(changed.highlights?.[0].order, 5);
});

test('highlight metadata validates before storage; corrupt geometry cannot reach rendering', () => {
  const value = library(); value.notebooks[0].pages[0].highlights = [highlight('one')];
  assert.doesNotThrow(() => validateNotesLibrary(value));
  value.notebooks[0].pages[0].highlights[0].points[0].x = Number.NaN;
  assert.throws(() => validateNotesLibrary(value));
});

test('copied highlights have independent identities and geometry; tombstones stay out of copies', () => {
  const original = [highlight('one'), { ...highlight('deleted'), deletedAt: 1 }];
  const copied = copyHighlights(original)!;
  assert.equal(copied.length, 1); assert.notEqual(copied[0].id, original[0].id);
  copied[0].points[0].x = 999; assert.notEqual(original[0].points[0].x, 999);
});

test('metadata editing uses rotated live geometry and current ordering, not an old detail snapshot', () => {
  const draft = highlight('one'), page = replaceHighlight(newPage(), draft);
  const rotated = rotateNotePage(page, 'clockwise');
  rotated.highlights![0] = { ...rotated.highlights![0], order: 99, collectionOrder: 123 };
  const saved = saveHighlightMetadata(rotated, draft, { category: 'Final', title: 'New title', color: '#b8975a' });
  assert.deepEqual(saved.highlights![0].points, rotated.highlights![0].points);
  assert.equal(saved.highlights![0].order, 99); assert.equal(saved.highlights![0].collectionOrder, 123);
  assert.equal(saved.highlights![0].title, 'New title');
});

test('saving an existing draft cannot resurrect a deleted highlight, while explicit new creation works', () => {
  const draft = highlight('one'), empty = newPage(), value = { category: draft.category, title: 'Edit', color: draft.color };
  assert.equal(saveHighlightMetadata(empty, draft, value), empty);
  const deleted = replaceHighlight(empty, { ...draft, deletedAt: 5 });
  assert.equal(saveHighlightMetadata(deleted, draft, value), deleted);
  assert.equal(saveHighlightMetadata(empty, draft, value, true).highlights?.length, 1);
});

test('filtered notebook and collection reordering preserve hidden category slots', () => {
  for (const field of ['order', 'collectionOrder'] as const) {
    const value = library();
    value.notebooks[0].pages[0].highlights = [0,1,2,3].map(i => ({ ...highlight(`h${i}`), category: i % 2 ? 'B' : 'A', order: 100 + i * 100, collectionOrder: 100 + i * 100 }));
    const entries = highlightEntries(value.notebooks), filtered = [entries[2], entries[0]];
    const next = reorderHighlightEntries(value.notebooks, filtered, field);
    assert.deepEqual(highlightEntries(next).sort((a,b) => a.highlight[field] - b.highlight[field]).map(e=>e.highlight.id), ['h2','h1','h0','h3']);
    assert.equal(next[0].pages[0].highlights![1], value.notebooks[0].pages[0].highlights![1]);
  }
});

test('legacy duplicate IDs in separate notebooks use distinct collection identities and order updates', () => {
  const one = library().notebooks[0], two = { ...one, id: 'copy', pages: one.pages.map(p => ({ ...p, id: 'copy-page' })) };
  one.pages[0].highlights = [highlight('same')];
  two.pages[0].highlights = [{ ...highlight('same'), collectionOrder: 2 }];
  const entries = highlightEntries([one,two]); assert.notEqual(highlightEntryKey(entries[0]), highlightEntryKey(entries[1]));
  const next = reorderHighlightEntries([one,two], [entries[1],entries[0]], 'collectionOrder');
  assert.equal(next[0].pages[0].highlights![0].collectionOrder, 2); assert.equal(next[1].pages[0].highlights![0].collectionOrder, 1);
});

test('collection ordering leaves locked notebooks untouched', () => {
  const value = library(), locked = { ...value.notebooks[0], id: 'locked', documentSettings: { locked: true } };
  value.notebooks[0].pages[0].highlights = [highlight('one')];
  const next = reorderHighlightEntries([value.notebooks[0],locked as typeof value.notebooks[0]], highlightEntries([value.notebooks[0],locked as typeof value.notebooks[0]]).reverse(), 'collectionOrder');
  assert.equal(next[1], locked);
});

test('PDF pagination moves a whole image to a fresh page and scales a tall image proportionally', () => {
  for (const [width, height] of [[800, 5000], [4000, 500], [400, 500]]) {
    const image = fitReviewImage(width, height, 507, 50, 686);
    assert.equal(image.nextPage, true);
    assert.ok(image.width <= 507 && image.height <= 686);
    assert.ok(Math.abs(image.width / image.height - width / height) < .001);
    assert.equal(fitReviewImage(width, height, 507, 686, 686).nextPage, false);
  }
  assert.equal(fitReviewImage(300, 100, 507, 75, 686).nextPage, false);
  assert.throws(() => fitReviewImage(100, 0, 20, 40, 600));
});


test('all three paint textures are stable, distinct, and backward-compatible', async () => {
  const { highlightPaint, highlightRegionPath, HIGHLIGHT_STYLES } = await import('../src/lib/notes/highlights.ts');
  const item = highlight('paint');
  const paints = HIGHLIGHT_STYLES.map(style => highlightPaint({ ...item, style }));
  paints.forEach((paint, index) => {
    assert.deepEqual(paint, highlightPaint({ ...item, style: HIGHLIGHT_STYLES[index] }));
    assert.ok(paint.every(layer => layer.opacity > 0 && layer.opacity < .35 && !/NaN|Infinity/.test(layer.path)));
  });
  assert.equal(new Set(paints.map(paint => JSON.stringify(paint))).size, 3);
  assert.equal(highlightPaint(item)[0].path, highlightPath(item));
  assert.equal(highlightRegionPath({ ...item, style: 'chalk' }), highlightRegionPath({ ...item, style: 'soft' }));
});

test('texture validation, rotation and copying retain the selected style', () => {
  const value = library();
  for (const style of ['chalk','brush','soft'] as const) {
    const item = { ...highlight('style'), style }; value.notebooks[0].pages[0].highlights = [item];
    assert.doesNotThrow(() => validateNotesLibrary(value));
    assert.equal(copyHighlights([item])![0].style, style);
    assert.equal(rotateNotePage(value.notebooks[0].pages[0], 'clockwise').highlights![0].style, style);
  }
  (value.notebooks[0].pages[0].highlights![0] as unknown as {style:string}).style = 'unsupported';
  assert.throws(() => validateNotesLibrary(value));
});

test('older clients cannot clear texture, and a newer explicit style wins across sync', () => {
  const base = library(); base.notebooks[0].pages[0].highlights = [{ ...highlight('style'), style: 'chalk' }];
  const local = structuredClone(base), remote = structuredClone(base);
  remote.notebooks[0].pages[0].highlights = [{ ...highlight('style', 30), title: 'Older client edit' }];
  for (const [a,b] of [[local,remote],[remote,local]]) {
    const merged = highlightEntries(mergeLibraries(base,a,b).notebooks)[0].highlight;
    assert.equal(merged.style,'chalk'); assert.equal(merged.title,'Older client edit');
  }
  remote.notebooks[0].pages[0].highlights![0].style='soft';
  assert.equal(highlightEntries(mergeLibraries(base,local,remote).notebooks)[0].highlight.style,'soft');
});

test('resize transforms all text regions together, clamps handles, and preserves live metadata', async () => {
  const { resizeHighlight, highlightBounds, highlightResizeBounds, saveHighlightGeometry } = await import('../src/lib/notes/highlights.ts');
  const item = { ...highlight('size'), style: 'brush' as const, regions: [highlight('size').points.map(p=>({...p}))] };
  const from=highlightBounds(item.points), target={x:20,y:30,w:from.w*2,h:from.h*.5};
  const resized=resizeHighlight(item,target);
  assert.deepEqual(highlightBounds(resized.points),target); assert.deepEqual(resized.regions![0],resized.points);
  assert.deepEqual(highlightBounds(item.points),from); assert.equal(resized.style,'brush');
  const clamped=highlightResizeBounds(from,'se',1e5,1e5,794,1123);
  assert.equal(clamped.x+clamped.w,794); assert.equal(clamped.y+clamped.h,1123);
  const inverted=highlightResizeBounds(from,'nw',1e5,1e5,794,1123);
  assert.ok(inverted.w>0 && inverted.h>0);
  const page=replaceHighlight(newPage(),{...item,title:'Live title',style:'soft'});
  const saved=saveHighlightGeometry(page,resized);
  assert.equal(saved.elements,page.elements); assert.equal(saved.highlights![0].title,'Live title'); assert.equal(saved.highlights![0].style,'soft');
  assert.deepEqual(saved.highlights![0].points,resized.points);
  assert.equal(saveHighlightGeometry(newPage(),resized).highlights,undefined);
  const deleted=replaceHighlight(newPage(),{...item,deletedAt:10}); assert.equal(saveHighlightGeometry(deleted,resized),deleted);
});


test('a legacy metadata form cannot erase a style received while the form is open', () => {
  const draft=highlight('legacy'), page=replaceHighlight(newPage(),{...draft,style:'chalk'});
  const saved=saveHighlightMetadata(page,draft,{category:draft.category,title:'Renamed',color:draft.color,style:undefined});
  assert.equal(saved.highlights![0].style,'chalk');
});


test('brush has one connected rectangular body, with short bristles rather than detached scratches', async () => {
  const {highlightPaint,highlightRegionPath,highlightBounds}=await import('../src/lib/notes/highlights.ts');
  for (const [w,h] of [[300,60],[620,360],[95,18]]) {
    const item={...highlight('brush'),style:'brush' as const,points:regionHighlightPoints({x:10,y:20,w,h})};
    const layers=highlightPaint(item);assert.equal(layers.length,1);
    assert.equal((layers[0].path.match(/M/g)||[]).length,1,'no separate painted scratch polygons');
    const points=[...layers[0].path.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(m=>({x:Number(m[1]),y:Number(m[2])}));
    const bounds=highlightBounds(points);assert.ok(bounds.w>=w*.93 && bounds.h>=h*.94);
    assert.ok(points.every(p=>p.x>=10 && p.x<=10+w && p.y>=20 && p.y<=20+h));
    const middle=points.filter(p=>p.y>20+h*.08 && p.y<20+h*.92);
    assert.ok(middle.every(p=>p.x<=20 || p.x>=w),'bristles confined to the ends, at most ten page units deep');
    assert.equal(highlightRegionPath(item),`M10,20 L${10+w},20 L${10+w},${20+h} L10,${20+h} Z`);
  }
});

test('brush regularizes legacy freehand coverage without mutating saved points or other textures', async () => {
  const {highlightRegionPath}=await import('../src/lib/notes/highlights.ts');
  const points=[{x:10,y:20},{x:130,y:10},{x:210,y:30},{x:195,y:80},{x:80,y:70},{x:5,y:60}];
  const item={...highlight('legacy'),points}, original=structuredClone(item);
  assert.equal(highlightRegionPath({...item,style:'brush'}),'M5,10 L210,10 L210,80 L5,80 Z');
  assert.equal(highlightRegionPath({...item,style:'chalk'}),highlightRegionPath({...item,style:'soft'}));
  assert.match(highlightRegionPath({...item,style:'chalk'}),/^M10,20 L130,10/);
  assert.deepEqual(item,original);
  const lines={...item,style:'brush' as const,regions:[regionHighlightPoints({x:10,y:20,w:100,h:10}),regionHighlightPoints({x:10,y:40,w:70,h:10})]};
  assert.equal((highlightRegionPath(lines).match(/M/g)||[]).length,2,'text lines stay separate');
});

test('regular highlight regions save the selection bounds as four exact corners', () => {
  assert.deepEqual(regionHighlightPoints({x:20,y:30,w:240,h:90}),[{x:20,y:30},{x:260,y:30},{x:260,y:120},{x:20,y:120}]);
});
