export type ProjectRecord = { id: string; name: string; description: string; createdAt: number; updatedAt: number };
export type DatasetRecord = { id: string; projectId: string; name: string; imageCount: number; createdAt: number };
export type ImagePreviewRecord = { id: string; projectId: string; datasetId: string; name: string; mimeType: string; size: number; width: number; height: number; createdAt: number; thumbnail: Blob };
export type ImageRecord = ImagePreviewRecord & { original: Blob };
export type ImportedImage = Omit<ImagePreviewRecord, "thumbnail"> & { thumbnailUrl: string };
export type RejectedFile = { name: string; reason: string };
export type ImportResult = { imported: ImageRecord[]; rejected: RejectedFile[] };
