/**
 * The planner as a PDF file, downloaded directly (no print window). Each week
 * is drawn as its card — header, whole-week items, then each day with its
 * items as coloured chips — on A4 pages, then packed into a PDF with pdf-lib.
 */

export interface PdfChip {
  text: string;
  color: string;
  done: boolean;
  /** an exam/assignment that comes from a course (dashed border, as in the planner) */
  auto?: boolean;
}

export interface PdfWeek {
  index: number;
  label: string;
  range: string;
  general: PdfChip[];
  days: { label: string; chips: PdfChip[] }[];
  doneColor?: string;
}

const W = 1240; // layout units: A4 at 150 dpi
const H = 1754;
/** Drawn at 2.5x the layout (375 dpi) for a sharp file; 3100x4385 stays under
 *  the 16.7 MP canvas limit of iPad Safari. */
const SCALE = 2.5;
const M = 60;
const GAP = 28;
const COL_W = (W - M * 2 - GAP) / 2;
const PAD = 26;
const CHIP_H = 30;
const CHIP_GAP = 8;
const INK = "#243640";
const MUTED = "#6b7a80";
const PAGE_BG = "#f1eee8";
const CARD_BG = "#fcfbf9";
const CARD_BORDER = "#e3ddd2";

interface Ctx {
  c: CanvasRenderingContext2D;
  rtl: boolean;
  font: string;
}

const setFont = (x: Ctx, size: number, weight = 400) => { x.c.font = `${weight} ${size}px ${x.font}`; };

function fit(x: Ctx, text: string, max: number): string {
  if (x.c.measureText(text).width <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (x.c.measureText(`${text.slice(0, mid)}…`).width <= max) lo = mid; else hi = mid - 1;
  }
  return `${text.slice(0, lo)}…`;
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** Text at an inline-start edge (the right edge in Arabic). */
function text(x: Ctx, s: string, startEdge: number, y: number, color: string) {
  x.c.fillStyle = color;
  x.c.textAlign = "start";
  x.c.textBaseline = "middle";
  x.c.direction = x.rtl ? "rtl" : "ltr";
  x.c.fillText(s, startEdge, y);
}

/** Lays out (and, when draw is true, paints) chips flowing from the inline start
 *  of [left, left+width]; returns the height used. */
function chips(x: Ctx, list: PdfChip[], left: number, top: number, width: number, draw: boolean): number {
  if (!list.length) return CHIP_H;
  setFont(x, 15);
  let lx = 0, row = 0;
  for (const ch of list) {
    const label = fit(x, ch.text, width - 40);
    const cw = Math.min(width, x.c.measureText(label).width + 40);
    if (lx > 0 && lx + cw > width) { lx = 0; row++; }
    if (draw) {
      const cx = x.rtl ? left + width - lx - cw : left + lx;
      const cy = top + row * (CHIP_H + CHIP_GAP);
      roundRect(x.c, cx, cy, cw, CHIP_H, 9);
      x.c.fillStyle = `${ch.color}${ch.auto ? "14" : "1A"}`;
      x.c.fill();
      if (ch.auto) {
        x.c.setLineDash([4, 3]); x.c.strokeStyle = `${ch.color}66`; x.c.lineWidth = 1.2; x.c.stroke(); x.c.setLineDash([]);
      }
      const start = x.rtl ? cx + cw : cx;
      const dir = x.rtl ? -1 : 1;
      x.c.beginPath();
      x.c.arc(start + dir * 15, cy + CHIP_H / 2, 5, 0, Math.PI * 2);
      if (ch.done) { x.c.fillStyle = ch.color; x.c.fill(); } else { x.c.strokeStyle = ch.color; x.c.lineWidth = 1.6; x.c.stroke(); }
      x.c.globalAlpha = ch.done ? 0.5 : 1;
      setFont(x, 15);
      const tx = start + dir * 28;
      text(x, label, tx, cy + CHIP_H / 2 + 1, INK);
      if (ch.done) {
        const tw = x.c.measureText(label).width;
        x.c.strokeStyle = INK; x.c.lineWidth = 1;
        x.c.beginPath(); x.c.moveTo(tx, cy + CHIP_H / 2 + 1); x.c.lineTo(tx + dir * tw, cy + CHIP_H / 2 + 1); x.c.stroke();
      }
      x.c.globalAlpha = 1;
    }
    lx += cw + CHIP_GAP;
  }
  return (row + 1) * CHIP_H + row * CHIP_GAP;
}

/** One week card at (left, top); returns its height. */
function card(x: Ctx, w: PdfWeek, wholeWeekLabel: string, left: number, top: number, draw: boolean): number {
  const inner = COL_W - PAD * 2;
  const start = x.rtl ? left + COL_W - PAD : left + PAD;
  let y = top + PAD;
  const body: (() => void)[] = [];
  // header
  body.push(((yy) => () => { setFont(x, 24, 700); text(x, w.label, start, yy + 14, INK); })(y));
  y += 32;
  if (w.range) { body.push(((yy) => () => { setFont(x, 15); text(x, w.range, start, yy + 9, MUTED); })(y)); y += 26; }
  y += 14;
  // whole week
  body.push(((yy) => () => { setFont(x, 13, 700); text(x, wholeWeekLabel, start, yy + 8, MUTED); })(y));
  y += 24;
  const gy = y;
  const gh = chips(x, w.general, left + PAD, gy, inner, false);
  if (w.general.length) body.push(() => chips(x, w.general, left + PAD, gy, inner, true));
  y += (w.general.length ? gh : 8) + 14;
  // days
  setFont(x, 15);
  const labelW = Math.min(130, Math.max(...w.days.map((d) => x.c.measureText(d.label).width), 60) + 14);
  for (const d of w.days) {
    const dy = y;
    const areaLeft = x.rtl ? left + PAD : left + PAD + labelW;
    const ch = chips(x, d.chips, areaLeft, dy, inner - labelW, false);
    body.push(() => {
      setFont(x, 15); text(x, d.label, start, dy + CHIP_H / 2, MUTED);
      if (d.chips.length) chips(x, d.chips, areaLeft, dy, inner - labelW, true);
    });
    y += Math.max(CHIP_H, ch) + 10;
  }
  const height = y - top + PAD - 10;
  if (draw) {
    roundRect(x.c, left, top, COL_W, height, 26);
    x.c.fillStyle = CARD_BG; x.c.fill();
    if (w.doneColor) { x.c.fillStyle = `${w.doneColor}30`; x.c.fill(); }
    x.c.strokeStyle = CARD_BORDER; x.c.lineWidth = 1.5; x.c.stroke();
    body.forEach((f) => f());
  }
  return height;
}

function newPage(font: string, rtl: boolean): { canvas: HTMLCanvasElement; x: Ctx } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * SCALE); canvas.height = Math.round(H * SCALE);
  const c = canvas.getContext("2d");
  if (!c) throw new Error("canvas");
  c.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  c.imageSmoothingQuality = "high";
  c.fillStyle = PAGE_BG; c.fillRect(0, 0, W, H);
  return { canvas, x: { c, rtl, font } };
}

