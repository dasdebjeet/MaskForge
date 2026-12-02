import type { DatasetRecord, ImagePreviewRecord, ProjectRecord, StoredAnnotationRecord } from "../datasets/types";

const DB_NAME = "maskforge-local";
type StoredOriginal = { id: string; blob: Blob };
type Bundle = { format: "maskforge-project"; version: 1; exportedAt: string; project: ProjectRecord; datasets: DatasetRecord[]; images: Array<Omit<ImagePreviewRecord, "thumbnail"> & { thumbnail: string; original: string }>; annotations: Array<Record<string, unknown>> };
const requestValue = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error("Local project data could not be read."));
});
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 5);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local project storage."));
  });
}
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}
function fromBase64(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
async function blobToBase64(blob: Blob): Promise<string> { return toBase64(await blob.arrayBuffer()); }
function encodeAnnotation(annotation: StoredAnnotationRecord): Record<string, unknown> {
  const result: Record<string, unknown> = { ...annotation };
  for (const key of ["mask", "instanceMask"]) {
    const value = result[key];
    if (value instanceof Blob) result[key] = { __maskforgeBinary: "blob", type: value.type, data: "" };
    else if (value instanceof ArrayBuffer) result[key] = { __maskforgeBinary: "arraybuffer", data: toBase64(value) };
  }
  return result;
}
async function encodeStoredAnnotation(annotation: StoredAnnotationRecord): Promise<Record<string, unknown>> {
  const result = encodeAnnotation(annotation);
  for (const key of ["mask", "instanceMask"]) {
    const value = annotation[key as keyof StoredAnnotationRecord];
    if (value instanceof Blob) result[key] = { __maskforgeBinary: "blob", type: value.type, data: await blobToBase64(value) };
  }
  return result;
}
function decodeAnnotation(record: Record<string, unknown>, imageId: string, projectId: string): StoredAnnotationRecord {
  const result: Record<string, unknown> = { ...record, id: projectId + ":" + imageId, projectId, imageId };
  for (const key of ["mask", "instanceMask"]) {
    const value = result[key];
    if (value && typeof value === "object" && "__maskforgeBinary" in value) {
      const encoded = value as { __maskforgeBinary: string; type?: string; data: string };
      const buffer = fromBase64(encoded.data);
      result[key] = encoded.__maskforgeBinary === "blob" ? new Blob([buffer], { type: encoded.type ?? "application/octet-stream" }) : buffer;
    }
  }
  return result as unknown as StoredAnnotationRecord;
}
async function readBundle(projectId: string): Promise<{ project: ProjectRecord; datasets: DatasetRecord[]; images: Array<{ preview: ImagePreviewRecord; original: Blob }>; annotations: StoredAnnotationRecord[] }> {
  const db = await openDb();
  try {
    const tx = db.transaction(["projects", "datasets", "images", "imageOriginals", "projectDatasetLinks", "projectAnnotations"], "readonly");
    const [projects, datasets, images, originals, links, annotations] = await Promise.all([
      requestValue(tx.objectStore("projects").getAll() as IDBRequest<ProjectRecord[]>),
      requestValue(tx.objectStore("datasets").getAll() as IDBRequest<DatasetRecord[]>),
      requestValue(tx.objectStore("images").getAll() as IDBRequest<ImagePreviewRecord[]>),
      requestValue(tx.objectStore("imageOriginals").getAll() as IDBRequest<StoredOriginal[]>),
      requestValue(tx.objectStore("projectDatasetLinks").getAll() as IDBRequest<Array<{ projectId: string; datasetId: string }>>),
      requestValue(tx.objectStore("projectAnnotations").getAll() as IDBRequest<StoredAnnotationRecord[]>),
    ]);
    const project = projects.find((item) => item.id === projectId);
    if (!project) throw new Error("This project no longer exists.");
    const datasetIds = new Set(links.filter(link => link.projectId === projectId).map(link => link.datasetId));
    const projectDatasets = datasets.filter(item => datasetIds.has(item.id));
    const projectImages = images.filter(item => (item.datasetIds ?? [item.datasetId]).some(id => datasetIds.has(id)));
    const originalMap = new Map(originals.map((item) => [item.id, item.blob]));
    return {
      project, datasets: projectDatasets,
      images: projectImages.map((preview) => {
        const original = originalMap.get(preview.id);
        if (!original) throw new Error("The original image for “" + preview.name + "” is missing. Export was stopped to avoid an incomplete backup.");
        return { preview, original };
      }),
      annotations: annotations.filter(item => item.projectId === projectId),
    };
  } finally { db.close(); }
}
async function makeBundle(projectId: string): Promise<Bundle> {
  const data = await readBundle(projectId);
  const images = await Promise.all(data.images.map(async ({ preview, original }) => ({
    ...preview, thumbnail: await blobToBase64(preview.thumbnail), original: await blobToBase64(original),
  })));
  const annotations = await Promise.all(data.annotations.map(encodeStoredAnnotation));
  return { format: "maskforge-project", version: 1, exportedAt: new Date().toISOString(), project: data.project, datasets: data.datasets, images, annotations };
}
function downloadJson(bundle: Bundle, filename: string) {
  const blob = new Blob([JSON.stringify(bundle)], { type: "application/vnd.maskforge.project+json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function exportProject(projectId: string): Promise<void> {
  const bundle = await makeBundle(projectId);
  const safeName = bundle.project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
  downloadJson(bundle, safeName + ".maskforge-project.json");
}
async function importBundle(bundle: Bundle, duplicateName?: string): Promise<ProjectRecord> {
  if (!bundle || bundle.format !== "maskforge-project" || bundle.version !== 1 || !bundle.project || !Array.isArray(bundle.datasets) || !Array.isArray(bundle.images) || !Array.isArray(bundle.annotations)) {
    throw new Error("This is not a supported MaskForge project archive.");
  }
  const newProjectId = crypto.randomUUID();
  const datasetIds = new Map<string, string>(bundle.datasets.map((dataset) => [dataset.id, crypto.randomUUID()]));
  const imageIds = new Map<string, string>(bundle.images.map((image) => [image.id, crypto.randomUUID()]));
  const project: ProjectRecord = {
    ...bundle.project, id: newProjectId, name: duplicateName ?? bundle.project.name,
    archivedAt: undefined, createdAt: Date.now(), updatedAt: Date.now(),
  };
  const datasets = bundle.datasets.map((dataset) => ({
    ...dataset, id: datasetIds.get(dataset.id)!, projectId: newProjectId, projectIds: [newProjectId],
  }));
  const images = bundle.images.map((image) => {
    const { original, thumbnail, ...metadata } = image;
    const mappedDatasetIds = (image.datasetIds ?? [image.datasetId]).map(id => datasetIds.get(id)).filter((id): id is string => Boolean(id));
    const splitByDataset = Object.fromEntries(
      Object.entries(image.splitByDataset ?? {}).flatMap(([oldDatasetId, split]) => {
        const mappedDatasetId = datasetIds.get(oldDatasetId);
        return mappedDatasetId ? [[mappedDatasetId, split]] : [];
      }),
    );
    return {
      preview: {
        ...metadata, id: imageIds.get(image.id)!, projectId: newProjectId,
        projectIds: [newProjectId],
        datasetId: datasetIds.get(image.datasetId) ?? mappedDatasetIds[0] ?? "",
        datasetIds: mappedDatasetIds,
        splitByDataset,
        thumbnail: new Blob([fromBase64(thumbnail)], { type: "image/webp" }),
      },
      original: new Blob([fromBase64(original)], { type: image.mimeType }),
    };
  });
  const annotations = bundle.annotations.map((annotation) => {
    const oldImageId = String(annotation.imageId ?? annotation.id);
    const newImageId = imageIds.get(oldImageId);
    if (!newImageId) throw new Error("The archive contains an annotation without a matching image.");
    return decodeAnnotation(annotation, newImageId, newProjectId);
  });
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["projects", "datasets", "images", "imageOriginals", "projectDatasetLinks", "projectAnnotations"], "readwrite");
      tx.objectStore("projects").add(project);
      datasets.forEach((item) => {
        tx.objectStore("datasets").add(item);
        tx.objectStore("projectDatasetLinks").add({ id: newProjectId + ":" + item.id, projectId: newProjectId, datasetId: item.id, createdAt: Date.now() });
      });
      images.forEach(({ preview, original }) => {
        tx.objectStore("images").add(preview);
        tx.objectStore("imageOriginals").add({ id: preview.id, blob: original });
      });
      annotations.forEach((item) => tx.objectStore("projectAnnotations").add(item));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Project import failed."));
      tx.onabort = () => reject(tx.error ?? new Error("Project import was cancelled."));
    });
  } finally { db.close(); }
  return project;
}
export async function duplicateProject(projectId: string): Promise<ProjectRecord> {
  const bundle = await makeBundle(projectId);
  return importBundle(bundle, bundle.project.name + " copy");
}
export async function importProjectFile(file: File): Promise<ProjectRecord> {
  if (file.size > 1024 * 1024 * 1024) throw new Error("Project archive exceeds the 1 GB import limit.");
  let parsed: Bundle;
  try { parsed = JSON.parse(await file.text()) as Bundle; }
  catch { throw new Error("The selected file is not valid project JSON."); }
  return importBundle(parsed);
}
