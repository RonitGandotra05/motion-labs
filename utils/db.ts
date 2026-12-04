import { ElementType, EditorElement, Marker, Track, type SequenceMarks } from "../types";

const DB_NAME = 'ReactFrameDB';
const MEDIA_STORE = 'media_assets';
const PROJECT_STORE = 'project_state';
const MEDIA_CHUNKS = 'media_chunks';
const MEDIA_OWNER = 'by_project';
const MEDIA_CLEANUP = 'media_cleanup';
const DB_VERSION = 4;
export const LEGACY_PROJECT_ID = 'legacy';
const CHUNK_SIZE = 4 * 1024 * 1024;

export interface MediaAsset {
  id: string;
  name: string;
  type: ElementType;
  blob: Blob;
  createdAt: number;
}

type StoredMedia = Omit<MediaAsset, 'blob'> & {
  projectId?: string;
  bytes?: number;
  blob?: Blob;
  storage?: { kind: 'file' | 'chunks'; key: string; mimeType: string };
};

export interface ProjectSnapshot {
  elements: EditorElement[];
  tracks: Track[];
  markers?: Marker[];
  aspectRatio?: string;
  sequenceMarks?: SequenceMarks;
}

export interface ProjectIdentity {
  projectId: string;
  name: string;
  createdAt: number;
}

export interface SavedProject extends ProjectSnapshot, ProjectIdentity {
  id: string;
  revision?: string;
  updatedAt: number;
}

export interface ProjectSummary extends ProjectIdentity {
  updatedAt: number;
  mediaBytes: number;
  mediaCount: number;
  clipCount: number;
  current: boolean;
}

export const defaultProjectIdentity = (): ProjectIdentity => ({
  projectId: LEGACY_PROJECT_ID, name: 'Untitled project', createdAt: Date.now()
});

function asProject(record: Partial<ProjectIdentity> & ProjectSnapshot & Pick<SavedProject, 'id' | 'revision' | 'updatedAt'>): SavedProject {
  return { ...defaultProjectIdentity(), ...record, createdAt: record.createdAt ?? record.updatedAt ?? Date.now() };
}

const owner = (record: StoredMedia) => record.projectId ?? LEGACY_PROJECT_ID;

let database: Promise<IDBDatabase> | undefined;
export const initDB = (): Promise<IDBDatabase> => {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => { database = undefined; reject(request.error); };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); database = undefined; };
      resolve(request.result);
    };

    request.onblocked = () => { window.dispatchEvent(new Event('motionlabs-storage-blocked')); };
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Create media_assets store if doesn't exist
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        db.createObjectStore(MEDIA_STORE, { keyPath: 'id' });
      }

      const media = request.transaction!.objectStore(MEDIA_STORE);
      if (!media.indexNames.contains(MEDIA_OWNER)) media.createIndex(MEDIA_OWNER, 'projectId');
      if (!db.objectStoreNames.contains(MEDIA_CLEANUP)) db.createObjectStore(MEDIA_CLEANUP);

      if (!db.objectStoreNames.contains(MEDIA_CHUNKS)) db.createObjectStore(MEDIA_CHUNKS);

      // Create project_state store if doesn't exist
      if (!db.objectStoreNames.contains(PROJECT_STORE)) {
        db.createObjectStore(PROJECT_STORE, { keyPath: 'id' });
      }
    };
  });
};

// ==================== MEDIA ASSET FUNCTIONS ====================

const commit = (tx: IDBTransaction): Promise<void> => {
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted'));
  });
  // A failed request can reject before its caller reaches the transaction result.
  void done.catch(() => {});
  return done;
};

const readResult = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const chunkKeys = (key: string) => IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER]);

async function removeStagedMedia(db: IDBDatabase, storage: NonNullable<StoredMedia['storage']>) {
  if (storage.kind === 'file') {
    await (await navigator.storage.getDirectory()).removeEntry(storage.key);
  } else {
    const tx = db.transaction(MEDIA_CHUNKS, 'readwrite');
    const done = commit(tx);
    tx.objectStore(MEDIA_CHUNKS).delete(chunkKeys(storage.key));
    await done;
  }
}

