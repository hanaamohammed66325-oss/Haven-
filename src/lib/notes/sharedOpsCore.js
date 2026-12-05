// Shared notebooks: one notebook that several students write in together.
// Every change travels as a small operation keyed by the stable IDs of pages and
// elements; the whole notebook is never sent again. The server applies the
// operations in one order and every copy that applies them in that order ends
// up identical. This file has no imports so the app and the Cloudflare Worker
// run exactly the same rules.
//
// Operations (t = type):
//   meta        { meta }                  title, colour, cover, kind
//   page        { page, after }           page properties (no elements); a new page goes after `after`
//   pageOrder   { ids }                   order of the pages in the notebook
//   pageTrash   { id, index, deletedAt }  page moved to the notebook's page trash
//   pageRestore { id, index }             page back from the trash
//   pagePurge   { id, purgedAt }          trash period ended: the page stays as a blank mark
//   el          { page, el, after }       element added or replaced; a new one goes after `after`
//   elDel       { page, id }              element removed (explicit: absence never deletes)
//   elOrder     { page, ids }             stacking order of a page's elements

/** Fields every member shares. Reading preferences (direction, zoom, toolbar) stay with each member. */
export const SHARED_META_KEYS = ['title', 'color', 'cover', 'kind'];

export function notebookMeta(note) {
  const meta = {};
  for (const key of SHARED_META_KEYS) if (note[key] !== undefined) meta[key] = note[key];
  return meta;
}

export function pageProps(page) {
  const { elements: _elements, ...props } = page;
  return props;
}

const sameJson = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

function diffPage(before, after, ops) {
  if (!sameJson(pageProps(before), pageProps(after))) ops.push({ t: 'page', page: pageProps(after), after: null });
  if (before.elements === after.elements) return;
  const old = new Map(before.elements.map(element => [element.id, element]));
  const present = new Set(after.elements.map(element => element.id));
  for (const element of before.elements) if (!present.has(element.id)) ops.push({ t: 'elDel', page: after.id, id: element.id });
  after.elements.forEach((element, index) => {
    if (old.get(element.id) === element) return;
    ops.push({ t: 'el', page: after.id, el: element, after: index ? after.elements[index - 1].id : null });
  });
  const kept = after.elements.filter(element => old.has(element.id)).map(element => element.id);
  const prior = before.elements.filter(element => present.has(element.id)).map(element => element.id);
  if (kept.join('\n') !== prior.join('\n')) ops.push({ t: 'elOrder', page: after.id, ids: after.elements.map(element => element.id) });
}

/** The operations that turn `prev` into `next`. Objects that did not change keep their identity, so only changed pages are visited. */
export function diffNotebooks(prev, next, now = Date.now()) {
  const ops = [];
  if (!sameJson(notebookMeta(prev), notebookMeta(next))) ops.push({ t: 'meta', meta: notebookMeta(next) });
  if (prev.pages === next.pages && prev.pageTrash === next.pageTrash) return ops;
  const prevLive = new Map(prev.pages.map(page => [page.id, page]));
  const nextLive = new Map(next.pages.map(page => [page.id, page]));
  const prevTrash = new Map((prev.pageTrash ?? []).map(entry => [entry.page.id, entry]));
  const nextTrash = new Map((next.pageTrash ?? []).map(entry => [entry.page.id, entry]));
  prev.pages.forEach((page, index) => {
    if (nextLive.has(page.id)) return;
    const entry = nextTrash.get(page.id);
    ops.push({ t: 'pageTrash', id: page.id, index: entry?.index ?? index, deletedAt: entry?.deletedAt ?? now });
    if (entry && entry.page !== page) diffPage(page, entry.page, ops);
  });
  next.pages.forEach((page, index) => {
    const before = prevLive.get(page.id);
    if (before) { if (before !== page) diffPage(before, page, ops); return; }
    const trashed = prevTrash.get(page.id);
    if (trashed) {
      ops.push({ t: 'pageRestore', id: page.id, index });
      if (trashed.page !== page) diffPage(trashed.page, page, ops);
      return;
    }
    ops.push({ t: 'page', page: pageProps(page), after: index ? next.pages[index - 1].id : null });
    let after = null;
    for (const element of page.elements) { ops.push({ t: 'el', page: page.id, el: element, after }); after = element.id; }
  });
  const kept = next.pages.filter(page => prevLive.has(page.id)).map(page => page.id);
  const prior = prev.pages.filter(page => nextLive.has(page.id)).map(page => page.id);
  if (kept.join('\n') !== prior.join('\n')) ops.push({ t: 'pageOrder', ids: next.pages.map(page => page.id) });
  for (const entry of next.pageTrash ?? []) {
    const old = prevTrash.get(entry.page.id);
    if (!old || prevLive.has(entry.page.id)) continue;
    if (entry.purgedAt !== undefined && old.purgedAt === undefined) ops.push({ t: 'pagePurge', id: entry.page.id, purgedAt: entry.purgedAt });
    else if (entry.purgedAt === undefined && old.page !== entry.page) diffPage(old.page, entry.page, ops);
  }
  return ops;
}

