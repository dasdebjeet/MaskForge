type Backend = "webgpu" | "wasm";
type TensorLike = { data: Float32Array | Uint8Array; dims: number[] };
type SessionLike = {
  inputNames: string[];
  outputNames: string[];
  inputMetadata?: Record<string, { dimensions?: number[] }>;
  run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>>;
  release(): Promise<void>;
};
type OrtLike = {
  env: { wasm: { wasmPaths: string; numThreads: number } };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => TensorLike;
  InferenceSession: { create(model: ArrayBuffer, options: { executionProviders: Backend[]; logSeverityLevel: number }): Promise<SessionLike> };
};
type RequestMessage =
  | { id: number; type: "init"; model: ArrayBuffer }
  | { id: number; type: "predict"; bitmap: ImageBitmap; threshold: number }
  | { id: number; type: "dispose" };
let ort: OrtLike | null = null;
let session: SessionLike | null = null;
let backend: Backend | null = null;
const scope = self as unknown as { onmessage: ((event: MessageEvent<RequestMessage>) => void) | null; postMessage(message: unknown, transfer?: Transferable[]): void };
const ORT_VERSION = "1.22.0";
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
function reply(id: number, type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) {
  scope.postMessage({ id, type, ...payload }, transfer);
}
async function loadRuntime(): Promise<OrtLike> {
  if (ort) return ort;
  const loaded = await import(/* @vite-ignore */ `${ORT_BASE}ort.webgpu.min.mjs`) as OrtLike;
  loaded.env.wasm.wasmPaths = ORT_BASE;
  loaded.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2)) : 1;
  ort = loaded;
  return loaded;
}
async function initialize(id: number, model: ArrayBuffer) {
  const runtime = await loadRuntime();
  const attempts: Backend[] = "gpu" in navigator ? ["webgpu", "wasm"] : ["wasm"];
  let lastError: unknown;
  for (const candidate of attempts) {
    try {
      const next = await runtime.InferenceSession.create(model, { executionProviders: [candidate], logSeverityLevel: 3 });
      const inputName = next.inputNames[0];
      const dims = next.inputMetadata?.[inputName]?.dimensions ?? [];
      if (next.inputNames.length !== 1 || dims.length !== 4 || dims[1] !== 3 || !Number.isInteger(dims[2]) || !Number.isInteger(dims[3])) {
        await next.release();
        throw new Error("Unsupported RF-DETR ONNX input. Expected one static NCHW RGB input.");
      }
      const required = ["dets", "labels", "masks"];
      if (!required.every(name => next.outputNames.includes(name))) {
        await next.release();
        throw new Error(`Unsupported RF-DETR ONNX outputs. Expected named outputs: ${required.join(", ")}. Found: ${next.outputNames.join(", ")}.`);
      }
      session = next;
      backend = candidate;
      reply(id, "ready", { backend: candidate, inputWidth: dims[3], inputHeight: dims[2], outputs: next.outputNames });
      return;
    } catch (error) {
      lastError = error;
      if (candidate === "webgpu") reply(id, "fallback", { message: "WebGPU unavailable for this model; trying WASM." });
    }
  }
  throw new Error(`RF-DETR could not initialize. ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}
function sigmoid(value: number) { return 1 / (1 + Math.exp(-value)); }
function bilinear(data: Float32Array, offset: number, width: number, height: number, x: number, y: number) {
  const x0 = Math.max(0, Math.min(Math.floor(x), width - 1));
  const y0 = Math.max(0, Math.min(Math.floor(y), height - 1));
  const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
  const fx = Math.max(0, Math.min(1, x - x0)), fy = Math.max(0, Math.min(1, y - y0));
  const a = data[offset + y0 * width + x0] * (1 - fx) + data[offset + y0 * width + x1] * fx;
  const b = data[offset + y1 * width + x0] * (1 - fx) + data[offset + y1 * width + x1] * fx;
  return a * (1 - fy) + b * fy;
}
async function predict(id: number, bitmap: ImageBitmap, threshold: number) {
  if (!session || !ort || !backend) throw new Error("Load an RF-DETR-Seg ONNX model first.");
  const inputName = session.inputNames[0];
  const [inputHeight, inputWidth] = session.inputMetadata?.[inputName]?.dimensions?.slice(2) ?? [];
  if (!inputWidth || !inputHeight) throw new Error("The ONNX model does not expose a fixed input size.");
  const canvas = new OffscreenCanvas(inputWidth, inputHeight);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the model preprocessing canvas.");
  context.drawImage(bitmap, 0, 0, inputWidth, inputHeight);
  const pixels = context.getImageData(0, 0, inputWidth, inputHeight).data;
  const means = [0.485, 0.456, 0.406], stds = [0.229, 0.224, 0.225];
  const plane = inputWidth * inputHeight, input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let channel = 0; channel < 3; channel++) {
    input[channel * plane + i] = (pixels[i * 4 + channel] / 255 - means[channel]) / stds[channel];
  }
  const result = await session.run({ [inputName]: new ort.Tensor("float32", input, [1, 3, inputHeight, inputWidth]) });
  const boxes = result.dets?.data as Float32Array | undefined;
  const logits = result.labels?.data as Float32Array | undefined;
  const maskLogits = result.masks?.data as Float32Array | undefined;
  const boxDims = result.dets?.dims ?? [], labelDims = result.labels?.dims ?? [], maskDims = result.masks?.dims ?? [];
  if (!boxes || !logits || !maskLogits || boxDims.length !== 3 || labelDims.length !== 3 || maskDims.length !== 4
    || boxDims[2] !== 4 || boxDims[1] !== labelDims[1] || boxDims[1] !== maskDims[1]
    || labelDims[2] < 1 || !maskDims[2] || !maskDims[3]) {
    bitmap.close();
    throw new Error("The ONNX output tensor contract is not a supported RF-DETR-Seg export (dets [1,Q,4], labels [1,Q,C], masks [1,Q,H,W]).");
  }
  const queryCount = boxDims[1], classCount = labelDims[2], maskHeight = maskDims[2], maskWidth = maskDims[3];
  const selected: Array<{ query: number; classIndex: number; score: number }> = [];
  for (let query = 0; query < queryCount; query++) {
    let classIndex = 0, score = 0;
    for (let cls = 0; cls < classCount; cls++) {
      const current = sigmoid(logits[query * classCount + cls]);
      if (current > score) { score = current; classIndex = cls; }
    }
    if (score >= threshold) selected.push({ query, classIndex, score });
  }
  selected.sort((a, b) => b.score - a.score);
  const candidates: Array<{ query: number; classIndex: number; score: number; box: { x: number; y: number; width: number; height: number }; mask: Uint8Array }> = [];
  for (const item of selected.slice(0, 50)) {
    const { query, classIndex, score } = item;
    const base = query * 4;
    const cx = boxes[base], cy = boxes[base + 1], bw = boxes[base + 2], bh = boxes[base + 3];
    if (![cx, cy, bw, bh].every(Number.isFinite) || bw <= 0 || bh <= 0) continue;
    const x = Math.max(0, Math.min(bitmap.width, (cx - bw / 2) * bitmap.width));
    const y = Math.max(0, Math.min(bitmap.height, (cy - bh / 2) * bitmap.height));
    const right = Math.max(x, Math.min(bitmap.width, (cx + bw / 2) * bitmap.width));
    const bottom = Math.max(y, Math.min(bitmap.height, (cy + bh / 2) * bitmap.height));
    const mask = new Uint8Array(bitmap.width * bitmap.height);
    const offset = query * maskWidth * maskHeight;
    let foreground = 0;
    for (let py = 0; py < bitmap.height; py++) for (let px = 0; px < bitmap.width; px++) {
      const value = bilinear(maskLogits, offset, maskWidth, maskHeight, (px + 0.5) * maskWidth / bitmap.width - 0.5, (py + 0.5) * maskHeight / bitmap.height - 0.5);
      if (value > 0) { mask[py * bitmap.width + px] = 1; foreground++; }
    }
    if (!foreground) continue;
    candidates.push({ query, classIndex, score, box: { x, y, width: right - x, height: bottom - y }, mask });
  }
  bitmap.close();
  candidates.sort((a, b) => b.score - a.score);
  const transfer = candidates.map(item => item.mask.buffer);
  reply(id, "predictions", { candidates: candidates.slice(0, 100).map(item => ({ ...item, mask: item.mask })) }, transfer);
}
let queue = Promise.resolve();
scope.onmessage = event => {
  const message = event.data;
  const task = queue.then(async () => {
    try {
      if (message.type === "init") await initialize(message.id, message.model);
      else if (message.type === "predict") await predict(message.id, message.bitmap, message.threshold);
      else if (message.type === "dispose") { await session?.release(); session = null; reply(message.id, "disposed"); }
    } catch (error) {
      reply(message.id, "error", { message: error instanceof Error ? error.message : String(error), stage: message.type });
    }
  });
  queue = task.then(() => undefined, () => undefined);
};
