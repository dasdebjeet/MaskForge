export type ProjectTaskType = "object-detection" | "instance-segmentation" | "semantic-segmentation" | "classification";
export type ProjectRecord = { id: string; name: string; description: string; taskType?: ProjectTaskType; archivedAt?: number; classes?: AnnotationClass[]; createdAt: number; updatedAt: number };
export type DatasetSplit = "unassigned" | "train" | "validation" | "test";
export type DatasetSplitConfig = { train: number; validation: number; test: number; shuffle: boolean; seed: number; assignedAt: number };
export type DatasetRecord = { id: string; projectId?: string; projectIds?: string[]; name: string; description?: string; imageCount: number; createdAt: number; updatedAt?: number; splitConfig?: DatasetSplitConfig };
export type ProjectDatasetLink = { id: string; projectId: string; datasetId: string; createdAt: number };
export type ImageWorkflowStatus = "unannotated" | "in-progress" | "annotated" | "needs-review";
export type ImagePreviewRecord = { id: string; projectId: string; datasetId: string; projectIds?: string[]; datasetIds?: string[]; splitByDataset?: Record<string, DatasetSplit>; name: string; mimeType: string; size: number; width: number; height: number; createdAt: number; thumbnail: Blob; workflowStatus?: ImageWorkflowStatus; workflowUpdatedAt?: number };
export type ImageRecord = ImagePreviewRecord & { original: Blob };
export type ImportedImage = Omit<ImagePreviewRecord, "thumbnail"> & { thumbnailUrl: string };
export type AnnotationClass = { id: string; value: number; name: string; color: string };
export type PolygonAnnotation = { id: string; classValue: number; instanceId?: string; points: { x: number; y: number }[] };
export type AnnotationInstance = { id: string; value: number; classValue: number; name: string };

/** Lossless, source-image-sized raster annotation with model provenance. */
export type RasterMaskAnnotation = {
  id: string;
  classId: string;
  classValue: number;
  instanceId: string;
  mask: { width: number; height: number; data: Uint8Array };
  provenance: {
    predictionId: string;
    modelId: string;
    modelName: string;
    modelVersion: string;
    runtime: string;
    score?: number;
    predictedAt: number;
  };
  createdAt: number;
  updatedAt: number;
};
export type AnnotationRecord = { id: string; projectId?: string; imageId: string; width: number; height: number; classes: AnnotationClass[]; mask?: ArrayBuffer; instanceMask?: ArrayBuffer; instances?: AnnotationInstance[]; polygons?: PolygonAnnotation[]; vectorObjects?: import("../annotation/vectorGeometry").VectorAnnotation[]; rasterMasks?: RasterMaskAnnotation[]; updatedAt: number };
export type LegacyAnnotationRecord = Omit<AnnotationRecord, "mask"> & { mask: Blob };
export type StoredAnnotationRecord = AnnotationRecord | LegacyAnnotationRecord;
export type RejectedFile = { name: string; reason: string };
export type ImportResult = { imported: ImageRecord[]; rejected: RejectedFile[] };

export type DatasetExportRecord = { id: string; datasetId: string; datasetName: string; createdAt: number; fileName: string; size: number; blob: Blob; imageCount: number; projectCount: number; unassignedCount: number };
