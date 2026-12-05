import { validToolPreferences, mergeToolPreferences } from './toolPreferences';
import { NOTES_DATABASE_VERSION, NOTES_REVISION_INDEX, upgradeNotesDatabase } from './notesDatabase';
import { emptyLibrary, newId, NOTE_SCROLL_DIRECTIONS, NOTE_ZOOM_LIMIT_RANGE, NOTE_SHAPES, type DrawingTool, type NoteElement, type NotesLibrary, type Notebook } from "./types";
import { validMeetingDate, validMeetingTime } from "./schedule";
import { validNoteFont } from './fonts';
import { currentDataGeneration, withDeviceDataLock } from '../accountReset';
import { assertLocalScopeGeneration } from '../accountResetLocal';
import { mergeLibraries } from './mergeCloudLibraries';
import { mergeStickerLibraries } from './stickers';
import { pendingNoteAsset } from './assetAvailability';
import { fountainInkValid } from './fountainInk';

async function writeScope<T>(scope: string, work: () => Promise<T>, expectedGeneration?: number): Promise<T> {
  return withDeviceDataLock(async () => {
    await assertLocalScopeGeneration(scope);
    if (expectedGeneration !== undefined && currentDataGeneration(scope.slice(8)) !== expectedGeneration) throw Error("account_generation_changed");
    return work();
  });
}

const DATABASE_NAME = "haven-notes";
const BLOCKED_WAIT_MS = 5000;
// Version 2 keeps the exact stores while fencing pre-reset legacy writers.
const LIBRARIES_STORE = "libraries";
const ASSETS_STORE = "assets";
const STORES = [LIBRARIES_STORE, ASSETS_STORE];

export type NotesStorageErrorCode = "unavailable" | "blocked" | "incompatible" | "corrupt" | "failed";

/** A storage failure with a stable category for UI retry decisions. */
export class NotesStorageError extends Error {
  readonly code: NotesStorageErrorCode;
  readonly cause?: unknown;

