import { ElementType } from '../types';
import { getAssetById, saveAssets, withoutBlobUrls, type MediaAsset, type ProjectSnapshot } from './db';

// Version 2 stores UTF-8 metadata followed by raw media, so large files never
// have to be decoded into a base64 string or copied into a JS byte array.
const MAGIC = new TextEncoder().encode('MOTIONLABS2\n');

interface AssetEntry {
  id: string;
  name: string;
  type: ElementType;
  mimeType: string;
  size?: number;
  data?: string;
}

interface Manifest extends ProjectSnapshot {
  version: number;
  assets: AssetEntry[];
}

export async function saveProjectToFile(project: ProjectSnapshot, name = 'motion-labs-project'): Promise<void> {
  const ids = [...new Set(project.elements.flatMap(clip => clip.assetId ? [clip.assetId] : []))];
  const assets = await Promise.all(ids.map(async id => {
    const asset = await getAssetById(id);
    if (!asset) throw new Error('A timeline clip is missing its source media.');
    return asset;
  }));
  const metadata = new TextEncoder().encode(JSON.stringify({
    ...project,
    elements: withoutBlobUrls(project.elements),
    version: 2,
    assets: assets.map(({ id, name, type, blob }) => ({ id, name, type, mimeType: blob.type, size: blob.size }))
  } satisfies Manifest));
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, metadata.byteLength);
  const file = new Blob([MAGIC, length, metadata, ...assets.map(asset => asset.blob)], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}-${Date.now()}.motionlabs`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function sameMedia(a: Blob, b: Blob) {
  if (a.type !== b.type || a.size !== b.size) return false;
  const chunkSize = 1024 * 1024;
  for (let from = 0; from < a.size; from += chunkSize) {
    const [left, right] = await Promise.all([a, b].map(blob => blob.slice(from, from + chunkSize).arrayBuffer()));
    const other = new Uint8Array(right);
    if (new Uint8Array(left).some((byte, index) => byte !== other[index])) return false;
  }
  return true;
}

export async function loadProjectFromFile(file: File): Promise<ProjectSnapshot & { assets: MediaAsset[] }> {
  const header = new Uint8Array(await file.slice(0, MAGIC.length + 4).arrayBuffer());
  const binary = MAGIC.every((byte, index) => header[index] === byte);
  let offset = 0;
  let contents: string;
  if (binary) {
    const size = new DataView(header.buffer).getUint32(MAGIC.length);
    offset = header.length + size;
    if (offset > file.size) throw new Error('The project file is incomplete.');
    contents = await file.slice(header.length, offset).text();
  } else {
    contents = await file.text();
  }
  const project: Manifest = JSON.parse(contents);
  if (project.version !== (binary ? 2 : 1) || !Array.isArray(project.assets) ||
      !Array.isArray(project.tracks) || !Array.isArray(project.elements) ||
      (project.markers !== undefined && !Array.isArray(project.markers)) ||
      (project.aspectRatio !== undefined && !/^([1-9]\d?):([1-9]\d?)$/.test(project.aspectRatio))) {
    throw new Error('Invalid or unsupported Motion Labs project file.');
  }
  const assetIds = new Set<string>();
  const files = project.assets.map(({ id, name, type, mimeType, size, data }) => {
    if (typeof id !== 'string' || assetIds.has(id) || typeof name !== 'string' ||
        ![ElementType.AUDIO, ElementType.VIDEO, ElementType.IMAGE].includes(type)) {
      throw new Error('Invalid project media entry.');
    }
    assetIds.add(id);
    if (!binary) {
      if (!data?.startsWith('data:')) throw new Error('Invalid embedded media.');
      const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0));
      return { name, type, blob: new Blob([bytes], { type: mimeType }) };
    }
    if (size === undefined || !Number.isSafeInteger(size) || size < 0 || offset + size > file.size) {
      throw new Error('The project file is missing media data.');
    }
    const blob = file.slice(offset, offset + size, mimeType);
    offset += size;
    return { name, type, blob };
  });
  const trackIds = new Set(project.tracks.map(track => track.id));
  if ((binary && offset !== file.size) || project.elements.some(clip => {
    return !clip.props || !trackIds.has(clip.trackId) || !Number.isFinite(clip.startTime) || clip.startTime < 0 ||
      !Number.isFinite(clip.duration) || clip.duration <= 0 || (clip.assetId && !assetIds.has(clip.assetId));
  })) {
    throw new Error('The project timeline or media references are invalid.');
  }
  // Reuse source media when reopening a backup on the same browser. Compare
  // bytes in bounded chunks so equal-length files with the same ID stay distinct.
  const idMap = new Map<string, string>();
  const assets: MediaAsset[] = [];
  const pending = [];
  for (const [index, file] of files.entries()) {
    const originalId = project.assets[index].id;
    const existing = await getAssetById(originalId);
    if (existing && existing.type === file.type && existing.name === file.name && await sameMedia(existing.blob, file.blob)) {
      idMap.set(originalId, existing.id);
      assets.push(existing);
    } else {
      const id = existing ? crypto.randomUUID() : originalId;
      idMap.set(originalId, id);
      pending.push({ ...file, id });
    }
  }
  assets.push(...await saveAssets(pending));
  return {
    elements: withoutBlobUrls(project.elements).map(clip => clip.assetId ? { ...clip, assetId: idMap.get(clip.assetId) } : clip),
    tracks: project.tracks,
    markers: project.markers,
    aspectRatio: project.aspectRatio,
    assets
  };
}

export function openProjectFilePicker(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.motionlabs';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