async function stageMedia(db: IDBDatabase, blob: Blob): Promise<NonNullable<StoredMedia['storage']>> {
  const key = `motionlabs-media-${crypto.randomUUID()}`;
  const mimeType = blob.type;
  let directory: FileSystemDirectoryHandle | undefined;
  try {
    directory = await navigator.storage.getDirectory();
    const file = await directory.getFileHandle(key, { create: true });
    await blob.stream().pipeTo(await file.createWritable());
    return { kind: 'file', key, mimeType };
  } catch (error) {
    await directory?.removeEntry(key).catch(() => {});
    if (error instanceof DOMException && error.name === 'QuotaExceededError') throw error;
  }

  // Some private WebKit sessions reject both OPFS and IndexedDB Blob values.
  // Store a few MiB per transaction instead of reading the entire file into JS.
  const storage = { kind: 'chunks', key, mimeType } as const;
  try {
    for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
      const bytes = await blob.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
      const tx = db.transaction(MEDIA_CHUNKS, 'readwrite');
      const done = commit(tx);
      tx.objectStore(MEDIA_CHUNKS).add(bytes, [key, offset / CHUNK_SIZE]);
      await done;
    }
    return storage;
  } catch (error) {
    await removeStagedMedia(db, storage).catch(() => {});
    throw error;
  }
}

const fallbackBlobs = new Map<string, { key: string; blob: WeakRef<Blob> }>();
const loadingBlobs = new Map<string, Promise<Blob>>();

async function readMedia(db: IDBDatabase, record: StoredMedia): Promise<MediaAsset> {
  const { storage, blob, ...metadata } = record;
  if (blob) return { ...metadata, blob };
  if (!storage) throw new Error('The source media is missing from browser storage.');
  const cached = fallbackBlobs.get(record.id);
  const retained = cached?.key === storage.key ? cached.blob.deref() : undefined;
  if (retained) return { ...metadata, blob: retained };

  let reading = loadingBlobs.get(storage.key);
  if (!reading) {
    reading = (async () => {
      if (storage.kind === 'file') {
        const directory = await navigator.storage.getDirectory();
        const file = await (await directory.getFileHandle(storage.key)).getFile();
        return file.slice(0, file.size, storage.mimeType);
      }
      const store = () => db.transaction(MEDIA_CHUNKS, 'readonly').objectStore(MEDIA_CHUNKS);
      const keys = await readResult(store().getAllKeys(chunkKeys(storage.key)));
      const parts: Blob[] = [];
      for (const key of keys) parts.push(new Blob([await readResult(store().get(key))]));
      return new Blob(parts, { type: storage.mimeType });
    })().finally(() => loadingBlobs.delete(storage.key));
    loadingBlobs.set(storage.key, reading);
  }
  const media = await reading;
  fallbackBlobs.set(record.id, { key: storage.key, blob: new WeakRef(media) });
  return { ...metadata, blob: media };
}

async function insertMedia(db: IDBDatabase, assets: StoredMedia[], projectId: string) {
  const tx = db.transaction([MEDIA_STORE, PROJECT_STORE], 'readwrite');
  const done = commit(tx);
  const store = tx.objectStore(MEDIA_STORE);
  const projects = tx.objectStore(PROJECT_STORE);
  const current = await readResult(projects.get('current')) as SavedProject | undefined;
  if (projectId !== (current?.projectId ?? LEGACY_PROJECT_ID) && !await readResult(projects.getKey(projectId))) {
    await done;
    throw new Error('This project was deleted before the media could be saved.');
  }
  try {
    for (const asset of assets) store.add(asset);
  } catch (error) {
    tx.abort();
    await done.catch(() => {});
    throw error;
  }
  await done;
}

type MediaInput = Pick<MediaAsset, 'blob' | 'type' | 'name'> & { id?: string };
type MediaWithOwner = MediaAsset & { projectId: string; bytes: number };

function prepareAssets(files: MediaInput[], projectId: string): MediaWithOwner[] {
  return files.map(file => ({ ...file, id: file.id ?? crypto.randomUUID(), createdAt: Date.now(), projectId, bytes: file.blob.size }));
}

async function storeWithFallback(db: IDBDatabase, assets: MediaWithOwner[], store: (records: StoredMedia[]) => Promise<void>) {
  const diskFirst = !!window.motionLabsDesktop || assets.some(asset => asset.bytes >= 64 * 1024 * 1024);
  try {
    if (!diskFirst) {
      await store(assets);
      return;
    }
  } catch (error) {
    if (!(error instanceof DOMException) || !['UnknownError', 'DataCloneError'].includes(error.name) || !assets.length) throw error;
  }
  const records: (StoredMedia & { storage: NonNullable<StoredMedia['storage']> })[] = [];
  try {
    for (const { blob, ...metadata } of assets) {
      records.push({ ...metadata, storage: await stageMedia(db, blob) });
    }
    await store(records);
  } catch (storageError) {
    await Promise.allSettled(records.map(record => removeStagedMedia(db, record.storage)));
    throw storageError;
  }
}