  constructor(code: NotesStorageErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "NotesStorageError";
    this.code = code;
    this.cause = cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Raised when the library changed after the caller read its revision. */
export class NotesConflictError extends Error {
  readonly expectedRevision: number;
  readonly currentRevision: number;

  constructor(expectedRevision: number, currentRevision: number) {
    super(`Notes changed in another tab (expected revision ${expectedRevision}, current revision ${currentRevision}).`);
    this.name = "NotesConflictError";
    this.expectedRevision = expectedRevision;
    this.currentRevision = currentRevision;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

interface LibraryRecord {
  scope: string;
  library: NotesLibrary;
  /** New for every write through writeLibrary. Identifies this exact stored content. */
  stamp?: string;
}

interface AssetRecord {
  scope: string;
  id: string;
  blob: Blob;
}

type ValidationSource = "stored" | "input";
type TransactionWork<T> = (
  transaction: IDBTransaction,
  done: (value: T) => void,
  fail: (error: unknown) => void,
) => void;

function validationError(source: ValidationSource, code: "corrupt" | "incompatible", message: string): never {
  if (source === "stored") throw new NotesStorageError(code, message);
  throw new TypeError(message);
}

function objectValue(value: unknown, path: string, source: ValidationSource): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    validationError(source, "corrupt", `${path} is not an object.`);
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, path: string, source: ValidationSource): string {
  if (typeof value !== "string") validationError(source, "corrupt", `${path} is not a string.`);
  return value;
}

function idValue(value: unknown, path: string, source: ValidationSource): string {
  const result = stringValue(value, path, source);
  if (!result) validationError(source, "corrupt", `${path} is empty.`);
  return result;
}

function finiteNumber(value: unknown, path: string, source: ValidationSource): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    validationError(source, "corrupt", `${path} is not a finite number.`);
  }
  return value;
}

function nonNegativeInteger(value: unknown, path: string, source: ValidationSource): number {
  const result = finiteNumber(value, path, source);
  if (!Number.isSafeInteger(result) || result < 0) {
    validationError(source, "corrupt", `${path} is not a non-negative integer.`);
  }
  return result;
}

function positiveNumber(value: unknown, path: string, source: ValidationSource): number {
  const result = finiteNumber(value, path, source);
  if (result <= 0) validationError(source, "corrupt", `${path} must be positive.`);
  return result;
}

function booleanValue(value: unknown, path: string, source: ValidationSource): boolean {
  if (typeof value !== "boolean") validationError(source, "corrupt", `${path} is not a boolean.`);
  return value;
}

function nullableString(value: unknown, path: string, source: ValidationSource): string | null {
  if (value === null) return null;
  return stringValue(value, path, source);
}

function arrayValue(value: unknown, path: string, source: ValidationSource): unknown[] {
  if (!Array.isArray(value)) validationError(source, "corrupt", `${path} is not an array.`);
  return value;
}

function oneOf<T extends string>(value: unknown, values: readonly T[], path: string, source: ValidationSource): T {
  if (typeof value !== "string" || !values.includes(value as T)) {
    validationError(source, "corrupt", `${path} has an unsupported value.`);
  }
  return value as T;
}

const DRAWING_TOOLS = ["pen", "pencil", "highlighter", ...NOTE_SHAPES] as const satisfies readonly DrawingTool[];
const PAPER_STYLES = ["plain", "ruled", "grid", "dots"] as const;
const NOTEBOOK_COVERS = ["linen", "minimal", "arch", "none"] as const;

function validatePoint(value: unknown, path: string, source: ValidationSource): void {
  const point = objectValue(value, path, source);
  finiteNumber(point.x, `${path}.x`, source);
  finiteNumber(point.y, `${path}.y`, source);
  finiteNumber(point.p, `${path}.p`, source);
  finiteNumber(point.t, `${path}.t`, source);
  if (point.angle !== undefined) {
    const angle = finiteNumber(point.angle, `${path}.angle`, source);
    if (angle < 0 || angle >= 360) validationError(source, "corrupt", `${path}.angle is outside 0–360.`);
  }
}

function validateElement(value: unknown, path: string, source: ValidationSource): void {
  const element = objectValue(value, path, source) as Partial<NoteElement> & Record<string, unknown>;
  idValue(element.id, `${path}.id`, source);
  if (element.createdBy !== undefined) idValue(element.createdBy, `${path}.createdBy`, source);
  if (element.rotation !== undefined) {
    const rotation = finiteNumber(element.rotation, `${path}.rotation`, source);
    if (rotation < -180 || rotation > 180) validationError(source, "corrupt", `${path}.rotation is outside the supported range.`);
  }
  if (element.transform !== undefined) {
    const matrix = arrayValue(element.transform, `${path}.transform`, source);
    if (matrix.length !== 4) validationError(source, "corrupt", `${path}.transform must contain four coefficients.`);
    matrix.forEach((value, index) => finiteNumber(value, `${path}.transform[${index}]`, source));
    const [a, b, c, d] = matrix as number[];
    const determinant = a * d - b * c;
    if (!Number.isFinite(determinant) || determinant <= 0) validationError(source, "corrupt", `${path}.transform must be invertible and preserve orientation.`);
  }
  if (element.stickyNoteId !== undefined && element.stickyNoteId !== null) idValue(element.stickyNoteId, `${path}.stickyNoteId`, source);
  if (element.attachmentUpdatedAt !== undefined) finiteNumber(element.attachmentUpdatedAt, `${path}.attachmentUpdatedAt`, source);
  if (element.kind === "image" && element.stickyNote !== undefined) booleanValue(element.stickyNote, `${path}.stickyNote`, source);
  if (element.groupId !== undefined) idValue(element.groupId, `${path}.groupId`, source);
  if (element.kind === "stroke") {
    if (element.fountainInk !== undefined) {
      const ink = objectValue(element.fountainInk, `${path}.fountainInk`, source);
      if (element.tool !== 'pen' || ink.version !== 1 || !fountainInkValid(ink)) {
        validationError(source, "corrupt", `${path}.fountainInk is not a supported Fountain outline.`);
      }
    }
    if (element.nativeInk !== undefined) {
      const ink = objectValue(element.nativeInk, `${path}.nativeInk`, source);
      if (element.tool !== 'highlighter' || ink.version !== 1 || !fountainInkValid(ink)) {
        validationError(source, "corrupt", `${path}.nativeInk is not a supported marker outline.`);
      }
    }
    if (element.pencilOutline !== undefined) {
      const ink = objectValue(element.pencilOutline, `${path}.pencilOutline`, source);
      if (element.tool !== 'pencil' || ink.version !== 1 || !fountainInkValid(ink)) {
        validationError(source, "corrupt", `${path}.pencilOutline is not a supported Pencil outline.`);
      }
    }
    if (element.renderer !== undefined && element.renderer !== 2 && element.renderer !== 3 && element.renderer !== 4 && element.renderer !== 5 && element.renderer !== 6) validationError(source, "corrupt", `${path}.renderer has an unsupported value.`);
    if (element.shapePath !== undefined) {
      const fitted = objectValue(element.shapePath, `${path}.shapePath`, source);
      booleanValue(fitted.closed, `${path}.shapePath.closed`, source);
      if (!NOTE_SHAPES.includes(element.tool as typeof NOTE_SHAPES[number])) validationError(source, 'corrupt', `${path}.shapePath requires a geometric tool.`);
    }
    if (element.nibAngle !== undefined) {
      const angle = finiteNumber(element.nibAngle, `${path}.nibAngle`, source);
      if (angle < 0 || angle >= 360) validationError(source, "corrupt", `${path}.nibAngle is outside 0–360.`);
    }
    if (element.inputStep !== undefined && finiteNumber(element.inputStep, `${path}.inputStep`, source) <= 0) validationError(source, "corrupt", `${path}.inputStep must be positive.`);
    if (element.inputModel !== undefined && element.inputModel !== 'precise') validationError(source, 'corrupt', `${path}.inputModel is unsupported.`);
    if (element.inputRevision !== undefined && element.inputRevision !== 2 && element.inputRevision !== 3) validationError(source, 'corrupt', `${path}.inputRevision is unsupported.`);
    if (element.transformOrigin !== undefined) {
      const origin = arrayValue(element.transformOrigin, `${path}.transformOrigin`, source);
      if (origin.length !== 2) validationError(source, "corrupt", `${path}.transformOrigin must contain two coordinates.`);
      origin.forEach((value, index) => finiteNumber(value, `${path}.transformOrigin[${index}]`, source));
    }
    oneOf(element.tool, DRAWING_TOOLS, `${path}.tool`, source);
    stringValue(element.color, `${path}.color`, source);
    positiveNumber(element.width, `${path}.width`, source);
    if (element.fillColor !== undefined) stringValue(element.fillColor, `${path}.fillColor`, source);
    if (element.fillOpacity !== undefined) {
      const opacity = finiteNumber(element.fillOpacity, `${path}.fillOpacity`, source);
      if (opacity < 0 || opacity > 1) validationError(source, "corrupt", `${path}.fillOpacity is outside 0–1.`);
    }
    if (element.cornerRadius !== undefined) {
      const radius = finiteNumber(element.cornerRadius, `${path}.cornerRadius`, source);
      if (radius < 0 || radius > 1000) validationError(source, "corrupt", `${path}.cornerRadius is outside the supported range.`);
    }
    if (element.tuning !== undefined) {
      const tuning = objectValue(element.tuning, `${path}.tuning`, source);
      oneOf(tuning.style, ['fountain', 'ball', 'brush'], `${path}.tuning.style`, source);
      if (tuning.response !== undefined) {
        const response = finiteNumber(tuning.response, `${path}.tuning.response`, source);
        if (response < 0 || response > 1) validationError(source, 'corrupt', `${path}.tuning.response is outside 0–1.`);
      }
      for (const key of ['smoothing', 'streamline', 'pressureSensitivity', 'tipSharpness', 'tipFlatness', 'speedSensitivity']) {
        const amount = finiteNumber(tuning[key], `${path}.tuning.${key}`, source);
        if (amount < 0 || amount > 1) validationError(source, "corrupt", `${path}.tuning.${key} is outside 0–1.`);
      }
    }
    if (element.highlight !== undefined) {
      const highlight = objectValue(element.highlight, `${path}.highlight`, source);
      if (highlight.response !== undefined) {
        const response = finiteNumber(highlight.response, `${path}.highlight.response`, source);
        if (response < 0 || response > 1) validationError(source, 'corrupt', `${path}.highlight.response is outside 0–1.`);
      }
      for (const key of ['stabilization', 'opacity']) {
        const amount = finiteNumber(highlight[key], `${path}.highlight.${key}`, source);
        if (amount < 0 || amount > 1) validationError(source, "corrupt", `${path}.highlight.${key} is outside 0–1.`);
      }
      booleanValue(highlight.straight, `${path}.highlight.straight`, source);
    }
    booleanValue(element.pressure, `${path}.pressure`, source);
    const points = arrayValue(element.points, `${path}.points`, source);
    // An ordinary point needs no error path; anything unusual gets the full check and its message.
    for (let index = 0; index < points.length; index++) {
      const point = points[index] as Record<string, unknown> | null;
      if (typeof point === 'object' && point !== null && !Array.isArray(point) && Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.p) && Number.isFinite(point.t) && point.angle === undefined) continue;
      validatePoint(point, `${path}.points[${index}]`, source);
    }
    return;
  }
  if (element.kind === "text") {
    finiteNumber(element.x, `${path}.x`, source);
    finiteNumber(element.y, `${path}.y`, source);
    positiveNumber(element.w, `${path}.w`, source);
    positiveNumber(element.h, `${path}.h`, source);
    stringValue(element.text, `${path}.text`, source);
    positiveNumber(element.fontSize, `${path}.fontSize`, source);
    stringValue(element.color, `${path}.color`, source);
    if (element.fontFamily !== undefined && !validNoteFont(element.fontFamily)) validationError(source, 'corrupt', `${path}.fontFamily is unsupported.`);
    if (element.handwritingTool !== undefined) oneOf(element.handwritingTool, ['pen', 'pencil'], `${path}.handwritingTool`, source);
    if (element.sourceInk !== undefined) {
      const ink = arrayValue(element.sourceInk, `${path}.sourceInk`, source);
      if (!ink.length || ink.length > 256) validationError(source, 'corrupt', `${path}.sourceInk exceeds the supported range.`);
      ink.forEach((stroke, index) => {
        if (objectValue(stroke, `${path}.sourceInk[${index}]`, source).kind !== 'stroke') validationError(source, 'corrupt', `${path}.sourceInk must contain ink only.`);
        validateElement(stroke, `${path}.sourceInk[${index}]`, source);
      });
    }
    for (const key of ['bold', 'italic', 'underline', 'strikethrough']) {
      if (element[key] !== undefined) booleanValue(element[key], `${path}.${key}`, source);
    }
    if (element.alignment !== undefined) oneOf(element.alignment, ['auto', 'left', 'center', 'right'], `${path}.alignment`, source);
    if (element.lineSpacing !== undefined) {
      const spacing = finiteNumber(element.lineSpacing, `${path}.lineSpacing`, source);
      if (spacing < 1 || spacing > 3) validationError(source, 'corrupt', `${path}.lineSpacing is outside the supported range.`);
    }
    return;
  }
  if (element.kind === "image") {
    idValue(element.assetId, `${path}.assetId`, source);
    finiteNumber(element.x, `${path}.x`, source);
    finiteNumber(element.y, `${path}.y`, source);
    positiveNumber(element.w, `${path}.w`, source);
    positiveNumber(element.h, `${path}.h`, source);
    return;
  }
  validationError(source, "corrupt", `${path}.kind is unsupported.`);
}

