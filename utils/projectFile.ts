import { ElementType } from '../types';
import { getAssets, withoutBlobUrls, type ProjectSnapshot } from './db';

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
  name?: string;
  assets: AssetEntry[];
}

export async function saveProjectToFile(project: ProjectSnapshot, name: string, projectId: string): Promise<void> {
  const assets = await getAssets(projectId);
  const ids = new Set(assets.map(asset => asset.id));
  if (project.elements.some(clip => clip.assetId && !ids.has(clip.assetId))) {
    throw new Error('A timeline clip is missing its source media.');
  }
  const metadata = new TextEncoder().encode(JSON.stringify({
    ...project,
    elements: withoutBlobUrls(project.elements),
    version: 2,
    name,
    assets: assets.map(({ id, name, type, blob }) => ({ id, name, type, mimeType: blob.type, size: blob.size }))
  } satisfies Manifest));
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, metadata.byteLength);
  const file = new Blob([MAGIC, length, metadata, ...assets.map(asset => asset.blob)], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^\p{L}\p{N} ._-]/gu, '_')}-${Date.now()}.motionlabs`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function loadProjectFromFile(file: File) {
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
  const marks = project.sequenceMarks;
  const invalidMarks = marks !== undefined && (!marks || typeof marks !== 'object' || Array.isArray(marks) ||
    [marks.in, marks.out].some(time => time !== undefined && (!Number.isFinite(time) || time < 0)) ||
    (marks.in !== undefined && marks.out !== undefined && marks.in >= marks.out));
  if (project.version !== (binary ? 2 : 1) || !Array.isArray(project.assets) ||
      !Array.isArray(project.tracks) || !Array.isArray(project.elements) ||
      (project.markers !== undefined && !Array.isArray(project.markers)) ||
      (project.aspectRatio !== undefined && !/^([1-9]\d?):([1-9]\d?)$/.test(project.aspectRatio)) || invalidMarks) {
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
  const idMap = new Map<string, string>();
  const media = files.map((entry, index) => {
    const id = crypto.randomUUID();
    idMap.set(project.assets[index].id, id);
    return { ...entry, id };
  });
  return {
    name: (typeof project.name === 'string' ? project.name.trim() : '') || file.name.replace(/\.motionlabs$/i, ''),
    snapshot: {
      elements: withoutBlobUrls(project.elements).map(clip => clip.assetId ? { ...clip, assetId: idMap.get(clip.assetId) } : clip),
      tracks: project.tracks,
      markers: project.markers,
      aspectRatio: project.aspectRatio,
      sequenceMarks: marks
    } satisfies ProjectSnapshot,
    files: media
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
