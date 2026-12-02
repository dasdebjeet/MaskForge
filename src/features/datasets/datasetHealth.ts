import { getOriginalImage } from "../../storage/database";
import type { ImportedImage } from "./types";

export type DatasetHealthIssueKind =
  | "missing-original" | "unreadable-original" | "size-mismatch"
  | "dimension-mismatch" | "broken-preview" | "storage-read-error";

export type DatasetHealthIssue = { imageId: string; imageName: string; kind: DatasetHealthIssueKind; detail: string };
export type DatasetDuplicateGroup = { fingerprint: string; images: Array<{ id: string; name: string }> };
export type DatasetSplitLeakageGroup = { fingerprint: string; images: Array<{ id: string; name: string; split: string }> };
export type DatasetNearDuplicateGroup = { id: string; images: Array<{ id: string; name: string; split: string }>; similarity: number; maxDistance: number };
export type DatasetHealthReport = {
  checked: number; total: number; issues: DatasetHealthIssue[];
  duplicates: DatasetDuplicateGroup[]; splitLeakage: DatasetSplitLeakageGroup[];
  nearDuplicates: DatasetNearDuplicateGroup[]; nearDuplicateLeakage: DatasetNearDuplicateGroup[];
  hashingUnavailable: boolean; cancelled: boolean;
};

function toHex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function createPerceptualHash(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 9; canvas.height = 8;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas pixel access is unavailable.");
    context.drawImage(bitmap, 0, 0, 9, 8);
    const pixels = context.getImageData(0, 0, 9, 8).data;
    let hash = "";
    for (let row = 0; row < 8; row++) {
      let nibble = 0; let bit = 0;
      for (let col = 0; col < 8; col++) {
        const left = (row * 9 + col) * 4;
        const right = (row * 9 + col + 1) * 4;
        const leftGray = pixels[left] * 0.299 + pixels[left + 1] * 0.587 + pixels[left + 2] * 0.114;
        const rightGray = pixels[right] * 0.299 + pixels[right + 1] * 0.587 + pixels[right + 2] * 0.114;
        if (leftGray > rightGray) nibble |= 1 << (3 - bit);
        bit++;
        if (bit === 4) { hash += nibble.toString(16); nibble = 0; bit = 0; }
      }
    }
    return hash;
  } finally { bitmap.close(); }
}

function hammingDistance(left: string, right: string): number {
  let distance = 0;
  for (let index = 0; index < left.length; index++) {
    let value = parseInt(left[index], 16) ^ parseInt(right[index], 16);
    while (value) { distance += value & 1; value >>>= 1; }
  }
  return distance;
}

function buildNearDuplicateGroups(
  entries: Array<{ id: string; name: string; hash: string; fingerprint: string; split: string }>,
): DatasetNearDuplicateGroup[] {
  // Index sixteen 4-bit bands. Any pair within eight differing bits must share
  // at least one band, keeping candidate comparisons far below all-pairs scans.
  const buckets = new Map<string, Set<number>>();
  const pairs = new Map<string, { left: number; right: number; distance: number }>();
  entries.forEach((entry, index) => {
    for (let band = 0; band < 16; band++) {
      const key = band + ":" + entry.hash[band];
      const candidates = buckets.get(key) ?? new Set<number>();
      candidates.forEach(other => {
        if (entries[other].fingerprint === entry.fingerprint) return;
        const left = Math.min(index, other), right = Math.max(index, other);
        const pairKey = left + ":" + right;
        if (pairs.has(pairKey)) return;
        const distance = hammingDistance(entries[left].hash, entries[right].hash);
        if (distance <= 8) pairs.set(pairKey, { left, right, distance });
      });
      candidates.add(index); buckets.set(key, candidates);
    }
  });

  const parent = entries.map((_, index) => index);
  const find = (value: number): number => parent[value] === value ? value : (parent[value] = find(parent[value]));
  pairs.forEach(pair => {
    const left = find(pair.left), right = find(pair.right);
    if (left !== right) parent[right] = left;
  });
  const components = new Map<number, Set<number>>();
  pairs.forEach(pair => {
    const root = find(pair.left);
    const group = components.get(root) ?? new Set<number>();
    group.add(pair.left); group.add(pair.right); components.set(root, group);
  });
  return Array.from(components.values()).map(indices => {
    const members = Array.from(indices).map(index => entries[index]);
    const distances = Array.from(pairs.values()).filter(pair => indices.has(pair.left) && indices.has(pair.right)).map(pair => pair.distance);
    return {
      id: members.map(item => item.id).sort().join(":"),
      images: members.map(({ id, name, split }) => ({ id, name, split })),
      maxDistance: Math.max(...distances),
      similarity: Math.round((1 - Math.max(...distances) / 64) * 100),
    };
  }).sort((a, b) => b.images.length - a.images.length);
}