const png = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas"))), "image/png"));

export async function exportPlannerPdf(weeks: PdfWeek[], opts: { title: string; wholeWeekLabel: string; rtl: boolean }) {
  await document.fonts?.ready;
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(opts.title);
  pdf.setCreator("Haven");
  // One page canvas at a time: each is added to the file and freed before the next.
  const finish = async (canvas: HTMLCanvasElement) => {
    const img = await pdf.embedPng(await (await png(canvas)).arrayBuffer());
    const p = pdf.addPage([595.28, 841.89]);
    p.drawImage(img, { x: 0, y: 0, width: p.getWidth(), height: p.getHeight() });
    canvas.width = 0; canvas.height = 0;
  };
  let page = newPage(font, opts.rtl);
  let y = M;
  // title on the first page
  setFont(page.x, 30, 700);
  text(page.x, opts.title, opts.rtl ? W - M : M, y + 18, INK);
  y += 60;

  for (let i = 0; i < weeks.length; i += 2) {
    const pair = weeks.slice(i, i + 2);
    const rowH = Math.max(...pair.map((w) => card(page.x, w, opts.wholeWeekLabel, 0, 0, false)));
    if (y + rowH > H - M && y > M) {
      await finish(page.canvas);
      page = newPage(font, opts.rtl);
      y = M;
    }
    pair.forEach((w, j) => {
      // reading order: the first card of a row sits at the inline start
      const col = opts.rtl ? 1 - j : j;
      card(page.x, w, opts.wholeWeekLabel, M + col * (COL_W + GAP), y, true);
    });
    y += rowH + GAP;
  }

  await finish(page.canvas);
  const bytes = await pdf.save();
  const { saveExport } = await import('./native/files');
  await saveExport(new Blob([bytes as BlobPart], { type: "application/pdf" }),
    `${opts.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").slice(0, 100) || "Haven"}.pdf`);
}