export const saveAssets = async (files: MediaInput[], projectId = LEGACY_PROJECT_ID): Promise<MediaAsset[]> => {
  if (!files.length) return [];
  const db = await initDB();
  const assets = prepareAssets(files, projectId);
  await storeWithFallback(db, assets, records => insertMedia(db, records, projectId));
  return assets;
};

export const saveAsset = async (blob: Blob, type: ElementType, name: string, projectId = LEGACY_PROJECT_ID): Promise<MediaAsset> =>
  (await saveAssets([{ blob, type, name }], projectId))[0];

function projectMedia(store: IDBObjectStore, projectId: string): Promise<StoredMedia[]> {
  if (projectId === LEGACY_PROJECT_ID) {
    return readResult<StoredMedia[]>(store.getAll()).then(records => records.filter(record => owner(record) === projectId));
  }
  return readResult(store.index(MEDIA_OWNER).getAll(projectId));
}

export const getAssets = async (projectId?: string): Promise<MediaAsset[]> => {
  const db = await initDB();
  const store = db.transaction(MEDIA_STORE).objectStore(MEDIA_STORE);
  const records = projectId === undefined ? await readResult<StoredMedia[]>(store.getAll()) : await projectMedia(store, projectId);
  const assets: MediaAsset[] = [];
  for (const record of records) assets.push(await readMedia(db, record));
  return assets.sort((a, b) => b.createdAt - a.createdAt);
};

export const getAssetById = async (id: string, projectId?: string): Promise<MediaAsset | undefined> => {
  const db = await initDB();
  const record: StoredMedia | undefined = await readResult(db.transaction(MEDIA_STORE).objectStore(MEDIA_STORE).get(id));
  return record && (projectId === undefined || owner(record) === projectId) ? readMedia(db, record) : undefined;
};

function removeMedia(tx: IDBTransaction, media: StoredMedia) {
  const { storage } = media;
  if (storage?.kind === 'chunks') tx.objectStore(MEDIA_CHUNKS).delete(chunkKeys(storage.key));
  if (storage?.kind === 'file') tx.objectStore(MEDIA_CLEANUP).put(storage.key, storage.key);
  tx.objectStore(MEDIA_STORE).delete(media.id);
  fallbackBlobs.delete(media.id);
}

async function cleanMediaFiles(db: IDBDatabase) {
  const files = await readResult<string[]>(db.transaction(MEDIA_CLEANUP).objectStore(MEDIA_CLEANUP).getAll());
  if (!files.length) return;
  const directory = await navigator.storage.getDirectory();
  for (const key of files) {
    try { await directory.removeEntry(key); }
    catch (error) { if (!(error instanceof DOMException) || error.name !== 'NotFoundError') continue; }
    const tx = db.transaction(MEDIA_CLEANUP, 'readwrite');
    const done = commit(tx);
    tx.objectStore(MEDIA_CLEANUP).delete(key);
    await done;
  }
}

export const deleteAsset = async (id: string, projectId = LEGACY_PROJECT_ID): Promise<void> => {
  const db = await initDB();
  const tx = db.transaction([MEDIA_STORE, PROJECT_STORE, MEDIA_CHUNKS, MEDIA_CLEANUP], 'readwrite');
  const done = commit(tx);
  const projects = await readResult<SavedProject[]>(tx.objectStore(PROJECT_STORE).getAll());
  if (projects.some(project => project.elements.some(clip => clip.assetId === id))) {
    await done;
    throw new Error('This media is used on a saved timeline. Remove its clips before deleting it.');
  }
  const media = await readResult<StoredMedia | undefined>(tx.objectStore(MEDIA_STORE).get(id));
  if (media && owner(media) === projectId) removeMedia(tx, media);
  await done;
  await cleanMediaFiles(db).catch(() => {});
};

export const withoutBlobUrls = (elements: EditorElement[]) => elements.map(element => {
  if (!element.props.src?.startsWith('blob:')) return element;
  const { src, ...props } = element.props;
  return { ...element, props };
});

const conflictMessage = 'This project was changed in another tab. Download a backup of your edits, then reload to see the saved project.';

