import { isNativeApp, exportFilename } from './platform';

function shareError(error: unknown): never {
  if (error instanceof Error && error.message === 'Share canceled') {
    throw new DOMException('Sharing was cancelled', 'AbortError');
  }
  throw error;
}

async function nativeFiles(files: readonly File[], title?: string, text?: string) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'), import('@capacitor/share'),
  ]);
  const paths: string[] = [];
  const uris: string[] = [];
  try {
    for (const file of files) {
      // Only transient export copies live here. Notes remain in the shared library.
      const path = `haven-exports/${crypto.randomUUID()}/${exportFilename(file.name)}`;
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('exportFailed'));
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.readAsDataURL(file);
      });
      const result = await Filesystem.writeFile({ path, directory: Directory.Cache, data, recursive: true });
      paths.push(path); uris.push(result.uri);
    }
    await Share.share({ title, text, files: uris }).catch(shareError);
  } finally {
    await Promise.all(paths.map(path => Filesystem.rmdir({
      path: path.slice(0, path.lastIndexOf('/')), directory: Directory.Cache, recursive: true,
    }).catch(() => {})));
  }
}

export async function shareNative(data: ShareData): Promise<void> {
  if (data.files?.length) return nativeFiles(data.files, data.title, data.text);
  const { Share } = await import('@capacitor/share');
  await Share.share({ title: data.title, text: data.text, url: data.url }).catch(shareError);
}

export async function saveExport(blob: Blob, filename: string): Promise<void> {
  if (isNativeApp()) {
    try { await nativeFiles([new File([blob], exportFilename(filename), { type: blob.type })]); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) throw error; }
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