/**
 * Audits originals sequentially to bound memory. SHA-256 detects byte-identical
 * files; a 64-bit difference hash over thumbnails flags visually similar images.
 */
export async function scanDatasetHealth(
  images: ImportedImage[],
  onProgress: (checked: number, total: number) => void,
  shouldCancel: () => boolean,
  datasetId = "",
): Promise<DatasetHealthReport> {
  const issues: DatasetHealthIssue[] = [];
  const fingerprints = new Map<string, Array<{ id: string; name: string }>>();
  const perceptualEntries: Array<{ id: string; name: string; hash: string; fingerprint: string; split: string }> = [];
  let checked = 0, hashingUnavailable = false, cancelled = false;

  for (const image of images) {
    if (shouldCancel()) { cancelled = true; break; }
    try {
      const original = await getOriginalImage(image.id);
      if (!original) {
        issues.push({ imageId: image.id, imageName: image.name, kind: "missing-original", detail: "The original image blob is missing from local storage." });
      } else {
        if (original.size !== image.size) issues.push({ imageId: image.id, imageName: image.name, kind: "size-mismatch", detail: `Stored metadata says ${image.size.toLocaleString()} bytes, but the original blob contains ${original.size.toLocaleString()} bytes.` });
        let decoded = false;
        try {
          const bitmap = await createImageBitmap(original);
          decoded = true;
          if (bitmap.width !== image.width || bitmap.height !== image.height) {
            issues.push({ imageId: image.id, imageName: image.name, kind: "dimension-mismatch", detail: `Stored dimensions are ${image.width} × ${image.height}; the original decodes to ${bitmap.width} × ${bitmap.height}.` });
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
            group.push({ id: image.id, name: image.name }); fingerprints.set(fingerprint, group);
          } catch { hashingUnavailable = true; }
        } else if (decoded) hashingUnavailable = true;
      }

      try {
        const response = await fetch(image.thumbnailUrl);
        if (!response.ok) throw new Error("Preview request failed.");
        const previewBlob = await response.blob();
        const preview = await createImageBitmap(previewBlob);
        preview.close();
        try {
          const hash = await createPerceptualHash(previewBlob);
          perceptualEntries.push({
            id: image.id, name: image.name, hash,
            fingerprint: (await getOriginalImage(image.id))?.size === 0 ? "" : "",
            split: image.splitByDataset?.[datasetId] ?? "unassigned",
          });
        } catch { hashingUnavailable = true; }
      } catch {
        issues.push({ imageId: image.id, imageName: image.name, kind: "broken-preview", detail: "The generated thumbnail is missing or cannot be decoded." });
      }
    } catch (error) {
      issues.push({ imageId: image.id, imageName: image.name, kind: "storage-read-error", detail: error instanceof Error ? error.message : "The browser could not read this image from local storage." });
    }
    checked += 1; onProgress(checked, images.length);
  }

  // Attach exact fingerprints to perceptual entries so byte-identical copies
  // remain in the exact-duplicate report rather than being double-counted.
  const fingerprintById = new Map<string, string>();
  fingerprints.forEach((group, fingerprint) => group.forEach(entry => fingerprintById.set(entry.id, fingerprint)));
  perceptualEntries.forEach(entry => { entry.fingerprint = fingerprintById.get(entry.id) ?? "unique:" + entry.id; });

  const duplicates = Array.from(fingerprints, ([fingerprint, entries]) => ({ fingerprint, images: entries })).filter(group => group.images.length > 1);
  const splitLeakage = duplicates.flatMap(group => {
    const entries = group.images.map(entry => ({ ...entry, split: images.find(item => item.id === entry.id)?.splitByDataset?.[datasetId] ?? "unassigned" }));
    const labelledSplits = new Set(entries.map(entry => entry.split).filter(split => split !== "unassigned"));
    return labelledSplits.size > 1 ? [{ fingerprint: group.fingerprint, images: entries }] : [];
  });
  const nearDuplicates = buildNearDuplicateGroups(perceptualEntries);
  const nearDuplicateLeakage = nearDuplicates.filter(group => new Set(group.images.map(image => image.split).filter(split => split !== "unassigned")).size > 1);
  return { checked, total: images.length, issues, duplicates, splitLeakage, nearDuplicates, nearDuplicateLeakage, hashingUnavailable, cancelled };
}