function validatePage(value: unknown, path: string, source: ValidationSource): void {
  const page = objectValue(value, path, source);
  idValue(page.id, `${path}.id`, source);
  positiveNumber(page.width, `${path}.width`, source);
  positiveNumber(page.height, `${path}.height`, source);
  if (page.layout !== undefined) {
    const layout = objectValue(page.layout, `${path}.layout`, source);
    nonNegativeInteger(layout.updatedAt, `${path}.layout.updatedAt`, source);
    for (const key of ['x', 'y'] as const) { if (finiteNumber(layout[key], `${path}.layout.${key}`, source) < 0) validationError(source, 'corrupt', `${path}.layout.${key} must not be negative.`); }
    positiveNumber(layout.width, `${path}.layout.width`, source); positiveNumber(layout.height, `${path}.layout.height`, source);
    if (Number(layout.x) + Number(layout.width) > Number(page.width) + .001 || Number(layout.y) + Number(layout.height) > Number(page.height) + .001) validationError(source, 'corrupt', `${path}.layout must fit the page.`);
  }
  if (page.rotation !== undefined && ![0, 90, 180, 270].includes(finiteNumber(page.rotation, `${path}.rotation`, source))) {
    validationError(source, 'corrupt', `${path}.rotation is unsupported.`);
  }
  oneOf(page.paper, PAPER_STYLES, `${path}.paper`, source);
  stringValue(page.paperColor, `${path}.paperColor`, source);
  if (page.background !== undefined) {
    const background = objectValue(page.background, `${path}.background`, source);
    idValue(background.assetId, `${path}.background.assetId`, source);
    nonNegativeInteger(background.pageIndex, `${path}.background.pageIndex`, source);
  }
  const elements = arrayValue(page.elements, `${path}.elements`, source);
  elements.forEach((element, index) => validateElement(element, `${path}.elements[${index}]`, source));
  if (page.highlights !== undefined) {
    const highlights = arrayValue(page.highlights, `${path}.highlights`, source);
    const seen = new Set<string>();
    highlights.forEach((value, index) => {
      const label = `${path}.highlights[${index}]`, item = objectValue(value, label, source);
      const id = idValue(item.id, `${label}.id`, source);
      if (seen.has(id)) validationError(source, 'corrupt', `${label}.id is duplicated.`);
      seen.add(id);
      for (const field of ["collectionId", "groupId"]) if (item[field] !== undefined && item[field] !== null) idValue(item[field], `${label}.${field}`, source);
      stringValue(item.category, `${label}.category`, source); stringValue(item.title, `${label}.title`, source);
      const color = stringValue(item.color, `${label}.color`, source);
      if (!/^#[0-9a-f]{6}$/i.test(color)) validationError(source, 'corrupt', `${label}.color is unsupported.`);
      if (item.style !== undefined && !['chalk', 'brush', 'soft'].includes(stringValue(item.style, `${label}.style`, source))) validationError(source, 'corrupt', `${label}.style is unsupported.`);
      for (const key of ['order', 'collectionOrder', 'updatedAt']) finiteNumber(item[key], `${label}.${key}`, source);
      if (item.deletedAt !== undefined) finiteNumber(item.deletedAt, `${label}.deletedAt`, source);
      const validateRegion = (value: unknown, label: string) => {
        const points = arrayValue(value, label, source);
        if (points.length < 3) validationError(source, 'corrupt', `${label} needs an area.`);
        points.forEach((value, i) => { const point = objectValue(value, `${label}[${i}]`, source); finiteNumber(point.x, `${label}[${i}].x`, source); finiteNumber(point.y, `${label}[${i}].y`, source); });
      };
      validateRegion(item.points, `${label}.points`);
      if (item.regions !== undefined) arrayValue(item.regions, `${label}.regions`, source).forEach((region, i) => validateRegion(region, `${label}.regions[${i}]`));
    });
  }
  booleanValue(page.bookmarked, `${path}.bookmarked`, source);
  if (page.outlineTitle !== undefined) stringValue(page.outlineTitle, `${path}.outlineTitle`, source);
}

function validateCoverImage(value: unknown, path: string, source: ValidationSource): void {
  if (value === undefined) return;
  const cover = objectValue(value, path, source);
  if (cover.src !== null && (typeof cover.src !== 'string' || cover.src.length > 32_768 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(cover.src))) {
    validationError(source, "corrupt", `${path}.src must be a bounded JPEG cover.`);
  }
  if (cover.assetId !== undefined) {
    if (cover.src === null) validationError(source, "corrupt", `${path} cannot reference a cleared cover.`);
    idValue(cover.assetId, `${path}.assetId`, source);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cover.assetId as string))
      validationError(source, "corrupt", `${path}.assetId must identify an attachment.`);
  }
  finiteNumber(cover.updatedAt, `${path}.updatedAt`, source);
}