function reorder(items, ids, idOf) {
  const byId = new Map(items.map(item => [idOf(item), item]));
  const ordered = [];
  for (const id of ids) { const item = byId.get(id); if (item) { ordered.push(item); byId.delete(id); } }
  // Items the list does not name (added meanwhile by someone else) keep their relative order at the end.
  for (const item of items) if (byId.has(idOf(item))) ordered.push(item);
  return ordered;
}

/** Applies operations in order. Unchanged pages keep their identity. Operations that no longer fit (a page someone removed) are skipped. */
export function applyOps(note, ops, author) {
  if (!ops.length) return note;
  let meta = null;
  let pages = note.pages;
  let trash = note.pageTrash ?? [];
  let pagesCopied = false, trashCopied = false;
  const ownPages = () => { if (!pagesCopied) { pages = [...pages]; pagesCopied = true; } };
  const ownTrash = () => { if (!trashCopied) { trash = [...trash]; trashCopied = true; } };
  const find = id => {
    const live = pages.findIndex(page => page.id === id);
    if (live >= 0) return { live: true, index: live, page: pages[live] };
    const trashed = trash.findIndex(entry => entry.page.id === id);
    return trashed >= 0 ? { live: false, index: trashed, page: trash[trashed].page } : null;
  };
  const replace = (found, page) => {
    if (found.live) { ownPages(); pages[found.index] = page; }
    else { ownTrash(); trash[found.index] = { ...trash[found.index], page }; }
  };
  for (const op of ops) {
    switch (op.t) {
      case 'meta': meta = { ...(meta ?? {}), ...op.meta }; break;
      case 'page': {
        const found = find(op.page.id);
        if (found) { replace(found, { ...op.page, elements: found.page.elements }); break; }
        ownPages();
        const after = op.after === null ? -1 : pages.findIndex(page => page.id === op.after);
        pages.splice(op.after === null ? 0 : after >= 0 ? after + 1 : pages.length, 0, { ...op.page, elements: [] });
        break;
      }
      case 'pageOrder': ownPages(); pages = reorder(pages, op.ids, page => page.id); break;
      case 'pageTrash': {
        const found = find(op.id);
        if (!found?.live || pages.length <= 1) break;
        ownPages(); ownTrash();
        pages.splice(found.index, 1);
        trash.push({ page: found.page, index: op.index, deletedAt: op.deletedAt });
        break;
      }
      case 'pageRestore': {
        const found = find(op.id);
        if (!found || found.live || trash[found.index].purgedAt !== undefined) break;
        ownPages(); ownTrash();
        trash.splice(found.index, 1);
        pages.splice(Math.min(Math.max(0, op.index), pages.length), 0, found.page);
        break;
      }
      case 'pagePurge': {
        const found = find(op.id);
        if (!found || found.live) break;
        ownTrash();
        const { highlights: _highlights, background: _background, layout: _layout, outlineTitle: _title, ...blank } = found.page;
        trash[found.index] = { ...trash[found.index], purgedAt: op.purgedAt, page: { ...blank, elements: [] } };
        break;
      }
      case 'el': {
        const found = find(op.page);
        if (!found) break;
        const elements = [...found.page.elements];
        const at = elements.findIndex(element => element.id === op.el.id);
        let element = op.el;
        if (typeof author === 'string' && UUID.test(author)) {
          const { createdBy: _claimed, ...content } = op.el;
          const creator = at < 0 ? author : elements[at].createdBy;
          element = creator ? { ...content, createdBy: creator } : content;
        }
        if (at >= 0) elements[at] = element;
        else {
          const after = op.after === null ? -1 : elements.findIndex(element => element.id === op.after);
          elements.splice(op.after === null ? 0 : after >= 0 ? after + 1 : elements.length, 0, element);
        }
        replace(found, { ...found.page, elements });
        break;
      }
      case 'elDel': {
        const found = find(op.page);
        if (!found || !found.page.elements.some(element => element.id === op.id)) break;
        replace(found, { ...found.page, elements: found.page.elements.filter(element => element.id !== op.id) });
        break;
      }
      case 'elOrder': {
        const found = find(op.page);
        if (!found) break;
        replace(found, { ...found.page, elements: reorder(found.page.elements, op.ids, element => element.id) });
        break;
      }
      default: break;
    }
  }
  const changed = { ...note, ...(meta ?? {}), pages };
  if (trashCopied || note.pageTrash) changed.pageTrash = trash;
  return changed;
}

