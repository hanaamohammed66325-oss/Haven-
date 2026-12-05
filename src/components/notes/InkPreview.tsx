'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { drawStroke } from '@/lib/notes/ink';
import { strokeInputPoints } from '@/lib/notes/strokeInput';
import { CURRENT_INPUT_REVISION } from '@/lib/notes/inkFilter';
import { beginNativeFountain, usesNativeSwiftInk, watchNativeFountainSurface, type NativeFountainSession } from '@/lib/notes/nativeFountain';
import { nativeFountainInk, nativeInkField } from '@/lib/notes/fountainInk';
import { beginNativeStroke, pencilEventSamples } from '@/lib/notes/nativePencil';
import { InkHover, type InkHoverHandle } from './InkHover';
import type { HighlighterTuning, InkStroke, InkTuning } from '@/lib/notes/types';
import { newId } from '@/lib/notes/types';
import s from './notes.module.css';
import { acceptedLineEnglish, handwritingCrops, handwritingLines } from '@/lib/notes/handwriting';
import { loadNoteFont, noteFontFamily, type NoteFontFamily } from '@/lib/notes/fonts';
import { recognizeHandwriting } from '@/lib/notes/handwritingClient';

interface PreviewProps {
  color: string; width: number; tool: 'pen' | 'pencil' | 'highlighter'; tuning: InkTuning;
  highlight?: HighlighterTuning; pressure: boolean; label: string; clearLabel: string; hint: string;
  nativeHint?: string; onFountainError?: (fountain: boolean) => void;
  conversion?: { scope: string; fontFamily: NoteFontFamily; label: string; busyLabel: string; errorLabel: string };
}

