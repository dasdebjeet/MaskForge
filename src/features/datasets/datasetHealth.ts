import { getOriginalImage } from "../../storage/database";
import type { ImportedImage } from "./types";

export type DatasetHealthIssueKind =
  | "missing-original"
  | "unreadable-original"
  | "size-mismatch"
  | "dimension-mismatch"
  | "broken-preview"
  | "storage-read-error";

export type DatasetHealthIssue = {
  imageId: string;
  imageName: string;
  kind: DatasetHealthIssueKind;
  detail: string;
};

export type DatasetDuplicateGroup = {
  fingerprint: string;
  images: Array<{ id: string; name: string }>;
};

export type DatasetSplitLeakageGroup = { fingerprint: string; images: Array<{ id: string; name: string; split: string }> };

export type DatasetHealthReport = {
  checked: number;
  total: number;
  issues: DatasetHealthIssue[];
  duplicates: DatasetDuplicateGroup[];
  splitLeakage: DatasetSplitLeakageGroup[];
  hashingUnavailable: boolean;
  cancelled: boolean;
};

function toHex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Audits one image at a time so large datasets do not load every original blob
 * into memory together. SHA-256 fingerprints are computed from original bytes,
 * never from resized thumbnails or filenames.
 */
export async function scanDatasetHealth(
  images: ImportedImage[],
  onProgress: (checked: number, total: number) => void,
  shouldCancel: () => boolean,
  datasetId = "",
): Promise<DatasetHealthReport> {
  const issues: DatasetHealthIssue[] = [];
  const fingerprints = new Map<string, Array<{ id: string; name: string }>>();
  let checked = 0;
  let hashingUnavailable = false;
  let cancelled = false;

  for (const image of images) {
    if (shouldCancel()) { cancelled = true; break; }
    try {
      const original = await getOriginalImage(image.id);
      if (!original) {
        issues.push({ imageId: image.id, imageName: image.name, kind: "missing-original", detail: "The original image blob is missing from local storage." });
      } else {
        if (original.size !== image.size) {
          issues.push({ imageId: image.id, imageName: image.name, kind: "size-mismatch", detail: `Stored metadata says ${image.size.toLocaleString()} bytes, but the original blob contains ${original.size.toLocaleString()} bytes.` });
        }

        let decoded = false;
        try {
          const bitmap = await createImageBitmap(original);
          decoded = true;
          if (bitmap.width !== image.width || bitmap.height !== image.height) {
            issues.push({
              imageId: image.id,
              imageName: image.name,
              kind: "dimension-mismatch",
              detail: `Stored dimensions are ${image.width} × ${image.height}; the original decodes to ${bitmap.width} × ${bitmap.height}.`,
            });
          }
          bitmap.close();
        } catch {
          issues.push({ imageId: image.id, imageName: image.name, kind: "unreadable-original", detail: "The original blob exists but the browser cannot decode it as an image." });
        }

        if (decoded && globalThis.crypto?.subtle) {
          try {
            const digest = await crypto.subtle.digest("SHA-256", await original.arrayBuffer());
            const fingerprint = toHex(digest);
            const group = fingerprints.get(fingerprint) ?? [];
            group.push({ id: image.id, name: image.name });
            fingerprints.set(fingerprint, group);
          } catch {
            hashingUnavailable = true;
          }
        } else if (decoded) {
          hashingUnavailable = true;
        }
      }

      try {
        const response = await fetch(image.thumbnailUrl);
        if (!response.ok) throw new Error("Preview request failed.");
        const preview = await createImageBitmap(await response.blob());
        preview.close();
      } catch {
        issues.push({ imageId: image.id, imageName: image.name, kind: "broken-preview", detail: "The generated thumbnail is missing or cannot be decoded." });
      }
    } catch (error) {
      issues.push({
        imageId: image.id,
        imageName: image.name,
        kind: "storage-read-error",
        detail: error instanceof Error ? error.message : "The browser could not read this image from local storage.",
      });
    }

    checked += 1;
    onProgress(checked, images.length);
  }

  const duplicates = Array.from(fingerprints, ([fingerprint, entries]) => ({ fingerprint, images: entries }))
    .filter(group => group.images.length > 1);
  const splitLeakage = duplicates.flatMap(group => {
    const entries = group.images.map(entry => {
      const image = images.find(item => item.id === entry.id);
      return { ...entry, split: image?.splitByDataset?.[datasetId] ?? "unassigned" };
    });
    const labelledSplits = new Set(entries.map(entry => entry.split).filter(split => split !== "unassigned"));
    return labelledSplits.size > 1 ? [{ fingerprint: group.fingerprint, images: entries }] : [];
  });

  return { checked, total: images.length, issues, duplicates, splitLeakage, hashingUnavailable, cancelled };
}