// ---------------------------------------------------------------------------
// Validation. The server checks every operation before applying it; the
// client checks snapshots it downloads. Structure only: the editor already
// tolerates unknown optional fields on elements.
// ---------------------------------------------------------------------------

const ID = /^[0-9A-Za-z_-][0-9A-Za-z_:.-]{0,79}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const validIds = ids => Array.isArray(ids) && ids.length <= 20000 && ids.every(id => typeof id === 'string' && ID.test(id));

export function validElement(element) {
  if (!isObject(element) || typeof element.id !== 'string' || !ID.test(element.id)) return false;
  if (element.kind === 'stroke') return Array.isArray(element.points) && typeof element.tool === 'string' && typeof element.color === 'string' && element.color.length <= 64 && finite(element.width);
  if (element.kind === 'text') return typeof element.text === 'string' && ['x', 'y', 'w', 'h', 'fontSize'].every(key => finite(element[key]));
  if (element.kind === 'image') return typeof element.assetId === 'string' && UUID.test(element.assetId) && ['x', 'y', 'w', 'h'].every(key => finite(element[key]));
  return false;
}

export function validPageProps(page) {
  if (!isObject(page) || typeof page.id !== 'string' || !ID.test(page.id) || 'elements' in page) return false;
  if (!finite(page.width) || !finite(page.height) || page.width <= 0 || page.height <= 0 || page.width > 20000 || page.height > 20000) return false;
  if (typeof page.paper !== 'string' || typeof page.paperColor !== 'string' || page.paperColor.length > 64) return false;
  if (page.background !== undefined && (!isObject(page.background) || !UUID.test(String(page.background.assetId)) || !Number.isInteger(page.background.pageIndex))) return false;
  return page.highlights === undefined || Array.isArray(page.highlights);
}

export function validOp(op) {
  if (!isObject(op)) return false;
  const pageId = id => typeof id === 'string' && ID.test(id);
  const after = value => value === null || pageId(value);
  switch (op.t) {
    case 'meta': return isObject(op.meta) && Object.keys(op.meta).every(key => SHARED_META_KEYS.includes(key))
      && (op.meta.title === undefined || (typeof op.meta.title === 'string' && op.meta.title.length <= 200))
      && (op.meta.color === undefined || (typeof op.meta.color === 'string' && op.meta.color.length <= 64));
    case 'page': return validPageProps(op.page) && after(op.after);
    case 'pageOrder': return validIds(op.ids);
    case 'pageTrash': return pageId(op.id) && Number.isInteger(op.index) && op.index >= 0 && finite(op.deletedAt);
    case 'pageRestore': return pageId(op.id) && Number.isInteger(op.index) && op.index >= 0;
    case 'pagePurge': return pageId(op.id) && finite(op.purgedAt);
    case 'el': return pageId(op.page) && validElement(op.el) && after(op.after);
    case 'elDel': return pageId(op.page) && pageId(op.id);
    case 'elOrder': return pageId(op.page) && validIds(op.ids);
    default: return false;
  }
}

/** A downloaded or uploaded whole notebook. */
export function validSharedNotebook(note) {
  if (!isObject(note) || typeof note.id !== 'string' || !UUID.test(note.id) || typeof note.title !== 'string') return false;
  if (!Array.isArray(note.pages) || !note.pages.length || note.pages.length > 5000) return false;
  const pageOk = page => isObject(page) && Array.isArray(page.elements) && validPageProps(pageProps(page)) && page.elements.every(validElement);
  if (!note.pages.every(pageOk)) return false;
  return note.pageTrash === undefined || (Array.isArray(note.pageTrash) && note.pageTrash.every(entry => isObject(entry) && pageOk(entry.page) && Number.isInteger(entry.index) && finite(entry.deletedAt)));
}

/** Every attachment a notebook uses: images and PDF backgrounds, trashed pages included. */
export function notebookAssetIds(note) {
  const ids = new Set();
  const visit = page => {
    if (page.background?.assetId) ids.add(page.background.assetId);
    for (const element of page.elements) if (element.kind === 'image') ids.add(element.assetId);
  };
  note.pages.forEach(visit);
  (note.pageTrash ?? []).forEach(entry => visit(entry.page));
  return [...ids];
}

/** Attachments that operations start to use. */
export function opAssetIds(ops) {
  const ids = new Set();
  for (const op of ops) {
    if (op.t === 'el' && op.el.kind === 'image') ids.add(op.el.assetId);
    if (op.t === 'page' && op.page.background?.assetId) ids.add(op.page.background.assetId);
  }
  return [...ids];
}
