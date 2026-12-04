import { StreamTarget } from 'mediabunny';

const TEMP_PREFIX = 'motionlabs-export-';
const DAY = 24 * 60 * 60 * 1000;
let swept = false;

export function downloadUrl(url: string, filename: string) {
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
}

async function removeExpiredExports(directory: FileSystemDirectoryHandle) {
  if (swept) return;
  swept = true;
  const entries = directory as FileSystemDirectoryHandle & { keys?: () => AsyncIterableIterator<string> };
  if (!entries.keys) return;
  const cutoff = Date.now() - DAY;
  for await (const filename of entries.keys()) {
    if (!filename.startsWith(TEMP_PREFIX)) continue;
    const startedAt = Number(filename.slice(TEMP_PREFIX.length, TEMP_PREFIX.length + 13));
    if (startedAt && startedAt < cutoff) await directory.removeEntry(filename).catch(() => {});
  }
}

// OPFS keeps compressed output off the JS heap, including on browsers without a save picker.
// Blob chunks are a compatibility fallback; decoded frames and audio remain bounded in either case.
export const createExportTarget = async (filename: string, mimeType: string) => {
  let directory: FileSystemDirectoryHandle | undefined;
  let name: string | undefined;
  let writable: FileSystemWritableFileStream | undefined;
  let fallback = new Blob();
  try {
    directory = await navigator.storage.getDirectory();
    await removeExpiredExports(directory).catch(() => {});
    name = `${TEMP_PREFIX}${Date.now()}-${crypto.randomUUID()}`;
    const handle = await directory.getFileHandle(name, { create: true });
    writable = await handle.createWritable();
  } catch {
    // Private browsing and older browsers may not offer OPFS.
    if (directory && name) await directory.removeEntry(name).catch(() => {});
    directory = undefined; name = undefined;
  }
  const target = new StreamTarget(new WritableStream({
    async write(chunk) {
      if (writable) await writable.write(chunk);
      else {
        // Blob slices also support header rewrites (for example RIFF/WAV).
        fallback = new Blob([fallback.slice(0, chunk.position), chunk.data, fallback.slice(chunk.position + chunk.data.byteLength)]);
      }
    }
  }), { chunked: true, chunkSize: 1024 * 1024 });
  let closed = false;
  const readBlob = async () => {
    if (writable && !closed) { await writable.close(); closed = true; }
    const blob = directory && name && writable
      ? await (await directory.getFileHandle(name)).getFile()
      : fallback;
    return blob.slice(0, blob.size, mimeType);
  };
  return {
    target,
    readBlob,
    async download() {
      const url = URL.createObjectURL(await readBlob());
      downloadUrl(url, filename);
      // Keep the OPFS file alive until the browser has consumed the download URL.
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
        if (directory && name) directory.removeEntry(name).catch(() => {});
      }, 60_000);
    },
    async abort() {
      if (writable && !closed) await writable.abort().catch(() => {});
      if (directory && name) await directory.removeEntry(name).catch(() => {});
    }
  };
};
