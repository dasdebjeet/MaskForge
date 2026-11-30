import type { DatasetRecord, ImageRecord, ProjectRecord } from "../features/datasets/types";
const DATABASE_NAME = "maskforge-local";
const DATABASE_VERSION = 1;
let databasePromise: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) { reject(new Error("This browser does not support IndexedDB.")); return; }
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "id" });
      if (!db.objectStoreNames.contains("datasets")) {
        const store = db.createObjectStore("datasets", { keyPath: "id" });
        store.createIndex("projectId", "projectId", { unique: false });
      }
      if (!db.objectStoreNames.contains("images")) {
        const store = db.createObjectStore("images", { keyPath: "id" });
        store.createIndex("projectId", "projectId", { unique: false });
        store.createIndex("datasetId", "datasetId", { unique: false });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); databasePromise = undefined; };
      resolve(db);
    };
    request.onerror = () => { databasePromise = undefined; reject(request.error ?? new Error("Could not open local storage.")); };
    request.onblocked = () => reject(new Error("Close other MaskForge tabs to upgrade local storage."));
  });
  return databasePromise;
}

function readAll<T>(storeName: "projects" | "datasets" | "images"): Promise<T[]> {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error ?? new Error("Could not read local storage."));
  }));
}
function writeOne<T extends { id: string }>(storeName: "projects" | "datasets", value: T): Promise<void> {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save local data."));
    tx.onabort = () => reject(tx.error ?? new Error("Local save was aborted."));
  }));
}
export const saveProject = (value: ProjectRecord) => writeOne("projects", value);
export const saveDataset = (value: DatasetRecord) => writeOne("datasets", value);
export const getProjects = () => readAll<ProjectRecord>("projects");
export const getDatasets = () => readAll<DatasetRecord>("datasets");
export const getImages = () => readAll<ImageRecord>("images");

export async function saveImages(images: ImageRecord[]): Promise<void> {
  if (!images.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("images", "readwrite");
    const store = tx.objectStore("images");
    images.forEach((image) => store.put(image));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save imported images."));
    tx.onabort = () => reject(tx.error ?? new Error("Image import was aborted."));
  });
}
export async function getStorageEstimate() {
  if (!navigator.storage?.estimate) return null;
  const estimate = await navigator.storage.estimate();
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
}
