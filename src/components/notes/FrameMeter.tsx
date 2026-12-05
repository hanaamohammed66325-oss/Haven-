'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { listenPdfFailures, pdfFailures } from '@/lib/notes/pdfDiagnostics';

/** Hidden device check (Hanaa, 2026-11-11: never below 60 fps). Shown only
 * when the address contains ?fps, so gestures can be measured on the iPad. */
export function FrameMeter() {
  const [enabled] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('fps'));
  const [reading, setReading] = useState({ fps: 0, worst: 0, slow: 0 });
  const [failures, setFailures] = useState(0);
  useEffect(() => enabled ? listenPdfFailures(() => setFailures(pdfFailures().length)) : undefined, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    let frame = 0, last = performance.now(), shown = last;
    const deltas: { at: number; ms: number }[] = [];
    const tick = (now: number) => {
      deltas.push({ at: now, ms: now - last }); last = now;
      while (deltas.length && now - deltas[0].at > 2000) deltas.shift();
      if (now - shown > 250) {
        shown = now;
        const recent = deltas.filter(entry => now - entry.at <= 1000);
        setReading({ fps: recent.length, worst: Math.round(Math.max(0, ...deltas.map(entry => entry.ms))), slow: deltas.filter(entry => entry.ms > 17.5).length });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [enabled]);
  if (!enabled || typeof document === 'undefined') return null;
  return createPortal(<div dir="ltr" aria-hidden="true" style={{ position: 'fixed', zIndex: 2147483000, left: '50%', bottom: 'max(10px, env(safe-area-inset-bottom))', transform: 'translateX(-50%)', padding: '6px 10px', borderRadius: 8, background: '#000c', color: '#fff', font: '600 12px/1.3 system-ui, sans-serif', fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>
    {reading.fps} fps · worst {reading.worst} ms · slow frames {reading.slow} (2 s)
    {failures > 0 && (() => { const last = pdfFailures().at(-1)!; return <div>PDF render failures {failures} · last page {last.page ?? '?'}: {last.name} {last.message}</div>; })()}
  </div>, document.body);
}
