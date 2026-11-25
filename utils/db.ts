import { ElementType, EditorElement, Marker, Track } from "../types";

const DB_NAME = 'ReactFrameDB';
const MEDIA_STORE = 'media_assets';
const PROJECT_STORE = 'project_state';
const DB_VERSION = 2; // Incremented to add project_state store

export interface MediaAsset {
  id: string;
  name: string;
  type: ElementType;
  blob: Blob;
  createdAt: number;
}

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

export const saveAssets = async (files: (Pick<MediaAsset, 'blob' | 'type' | 'name'> & { id?: string })[]): Promise<MediaAsset[]> => {
  if (!files.length) return [];
  const db = await initDB();
  const assets = files.map(file => ({ ...file, id: file.id ?? crypto.randomUUID(), createdAt: Date.now() }));
  const tx = db.transaction(MEDIA_STORE, 'readwrite');
  const done = commit(tx);
  const store = tx.objectStore(MEDIA_STORE);
  assets.forEach(asset => store.add(asset));
  await done;
  return assets;
};

export const saveAsset = async (blob: Blob, type: ElementType, name: string): Promise<MediaAsset> =>
  (await saveAssets([{ blob, type, name }]))[0];

export const getAssets = async (): Promise<MediaAsset[]> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readonly');
    const store = tx.objectStore(MEDIA_STORE);
    const request = store.getAll();

    request.onsuccess = () => {
      // Sort by newest first
      const results = request.result as MediaAsset[];
      resolve(results.sort((a, b) => b.createdAt - a.createdAt));
    };
    request.onerror = () => reject(request.error);
  });
};

export const getAssetById = async (id: string): Promise<MediaAsset | undefined> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readonly');
    const store = tx.objectStore(MEDIA_STORE);
    const request = store.get(id);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

export const deleteAsset = async (id: string): Promise<void> => {
  const db = await initDB();
  const tx = db.transaction([MEDIA_STORE, PROJECT_STORE], 'readwrite');
  const done = commit(tx);
  const project = tx.objectStore(PROJECT_STORE).get('current');
  let inUse = false;
  project.onsuccess = () => {
    inUse = !!(project.result as ProjectSnapshot | undefined)?.elements.some(clip => clip.assetId === id);
    if (!inUse) tx.objectStore(MEDIA_STORE).delete(id);
  };
  await done;
  if (inUse) throw new Error('This media is used on the saved timeline. Remove its clips before deleting it.');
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
