export type ModelTask =
  | "object-detection"
  | "instance-segmentation"
  | "semantic-segmentation"
  | "promptable-segmentation";

export type ModelRuntime = "browser-webgpu" | "browser-wasm" | "external-api";

export type LicenseEvidence = {
  /** SPDX identifier for the model implementation code. */
  code: string | null;
  /** SPDX identifier for the exact checkpoint/weights being distributed or loaded. */
  weights: string | null;
  /** SPDX identifier or documented status for the training data. */
  trainingData: string | null;
  /** SPDX identifier for required runtime/dependencies, where applicable. */
  runtime: string | null;
  /** URLs to the authoritative license texts and model release. */
  sources: string[];
  verifiedAt?: string;
};

export type ModelDescriptor = {
  id: string;
  name: string;
  provider: string;
  version: string;
  description: string;
  tasks: ModelTask[];
  runtimes: ModelRuntime[];
  license: LicenseEvidence;
  /** Candidate entries remain unavailable until every required license is verified. */
  availability: "candidate" | "available" | "unavailable";
};

export type ImageTensor = {
  width: number;
  height: number;
  /** Row-major RGBA pixels. The adapter owns preprocessing and normalization. */
  rgba: Uint8Array;
};

export type PointPrompt = { type: "point"; x: number; y: number; label: "foreground" | "background" };
export type BoxPrompt = { type: "box"; x: number; y: number; width: number; height: number };
export type TextPrompt = { type: "text"; text: string };
export type ModelPrompt = PointPrompt | BoxPrompt | TextPrompt;

export type MaskRaster = {
  width: number;
  height: number;
  /** One byte per pixel; 0 is background and non-zero is foreground. */
  data: Uint8Array;
};

export type ModelPrediction = {
  id: string;
  task: ModelTask;
  mask?: MaskRaster;
  /** Optional class-aware box in source-image pixel coordinates. */
  box?: { x: number; y: number; width: number; height: number };
  classId?: string;
  className?: string;
  score?: number;
  /** Preserve model-native output and prompts for audit/debugging. */
  metadata?: Record<string, string | number | boolean | null>;
};

/** Human-review lifecycle for a model suggestion; it is separate from annotation state. */
export type PredictionReviewStatus = "pending" | "accepted" | "rejected" | "corrected";

/**
 * A source-image prediction retained losslessly until a reviewer decides what to do.
 * Raster mask bytes stay in IndexedDB; they are not simplified into vector geometry.
 */
export type PredictionCandidate = {
  id: string;
  projectId: string;
  imageId: string;
  modelId: string;
  modelName: string;
  modelVersion: string;
  runtime: ModelRuntime;
  prediction: ModelPrediction;
  prompts?: ModelPrompt[];
  status: PredictionReviewStatus;
  createdAt: number;
  reviewedAt?: number;
  /** Annotation IDs created from this suggestion, when accepted or corrected. */
  acceptedAnnotationIds?: string[];
};

export type ModelInferenceRequest = {
  image: ImageTensor;
  task: ModelTask;
  prompts?: ModelPrompt[];
  confidenceThreshold?: number;
};

export type ModelAdapter = {
  descriptor: ModelDescriptor;
  initialize: (options?: Record<string, unknown>) => Promise<void>;
  predict: (request: ModelInferenceRequest) => Promise<ModelPrediction[]>;
  dispose: () => Promise<void>;
};

const PERMISSIVE_SOFTWARE_LICENSES = new Set([
  "Apache-2.0",
  "MIT",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "Zlib",
]);

// Copyleft is supported only through an explicit opt-in at adapter registration.
const COPYLEFT_SOFTWARE_LICENSES = new Set([
  "AGPL-3.0-only",
  "AGPL-3.0-or-later",
  "GPL-3.0-only",
  "GPL-3.0-or-later",
]);

// Content/data terms are checked separately from software licenses.
const APPROVED_TRAINING_DATA_LICENSES = new Set([
  "CC-BY-4.0",
]);

export type LicenseCheck = {
  eligible: boolean;
  missing: string[];
  incompatible: string[];
  copyleft: string[];
};

