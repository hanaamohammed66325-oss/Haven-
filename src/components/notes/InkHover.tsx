'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { drawStroke, strokeOutlinePoints } from '@/lib/notes/ink';
import { pencilRings } from '@/lib/notes/pencilTexture';
import { strokeInputPoints } from '@/lib/notes/strokeInput';
import { CURRENT_INPUT_REVISION } from '@/lib/notes/inkFilter';
import { hasFountainBarrelHover, listenFountainHover, matchesFountainHover, type FountainHoverPose } from '@/lib/notes/nativeFountain';
import type { EraserSettings, HighlighterTuning, InkStroke, InkTuning, NoteTool } from '@/lib/notes/types';

export type InkHoverHandle = {
  show: (event: PointerEvent, surface: HTMLCanvasElement, pageWidth: number, delay?: number) => void;
  hide: () => void;
};

type Nib = { key: string; left: number; top: number; w: number; h: number };
type HoverSample = { event: PointerEvent; surface: HTMLCanvasElement; pageWidth: number };
type NativeHover = {
  target: HoverSample | null;
  pose: FountainHoverPose | null;
};

/** Every writing surface previews the actual shared nib geometry, never a substitute dot.
 * iPad Safari reports Pencil hover at most once per frame and fires pointerout /
 * pointerleave as soon as the Pencil leaves hover range (measured 2026-11-13), so
 * each hover event only moves the preview and those events hide it. The nib
 * bitmap is redrawn only when its shape changes, never per event. */