function validateNotebook(value: unknown, path: string, source: ValidationSource): void {
  const notebook = objectValue(value, path, source) as Partial<Notebook> & Record<string, unknown>;
  idValue(notebook.id, `${path}.id`, source);
  nullableString(notebook.folderId, `${path}.folderId`, source);
  if (notebook.dividerId !== undefined) stringValue(notebook.dividerId, `${path}.dividerId`, source);
  if (notebook.studyCoverage !== undefined) {
    const seen = new Set<string>();
    arrayValue(notebook.studyCoverage, `${path}.studyCoverage`, source).forEach((raw, index) => {
      const label = `${path}.studyCoverage[${index}]`, item = objectValue(raw, label, source);
      const id = idValue(item.id, `${label}.id`, source);
      if (seen.has(id)) validationError(source, 'corrupt', `${label}.id is duplicated.`); seen.add(id);
      idValue(item.courseId, `${label}.courseId`, source);
      if (item.componentId !== undefined) idValue(item.componentId, `${label}.componentId`, source);
      stringValue(item.name, `${label}.name`, source);
      oneOf(item.type, ['quiz', 'midterm', 'final', 'project', 'assignment', 'custom'], `${label}.type`, source);
      oneOf(item.mode, ['all', 'pages'], `${label}.mode`, source);
      for (const field of ['pageIds', 'excludedPageIds']) arrayValue(item[field], `${label}.${field}`, source).forEach(id => idValue(id, `${label}.${field}`, source));
      finiteNumber(item.updatedAt, `${label}.updatedAt`, source);
      if (item.deletedAt !== null) finiteNumber(item.deletedAt, `${label}.deletedAt`, source);
    });
  }
  stringValue(notebook.title, `${path}.title`, source);
  stringValue(notebook.color, `${path}.color`, source);
  if (notebook.kind !== undefined) oneOf(notebook.kind, ['lecture', 'note'] as const, `${path}.kind`, source);
  oneOf(notebook.cover, NOTEBOOK_COVERS, `${path}.cover`, source);
  validateCoverImage(notebook.coverImage, `${path}.coverImage`, source);
  if (notebook.scrollDirection !== undefined) oneOf(notebook.scrollDirection, NOTE_SCROLL_DIRECTIONS, `${path}.scrollDirection`, source);
  if (notebook.zoomLimits !== undefined) {
    const limits = objectValue(notebook.zoomLimits, `${path}.zoomLimits`, source);
    const min = finiteNumber(limits.min, `${path}.zoomLimits.min`, source);
    const max = finiteNumber(limits.max, `${path}.zoomLimits.max`, source);
    if (min < NOTE_ZOOM_LIMIT_RANGE.min || max > NOTE_ZOOM_LIMIT_RANGE.max || min >= max) {
      validationError(source, "corrupt", `${path}.zoomLimits are outside the supported range.`);
    }
  }
  if (notebook.documentSettings !== undefined) {
    const settings = objectValue(notebook.documentSettings, `${path}.documentSettings`, source);
    if (settings.locked !== undefined) booleanValue(settings.locked, `${path}.documentSettings.locked`, source);
    if (settings.stylusPressure !== undefined) booleanValue(settings.stylusPressure, `${path}.documentSettings.stylusPressure`, source);
    if (settings.drawWithFinger !== undefined) booleanValue(settings.drawWithFinger, `${path}.documentSettings.drawWithFinger`, source);
    if (settings.palmRejection !== undefined) booleanValue(settings.palmRejection, `${path}.documentSettings.palmRejection`, source);
    if (settings.fullscreenFitWidth !== undefined) booleanValue(settings.fullscreenFitWidth, `${path}.documentSettings.fullscreenFitWidth`, source);
    if (settings.showStatusBar !== undefined) booleanValue(settings.showStatusBar, `${path}.documentSettings.showStatusBar`, source);
    if (settings.pullToAddPage !== undefined) booleanValue(settings.pullToAddPage, `${path}.documentSettings.pullToAddPage`, source);
    if (settings.autoAdvanceZoom !== undefined) booleanValue(settings.autoAdvanceZoom, `${path}.documentSettings.autoAdvanceZoom`, source);
    if (settings.autoScreenLock !== undefined) booleanValue(settings.autoScreenLock, `${path}.documentSettings.autoScreenLock`, source);
    if (settings.hoverPreview !== undefined) booleanValue(settings.hoverPreview, `${path}.documentSettings.hoverPreview`, source);
    if (settings.showImageTool !== undefined) booleanValue(settings.showImageTool, `${path}.documentSettings.showImageTool`, source);
    if (settings.toolbarTools !== undefined) {
      const toolbarTools = arrayValue(settings.toolbarTools, `${path}.documentSettings.toolbarTools`, source);
      toolbarTools.forEach((tool, index) => oneOf(tool, ['pen', 'pencil', 'highlighter', 'eraser', 'lasso', 'text', 'hand', 'line', 'rectangle', 'ellipse'], `${path}.documentSettings.toolbarTools[${index}]`, source));
      if (new Set(toolbarTools).size !== toolbarTools.length) validationError(source, 'corrupt', `${path}.documentSettings.toolbarTools contains duplicates.`);
    }
    booleanValue(settings.showPageNumbers, `${path}.documentSettings.showPageNumbers`, source);
    oneOf(settings.toolbarPosition, ['top', 'bottom', 'left', 'right'], `${path}.documentSettings.toolbarPosition`, source);
    oneOf(settings.sidebarPosition, ['start', 'end'], `${path}.documentSettings.sidebarPosition`, source);
    oneOf(settings.undoRedoPosition, ['header', 'toolbar'], `${path}.documentSettings.undoRedoPosition`, source);
  }
  const pages = arrayValue(notebook.pages, `${path}.pages`, source);
  pages.forEach((page, index) => validatePage(page, `${path}.pages[${index}]`, source));
  if (notebook.pageTrash !== undefined) {
    const trash = arrayValue(notebook.pageTrash, `${path}.pageTrash`, source);
    trash.forEach((entry, index) => {
      const item = objectValue(entry, `${path}.pageTrash[${index}]`, source);
      validatePage(item.page, `${path}.pageTrash[${index}].page`, source);
      nonNegativeInteger(item.index, `${path}.pageTrash[${index}].index`, source);
      finiteNumber(item.deletedAt, `${path}.pageTrash[${index}].deletedAt`, source);
      if (item.purgedAt !== undefined) finiteNumber(item.purgedAt, `${path}.pageTrash[${index}].purgedAt`, source);
    });
  }
  finiteNumber(notebook.createdAt, `${path}.createdAt`, source);
  finiteNumber(notebook.updatedAt, `${path}.updatedAt`, source);
  if (notebook.deletedAt !== null) finiteNumber(notebook.deletedAt, `${path}.deletedAt`, source);
  if (notebook.purgedAt !== undefined) finiteNumber(notebook.purgedAt, `${path}.purgedAt`, source);
  booleanValue(notebook.starred, `${path}.starred`, source);
}