function uniqueName(requested: string, projects: SavedProject[], exceptId?: string) {
  const name = requested.trim().slice(0, 100) || 'Untitled project';
  const used = new Set(projects.map(asProject).filter(row => row.projectId !== exceptId).map(row => row.name.toLowerCase()));
  let candidate = name;
  for (let number = 2; used.has(candidate.toLowerCase()); number++) {
    const suffix = ` (${number})`;
    candidate = name.slice(0, 100 - suffix.length) + suffix;
  }
  return candidate;
}

export async function renameProject(projectId: string, name: string, expectedRevision?: string | null) {
  const db = await initDB();
  const tx = db.transaction(PROJECT_STORE, 'readwrite');
  const done = commit(tx);
  const store = tx.objectStore(PROJECT_STORE);
  const rows = await readResult<SavedProject[]>(store.getAll());
  const row = rows.map(asProject).find(record => record.projectId === projectId);
  if (!row || (row.id === 'current' && (expectedRevision === undefined || (row.revision ?? null) !== expectedRevision))) {
    await done;
    throw new Error(conflictMessage);
  }
  const updated = { ...row, name: uniqueName(name, rows, projectId), revision: crypto.randomUUID(), updatedAt: Date.now() };
  store.put(updated);
  await done;
  return updated;
}

function versionedProject(project: ProjectSnapshot, identity: ProjectIdentity, id = 'current'): SavedProject {
  return {
    id, ...identity, revision: crypto.randomUUID(), updatedAt: Date.now(),
    elements: withoutBlobUrls(project.elements), tracks: project.tracks, markers: project.markers,
    aspectRatio: project.aspectRatio, sequenceMarks: project.sequenceMarks
  };
}

export const saveProjectState = async (project: ProjectSnapshot, expectedRevision: string | null, identity?: ProjectIdentity): Promise<string> => {
  const db = await initDB();
  const tx = db.transaction([PROJECT_STORE, MEDIA_STORE], 'readwrite');
  const done = commit(tx);
  const store = tx.objectStore(PROJECT_STORE);
  const current = await readResult<SavedProject | undefined>(store.get('current'));
  if ((current?.revision ?? null) !== expectedRevision) {
    await done;
    throw new Error(conflictMessage);
  }
  const details = identity ?? (current ? asProject(current) : defaultProjectIdentity());
  const previousIds = new Set(current?.elements.map(clip => clip.assetId));
  const ids = [...new Set(project.elements.flatMap(clip => clip.assetId && !previousIds.has(clip.assetId) ? [clip.assetId] : []))];
  const found = await Promise.all(ids.map(id => readResult(tx.objectStore(MEDIA_STORE).getKey(id))));
  if (found.some(key => key === undefined)) {
    await done;
    throw new Error('A source file is missing from this project’s browser storage.');
  }
  const record = versionedProject(project, {
    projectId: details.projectId, name: current?.projectId === details.projectId ? current?.name ?? details.name : details.name,
    createdAt: details.createdAt
  });
  store.put(record);
  await done;
  return record.revision!;
};

export async function loadProjectState() {
  const db = await initDB();
  const record = await readResult<SavedProject | undefined>(db.transaction(PROJECT_STORE).objectStore(PROJECT_STORE).get('current'));
  return record ? asProject(record) : null;
}

export async function loadArchivedProject(projectId: string) {
  const db = await initDB();
  const record = await readResult<SavedProject | undefined>(db.transaction(PROJECT_STORE).objectStore(PROJECT_STORE).get(projectId));
  if (!record || record.id === 'current') throw new Error('This project is no longer available.');
  return asProject(record);
}

