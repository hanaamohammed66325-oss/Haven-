import { DEFAULT_NOTE_DOCUMENT_SETTINGS, NOTE_SHAPES, type NoteDocumentSettings, type NoteText, type ShapeHoldTool, type NoteTool, type NoteShapeTool } from './types';
import { validNoteFont } from './fonts';
import { isNoteColor } from './colors';

export type TextPreferences = Required<Pick<NoteText, 'fontFamily' | 'bold' | 'italic' | 'underline' | 'strikethrough' | 'alignment' | 'lineSpacing'>>;
export const DEFAULT_TEXT_PREFERENCES: TextPreferences = { fontFamily: 'sans', bold: false, italic: false, underline: false, strikethrough: false, alignment: 'auto', lineSpacing: 1.35 };
export const DEFAULT_SIZE_PRESETS: Record<ShapeHoldTool, number[]> = { pen: [1, 2.5, 5], pencil: [1, 2, 4], highlighter: [8, 14, 22] };
/** Each tool keeps its own colour slots in the toolbar; editing a slot replaces it in place. */
export const COLOR_PRESET_TOOLS = ['pen', 'pencil', 'highlighter', 'text', 'shape', 'fill'] as const;
export type ColorPresetTool = typeof COLOR_PRESET_TOOLS[number];
export const MAX_COLOR_PRESETS = 12;
export const MAX_SIZE_PRESETS = 6;
export const DEFAULT_COLOR_PRESETS: Record<ColorPresetTool, string[]> = {
  pen: ['#243442', '#426ab2', '#ae4c56'], pencil: ['#243442', '#63736c', '#42766c'], highlighter: ['#f2ce4f', '#73cdb7', '#ef9ab0'],
  text: ['#243442', '#42766c', '#ae4c56'], shape: ['#243442', '#42766c', '#426ab2'], fill: ['#dfece5', '#f6e7b8', '#f4d6da'],
};
export interface ExtraNotesPreferences {
  /** mode 'auto' follows the device's reduce-motion setting (calm when it is on). */
  havi: { hidden:boolean; mode:'auto'|'calm'|'normal'; drawing:boolean };
  textFormatting: TextPreferences;
  savedColors: string[];
  colorPresets: Record<ColorPresetTool, string[]>;
  sizePresets: Record<ShapeHoldTool, number[]>;
  documentDefaults: NoteDocumentSettings;
  activeTool: NoteTool;
  shapeAppearance: { fillOpacity: number; cornerRadius: number };
  selectionResolution: number;
  aspectLocked: boolean;
  preferredShape: NoteShapeTool;
  showPages: boolean;
}