function validateLibrary(value: unknown, source: ValidationSource): asserts value is NotesLibrary {
  const library = objectValue(value, "library", source);
  if (library.toolPreferences !== undefined && !validToolPreferences(library.toolPreferences)) validationError(source, "corrupt", "Invalid tool preferences.");
  if (library.schema !== 1) validationError(source, "incompatible", "The stored Notes schema is unsupported.");
  nonNegativeInteger(library.revision, "library.revision", source);

  if (library.highlightCollections !== undefined) {
    const seen = new Set<string>();
    arrayValue(library.highlightCollections, 'library.highlightCollections', source).forEach((raw, index) => {
      const path = `library.highlightCollections[${index}]`, item = objectValue(raw, path, source);
      const id = idValue(item.id, `${path}.id`, source);
      if (seen.has(id)) validationError(source, 'corrupt', `${path}.id is duplicated.`); seen.add(id);
      idValue(item.courseId, `${path}.courseId`, source); stringValue(item.title, `${path}.title`, source);
      if (item.activeGroupId !== undefined && item.activeGroupId !== null) idValue(item.activeGroupId, `${path}.activeGroupId`, source);
      finiteNumber(item.updatedAt, `${path}.updatedAt`, source);
      if (item.deletedAt !== null) finiteNumber(item.deletedAt, `${path}.deletedAt`, source);
      if (item.items !== undefined) {
        const links = new Set<string>();
        arrayValue(item.items, `${path}.items`, source).forEach((raw, index) => {
          const label = `${path}.items[${index}]`, link = objectValue(raw, label, source), id = idValue(link.id, `${label}.id`, source);
          if (links.has(id)) validationError(source, 'corrupt', `${label}.id is duplicated.`); links.add(id);
          for (const field of ['notebookId', 'pageId', 'highlightId', 'groupId']) idValue(link[field], `${label}.${field}`, source);
          finiteNumber(link.updatedAt, `${label}.updatedAt`, source);
          if (link.deletedAt !== null) finiteNumber(link.deletedAt, `${label}.deletedAt`, source);
        });
      }
      const groups = new Set<string>();
      arrayValue(item.groups, `${path}.groups`, source).forEach((raw, index) => {
        const label = `${path}.groups[${index}]`, group = objectValue(raw, label, source), id = idValue(group.id, `${label}.id`, source);
        if (groups.has(id)) validationError(source, 'corrupt', `${label}.id is duplicated.`); groups.add(id);
        stringValue(group.title, `${label}.title`, source); stringValue(group.color, `${label}.color`, source);
        finiteNumber(group.updatedAt, `${label}.updatedAt`, source);
        if (group.deletedAt !== null) finiteNumber(group.deletedAt, `${label}.deletedAt`, source);
      });
    });
  }
  if (library.stickers !== undefined) {
    const ids = new Set<string>();
    arrayValue(library.stickers, 'library.stickers', source).forEach((value, index) => {
      const path = `library.stickers[${index}]`, sticker = objectValue(value, path, source);
      const id = idValue(sticker.id, `${path}.id`, source);
      if (ids.has(id)) validationError(source, 'corrupt', `${path}.id is duplicated.`);
      ids.add(id);
      stringValue(sticker.title, `${path}.title`, source);
      if (sticker.builtinId !== undefined) stringValue(sticker.builtinId, `${path}.builtinId`, source);
      if (sticker.assetId !== undefined) {
        idValue(sticker.assetId, `${path}.assetId`, source);
        positiveNumber(sticker.width, `${path}.width`, source); positiveNumber(sticker.height, `${path}.height`, source);
      } else if (sticker.builtinId === undefined) validationError(source, 'corrupt', `${path} has no sticker source.`);
      for (const key of ['createdAt', 'updatedAt', 'favoriteUpdatedAt', 'lastUsedAt']) nonNegativeInteger(sticker[key], `${path}.${key}`, source);
      booleanValue(sticker.favorite, `${path}.favorite`, source);
      if (sticker.deletedAt !== null) nonNegativeInteger(sticker.deletedAt, `${path}.deletedAt`, source);
    });
  }

  if (library.folderDeletions !== undefined) {
    const ids = new Set<string>();
    arrayValue(library.folderDeletions, "library.folderDeletions", source).forEach((value, index) => {
      const path = `library.folderDeletions[${index}]`;
      const deletion = objectValue(value, path, source);
      const id = idValue(deletion.id, `${path}.id`, source);
      if (ids.has(id)) validationError(source, "corrupt", `${path}.id is duplicated.`);
      ids.add(id);
      nonNegativeInteger(deletion.deletedAt, `${path}.deletedAt`, source);
      nullableString(deletion.parentId, `${path}.parentId`, source);
      if (deletion.dividerId !== undefined) idValue(deletion.dividerId, `${path}.dividerId`, source);
    });
  }

  const folders = arrayValue(library.folders, "library.folders", source);
  folders.forEach((value, index) => {
    const folder = objectValue(value, `library.folders[${index}]`, source);
    idValue(folder.id, `library.folders[${index}].id`, source);
    nullableString(folder.parentId, `library.folders[${index}].parentId`, source);
    stringValue(folder.title, `library.folders[${index}].title`, source);
    stringValue(folder.color, `library.folders[${index}].color`, source);
    validateCoverImage(folder.coverImage, `library.folders[${index}].coverImage`, source);
    nullableString(folder.courseId, `library.folders[${index}].courseId`, source);
    if (folder.dividerId !== undefined) stringValue(folder.dividerId, `library.folders[${index}].dividerId`, source);
    if (folder.promptAtClass !== undefined) booleanValue(folder.promptAtClass, `library.folders[${index}].promptAtClass`, source);
    if (folder.appointments !== undefined) {
      const path = `library.folders[${index}].appointments`;
      arrayValue(folder.appointments, path, source).forEach((value, at) => {
        const entryPath = `${path}[${at}]`;
        const appointment = objectValue(value, entryPath, source);
        idValue(appointment.id, `${entryPath}.id`, source);
        stringValue(appointment.title, `${entryPath}.title`, source);
        nonNegativeInteger(appointment.updatedAt, `${entryPath}.updatedAt`, source);
        if (appointment.deletedAt !== undefined) nonNegativeInteger(appointment.deletedAt, `${entryPath}.deletedAt`, source);
        if (!validMeetingTime(stringValue(appointment.time, `${entryPath}.time`, source))) validationError(source, "corrupt", `${entryPath}: invalid time.`);
        const weekly = appointment.day !== undefined;
        if (weekly ? appointment.date !== undefined || nonNegativeInteger(appointment.day, `${entryPath}.day`, source) > 6
          : !validMeetingDate(stringValue(appointment.date, `${entryPath}.date`, source))) {
          validationError(source, "corrupt", `${entryPath}: invalid schedule.`);
        }
      });
    }
  });

  if (library.dividers !== undefined) arrayValue(library.dividers, 'library.dividers', source).forEach((value, index) => {
    const divider = objectValue(value, `library.dividers[${index}]`, source);
    idValue(divider.id, `library.dividers[${index}].id`, source);
    stringValue(divider.title, `library.dividers[${index}].title`, source);
    nonNegativeInteger(divider.createdAt, `library.dividers[${index}].createdAt`, source);
  });

  const notebooks = arrayValue(library.notebooks, "library.notebooks", source);
  notebooks.forEach((value, index) => validateNotebook(value, `library.notebooks[${index}]`, source));
}