export const InkHover = forwardRef<InkHoverHandle, {
  tool: NoteTool; color: string; width: number; pressure: boolean; tuning: InkTuning;
  highlight?: HighlighterTuning; eraser?: EraserSettings;
}>(function InkHover({ tool, color, width, pressure, tuning, highlight, eraser }, ref) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const nib = useRef<Nib | null>(null);
  const nativeHover = useRef<NativeHover | null>(null);
  const pendingHover = useRef<{ sample: HoverSample; timer: ReturnType<typeof setTimeout> } | null>(null);
  const flatFountain = tool === 'pen' && tuning.style === 'fountain' && tuning.tipFlatness > 0;
  const hide = useCallback(() => {
    clearTimeout(pendingHover.current?.timer);
    pendingHover.current = null;
    const hover = nativeHover.current;
    if (hover) { hover.target = null; hover.pose = null; }
    if (host.current) {
      host.current.style.transition = '';
      host.current.style.opacity = '0';
    }
  }, []);
  useEffect(() => {
    // Proximity exits are immediate. A stationary in-range Pencil must not time out.
    window.addEventListener('blur', hide); window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('blur', hide); window.removeEventListener('pagehide', hide); document.removeEventListener('visibilitychange', hide); hide(); };
  }, [hide]);
  useEffect(() => { nib.current = null; hide(); }, [hide, tool, color, width, pressure, tuning, highlight, eraser]);

  const place = useCallback((event: PointerEvent, surface: HTMLCanvasElement, pageWidth: number,
    pose?: FountainHoverPose, usePosePosition = false) => {
    const node = host.current, preview = canvas.current;
    if (!node || !preview) return;
    const erase = tool === 'eraser';
    if (!(erase ? eraser && !eraser.ignoreStylus : tool === 'pen' || tool === 'pencil' || tool === 'highlighter')) { hide(); return; }
    const rect = surface.getBoundingClientRect();
    if (!(rect.width > 0 && pageWidth > 0)) { hide(); return; }
    const perUnit = surface.offsetWidth / pageWidth, local = surface.offsetWidth / rect.width;
    if (erase) {
      const diameter = eraser!.mode === 'precision' ? eraser!.size / 2 : eraser!.size;
      const key = `eraser:${diameter}:${perUnit}`;
      if (nib.current?.key !== key) {
        const w = Math.max(1, diameter * perUnit);
        nib.current = { key, left: -w / 2, top: -w / 2, w, h: w };
        preview.style.display = 'none'; node.style.background = 'transparent'; node.style.border = '1.5px solid rgba(128,128,128,.85)';
        node.style.width = `${w}px`; node.style.height = `${w}px`;
      }
    } else {
      const first = strokeInputPoints(event, undefined, () => ({ x: 0, y: 0 }))[0];
      if (!first) { hide(); return; }
      const angle = pose?.degrees ?? first.angle ?? 325;
      const radii = pose?.radii;
      // Azimuth changes continuously; a two-degree step is invisible on the nib.
      const key = `nib:${Math.round(angle / 2)}:${perUnit}:${pageWidth / rect.width}:${radii?.major}:${radii?.minor}`;
      if (nib.current?.key !== key) {
        const radians = angle * Math.PI / 180;
        let x: number, y: number, right: number, bottom: number;
        let stroke: InkStroke | undefined;
        if (radii) {
          const cosine = Math.cos(radians), sine = Math.sin(radians);
          right = Math.hypot(radii.major * cosine, radii.minor * sine);
          bottom = Math.hypot(radii.major * sine, radii.minor * cosine);
          x = -right; y = -bottom;
        } else {
          stroke = { id: 'hover', kind: 'stroke', tool: tool as 'pen' | 'pencil' | 'highlighter', color, width,
            pressure, tuning, highlight, renderer: 6, inputModel: 'precise', inputRevision: CURRENT_INPUT_REVISION, inputStep: pageWidth / rect.width,
            nibAngle: angle, points: [{ ...first, x: 0, y: 0 }] };
          const texture = tool === 'pencil' ? tuning.pencilTexture : undefined;
          const outline = texture
            ? pencilRings(stroke.points, width, texture).flatMap(ring => ring.flatMap((x, index) => index % 2 ? [] : [[x, ring[index + 1]]]))
            : strokeOutlinePoints(stroke);
          const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
          x = Math.min(...xs); y = Math.min(...ys); right = Math.max(...xs); bottom = Math.max(...ys);
        }
        const left = x * perUnit - 1, top = y * perUnit - 1;
        const w = Math.max(1, (right - x) * perUnit + 2), h = Math.max(1, (bottom - y) * perUnit + 2);
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const pixelW = Math.max(1, Math.ceil(w * dpr)), pixelH = Math.max(1, Math.ceil(h * dpr));
        if (preview.width !== pixelW) preview.width = pixelW;
        if (preview.height !== pixelH) preview.height = pixelH;
        const ctx = preview.getContext('2d');
        if (!ctx) { hide(); return; }
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, pixelW, pixelH);
        ctx.setTransform(dpr * perUnit, 0, 0, dpr * perUnit, -left * dpr, -top * dpr);
        if (radii) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.ellipse(0, 0, radii.major, radii.minor, radians, 0, 2 * Math.PI);
          ctx.fill();
        } else if (stroke) drawStroke(ctx, stroke);
        preview.style.display = 'block'; node.style.border = '0'; node.style.background = 'transparent';
        node.style.width = `${w}px`; node.style.height = `${h}px`;
        nib.current = { key, left, top, w, h };
      }
    }
    const shape = nib.current!;
    const position = (usePosePosition ? pose : undefined) ?? event;
    const x = position.clientX, y = position.clientY;
    node.style.transform = `translate(${(x - rect.left) * local + shape.left}px, ${(y - rect.top) * local + shape.top}px)`;
    if (node.style.opacity === '0' && !event.buttons && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      node.style.transition = 'opacity 90ms ease-out';
    }
    node.style.opacity = erase ? '1' : tool === 'highlighter' ? '.4' : '0.5';
  }, [hide, tool, color, width, pressure, tuning, highlight, eraser]);

  useEffect(() => {
    if (!flatFountain || !hasFountainBarrelHover()) return;
    const hover: NativeHover = { target: null, pose: null };
    nativeHover.current = hover;
    const unsubscribe = listenFountainHover(pose => {
      const pending = pendingHover.current;
      const active = pending?.sample ?? hover.target;
      // Native hover drives only a surface already validated by the editor's
      // normal pen hover event, so overlays and writing can still hide it.
      if (!active) return;
      if (!pose) {
        if (hover.pose || pending) hide();
        return;
      }
      if (!matchesFountainHover(active.surface, pose)) return;
      hover.pose = pose;
      if (!pending) place(active.event, active.surface, active.pageWidth, pose, true);
    });
    return () => { unsubscribe?.(); nativeHover.current = null; };
  }, [flatFountain, hide, place]);
  const showNow = useCallback(({ event, surface, pageWidth }: HoverSample) => {
    if (!surface.isConnected) return;
    const hover = nativeHover.current;
    if (hover) hover.target = { event, surface, pageWidth };
    const pose = hover?.pose;
    const matched = pose && matchesFountainHover(surface, pose) &&
      Math.hypot(pose.clientX - event.clientX, pose.clientY - event.clientY) <= 12;
    place(event, surface, pageWidth, matched ? pose : undefined);
  }, [place]);
  useImperativeHandle(ref, () => ({ hide, show(event, surface, pageWidth, delay = 0) {
    const sample = { event, surface, pageWidth };
    if (delay <= 0) {
      clearTimeout(pendingHover.current?.timer);
      pendingHover.current = null;
      showNow(sample);
      return;
    }
    if (pendingHover.current) {
      pendingHover.current.sample = sample;
      return;
    }
    const timer = setTimeout(() => {
      const next = pendingHover.current;
      pendingHover.current = null;
      if (next) showNow(next.sample);
    }, delay);
    pendingHover.current = { sample, timer };
  } }), [hide, showNow]);
  return <div ref={host} data-note-hover aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, borderRadius: '50%', boxSizing: 'border-box', pointerEvents: 'none', opacity: 0, willChange: 'transform' }}>
    <canvas ref={canvas} width={1} height={1} style={{ width: '100%', height: '100%', aspectRatio: 'auto', pointerEvents: 'none', background: 'transparent' }} />
  </div>;
});