export function safeExtraPreferences(value: unknown): ExtraNotesPreferences {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const text = source.textFormatting && typeof source.textFormatting === 'object' ? source.textFormatting as Record<string, unknown> : {};
  const document = source.documentDefaults && typeof source.documentDefaults === 'object' ? source.documentDefaults as Record<string, unknown> : {};
  const defaults = { ...DEFAULT_NOTE_DOCUMENT_SETTINGS };
  for (const key of Object.keys(defaults) as (keyof NoteDocumentSettings)[]) {
    if (key === 'locked' || key === 'toolbarTools') continue;
    const original = defaults[key], candidate = document[key];
    if (typeof original === 'boolean' && typeof candidate === 'boolean') Object.assign(defaults, { [key]: candidate });
  }
  if (['top', 'bottom', 'left', 'right'].includes(String(document.toolbarPosition))) defaults.toolbarPosition = document.toolbarPosition as NoteDocumentSettings['toolbarPosition'];
  if (document.sidebarPosition === 'start' || document.sidebarPosition === 'end') defaults.sidebarPosition = document.sidebarPosition;
  if (document.undoRedoPosition === 'header' || document.undoRedoPosition === 'toolbar') defaults.undoRedoPosition = document.undoRedoPosition;
  if (Array.isArray(document.toolbarTools)) defaults.toolbarTools = [...new Set(document.toolbarTools.filter((tool): tool is NonNullable<NoteDocumentSettings['toolbarTools']>[number] => ['pen','pencil','highlighter','eraser','lasso','text','line','arrow','triangle','square','rectangle','circle','ellipse','polygon','diamond','pentagon','star','hand'].includes(tool)))];
  const colorList = (value: unknown) => Array.isArray(value) ? value.filter(isNoteColor).map(color => color.toLowerCase()) : [];
  const legacyColors = colorList(source.savedColors);
  const colorSource = source.colorPresets && typeof source.colorPresets === 'object' && !Array.isArray(source.colorPresets) ? source.colorPresets as Record<string, unknown> : null;
  // Before per-tool slots, saved colours lived in one shared list: carry them into every writing tool once.
  const colors = (tool: ColorPresetTool) => {
    const saved = colorSource && Array.isArray(colorSource[tool]) ? colorList(colorSource[tool]) : null;
    const base = saved ?? [...DEFAULT_COLOR_PRESETS[tool], ...(tool === 'highlighter' || tool === 'fill' ? [] : legacyColors)];
    return [...new Set(base)].slice(0, MAX_COLOR_PRESETS);
  };
  const presets = source.sizePresets && typeof source.sizePresets === 'object' ? source.sizePresets as Record<string, unknown> : {};
  const shape = source.shapeAppearance && typeof source.shapeAppearance === 'object' ? source.shapeAppearance as Record<string,unknown> : {};
  const sizes = (tool: ShapeHoldTool) => {
    const valid = Array.isArray(presets[tool]) ? [...new Set((presets[tool] as unknown[]).filter((size): size is number => typeof size === 'number' && Number.isFinite(size) && size >= .1 && size <= 40))].slice(0, MAX_SIZE_PRESETS) : [];
    return valid.length ? valid : [...DEFAULT_SIZE_PRESETS[tool]];
  };
  const havi=source.havi && typeof source.havi==='object' ? source.havi as Record<string,unknown> : {};
  return {
    // Older saves only had lessOften, which is now calm mode.
    havi: { hidden:havi.hidden===true, mode:havi.mode==='calm'||havi.mode==='normal'?havi.mode:havi.lessOften===true?'calm':'auto', drawing:havi.drawing!==false },
    textFormatting: { fontFamily: validNoteFont(text.fontFamily) ? text.fontFamily : 'sans', bold: text.bold === true, italic: text.italic === true, underline: text.underline === true, strikethrough: text.strikethrough === true, alignment: ['left','center','right'].includes(String(text.alignment)) ? text.alignment as TextPreferences['alignment'] : 'auto', lineSpacing: typeof text.lineSpacing === 'number' && Number.isFinite(text.lineSpacing) && text.lineSpacing >= 1 && text.lineSpacing <= 2.5 ? text.lineSpacing : 1.35 },
    savedColors: Array.isArray(source.savedColors) ? [...new Set(source.savedColors.filter(isNoteColor).map(color => color.toLowerCase()))].slice(0, 24) : [],
    colorPresets: Object.fromEntries(COLOR_PRESET_TOOLS.map(tool => [tool, colors(tool)])) as Record<ColorPresetTool, string[]>,
    sizePresets: { pen: sizes('pen'), pencil: sizes('pencil'), highlighter: sizes('highlighter') },
    documentDefaults: defaults,
    activeTool: ['pen','pencil','highlighter','eraser','lasso','text','line','arrow','triangle','square','rectangle','circle','ellipse','polygon','diamond','pentagon','star','hand'].includes(String(source.activeTool)) ? source.activeTool as NoteTool : 'pen',
    shapeAppearance: { fillOpacity: typeof shape.fillOpacity === 'number' && Number.isFinite(shape.fillOpacity) && shape.fillOpacity >= 0 && shape.fillOpacity <= 1 ? shape.fillOpacity : 0, cornerRadius: typeof shape.cornerRadius === 'number' && Number.isFinite(shape.cornerRadius) && shape.cornerRadius >= 0 && shape.cornerRadius <= 60 ? shape.cornerRadius : 0 },
    selectionResolution: source.selectionResolution === 1 || source.selectionResolution === 4 ? source.selectionResolution : 2,
    aspectLocked: source.aspectLocked !== false,
    preferredShape: NOTE_SHAPES.includes(source.preferredShape as NoteShapeTool) ? source.preferredShape as NoteShapeTool : 'line',
    showPages: source.showPages === true,
  };
}