/** Validates a library supplied by the Notes UI before it is persisted. */
export function validateNotesLibrary(library: unknown): asserts library is NotesLibrary {
  validateLibrary(library, "input");
}

function validateScope(scope: string): void {
  if (typeof scope !== "string" || scope.trim().length === 0) {
    throw new TypeError("Notes storage scope must be a non-empty string.");
  }
}

function readLibraryRecord(value: unknown, scope: string): NotesLibrary {
  const record = objectValue(value, "library record", "stored");
  if (record.scope !== scope) throw new NotesStorageError("corrupt", "The stored Notes scope does not match the requested scope.");
  validateLibrary(record.library, "stored");
  // IndexedDB already returns an isolated structured clone. Copying every ink
  // point again blocks the UI without adding another persistence boundary.
  return record.library;
}

function isBlob(value: unknown): value is Blob {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

function readAssetRecord(value: unknown, scope: string, id: string): Blob {
  const record = objectValue(value, "asset record", "stored") as Partial<AssetRecord> & Record<string, unknown>;
  if (record.scope !== scope || record.id !== id) {
    throw new NotesStorageError("corrupt", "The stored Notes asset scope does not match the requested scope.");
  }
  if (!isBlob(record.blob)) throw new NotesStorageError("corrupt", "The stored Notes asset is not a Blob.");
  return record.blob;
}

function openDatabase(): Promise<IDBDatabase> {
  const factory = (globalThis as typeof globalThis & { indexedDB?: IDBFactory }).indexedDB;
  if (!factory) return Promise.reject(new NotesStorageError("unavailable", "IndexedDB is unavailable in this environment."));

  return new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    let blocked = false;
    let blockedWait: ReturnType<typeof setTimeout> | undefined;
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DATABASE_NAME, NOTES_DATABASE_VERSION);
    } catch (error) {
      reject(new NotesStorageError("unavailable", "Notes storage could not be opened.", error));
      return;
    }
    const rejectOnce = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    request.onupgradeneeded = () => {
      try {
        upgradeNotesDatabase(request.result, request.transaction);
      } catch (error) {
        try {
          request.transaction?.abort();
        } catch {
          // The open request will still report the upgrade failure.
        }
        rejectOnce(new NotesStorageError("incompatible", "The Notes storage schema could not be created.", error));
      }
    };
    // Another tab closes its connection when it is told about the upgrade, so this normally passes.
    request.onblocked = () => {
      blockedWait = setTimeout(() => {
        blocked = true;
        rejectOnce(new NotesStorageError("blocked", "Notes storage is blocked by another open database connection."));
      }, BLOCKED_WAIT_MS);
    };
    request.onerror = () => {
      clearTimeout(blockedWait);
      // The stored database is newer than this copy of the app: open it as it is, and never fail the app
      // over a version number. The save path falls back to a full read if the index it expects is absent.
      if (request.error?.name === "VersionError" && !settled) {
        const existing = factory.open(DATABASE_NAME);
        existing.onerror = () => rejectOnce(existing.error ?? new NotesStorageError("failed", "Notes storage could not be opened."));
        existing.onsuccess = () => {
          existing.result.onversionchange = () => existing.result.close();
          settled = true;
          resolve(existing.result);
        };
        return;
      }
      rejectOnce(request.error ?? new NotesStorageError("failed", "Notes storage could not be opened."));
    };
    request.onsuccess = () => {
      clearTimeout(blockedWait);
      const database = request.result;
      database.onversionchange = () => database.close();
      if (blocked || settled) {
        database.close();
        return;
      }
      settled = true;
      resolve(database);
    };
  });
}

