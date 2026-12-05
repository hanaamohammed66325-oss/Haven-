const table = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index++) crc = table[(crc ^ data[index]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** An uncompressed ZIP archive: PDFs are already compressed, so no library or extra time is needed. */
export const ZIP_LIMIT_BYTES = 3.5 * 1024 ** 3;
export function storedZip(files: readonly { name: string; data: Uint8Array }[], date = new Date()): Blob {
  // This format stops at 4 GB and 65,535 entries.
  if (files.length > 65_000 || files.reduce((sum, file) => sum + file.data.length, 0) > ZIP_LIMIT_BYTES) throw new Error('exportTooLarge');
  const encoder = new TextEncoder();
  const time = date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1;
  const day = Math.max(0, date.getFullYear() - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate();
  const parts: BlobPart[] = [], directory: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name), crc = crc32(file.data);
    const common = (view: DataView, at: number) => {
      view.setUint16(at, 20, true); view.setUint16(at + 2, 0x0800, true); view.setUint16(at + 4, 0, true);
      view.setUint16(at + 6, time, true); view.setUint16(at + 8, day, true); view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, file.data.length, true); view.setUint32(at + 18, file.data.length, true); view.setUint16(at + 22, name.length, true);
    };
    const local = new Uint8Array(30 + name.length), head = new DataView(local.buffer);
    head.setUint32(0, 0x04034b50, true); common(head, 4); local.set(name, 30);
    const central = new Uint8Array(46 + name.length), entry = new DataView(central.buffer);
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); common(entry, 6); entry.setUint32(42, offset, true); central.set(name, 46);
    parts.push(local as BlobPart, file.data as BlobPart); directory.push(central);
    offset += local.length + file.data.length;
  }
  const size = directory.reduce((sum, item) => sum + item.length, 0);
  const end = new Uint8Array(22), tail = new DataView(end.buffer);
  tail.setUint32(0, 0x06054b50, true); tail.setUint16(8, files.length, true); tail.setUint16(10, files.length, true);
  tail.setUint32(12, size, true); tail.setUint32(16, offset, true);
  return new Blob([...parts, ...directory as BlobPart[], end as BlobPart], { type: 'application/zip' });
}
