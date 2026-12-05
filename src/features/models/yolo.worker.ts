import { appConfig } from "../../config/appConfig";\ntype Backend = "webgpu" | "wasm";
type TensorLike = { data: Float32Array | Uint8Array; dims: number[]; type?: string };
type InputTensorMetadata = { name: string; isTensor: boolean; shape: readonly (number | string)[]; type?: string };
type SessionLike = {
  inputNames: string[];
  outputNames: string[];
  inputMetadata?: readonly InputTensorMetadata[];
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
type Candidate = {
  query: number;
  classIndex: number;
  score: number;
  box: { x: number; y: number; width: number; height: number };
  mask: Uint8Array;
};
let ort: OrtLike | null = null;
let session: SessionLike | null = null;
let backend: Backend | null = null;
let inputName = "";
let inputWidth = 0;
let inputHeight = 0;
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
  if (session) { await session.release(); session = null; }
  const attempts: Backend[] = "gpu" in navigator ? ["webgpu", "wasm"] : ["wasm"];
  let lastError: unknown;
  for (const candidate of attempts) {
    let next: SessionLike | null = null;
    try {
      next = await runtime.InferenceSession.create(model, { executionProviders: [candidate], logSeverityLevel: 3 });
      if (next.inputNames.length !== 1) throw new Error(`Expected one image input, found ${next.inputNames.length}.`);
      const name = next.inputNames[0];
      // ONNX Runtime Web exposes inputMetadata as an array of ValueMetadata; it is not keyed by input name.
      // Its tensor shape is exposed as `shape` (not `dimensions`).
      const inputMetadata = next.inputMetadata?.find(value => value.name === name);
      const dims = inputMetadata?.isTensor ? inputMetadata.shape : [];
      const height = dims[2];
      const width = dims[3];
      if (inputMetadata?.type && inputMetadata.type !== "float32") throw new Error("Select an FP32 YOLO26-seg ONNX export; FP16 input is not supported by this first adapter.");
      if (dims.length !== 4 || dims[0] !== 1 || dims[1] !== 3
        || typeof height !== "number" || typeof width !== "number"
        || !Number.isInteger(height) || !Number.isInteger(width)) {
        const observed = inputMetadata?.isTensor ? `${inputMetadata.type} [${dims.join(", ")}]` : "missing or non-tensor metadata";
        throw new Error(`Unsupported YOLO input (${observed}). Expected static FP32 [1, 3, height, width] NCHW RGB.`);
      }
      if (next.outputNames.length < 2) throw new Error("Unsupported YOLO segmentation export: expected detection rows and mask prototypes.");
      const sample = await next.run({ [name]: new runtime.Tensor("float32", new Float32Array(3 * height * width), [1, 3, height, width]) });
      const outputs = Object.values(sample);
      const rows = outputs.find(value => value.dims.length === 3 && value.dims[0] === 1 && value.dims[2] === 38);
      const proto = outputs.find(value => value.dims.length === 4 && value.dims[0] === 1 && value.dims[1] === 32);
      if (!rows || !proto || !(rows.data instanceof Float32Array) || !(proto.data instanceof Float32Array)) throw new Error("Unsupported output contract. This adapter currently requires YOLO26-seg exported with nms=False: detections [1,N,38] and prototypes [1,32,H,W].");
      session = next;
      next = null;
      inputName = name;
      inputHeight = height;
      inputWidth = width;
      backend = candidate;
      reply(id, "ready", { backend: candidate, inputWidth, inputHeight, contract: "yolo26-seg-nms-free" });
      return;
    } catch (error) {
      if (next) { try { await next.release(); } catch { /* ignore failed-session cleanup */ } }
      lastError = error;
      if (candidate === "webgpu") reply(id, "fallback", { message: "WebGPU unavailable for this checkpoint; trying WASM." });
    }
  }
  throw new Error(`YOLO could not initialize. ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}
function sigmoid(value: number) { return 1 / (1 + Math.exp(-value)); }
function bilinear(data: Float32Array, offset: number, width: number, height: number, x: number, y: number) {
  const sx = Math.max(0, Math.min(width - 1, x));
  const sy = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
  const fx = sx - x0, fy = sy - y0;
  const a = data[offset + y0 * width + x0] * (1 - fx) + data[offset + y0 * width + x1] * fx;
  const b = data[offset + y1 * width + x0] * (1 - fx) + data[offset + y1 * width + x1] * fx;
  return a * (1 - fy) + b * fy;
}
async function predict(id: number, bitmap: ImageBitmap, threshold: number) {
  if (!session || !ort || !backend) throw new Error("Load a compatible YOLO26-seg ONNX model first.");
  const scale = Math.min(inputWidth / bitmap.width, inputHeight / bitmap.height);
  const resizedWidth = Math.round(bitmap.width * scale);
  const resizedHeight = Math.round(bitmap.height * scale);
  const padX = Math.floor((inputWidth - resizedWidth) / 2);
  const padY = Math.floor((inputHeight - resizedHeight) / 2);
  const canvas = new OffscreenCanvas(inputWidth, inputHeight);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the YOLO preprocessing canvas.");
  context.fillStyle = "rgb(114,114,114)";
  context.fillRect(0, 0, inputWidth, inputHeight);
  context.drawImage(bitmap, padX, padY, resizedWidth, resizedHeight);
  const pixels = context.getImageData(0, 0, inputWidth, inputHeight).data;
  const plane = inputWidth * inputHeight;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let channel = 0; channel < 3; channel++) {
    input[channel * plane + i] = pixels[i * 4 + channel] / 255;
  }
  const output = await session.run({ [inputName]: new ort.Tensor("float32", input, [1, 3, inputHeight, inputWidth]) });
  const tensors = Object.values(output);
  const rowsTensor = tensors.find(value => value.dims.length === 3 && value.dims[0] === 1 && value.dims[2] === 38);
  const protoTensor = tensors.find(value => value.dims.length === 4 && value.dims[0] === 1 && value.dims[1] === 32);
  const rows = rowsTensor?.data as Float32Array | undefined;
  const protos = protoTensor?.data as Float32Array | undefined;
  if (!rows || !protos || !rowsTensor || !protoTensor || !(rowsTensor.data instanceof Float32Array) || !(protoTensor.data instanceof Float32Array)) {
    bitmap.close();
    throw new Error("YOLO output tensors changed after initialization; expected [1,N,38] and [1,32,H,W].");
  }
  const count = rowsTensor.dims[1];
  const protoHeight = protoTensor.dims[2];
  const protoWidth = protoTensor.dims[3];
  const selected: Array<{ query: number; classIndex: number; score: number }> = [];
  for (let query = 0; query < count; query++) {
    const offset = query * 38;
    const score = rows[offset + 4];
    const classIndex = Math.round(rows[offset + 5]);
    if (Number.isFinite(score) && score >= threshold && Number.isFinite(classIndex) && classIndex >= 0) {
      selected.push({ query, classIndex, score });
    }
  }
  selected.sort((a, b) => b.score - a.score);
  const candidates: Candidate[] = [];
  for (const item of selected.slice(0, appConfig.yolo.maxCandidates)) {
    const rowOffset = item.query * 38;
    const x1m = rows[rowOffset], y1m = rows[rowOffset + 1];
    const x2m = rows[rowOffset + 2], y2m = rows[rowOffset + 3];
    if (![x1m, y1m, x2m, y2m].every(Number.isFinite) || x2m <= x1m || y2m <= y1m) continue;
    const x1 = Math.max(0, Math.min(bitmap.width, (x1m - padX) / scale));
    const y1 = Math.max(0, Math.min(bitmap.height, (y1m - padY) / scale));
    const x2 = Math.max(0, Math.min(bitmap.width, (x2m - padX) / scale));
    const y2 = Math.max(0, Math.min(bitmap.height, (y2m - padY) / scale));
    if (x2 <= x1 || y2 <= y1) continue;
    const protoLogits = new Float32Array(protoWidth * protoHeight);
    for (let py = 0; py < protoHeight; py++) for (let px = 0; px < protoWidth; px++) {
      let value = 0;
      const p = py * protoWidth + px;
      for (let channel = 0; channel < 32; channel++) {
        value += rows[rowOffset + 6 + channel] * protos[channel * protoWidth * protoHeight + p];
      }
      protoLogits[p] = sigmoid(value);
    }
    const mask = new Uint8Array(bitmap.width * bitmap.height);
    let foreground = 0;
    for (let py = Math.max(0, Math.floor(y1)); py < Math.min(bitmap.height, Math.ceil(y2)); py++) {
      for (let px = Math.max(0, Math.floor(x1)); px < Math.min(bitmap.width, Math.ceil(x2)); px++) {
        const modelX = px * scale + padX;
        const modelY = py * scale + padY;
        const protoX = (modelX / inputWidth) * protoWidth - 0.5;
        const protoY = (modelY / inputHeight) * protoHeight - 0.5;
        if (bilinear(protoLogits, 0, protoWidth, protoHeight, protoX, protoY) >= appConfig.yolo.maskThreshold) {
          mask[py * bitmap.width + px] = 1;
          foreground++;
        }
      }
    }
    if (!foreground) continue;
    candidates.push({
      ...item,
      box: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
      mask,
    });
  }
  bitmap.close();
  const transfer = candidates.map(item => item.mask.buffer);
  reply(id, "predictions", { candidates }, transfer);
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
