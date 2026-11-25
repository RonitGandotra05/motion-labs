import { ElementType, EditorElement, Marker, Track } from "../types";

const DB_NAME = 'ReactFrameDB';
const MEDIA_STORE = 'media_assets';
const PROJECT_STORE = 'project_state';
const MEDIA_CHUNKS = 'media_chunks';
const DB_VERSION = 3;
const CHUNK_SIZE = 4 * 1024 * 1024;

export interface MediaAsset {
  id: string;
  name: string;
  type: ElementType;
  blob: Blob;
  createdAt: number;
}

type StoredMedia = Omit<MediaAsset, 'blob'> & {
  blob?: Blob;
  storage?: { kind: 'file' | 'chunks'; key: string; mimeType: string };
};

export interface ProjectSnapshot {
  elements: EditorElement[];
  tracks: Track[];
  markers?: Marker[];
  aspectRatio?: string;
}

let database: Promise<IDBDatabase> | undefined;
export const initDB = (): Promise<IDBDatabase> => {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => { database = undefined; reject(request.error); };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); database = undefined; };
      resolve(request.result);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Create media_assets store if doesn't exist
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        db.createObjectStore(MEDIA_STORE, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(MEDIA_CHUNKS)) db.createObjectStore(MEDIA_CHUNKS);

      // Create project_state store if doesn't exist
      if (!db.objectStoreNames.contains(PROJECT_STORE)) {
        db.createObjectStore(PROJECT_STORE, { keyPath: 'id' });
      }
    };
  });
};

// ==================== MEDIA ASSET FUNCTIONS ====================

const commit = (tx: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted'));
});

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

async function insertMedia(db: IDBDatabase, assets: StoredMedia[]) {
  const tx = db.transaction(MEDIA_STORE, 'readwrite');
  const done = commit(tx);
  const store = tx.objectStore(MEDIA_STORE);
  try {
    for (const asset of assets) store.add(asset);
  } catch (error) {
    tx.abort();
    await done.catch(() => {});
    throw error;
  }
  await done;
}

export const saveAssets = async (files: (Pick<MediaAsset, 'blob' | 'type' | 'name'> & { id?: string })[]): Promise<MediaAsset[]> => {
  if (!files.length) return [];
  const db = await initDB();
  const assets = files.map(file => ({ ...file, id: file.id ?? crypto.randomUUID(), createdAt: Date.now() }));
  try {
    await insertMedia(db, assets);
  } catch (error) {
    if (!(error instanceof DOMException) || !['UnknownError', 'DataCloneError'].includes(error.name)) throw error;
    const records: (StoredMedia & { storage: NonNullable<StoredMedia['storage']> })[] = [];
    try {
      for (const { blob, ...metadata } of assets) {
        records.push({ ...metadata, storage: await stageMedia(db, blob) });
      }
      await insertMedia(db, records);
    } catch (storageError) {
      await Promise.allSettled(records.map(record => removeStagedMedia(db, record.storage)));
      throw storageError;
    }
    records.forEach(({ id, storage }, index) => {
      fallbackBlobs.set(id, { key: storage.key, blob: new WeakRef(assets[index].blob) });
    });
  }
  return assets;
};

export const saveAsset = async (blob: Blob, type: ElementType, name: string): Promise<MediaAsset> =>
  (await saveAssets([{ blob, type, name }]))[0];

export const getAssets = async (): Promise<MediaAsset[]> => {
  const db = await initDB();
  const records: StoredMedia[] = await readResult(db.transaction(MEDIA_STORE).objectStore(MEDIA_STORE).getAll());
  const assets: MediaAsset[] = [];
  for (const record of records) assets.push(await readMedia(db, record));
  return assets.sort((a, b) => b.createdAt - a.createdAt);
};

export const getAssetById = async (id: string): Promise<MediaAsset | undefined> => {
  const db = await initDB();
  const record: StoredMedia | undefined = await readResult(db.transaction(MEDIA_STORE).objectStore(MEDIA_STORE).get(id));
  return record ? readMedia(db, record) : undefined;
};

export const deleteAsset = async (id: string): Promise<void> => {
  const db = await initDB();
  const tx = db.transaction([MEDIA_STORE, PROJECT_STORE, MEDIA_CHUNKS], 'readwrite');
  const done = commit(tx);
  const project = tx.objectStore(PROJECT_STORE).get('current');
  let inUse = false;
  let storage: StoredMedia['storage'];
  project.onsuccess = () => {
    inUse = !!(project.result as ProjectSnapshot | undefined)?.elements.some(clip => clip.assetId === id);
    if (inUse) return;
    const store = tx.objectStore(MEDIA_STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      storage = (request.result as StoredMedia | undefined)?.storage;
      if (storage?.kind === 'chunks') tx.objectStore(MEDIA_CHUNKS).delete(chunkKeys(storage.key));
      store.delete(id);
    };
  };
  await done;
  if (inUse) throw new Error('This media is used on the saved timeline. Remove its clips before deleting it.');
  fallbackBlobs.delete(id);
  if (storage?.kind === 'file') await removeStagedMedia(db, storage).catch(() => {});
};

export const withoutBlobUrls = (elements: EditorElement[]) => elements.map(element => {
  if (!element.props.src?.startsWith('blob:')) return element;
  const { src, ...props } = element.props;
  return { ...element, props };
});

export const saveProjectState = async (project: ProjectSnapshot, expectedRevision: string | null): Promise<string> => {
  const db = await initDB();
  const tx = db.transaction([PROJECT_STORE, MEDIA_STORE], 'readwrite');
  const done = commit(tx);
  const store = tx.objectStore(PROJECT_STORE);
  const current = store.get('current');
  const revision = crypto.randomUUID();
  let conflict = false;
  let missingMedia = false;
  current.onsuccess = () => {
    conflict = (current.result?.revision ?? null) !== expectedRevision;
    if (conflict) return;
    const ids = [...new Set(project.elements.flatMap(clip => clip.assetId ? [clip.assetId] : []))];
    let remaining = ids.length;
    const write = () => store.put({
      ...project, id: 'current', revision, elements: withoutBlobUrls(project.elements), updatedAt: Date.now()
    });
    if (!remaining) write();
    for (const id of ids) {
      const exists = tx.objectStore(MEDIA_STORE).getKey(id);
      exists.onsuccess = () => {
        if (exists.result === undefined) missingMedia = true;
        if (--remaining === 0 && !missingMedia) write();
      };
    }
  };
  await done;
  if (conflict) throw new Error('This project was changed in another tab. Save a backup of your edits, then reload to see the saved project.');
  if (missingMedia) throw new Error('A source file is missing from browser storage.');
  return revision;
};

export const loadProjectState = async (): Promise<(ProjectSnapshot & { revision?: string }) | null> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECT_STORE, 'readonly');
    const request = tx.objectStore(PROJECT_STORE).get('current');
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
};
