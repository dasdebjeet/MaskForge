import {
  validatePrediction,
  type ModelAdapter,
  type ModelInferenceRequest,
  type ModelPrediction,
} from "./modelTypes";

export type ModelBenchmarkOptions = {
  /** Number of unmeasured predictions after initialization. Defaults to 1. */
  warmupRuns?: number;
  /** Number of measured predictions. Defaults to 5. */
  measuredRuns?: number;
};

export type ModelBenchmarkResult = {
  modelId: string;
  modelName: string;
  modelVersion: string;
  runtimes: string[];
  task: ModelInferenceRequest["task"];
  image: { width: number; height: number };
  startedAt: string;
  initializationMs: number;
  warmupRuns: number;
  measuredRuns: number;
  predictionCounts: number[];
  invalidPredictionCounts: number[];
  latencyMs: {
    min: number;
    median: number;
    mean: number;
    p95: number;
    max: number;
  };
  totalInferenceMs: number;
  imagesPerSecond: number;
};

/**
 * Runs a repeatable, single-image inference benchmark against an initialized
 * adapter contract. The caller owns adapter disposal and must use the same
 * request/image when comparing models.
 *
 * This intentionally measures adapter-level latency only. Model download,
 * browser memory, GPU utilization, and quality metrics require separate
 * environment-specific instrumentation and a labelled evaluation dataset.
 */
export async function benchmarkModelAdapter(
  adapter: ModelAdapter,
  request: ModelInferenceRequest,
  options: ModelBenchmarkOptions = {},
): Promise<ModelBenchmarkResult> {
  const warmupRuns = options.warmupRuns ?? 1;
  const measuredRuns = options.measuredRuns ?? 5;

  if (!Number.isInteger(warmupRuns) || warmupRuns < 0) {
    throw new RangeError("warmupRuns must be a non-negative integer.");
  }
  if (!Number.isInteger(measuredRuns) || measuredRuns < 1) {
    throw new RangeError("measuredRuns must be a positive integer.");
  }

  const now = () => globalThis.performance.now();
  const startedAt = new Date().toISOString();
  const initializationStart = now();
  await adapter.initialize();
  const initializationMs = now() - initializationStart;

  const validate = (predictions: ModelPrediction[]) => predictions.filter(
    (prediction) => prediction.task !== request.task
      || !validatePrediction(prediction, request.image),
  ).length;

  for (let run = 0; run < warmupRuns; run += 1) {
    const predictions = await adapter.predict(request);
    // Warm-up outputs are validated too, but are not included in the report.
    validate(predictions);
  }

  const durations: number[] = [];
  const predictionCounts: number[] = [];
  const invalidPredictionCounts: number[] = [];
  for (let run = 0; run < measuredRuns; run += 1) {
    const start = now();
    const predictions = await adapter.predict(request);
    durations.push(now() - start);
    predictionCounts.push(predictions.length);
    invalidPredictionCounts.push(validate(predictions));
  }

  const sorted = [...durations].sort((a, b) => a - b);
  const totalInferenceMs = durations.reduce((sum, value) => sum + value, 0);
  const percentile = (fraction: number) => sorted[
    Math.max(0, Math.ceil(sorted.length * fraction) - 1)
  ];
  const mean = totalInferenceMs / measuredRuns;

  return {
    modelId: adapter.descriptor.id,
    modelName: adapter.descriptor.name,
    modelVersion: adapter.descriptor.version,
    runtimes: [...adapter.descriptor.runtimes],
    task: request.task,
    image: { width: request.image.width, height: request.image.height },
    startedAt,
    initializationMs,
    warmupRuns,
    measuredRuns,
    predictionCounts,
    invalidPredictionCounts,
    latencyMs: {
      min: sorted[0],
      median: percentile(0.5),
      mean,
      p95: percentile(0.95),
      max: sorted[sorted.length - 1],
    },
    totalInferenceMs,
    imagesPerSecond: totalInferenceMs > 0
      ? (measuredRuns / totalInferenceMs) * 1000
      : Number.POSITIVE_INFINITY,
  };
}
