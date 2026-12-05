import { imageFromBlob } from './media';

const MAX_COVER_LENGTH = 32_768;
const COVER_RATIO = 0.765;
const COVER_HEIGHTS = [960, 720, 560, 440, 350, 280, 224, 176, 128];
const DETAIL_HEIGHT = 1440;
const MAX_DETAIL_BYTES = 384 * 1024;

interface Crop { left: number; top: number; width: number; height: number }

function fitCover({ left, top, width, height }: Crop): Crop {
  const cropWidth = Math.min(width, height * COVER_RATIO);
  const cropHeight = cropWidth / COVER_RATIO;
  return { left: left + (width - cropWidth) / 2, top: top + (height - cropHeight) / 2, width: cropWidth, height: cropHeight };
}

/** A blank edge must be nearly solid and end at a distinct transition to the artwork. */
export function trimmedCoverCrop(image: HTMLImageElement): Crop | undefined {
  const { naturalWidth, naturalHeight } = image;
  if (!naturalWidth || !naturalHeight) return;
  const scale = Math.min(1, 240 / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));
  if (Math.min(width, height) < 20) return;
  const sample = document.createElement('canvas');
  sample.width = width;
  sample.height = height;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0, width, height);
  let pixels: Uint8ClampedArray;
  try { pixels = ctx.getImageData(0, 0, width, height).data; }
  catch { return; }

  const edge = (horizontal: boolean, far: boolean) => {
    const depth = horizontal ? height : width;
    const span = horizontal ? width : height;
    // Curved cover corners should not be counted as an entirely empty edge.
    const from = Math.floor(span * .18);
    const to = Math.ceil(span * .82);
    const blankShare = (distance: number) => {
      const line = far ? depth - 1 - distance : distance;
      let blank = 0;
      for (let along = from; along < to; along++) {
        const index = 4 * (horizontal ? line * width + along : along * width + line);
        if (pixels[index + 3] < 32 || Math.min(pixels[index], pixels[index + 1], pixels[index + 2]) >= 240) blank++;
      }
      return blank / (to - from);
    };
    const limit = Math.floor(depth * .18);
    let distance = 0;
    while (distance <= limit && blankShare(distance) >= .97) distance++;
    if (!distance || distance > limit || blankShare(distance + 2) >= .8) return 0;
    return distance + .5;
  };

  const left = edge(false, false), right = edge(false, true);
  const top = edge(true, false), bottom = edge(true, true);
  if (left + right + top + bottom === 0) return;
  return fitCover({
    left: left * naturalWidth / width,
    top: top * naturalHeight / height,
    width: (width - left - right) * naturalWidth / width,
    height: (height - top - bottom) * naturalHeight / height,
  });
}

export async function renderCoverImage(file: File, keepDetail: boolean): Promise<{ src: string; detail?: Blob }> {
  if (file.size > 24 * 1024 * 1024) throw new Error('invalidImage');
  let source: Blob = file;
  if (/\.jpe?g$/i.test(file.name) || ['image/jpeg', 'image/jpg', 'image/pjpeg'].includes(file.type)) {
    const [first, second, third] = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    if (first !== 0xff || second !== 0xd8 || third !== 0xff) throw new Error('invalidImage');
    if (file.type !== 'image/jpeg') source = file.slice(0, file.size, 'image/jpeg');
  } else if (!['image/png', 'image/webp'].includes(file.type)) {
    throw new Error('invalidImage');
  }
  const image = await imageFromBlob(source);
  if (image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error('invalidImage');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('invalidImage');
  // Crop before encoding so the byte budget goes to the visible artwork.
  const { left, top, width: cropWidth, height: cropHeight } = trimmedCoverCrop(image) ??
    fitCover({ left: 0, top: 0, width: image.naturalWidth, height: image.naturalHeight });
  const draw = (targetHeight: number) => {
    const height = Math.max(1, Math.floor(Math.min(cropHeight, targetHeight)));
    canvas.height = height;
    canvas.width = Math.max(1, Math.round(height * COVER_RATIO));
    context.imageSmoothingQuality = 'high';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, left, top, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
  };
  let detail: Blob | undefined;
  if (keepDetail) {
    let lastHeight = 0;
    for (const height of [DETAIL_HEIGHT, 1200, 1000, 840]) {
      const target = Math.max(1, Math.floor(Math.min(cropHeight, height)));
      if (target !== lastHeight) draw(target);
      const quality = height === 840 ? .82 : .92;
      if (lastHeight === target && quality === .92) continue;
      lastHeight = target;
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob?.type === 'image/jpeg' && blob.size <= MAX_DETAIL_BYTES) { detail = blob; break; }
    }
  }
  let lastPreviewHeight = 0;
  for (const targetHeight of COVER_HEIGHTS) {
    const height = Math.max(1, Math.floor(Math.min(cropHeight, targetHeight)));
    if (height === lastPreviewHeight) continue;
    lastPreviewHeight = height;
    draw(height);
    // Prefer a slightly smaller, clearer image to heavy JPEG artifacts.
    const floor = canvas.height <= 176 ? 0.54 : 0.76;
    const base = canvas.toDataURL('image/jpeg', floor);
    if (!base.startsWith('data:image/jpeg;base64,') || base.length > MAX_COVER_LENGTH) continue;
    for (const quality of [0.92, 0.86, 0.8]) {
      const src = canvas.toDataURL('image/jpeg', quality);
      if (src.length <= MAX_COVER_LENGTH) return { src, detail };
    }
    return { src: base, detail };
  }
  throw new Error('invalidImage');
}