/** A disposable writing surface using the same input and geometry as the page. */
export function InkPreview({ color, width, tool, tuning, highlight, pressure, label, clearLabel, hint, nativeHint, onFountainError, conversion }: PreviewProps) {
  const [sampleCount, setSampleCount] = useState(0), [result, setResult] = useState(''), [converting, setConverting] = useState(false), [failed, setFailed] = useState(false);
  const [nativePreview, setNativePreview] = useState(false);
  const generation = useRef(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const hover = useRef<InkHoverHandle>(null);
  const strokes = useRef<InkStroke[]>([]);
  const pendingMarkers = useRef(new Map<string, InkStroke>());
  const active = useRef<{ pointerId: number; stroke: InkStroke; fountain?: NativeFountainSession; swiftOnly: boolean } | null>(null);
  const previewGeneration = useRef(0);
  const fountainSessions = useRef(new Set<NativeFountainSession>());
  const frame = useRef<number | null>(null);
  const options = useRef({ color, width, tool, tuning, highlight, pressure });
  options.current = { color, width, tool, tuning, highlight, pressure };
  const paint = useCallback(() => {
    const surface = canvas.current, ctx = surface?.getContext('2d');
    if (!surface || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, surface.width, surface.height);
    ctx.setTransform(surface.width / 320, 0, 0, surface.height / 140, 0, 0);
    const current = options.current;
    if (usesNativeSwiftInk(current.tool, current.tuning)) {
      for (const stroke of strokes.current) drawStroke(ctx, stroke);
      for (const stroke of pendingMarkers.current.values()) drawStroke(ctx, stroke);
      const sample = active.current;
      if (sample) {
        const rings = sample.fountain?.liveRings;
        const outline = rings && sample.stroke.points[0] && nativeFountainInk(rings, sample.stroke.points[0]);
        if (outline) drawStroke(ctx, { ...sample.stroke, nativeInk: outline }, false);
        else if (sample.fountain?.preserveInput || !sample.swiftOnly && !sample.fountain?.preview) drawStroke(ctx, sample.stroke, false);
      }
      return;
    }
    const demo: InkStroke = { id: 'sample', kind: 'stroke', tool: current.tool, color: current.color, width: current.width, pressure: current.pressure, inputModel: 'precise', inputRevision: CURRENT_INPUT_REVISION, inputStep: 320 / (surface.clientWidth || 320),
      points: Array.from({ length: 64 }, (_, i) => ({ x: 14 + i * 4.6, y: 70 + Math.sin(i * .14) * 25, p: .06 + .94 * i / 63, t: i * 8, angle: 325 })) };
    const samples = strokes.current.length || active.current ? [...strokes.current, ...(active.current ? [active.current.stroke] : [])] : [demo];
    for (const stroke of samples) {
      if (stroke === active.current?.stroke && active.current.fountain?.preview) continue;
      const preserveOutline = current.tool === stroke.tool && current.tuning === stroke.tuning && current.width === stroke.width && current.pressure === stroke.pressure;
      drawStroke(ctx, { ...stroke, fountainInk: preserveOutline ? stroke.fountainInk : undefined, nativeInk: preserveOutline ? stroke.nativeInk : undefined,
        pencilOutline: preserveOutline ? stroke.pencilOutline : undefined,
        tool: current.tool, color: current.color, width: current.width, renderer: 6, nibAngle: stroke.nibAngle ?? 325,
        pressure: current.pressure && stroke.pressure, tuning: current.tuning, highlight: current.tool === 'highlighter' ? current.highlight : undefined }, stroke !== active.current?.stroke);
    }
  }, []);
  const schedule = () => { if (frame.current === null) frame.current = requestAnimationFrame(() => { frame.current = null; paint(); }); };
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const resize = () => {
      const rect = surface.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
      surface.width = Math.max(1, Math.round(rect.width * dpr)); surface.height = Math.max(1, Math.round(rect.height * dpr)); paint();
    };
    const observer = new ResizeObserver(resize); observer.observe(surface); resize();
    const sessions = fountainSessions.current;
    return () => {
      observer.disconnect(); generation.current++; previewGeneration.current++;
      for (const session of sessions) session.release();
      sessions.clear();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [paint]);
  useEffect(() => { paint(); }, [color, width, tool, tuning, highlight, pressure, paint]);
  useEffect(() => { setNativePreview(usesNativeSwiftInk(tool, tuning)); }, [tool, tuning]);
  useEffect(() => {
    return watchNativeFountainSurface(canvas.current, 320, 140, { tool, color, width, pressure, tuning, highlight });
  }, [tool, color, width, pressure, tuning, highlight]);
  useEffect(() => { generation.current++; setResult(''); setFailed(false); setConverting(false); }, [width, tool, tuning, pressure, conversion?.fontFamily]);
  const tryConversion = async () => {
    if (!conversion || active.current || !strokes.current.length) return;
    const ticket = ++generation.current, snapshot = strokes.current;
    const current = () => ticket === generation.current && !active.current && snapshot === strokes.current;
    setConverting(true); setFailed(false); setResult('');
    try {
      await loadNoteFont(conversion.scope, conversion.fontFamily);
      if (!current()) return;
      const samples = snapshot.map(stroke => ({ ...stroke, renderer: 6 as const, tuning, width, pressure: pressure && stroke.pressure }));
      const lines = handwritingLines(samples);
      const texts = await recognizeHandwriting(await handwritingCrops(lines, current), () => {}, current);
      if (!current()) return;
      const accepted = texts.map((text, index) => acceptedLineEnglish(text, lines[index].bounds));
      if (accepted.some(text => !text)) throw new Error('recognitionFailed');
      setResult(accepted.join('\n'));
    } catch { if (current()) setFailed(true); }
    finally { if (current()) setConverting(false); }
  };
  const collect = (event: React.PointerEvent<HTMLCanvasElement>, stroke: InkStroke, fountain?: NativeFountainSession) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const previous = stroke.points.at(-1);
    const input = pencilEventSamples(event.nativeEvent, previous?.t);
    fountain?.capture(input, rect);
    stroke.points.push(...strokeInputPoints(input, previous, (x, y) => ({ x: (x - rect.left) * 320 / rect.width, y: (y - rect.top) * 140 / rect.height }), tool === 'highlighter' ? highlight?.response : tuning.response));
    if (stroke.nibAngle === undefined) stroke.nibAngle = stroke.points[0]?.angle ?? 325;
  };
  const finishStroke = (event: React.PointerEvent<HTMLCanvasElement>, cancelled = false) => {
    if (active.current?.pointerId !== event.pointerId) return;
    const { stroke, fountain, swiftOnly } = active.current;
    event.preventDefault(); event.stopPropagation();
    if (!cancelled) collect(event, stroke, fountain);
    active.current = null;
    if (cancelled && event.pointerType !== 'pen') { paint(); return; }
    const marker = fountain?.liveRings && stroke.points[0] && nativeFountainInk(fountain.liveRings, stroke.points[0]);
    if (marker) pendingMarkers.current.set(stroke.id, { ...stroke, nativeInk: marker });
    const ticket = previewGeneration.current;
    const commit = (rings?: number[][]) => {
      pendingMarkers.current.delete(stroke.id);
      const visible = ticket === previewGeneration.current;
      const outline = rings && stroke.points[0] && nativeFountainInk(rings, stroke.points[0]);
      if (visible) {
        if (outline) strokes.current = [...strokes.current.slice(-29), { ...stroke, ...nativeInkField(stroke, outline) }];
        else if (swiftOnly && stroke.tool !== 'pencil' && !fountain?.preserveInput) onFountainError?.(stroke.tool === 'pen' && stroke.tuning?.style === 'fountain');
        else strokes.current = [...strokes.current.slice(-29), stroke];
        setSampleCount(strokes.current.length); paint();
      }
      if (fountain) {
        fountainSessions.current.delete(fountain);
        if ((outline || stroke.tool === 'pencil' || fountain.preserveInput) && visible) fountain.releaseAfterPaint();
        else fountain.release();
      }
    };
    if (fountain) fountain.finish(commit);
    else commit();
  };
  return <div className={s.inkTest}>
    <div className={s.inkTestHeader}><span>{label}</span><button type="button" onClick={() => {
      generation.current++; previewGeneration.current++;
      for (const session of fountainSessions.current) session.release();
      fountainSessions.current.clear();
      pendingMarkers.current.clear();
      active.current = null; strokes.current = []; setSampleCount(0); setResult(''); setFailed(false); setConverting(false); paint();
    }}>{clearLabel}</button></div>
    <div style={{ position: 'relative' }}><canvas ref={canvas} aria-label={label} style={{ background: color.toLowerCase() === '#ffffff' ? '#243442' : '#fffef9' }}
      onPointerDown={event => {
        if (active.current || event.pointerType === 'mouse' && event.button !== 0) return;
        hover.current?.hide(); generation.current++; setConverting(false); setResult(''); setFailed(false);
        event.preventDefault(); event.stopPropagation();
        if (event.pointerType === 'pen') beginNativeStroke();
        const stroke: InkStroke = { id: newId(), kind: 'stroke', tool, color, width, tuning, highlight: tool === 'highlighter' ? highlight : undefined, pressure: pressure && event.pointerType === 'pen', renderer: 6, inputModel: 'precise', inputRevision: CURRENT_INPUT_REVISION, points: [], inputStep: 320 / (event.currentTarget.getBoundingClientRect().width || 320) };
        const swiftOnly = event.pointerType === 'pen' && usesNativeSwiftInk(tool, tuning);
        const fountain = beginNativeFountain(event.nativeEvent, stroke, event.currentTarget, 320, 140, schedule);
        collect(event, stroke, fountain);
        if (fountain) fountainSessions.current.add(fountain);
        active.current = { pointerId: event.pointerId, stroke, fountain, swiftOnly }; event.currentTarget.setPointerCapture(event.pointerId); paint();
      }}
      onPointerMove={event => { if (!active.current && event.pointerType === 'pen' && event.buttons === 0) { hover.current?.show(event.nativeEvent, event.currentTarget, 320); return; } if (active.current?.pointerId !== event.pointerId) return; event.preventDefault(); event.stopPropagation(); collect(event, active.current.stroke, active.current.fountain); schedule(); }}
      onPointerLeave={() => hover.current?.hide()}
      onPointerUp={event => finishStroke(event)}
      onPointerCancel={event => {
        hover.current?.hide();
        finishStroke(event, true);
      }} onContextMenu={event => event.preventDefault()} />
      <InkHover ref={hover} tool={tool} color={color} width={width} pressure={pressure} tuning={tuning} highlight={highlight} /></div>
    <small>{nativePreview ? nativeHint ?? hint : hint}</small>
    {conversion && tool !== 'highlighter' && <div className={s.inkConversionTest}><button type="button" disabled={!sampleCount || converting} onClick={() => void tryConversion()}>{converting ? conversion.busyLabel : conversion.label}</button>{result && <output dir="ltr" style={{ fontFamily: noteFontFamily(conversion.fontFamily) }}>{result}</output>}{failed && <small role="status">{conversion.errorLabel}</small>}</div>}
  </div>;
}
