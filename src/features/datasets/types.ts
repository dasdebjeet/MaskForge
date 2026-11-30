export type ProjectRecord = { id: string; name: string; description: string; createdAt: number; updatedAt: number };
export type DatasetRecord = { id: string; projectId: string; name: string; imageCount: number; createdAt: number };
export type ImageRecord = { id: string; projectId: string; datasetId: string; name: string; mimeType: string; size: number; width: number; height: number; createdAt: number; original: Blob; thumbnail: Blob };
export type ImportedImage = Omit<ImageRecord, "original" | "thumbnail"> & { thumbnailUrl: string };
export type RejectedFile = { name: string; reason: string };
export type ImportResult = { imported: ImageRecord[]; rejected: RejectedFile[] };
