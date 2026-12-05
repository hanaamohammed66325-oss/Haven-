/** Device-local record of PDF page render failures, read by the hidden ?fps
 * meter so the real cause on a device (e.g. the iPad) can be seen and fixed. */
export type PdfFailure = { at: number; page?: number; name: string; message: string };
const failures: PdfFailure[] = [];
const listeners = new Set<() => void>();

export function recordPdfFailure(error: unknown, pageIndex?: number) {
  const name = error instanceof Error ? error.name : typeof error;
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 160);
  failures.push({ at: Date.now(), page: pageIndex === undefined ? undefined : pageIndex + 1, name, message });
  if (failures.length > 20) failures.shift();
  console.warn('Notes PDF page render failed', pageIndex === undefined ? '' : `page ${pageIndex + 1}`, name, message);
  for (const listener of listeners) listener();
}
export function pdfFailures(): readonly PdfFailure[] { return failures; }
export function listenPdfFailures(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
