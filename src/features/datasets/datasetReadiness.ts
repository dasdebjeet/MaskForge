import { validateVectorAnnotation, type VectorAnnotation } from "../annotation/vectorGeometry";
import type { DatasetSplit, ImportedImage } from "./types";
import type { DatasetProjectAnnotationSource } from "../../storage/database";

export type DatasetReadinessProjectResult = {
  projectId: string;
  totalImages: number;
  labelledImages: number;
  missingLabels: number;
  invalidGeometries: number;
  invalidClassReferences: number;
  validVectorObjects: number;
};

export type DatasetReadinessReport = {
  totalImages: number;
  unassignedImages: number;
  projects: DatasetReadinessProjectResult[];
  checkedAt: number;
};

const hasRasterData = (value: unknown): boolean =>
  typeof Blob !== "undefined" && value instanceof Blob ? value.size > 0
    : value instanceof ArrayBuffer ? value.byteLength > 0 : false;

const validPolygon = (points: unknown): boolean =>
  Array.isArray(points) && points.length >= 3 && points.every(point =>
    point && Number.isFinite(point.x) && Number.isFinite(point.y),
  );

/** Validate labels and split assignment without mutating source images or annotations. */
export function buildDatasetReadinessReport(
  images: ImportedImage[],
  datasetId: string,
  sources: DatasetProjectAnnotationSource[],
): DatasetReadinessReport {
  const unassignedImages = images.filter(image =>
    (image.splitByDataset?.[datasetId] ?? "unassigned") === "unassigned",
  ).length;

  const projects = sources.map(source => {
    const classById = new Map(source.classes.map(item => [item.id, item]));
    const classByValue = new Map(source.classes.map(item => [item.value, item]));
    const byImage = new Map(source.annotations.map(annotation => [annotation.imageId, annotation]));
    let labelledImages = 0;
    let invalidGeometries = 0;
    let invalidClassReferences = 0;
    let validVectorObjects = 0;

    images.forEach(image => {
      const annotation = byImage.get(image.id);
      if (!annotation) return;
      let hasValidLabel = false;

      const rawVectors: unknown = annotation.vectorObjects;
      const vectors = Array.isArray(rawVectors) ? rawVectors : [];
      if (rawVectors != null && !Array.isArray(rawVectors)) invalidGeometries += 1;
      vectors.forEach(item => {
        if (!item || typeof item !== "object") {
          invalidGeometries += 1;
          invalidClassReferences += 1;
          return;
        }
        const candidate = item as VectorAnnotation;
        const classRecord = classById.get(candidate.classId);
        if (!classRecord || classRecord.value !== candidate.classValue || classByValue.get(candidate.classValue)?.id !== candidate.classId) {
          invalidClassReferences += 1;
        }
        let valid = false;
        try { valid = validateVectorAnnotation(candidate); } catch { valid = false; }
        if (!valid) invalidGeometries += 1;
        else {
          validVectorObjects += 1;
          hasValidLabel = true;
        }
      });

      const rawPolygons: unknown = annotation.polygons;
      const polygons = Array.isArray(rawPolygons) ? rawPolygons : [];
      if (rawPolygons != null && !Array.isArray(rawPolygons)) invalidGeometries += 1;
      polygons.forEach(item => {
        if (!item || typeof item !== "object") {
          invalidGeometries += 1;
          invalidClassReferences += 1;
          return;
        }
        if (!classByValue.has(item.classValue)) invalidClassReferences += 1;
        if (!validPolygon(item.points)) invalidGeometries += 1;
        else hasValidLabel = true;
      });

      if (hasRasterData(annotation.mask) || hasRasterData(annotation.instanceMask)) hasValidLabel = true;
      if (hasValidLabel) labelledImages += 1;
    });

    return {
      projectId: source.projectId,
      totalImages: images.length,
      labelledImages,
      missingLabels: Math.max(0, images.length - labelledImages),
      invalidGeometries,
      invalidClassReferences,
      validVectorObjects,
    };
  });

  return { totalImages: images.length, unassignedImages, projects, checkedAt: Date.now() };
}

export function getSplitForImage(image: ImportedImage, datasetId: string): DatasetSplit {
  return image.splitByDataset?.[datasetId] ?? "unassigned";
}