function transaction<T>(mode: IDBTransactionMode, work: TransactionWork<T>): Promise<T> {
  return openDatabase().then((database) => new Promise<T>((resolve, reject) => {
    let idbTransaction: IDBTransaction;
    try {
      idbTransaction = database.transaction(STORES, mode);
    } catch (error) {
      database.close();
      reject(new NotesStorageError("failed", "The Notes storage transaction could not be started.", error));
      return;
    }

    let value: T | undefined;
    let hasValue = false;
    let operationError: unknown;
    let settled = false;

    const close = () => database.close();
    const fail = (error: unknown) => {
      if (operationError === undefined) operationError = error;
      try {
        idbTransaction.abort();
      } catch {
        if (!settled) {
          settled = true;
          close();
          reject(operationError);
        }
      }
    };
    const done = (nextValue: T) => {
      value = nextValue;
      hasValue = true;
    };

    idbTransaction.oncomplete = () => {
      close();
      if (settled) return;
      settled = true;
      if (operationError !== undefined) {
        reject(operationError);
      } else if (!hasValue) {
        reject(new NotesStorageError("failed", "The Notes transaction completed without a result."));
      } else {
        resolve(value as T);
      }
    };
    idbTransaction.onabort = () => {
      close();
      if (settled) return;
      settled = true;
      reject(operationError ?? idbTransaction.error ?? new NotesStorageError("failed", "The Notes transaction was aborted."));
    };
    // Request errors normally abort the transaction. Wait for onabort so a
    // failed write can never be reported as a successful commit.
    idbTransaction.onerror = () => {};

    try {
      work(idbTransaction, done, fail);
    } catch (error) {
      fail(error);
    }
  }));
}

export function loadLibrary(scope: string): Promise<NotesLibrary> {
  try {
    validateScope(scope);
  } catch (error) {
    return Promise.reject(error);
  }
  return transaction<NotesLibrary>("readonly", (idbTransaction, done, fail) => {
    const store = idbTransaction.objectStore(LIBRARIES_STORE);
    let request: IDBRequest<unknown>;
    try {
      request = store.get(scope);
    } catch (error) {
      fail(error);
      return;
    }
    request.onerror = () => fail(request.error ?? new NotesStorageError("failed", "Notes library could not be read."));
    request.onsuccess = () => {
      try {
        const library = request.result === undefined ? emptyLibrary() : readLibraryRecord(request.result, scope);
        savedRecords.set(scope, { revision: library.revision, stamp: (request.result as LibraryRecord | undefined)?.stamp, stickers: library.stickers, toolPreferences: library.toolPreferences });
        done(library);
      } catch (error) {
        fail(error);
      }
    };
  });
}

export interface LocalLibrarySaveResult { library: NotesLibrary; recovered: boolean }

/** What this tab last read or wrote. The stamp, not the revision alone, proves the stored copy is still that one. */
const savedRecords = new Map<string, { revision: number; stamp?: string; stickers: NotesLibrary['stickers']; toolPreferences?: NotesLibrary['toolPreferences'] }>();
const newStamp = () => globalThis.crypto.randomUUID();

function writeLibrary(scope: string, library: NotesLibrary, expectedRevision: number, expectedGeneration: number | undefined, preserveConcurrent: boolean, base?: NotesLibrary | null): Promise<LocalLibrarySaveResult> {
  try {
    validateScope(scope);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new TypeError("Notes expectedRevision must be a non-negative integer.");
    }
    validateNotesLibrary(library);
  } catch (error) {
    return Promise.reject(error);
  }

  const stamp = newStamp();
  return writeScope(scope, () => transaction<LocalLibrarySaveResult>("readwrite", (idbTransaction, done, fail) => {
    const store = idbTransaction.objectStore(LIBRARIES_STORE);
    const commit = (current: Pick<NotesLibrary, 'revision' | 'stickers' | 'toolPreferences'> & Partial<NotesLibrary>) => {
      const currentRevision = current.revision;
      const recovered = currentRevision !== expectedRevision;
      if (recovered && !preserveConcurrent) {
        fail(new NotesConflictError(expectedRevision, currentRevision));
        return;
      }
      const nextRevision = currentRevision + 1;
      // put() snapshots the document synchronously through IndexedDB's
      // structured clone; a second deep copy of every ink point is redundant.
      const content = recovered ? mergeLibraries(base ?? null, library, current as NotesLibrary) : library;
      const stickers = current.stickers !== undefined || content.stickers !== undefined ? mergeStickerLibraries(current.stickers, content.stickers) : undefined;
      const toolPreferences = mergeToolPreferences(current.toolPreferences, content.toolPreferences);
      const nextLibrary: NotesLibrary = { ...content, schema: 1, revision: nextRevision,
        ...(toolPreferences !== undefined ? { toolPreferences } : {}),
        ...(stickers !== undefined ? { stickers } : {}) };
      // Recheck at the persistence boundary: callers may have changed their
      // input while the account lock or IndexedDB request was pending.
      validateNotesLibrary(nextLibrary);
      const put = store.put({ scope, library: nextLibrary, stamp } satisfies LibraryRecord);
      put.onerror = () => fail(put.error ?? new NotesStorageError("failed", "Notes library could not be saved."));
      done({ library: nextLibrary, recovered });
    };
    // Decoding a whole library blocks the screen, so it only happens when another copy saved first.
    const readWhole = () => {
      let request: IDBRequest<unknown>;
      try {
        request = store.get(scope);
      } catch (error) {
        fail(error);
        return;
      }
      request.onerror = () => fail(request.error ?? new NotesStorageError("failed", "Notes library could not be read before saving."));
      request.onsuccess = () => {
        try {
          commit(request.result === undefined ? emptyLibrary() : readLibraryRecord(request.result, scope));
        } catch (error) {
          fail(error);
        }
      };
    };
    const known = savedRecords.get(scope);
    if (known?.revision !== expectedRevision || !known.stamp || !store.indexNames?.contains(NOTES_REVISION_INDEX)) { readWhole(); return; }
    try {
      const stored = store.index(NOTES_REVISION_INDEX).getKey(IDBKeyRange.only([scope, expectedRevision, known.stamp]));
      stored.onerror = () => fail(stored.error ?? new NotesStorageError("failed", "Notes library could not be read before saving."));
      stored.onsuccess = () => {
        try {
          if (stored.result === undefined) readWhole();
          else commit({ revision: expectedRevision, stickers: known.stickers, toolPreferences: known.toolPreferences });
        } catch (error) {
          fail(error);
        }
      };
    } catch {
      readWhole();
    }
  }), expectedGeneration).then(result => {
    // Only a committed write changes what this tab knows.
    savedRecords.set(scope, { revision: result.library.revision, stamp, stickers: result.library.stickers, toolPreferences: result.library.toolPreferences });
    return result;
  });
}