export type LicensePolicyOptions = {
  /** Explicitly permit reviewed copyleft adapters; defaults to false. */
  allowCopyleft?: boolean;
};

/**
 * Review code, weights, data and runtime independently. Copyleft software
 * licenses require an explicit opt-in; unknown and restricted terms stay blocked.
 */
export function checkModelLicense(
  license: LicenseEvidence,
  options: LicensePolicyOptions = {},
): LicenseCheck {
  const softwareFields = [
    ["code", license.code],
    ["weights", license.weights],
    ["runtime", license.runtime],
  ] as const;
  const dataFields = [["trainingData", license.trainingData]] as const;
  const fields = [...softwareFields, ...dataFields];
  const missing = fields.filter(([, value]) => !value).map(([name]) => name);
  const copyleft = softwareFields
    .filter(([, value]) => value && COPYLEFT_SOFTWARE_LICENSES.has(value))
    .map(([name, value]) => `${name}:${value}`);
  const incompatible = [
    ...softwareFields
      .filter(([, value]) => value
        && !PERMISSIVE_SOFTWARE_LICENSES.has(value)
        && !COPYLEFT_SOFTWARE_LICENSES.has(value))
      .map(([name, value]) => `${name}:${value}`),
    ...dataFields
      .filter(([, value]) => value && !APPROVED_TRAINING_DATA_LICENSES.has(value))
      .map(([name, value]) => `${name}:${value}`),
  ];
  return {
    eligible: missing.length === 0
      && incompatible.length === 0
      && (options.allowCopyleft === true || copyleft.length === 0),
    missing,
    incompatible,
    copyleft,
  };
}

export function validateImageTensor(image: ImageTensor): boolean {
  return Number.isInteger(image.width) && image.width > 0
    && Number.isInteger(image.height) && image.height > 0
    && image.rgba instanceof Uint8Array
    && image.rgba.length === image.width * image.height * 4;
}

export function validateMaskRaster(mask: MaskRaster, expectedWidth?: number, expectedHeight?: number): boolean {
  return Number.isInteger(mask.width) && mask.width > 0
    && Number.isInteger(mask.height) && mask.height > 0
    && mask.data instanceof Uint8Array
    && mask.data.length === mask.width * mask.height
    && (expectedWidth === undefined || mask.width === expectedWidth)
    && (expectedHeight === undefined || mask.height === expectedHeight);
}

export function validatePrediction(prediction: ModelPrediction, image: ImageTensor): boolean {
  if (!prediction.id || !prediction.task) return false;
  if (prediction.score !== undefined && (!Number.isFinite(prediction.score) || prediction.score < 0 || prediction.score > 1)) return false;
  if (prediction.mask && !validateMaskRaster(prediction.mask, image.width, image.height)) return false;
  if (prediction.box) {
    const { x, y, width, height } = prediction.box;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0
      || x < 0 || y < 0 || x + width > image.width || y + height > image.height) return false;
  }
  return true;
}


export function validatePredictionCandidate(candidate: PredictionCandidate): boolean {
  const statuses: PredictionReviewStatus[] = ["pending", "accepted", "rejected", "corrected"];
  const runtimes: ModelRuntime[] = ["browser-webgpu", "browser-wasm", "external-api"];
  const prediction = candidate.prediction;
  if (!candidate.id || !candidate.projectId || !candidate.imageId
    || !candidate.modelId || !candidate.modelName || !candidate.modelVersion
    || !runtimes.includes(candidate.runtime) || !statuses.includes(candidate.status)
    || !Number.isFinite(candidate.createdAt) || !prediction?.id || !prediction.task) return false;
  if (prediction.score !== undefined && (!Number.isFinite(prediction.score) || prediction.score < 0 || prediction.score > 1)) return false;
  if (prediction.mask && !validateMaskRaster(prediction.mask)) return false;
  if (prediction.box) {
    const { x, y, width, height } = prediction.box;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || x < 0 || y < 0) return false;
  }
  if (candidate.reviewedAt !== undefined && !Number.isFinite(candidate.reviewedAt)) return false;
  if (candidate.acceptedAnnotationIds && !candidate.acceptedAnnotationIds.every(id => typeof id === "string" && id.length > 0)) return false;
  return true;
}
