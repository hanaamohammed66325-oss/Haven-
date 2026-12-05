import type { NotePage } from './types';
import { acquirePdfAsset } from './media';
import type { PDFPageProxy } from 'pdfjs-dist';

const pageText = new WeakMap<object, ReturnType<PDFPageProxy['getTextContent']>>();

/** Reuse PDF.js's real character information; OCR must not guess embedded text. */
export async function pdfTextSource(scope: string, page: NotePage, scale: number) {
  if (!page.background) return null;
  const lease = await acquirePdfAsset(scope, page.background.assetId);
  try {
    const permissions = await lease.pdf.getPermissions();
    if (permissions && !permissions.includes(16)) throw new Error('textCopyRestricted');
    const pdfPage = await lease.pdf.getPage(page.background.pageIndex + 1);
    let content = pageText.get(pdfPage);
    if (!content) {
      content = pdfPage.getTextContent();pageText.set(pdfPage,content);
      void content.catch(()=>pageText.delete(pdfPage));
    }
    return { content: await content, viewport: pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + (page.rotation ?? 0)) % 360 }) };
  } finally { lease.release(); }
}

export async function copySelectedText(text: string): Promise<boolean> {
  if (!text.trim()) return false;
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* HTTP/LAN and browser permission fallback. */ }
  const selection = window.getSelection(), ranges = selection ? Array.from({ length: selection.rangeCount }, (_,i)=>selection.getRangeAt(i).cloneRange()) : [];
  const field = document.createElement('textarea'); field.value = text;
  field.style.cssText = 'position:fixed;left:-10000px;top:0'; document.body.append(field); field.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } finally { field.remove(); if (selection) { selection.removeAllRanges(); for (const range of ranges) selection.addRange(range); } }
  return copied;
}