/** Cloud commits retain strict compare-and-swap semantics. */
export function saveLibrary(scope: string, library: NotesLibrary, expectedRevision: number, expectedGeneration?: number): Promise<number> {
  return writeLibrary(scope, library, expectedRevision, expectedGeneration, false).then(result => result.library.revision);
}

/**
 * A stale local tab merges its edits into what another tab saved, in the same atomic
 * transaction. `base` is the copy this tab last saved or loaded, so the other tab's changes
 * are kept without duplicating anything.
 */
export function saveLibraryWithRecovery(scope: string, library: NotesLibrary, expectedRevision: number, base?: NotesLibrary | null): Promise<LocalLibrarySaveResult> {
  const generation = scope.startsWith('account:') ? currentDataGeneration(scope.slice(8)) ?? undefined : undefined;
  return writeLibrary(scope, library, expectedRevision, generation, true, base);
}

export function saveAsset(scope: string, blob: Blob): Promise<string> {
  try {
    validateScope(scope);
    if (!isBlob(blob)) throw new TypeError("Notes assets must be Blob instances.");
  } catch (error) {
    return Promise.reject(error);
  }
  let id: string;
  try { id = newId(); }
  catch (error) { return Promise.reject(new NotesStorageError("unavailable", "Secure asset identifiers are unavailable.", error)); }

  return writeScope(scope, () => transaction<string>("readwrite", (idbTransaction, done, fail) => {
    const store = idbTransaction.objectStore(ASSETS_STORE);
    try {
      const put = store.put({ scope, id, blob } satisfies AssetRecord);
      put.onerror = () => fail(put.error ?? new NotesStorageError("failed", "Notes asset could not be saved."));
      done(id);
    } catch (error) {
      fail(error);
    }
  }));
}

export async function loadAsset(scope: string, id: string, waitForDownload = true): Promise<Blob | null> {
  try {
    validateScope(scope);
    if (typeof id !== "string" || id.length === 0) throw new TypeError("Notes asset id must be a non-empty string.");
  } catch (error) {
    return Promise.reject(error);
  }

  if (waitForDownload) await pendingNoteAsset(scope, id);
  return transaction<Blob | null>("readonly", (idbTransaction, done, fail) => {
    const store = idbTransaction.objectStore(ASSETS_STORE);
    let request: IDBRequest<unknown>;
    try {
      request = store.get([scope, id]);
    } catch (error) {
      fail(error);
      return;
    }
    request.onerror = () => fail(request.error ?? new NotesStorageError("failed", "Notes asset could not be read."));
    request.onsuccess = () => {
      try {
        done(request.result === undefined ? null : readAssetRecord(request.result, scope, id));
      } catch (error) {
        fail(error);
      }
    };
  });
}

/** Restore an immutable cloud asset under its existing document identifier. */
export function saveAssetWithId(scope: string, id: string, blob: Blob, expectedGeneration?: number): Promise<void> {
  try {
    validateScope(scope);
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || !isBlob(blob)) throw new TypeError("Invalid Notes asset.");
  } catch (error) { return Promise.reject(error); }
  return writeScope(scope, () => transaction<void>("readwrite", (idbTransaction, done, fail) => {
    const store = idbTransaction.objectStore(ASSETS_STORE);
    const read = store.get([scope, id]);
    read.onerror = () => fail(read.error ?? new NotesStorageError("failed", "Notes asset could not be checked."));
    read.onsuccess = () => {
      if (read.result !== undefined) { done(undefined); return; }
      const put = store.put({ scope, id, blob } satisfies AssetRecord);
      put.onerror = () => fail(put.error ?? new NotesStorageError("failed", "Notes asset could not be restored."));
      done(undefined);
    };
  }), expectedGeneration);
}

/**
 * The library both this device and the cloud last agreed on, kept beside the attachments so an
 * account reset removes it with them. Merges use it to tell what each side changed.
 */
const syncBaseId = (generation: number) => `sync-base:${generation}`;
export function saveSyncBase(scope: string, generation: number, etag: string, json: string): Promise<void> {
  try { validateScope(scope); } catch (error) { return Promise.reject(error); }
  const blob = new Blob([JSON.stringify({ etag }), "\n", json], { type: "application/json" });
  return writeScope(scope, () => transaction<void>("readwrite", (idbTransaction, done, fail) => {
    const put = idbTransaction.objectStore(ASSETS_STORE).put({ scope, id: syncBaseId(generation), blob } satisfies AssetRecord);
    put.onerror = () => fail(put.error ?? new NotesStorageError("failed", "Notes sync copy could not be saved."));
    done(undefined);
  }), generation);
}
/** The agreed copy for this etag, or null when it is missing, stale or unreadable. */
export async function loadSyncBase(scope: string, generation: number, etag: string): Promise<NotesLibrary | null> {
  try {
    const blob = await loadAsset(scope, syncBaseId(generation), false);
    if (!blob) return null;
    const text = await blob.text(), split = text.indexOf("\n");
    if (split < 0 || JSON.parse(text.slice(0, split)).etag !== etag) return null;
    const library = JSON.parse(text.slice(split + 1)) as NotesLibrary;
    validateNotesLibrary(library);
    return library;
  } catch { return null; }
}