export async function switchProject(
  outgoing: ProjectSnapshot, identity: ProjectIdentity, expectedRevision: string | null,
  destination: string | { name: string; snapshot: ProjectSnapshot; files?: MediaInput[] }
) {
  const db = await initDB();
  const newIdentity = typeof destination === 'string' ? undefined : { name: destination.name, projectId: crypto.randomUUID(), createdAt: Date.now() };
  const assets = typeof destination === 'string' ? [] : prepareAssets(destination.files ?? [], newIdentity!.projectId);
  let next: SavedProject | undefined;
  await storeWithFallback(db, assets, async records => {
    const tx = db.transaction([PROJECT_STORE, MEDIA_STORE], 'readwrite');
    const done = commit(tx);
    const store = tx.objectStore(PROJECT_STORE);
    try {
      const current = await readResult<SavedProject | undefined>(store.get('current'));
      if ((current?.revision ?? null) !== expectedRevision || (current?.projectId ?? LEGACY_PROJECT_ID) !== identity.projectId) {
        throw new Error(conflictMessage);
      }
      if (typeof destination === 'string') {
        const previous = await readResult<SavedProject | undefined>(store.get(destination));
        if (!previous || previous.id === 'current') throw new Error('This project is no longer available.');
        next = { ...asProject(previous), id: 'current', revision: crypto.randomUUID(), updatedAt: Date.now() };
        store.delete(destination);
      } else {
        const name = uniqueName(destination.name, await readResult<SavedProject[]>(store.getAll()));
        next = versionedProject(destination.snapshot, { ...newIdentity!, name });
      }
      const previousIds = new Set(current?.elements.map(clip => clip.assetId));
      const used = [...new Set(outgoing.elements.flatMap(clip => clip.assetId && !previousIds.has(clip.assetId) ? [clip.assetId] : []))];
      const mediaStore = tx.objectStore(MEDIA_STORE);
      const sources = await Promise.all(used.map(id => readResult<StoredMedia | undefined>(mediaStore.get(id))));
      if (sources.some(record => !record || owner(record) !== identity.projectId)) {
        throw new Error('The current project has missing source media. Save a backup or restore the missing files before switching.');
      }
      for (const record of records) mediaStore.add(record);
      if (current || outgoing.elements.length) store.put(versionedProject(outgoing, identity, identity.projectId));
      store.put(next);
      await done;
    } catch (error) {
      try { tx.abort(); } catch { /* Already finished. */ }
      await done.catch(() => {});
      throw error;
    }
  });
  return next!;
}

async function storedBytes(db: IDBDatabase, media: StoredMedia) {
  if (media.bytes !== undefined) return media.bytes;
  if (media.blob) return media.blob.size;
  if (media.storage?.kind === 'file') {
    const directory = await navigator.storage.getDirectory();
    return (await (await directory.getFileHandle(media.storage.key)).getFile()).size;
  }
  if (media.storage?.kind === 'chunks') {
    const cursor = await readResult(db.transaction(MEDIA_CHUNKS).objectStore(MEDIA_CHUNKS).openCursor(chunkKeys(media.storage.key), 'prev'));
    return cursor ? Number((cursor.key as [string, number])[1]) * CHUNK_SIZE + (cursor.value as ArrayBuffer).byteLength : 0;
  }
  return 0;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await initDB();
  await cleanMediaFiles(db).catch(() => {});
  const tx = db.transaction([PROJECT_STORE, MEDIA_STORE]);
  const [projects, media] = await Promise.all([
    readResult<SavedProject[]>(tx.objectStore(PROJECT_STORE).getAll()),
    readResult<StoredMedia[]>(tx.objectStore(MEDIA_STORE).getAll())
  ]);
  const totals = new Map<string, { mediaBytes: number; mediaCount: number }>();
  for (const record of media) {
    const projectId = owner(record);
    const total = totals.get(projectId) ?? { mediaBytes: 0, mediaCount: 0 };
    total.mediaBytes += await storedBytes(db, record).catch(() => 0);
    total.mediaCount++;
    totals.set(projectId, total);
  }
  return projects.map(row => {
    const { projectId, name, createdAt, updatedAt, elements, id } = asProject(row);
    return { projectId, name, createdAt, updatedAt, clipCount: elements.length, current: id === 'current',
      ...(totals.get(projectId) ?? { mediaBytes: 0, mediaCount: 0 }) };
  }).sort((a, b) => Number(b.current) - Number(a.current) || b.updatedAt - a.updatedAt);
}

export async function removeProject(projectId: string) {
  const db = await initDB();
  const tx = db.transaction([PROJECT_STORE, MEDIA_STORE, MEDIA_CHUNKS, MEDIA_CLEANUP], 'readwrite');
  const done = commit(tx);
  const projects = tx.objectStore(PROJECT_STORE);
  const project = await readResult<SavedProject | undefined>(projects.get(projectId));
  if (!project || project.id === 'current') {
    await done;
    throw new Error('The project is open in another tab or has already been removed.');
  }
  const records = await projectMedia(tx.objectStore(MEDIA_STORE), projectId);
  for (const media of records) removeMedia(tx, media);
  projects.delete(projectId);
  await done;
  await cleanMediaFiles(db).catch(() => {});
}
