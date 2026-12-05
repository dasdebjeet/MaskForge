/// <reference types="vite/client" />
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Play } from "lucide-react";
import { getOriginalImage, getPredictionCandidates, savePredictionCandidate, updatePredictionCandidateReview } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { PredictionCandidate } from "./modelTypes";
import { appConfig, getModelManifest } from "../../config/appConfig";

type WorkerCandidate = {
  query: number;
  classIndex: number;
  score: number;
  box: { x: number; y: number; width: number; height: number };
  mask: Uint8Array;
  qualityWarnings?: string[];
};
type DynamicYoloeProfile = {
  model: string;
  detector: string;
  textEncoderParts: string[];
  textEncoderBytes: number;
  tokenizer: string;
  contextLength: number;
  embeddingDimension: number;
  maxPrompts: number;
  promptMode: string;
};
type WorkerReply = {
  id: number;
  type: "ready" | "fallback" | "predictions" | "error" | "disposed";
  backend?: "webgpu" | "wasm";
  inputWidth?: number;
  inputHeight?: number;
  candidates?: WorkerCandidate[];
  message?: string;
};
const YOLO_COCO_CLASS_NAMES = [
  "Person", "Bicycle", "Car", "Motorcycle", "Airplane", "Bus", "Train", "Truck", "Boat", "Traffic light",
  "Fire hydrant", "Stop sign", "Parking meter", "Bench", "Bird", "Cat", "Dog", "Horse", "Sheep", "Cow",
  "Elephant", "Bear", "Zebra", "Giraffe", "Backpack", "Umbrella", "Handbag", "Tie", "Suitcase", "Frisbee",
  "Skis", "Snowboard", "Sports ball", "Kite", "Baseball bat", "Baseball glove", "Skateboard", "Surfboard",
  "Tennis racket", "Bottle", "Wine glass", "Cup", "Fork", "Knife", "Spoon", "Bowl", "Banana", "Apple",
  "Sandwich", "Orange", "Broccoli", "Carrot", "Hot dog", "Pizza", "Donut", "Cake", "Chair", "Couch",
  "Potted plant", "Bed", "Dining table", "Toilet", "TV", "Laptop", "Mouse", "Remote", "Keyboard",
  "Cell phone", "Microwave", "Oven", "Toaster", "Sink", "Refrigerator", "Book", "Clock", "Vase",
  "Scissors", "Teddy bear", "Hair drier", "Toothbrush",
] as const;

function getYoloClassName(classIndex: number): string {
  return YOLO_COCO_CLASS_NAMES[classIndex] ?? `Unknown class ${classIndex}`;
}

function getCandidateQualityWarnings(candidate: PredictionCandidate): string[] {
  const value = candidate.prediction.metadata?.qualityWarnings;
  return typeof value === "string" ? value.split("|").filter(Boolean) : [];
}

function getCandidateClassName(candidate: PredictionCandidate): string {
  const storedName = candidate.prediction.className;
  if (storedName && !/^Class \\d+$/.test(storedName)) return storedName;
  const classIndex = Number(candidate.prediction.classId);
  return Number.isInteger(classIndex) && classIndex >= 0
    ? getYoloClassName(classIndex)
    : storedName || "Unknown class";
}

type Props = {
  image: ImportedImage;
  projectId: string;
  onAccept: (candidate: PredictionCandidate) => Promise<string>;
  open: boolean;
  embedded?: boolean;
  modelId?: "yolo26n-seg" | "yolo11n-seg" | "yoloe-26n-seg";
};
export function YoloAnnotationReview({ image, projectId, onAccept, open, modelId = "yolo26n-seg" }: Props) {
  const isYolo11 = modelId === "yolo11n-seg";
  const isYoloE = modelId === "yoloe-26n-seg";
  const candidateModelId = isYoloE ? "yoloe-26n-seg-local" : isYolo11 ? "yolo11n-seg-local" : "yolo-seg-local";
  const modelLabel = isYoloE ? "YOLOE-26n-seg" : isYolo11 ? "YOLO11n-seg" : "YOLO26n-seg";
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const pending = useRef(new Map<number, { resolve: (reply: WorkerReply) => void; reject: (error: Error) => void; timer: number }>());
  const [modelReady, setModelReady] = useState(false);
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [threshold, setThreshold] = useState(appConfig.yolo.confidenceThreshold);
  const [status, setStatus] = useState(`Preparing the hosted ${modelLabel} model…`);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<PredictionCandidate[]>([]);
  const [modelClassNames, setModelClassNames] = useState<string[]>([]);
  const [dynamicPromptMode, setDynamicPromptMode] = useState(false);
  const [promptText, setPromptText] = useState("person, bus");
  const modelVersionRef = useRef("v1");

  const refresh = useCallback(async () => {
    try { setCandidates(await getPredictionCandidates(image.id, projectId)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load saved suggestions."); }
  }, [image.id, projectId]);
  useEffect(() => { if (open) { void refresh(); void loadModel(); } }, [open, refresh]);

  const send = useCallback((type: string, payload: Record<string, unknown>, transfer: Transferable[] = []) => {
    const worker = workerRef.current;
    if (!worker) throw new Error("YOLO worker is not initialized.");
    const id = ++requestId.current;
    return new Promise<WorkerReply>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pending.current.delete(id);
        reject(new Error("YOLO worker timed out. Try a smaller checkpoint or image."));
      }, 180000);
      pending.current.set(id, { resolve, reject, timer });
      worker.postMessage({ id, type, ...payload }, transfer);
    });
  }, []);

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    pending.current.forEach(item => { window.clearTimeout(item.timer); item.reject(new Error("YOLO worker was closed.")); });
    pending.current.clear();
  }, []);

  function ensureWorker() {
    if (workerRef.current) return;
    const worker = new Worker(new URL("./yolo.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (reply.type === "fallback") { setStatus(reply.message ?? "Switching runtime…"); return; }
      const item = pending.current.get(reply.id);
      if (!item) return;
      pending.current.delete(reply.id);
      window.clearTimeout(item.timer);
      if (reply.type === "error") item.reject(new Error(reply.message || "YOLO worker failed."));
      else item.resolve(reply);
    };
    worker.onerror = event => {
      const reason = new Error(event.message || "YOLO worker failed.");
      setError(reason.message);
      setRunning(false);
      setModelReady(false);
      pending.current.forEach(item => { window.clearTimeout(item.timer); item.reject(reason); });
      pending.current.clear();
    };
    workerRef.current = worker;
  }

  async function loadModel() {
    if (modelReady || running) return;
    setError("");
    setModelReady(false);
    setStatus(`Downloading hosted ${modelLabel} ONNX weights…`);
    try {
      const manifest = await getModelManifest();
      const model = manifest.models[modelId];
      const asset = model?.assets.default;
      const modelBase = import.meta.env.BASE_URL.replace(/dev\/$/, "");
      if (model) modelVersionRef.current = model.version;
      let classNames: string[] = [];
      const assetUrl = (filename: string) => new URL(`models/${modelId}/${filename}`, new URL(modelBase, window.location.origin)).toString();
      const fetchAsset = async (filename: string) => {
        const response = await fetch(assetUrl(filename), { cache: appConfig.modelCache });
        if (!response.ok) throw new Error(`YOLOE asset ${filename} could not be fetched (HTTP ${response.status}).`);
        return response;
      };
      if (isYoloE && model?.assets.dynamicProfile) {
        setStatus("Checking for the YOLOE dynamic text runtime…");
        const profileResponse = await fetch(assetUrl(model.assets.dynamicProfile), { cache: appConfig.modelCache });
        if (profileResponse.status !== 404) {
          if (!profileResponse.ok) throw new Error(`YOLOE dynamic runtime profile could not be fetched (HTTP ${profileResponse.status}).`);
          const profile = await profileResponse.json() as DynamicYoloeProfile;
        if (profile.model !== "yoloe-26n-seg"
          || profile.promptMode !== "dynamic-mobileclip2-text-embeddings"
          || !Array.isArray(profile.textEncoderParts) || !profile.textEncoderParts.length
          || !Number.isSafeInteger(profile.textEncoderBytes) || profile.textEncoderBytes < 1
          || !profile.detector || !profile.tokenizer || profile.contextLength !== 77
          || profile.embeddingDimension !== 512 || profile.maxPrompts !== 80) {
          throw new Error("The hosted YOLOE dynamic runtime profile is invalid or incompatible.");
        }
        const [detectorResponse, tokenizerResponse] = await Promise.all([
          fetchAsset(profile.detector),
          fetchAsset(profile.tokenizer),
        ]);
        const [detectorBuffer, tokenizer] = await Promise.all([
          detectorResponse.arrayBuffer(),
          tokenizerResponse.json(),
        ]);
        const encoderBytes = new Uint8Array(profile.textEncoderBytes);
        let encoderOffset = 0;
        for (let index = 0; index < profile.textEncoderParts.length; index += 1) {
          const partResponse = await fetchAsset(profile.textEncoderParts[index]);
          const part = await partResponse.arrayBuffer();
          if (encoderOffset + part.byteLength > profile.textEncoderBytes) {
            throw new Error("A MobileCLIP2 encoder part is larger than the declared model size.");
          }
          encoderBytes.set(new Uint8Array(part), encoderOffset);
          encoderOffset += part.byteLength;
          setStatus(`Downloading MobileCLIP2 text encoder · part ${index + 1}/${profile.textEncoderParts.length}`);
        }
        if (encoderOffset !== profile.textEncoderBytes) {
          throw new Error(`MobileCLIP2 encoder download is incomplete (${encoderOffset}/${profile.textEncoderBytes} bytes).`);
        }
        if (!detectorBuffer.byteLength || !encoderBytes.byteLength) throw new Error("A YOLOE dynamic model asset is empty.");
        setModelClassNames([]);
        setDynamicPromptMode(true);
        ensureWorker();
        const textEncoderBuffer = encoderBytes.buffer as ArrayBuffer;
        const reply = await send("init", {
          model: detectorBuffer,
          textEncoder: textEncoderBuffer,
          tokenizerConfig: tokenizer,
        }, [detectorBuffer, textEncoderBuffer]);
        if (reply.type !== "ready") throw new Error(reply.message || "The YOLOE dynamic runtime did not initialize.");
        setBackend(reply.backend ?? null);
        setModelReady(true);
          setStatus(`YOLOE dynamic text prompts ready · ${reply.inputWidth} × ${reply.inputHeight} · ${(reply.backend ?? "unknown").toUpperCase()}`);
          return;
        }
        setStatus("Dynamic text runtime not published yet; loading the static 80-class fallback.");
      }
      setDynamicPromptMode(false);
      if (isYoloE) {
        const profileAsset = model?.assets.profile;
        if (!profileAsset) throw new Error("The YOLOE model manifest is missing its dynamic or static prompt profile.");
        const profileUrl = assetUrl(profileAsset);
        const profileResponse = await fetch(profileUrl, { cache: appConfig.modelCache });
        if (!profileResponse.ok) throw new Error(`YOLOE prompt profile could not be fetched (HTTP ${profileResponse.status}).`);
        const profile = await profileResponse.json() as { model?: string; prompts?: string[]; promptMode?: string };
        if (profile.model !== "yoloe-26n-seg" || profile.promptMode !== "text-embeddings-baked-at-export" || !Array.isArray(profile.prompts) || profile.prompts.length < 1 || profile.prompts.length > 80 || profile.prompts.some(value => typeof value !== "string" || !value.trim())) {
          throw new Error("The hosted YOLOE prompt profile is invalid or incompatible.");
        }
        classNames = profile.prompts;
        setModelClassNames(classNames);
      }
      if (!model || !asset || model.source !== "github-release" || model.runtime !== "onnx") {
        throw new Error(`The ${modelLabel} entry is missing or invalid in the model manifest.`);
      }
      const modelUrl = new URL(`models/${modelId}/${asset}`, new URL(modelBase, window.location.origin)).toString();
      const response = await fetch(modelUrl, { cache: appConfig.modelCache });
      if (!response.ok) throw new Error(`Hosted YOLO model could not be fetched (HTTP ${response.status}).`);
      const buffer = await response.arrayBuffer();
      if (!buffer.byteLength) throw new Error("The hosted YOLO model file is empty.");
      ensureWorker();
      const reply = await send("init", { model: buffer, classNames }, [buffer]);
      if (reply.type !== "ready") throw new Error(reply.message || "The hosted model did not initialize.");
      setBackend(reply.backend ?? null);
      setModelReady(true);
      setStatus(`Hosted ${modelLabel} ready · ${reply.inputWidth} × ${reply.inputHeight} · ${(reply.backend ?? "unknown").toUpperCase()}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the hosted YOLO model.");
      setStatus("Hosted model unavailable. Check the Pages model asset deployment.");
    }
  }

  async function runInference() {
    if (!modelReady || running) return;
    setRunning(true); setError(""); setStatus("Running instance segmentation locally…");
    try {
      const blob = await getOriginalImage(image.id);
      if (!blob) throw new Error("The original image is unavailable in local storage.");
      const activeClassNames = dynamicPromptMode
        ? promptText.split(/[,\\n]/u).map(value => value.trim()).filter(Boolean)
        : modelClassNames;
      if (dynamicPromptMode) {
        if (!activeClassNames.length || activeClassNames.length > 80) throw new Error("Enter between 1 and 80 object prompts, separated by commas or new lines.");
        if (new Set(activeClassNames.map(value => value.toLocaleLowerCase())).size !== activeClassNames.length) {
          throw new Error("Remove duplicate object prompts before running segmentation.");
        }
        setModelClassNames(activeClassNames);
      }
      const bitmap = await createImageBitmap(blob);
      const reply = await send("predict", { bitmap, threshold, prompts: dynamicPromptMode ? activeClassNames : undefined }, [bitmap]);
      if (reply.type !== "predictions" || !reply.candidates) throw new Error(reply.message || "YOLO returned no usable predictions.");
      const runtime = backend === "webgpu" ? "browser-webgpu" : "browser-wasm";
      const saved: PredictionCandidate[] = [];
      for (const result of reply.candidates) {
        const candidate: PredictionCandidate = {
          id: crypto.randomUUID(), projectId, imageId: image.id,
          modelId: candidateModelId, modelName: `Ultralytics ${modelLabel} (local ONNX)`,
          modelVersion: `${modelVersionRef.current}-nms-free`, runtime,
          prediction: {
            id: crypto.randomUUID(), task: "instance-segmentation",
            mask: { width: image.width, height: image.height, data: result.mask },
            box: result.box, classId: String(result.classIndex),
            className: isYoloE ? (activeClassNames[result.classIndex] ?? `Prompt ${result.classIndex}`) : getYoloClassName(result.classIndex), score: result.score,
            metadata: { query: result.query, backend: backend ?? "unknown", inference: "onnx-runtime-web", outputContract: isYoloE ? (dynamicPromptMode ? "yoloe-dynamic-raw" : "yoloe-raw") : isYolo11 ? "yolo11-raw" : "yolo26-nms-free", qualityWarnings: (result.qualityWarnings ?? []).join("|") },
          },
          status: "pending", createdAt: Date.now(),
        };
        await savePredictionCandidate(candidate);
        saved.push(candidate);
      }
      await refresh();
      setStatus(saved.length ? `Saved ${saved.length} instance proposal(s) for review.` : dynamicPromptMode ? "No objects matched these prompts at the selected threshold. Try clearer object names or lower the confidence threshold." : "No objects met the confidence threshold. Lower it and try again.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "YOLO inference failed.");
      setStatus("Inference did not complete.");
    } finally { setRunning(false); }
  }

  async function review(candidate: PredictionCandidate, status: "accepted" | "rejected") {
    setBusy(true); setError("");
    try {
      const annotationIds = status === "accepted" ? [await onAccept(candidate)] : [];
      await updatePredictionCandidateReview(candidate.id, projectId, status, annotationIds);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the review decision.");
    } finally { setBusy(false); }
  }

  if (!open) return null;
  const pendingCandidates = candidates.filter(item => item.modelId === candidateModelId && item.status === "pending");
  return <section className="sam2-toolkit-section sam2-yolo-section" aria-label="YOLO segmentation controls">
    <div className="sam2-yolo-intro">
      <div className="sam2-yolo-heading">
        <span className="sam2-toolkit-kicker">INSTANCE SEGMENTATION</span>
        <span className="sam2-yolo-experimental">EXPERIMENTAL</span>
      </div>
      <p>Generate object proposals locally with the hosted {modelLabel} model. Review each instance before accepting it into MaskForge's vector annotation workflow. Automatic checks flag unusual masks, but cannot confirm that a detection matches your intended prompt.</p>
      <div className="sam2-yolo-model-line">
        <span className="sam2-yolo-model-mark">YOLO</span>
        <span><strong>{modelLabel}</strong><small>ONNX checkpoint · Browser inference · Local processing</small></span>
      </div>
    </div>

    <div className="sam2-yolo-controls">
      {isYoloE && dynamicPromptMode && <div className="sam2-yolo-prompt-control">
        <label htmlFor="sam2-yolo-prompts">TEXT PROMPTS</label>
        <textarea id="sam2-yolo-prompts" value={promptText} onChange={event => setPromptText(event.target.value)} rows={2} placeholder="person, orange, red car" aria-describedby="sam2-yolo-prompts-help" />
        <small id="sam2-yolo-prompts-help">Enter object names. Separate multiple classes with commas or new lines. Each prompt is sent to MobileCLIP2 and changes detector inference.</small>
      </div>}
      <div className="sam2-yolo-control-heading">
        <label htmlFor="sam2-yolo-threshold">CONFIDENCE THRESHOLD</label>
        <output htmlFor="sam2-yolo-threshold">{threshold.toFixed(2)}</output>
      </div>
      <input id="sam2-yolo-threshold" className="sam2-yolo-range" type="range" min="0.05" max="0.95" step="0.05" value={threshold} onChange={event => setThreshold(Number(event.target.value))}/>
      <div className="sam2-yolo-range-labels"><span>More proposals</span><span>Higher confidence</span></div>
      <button type="button" className="sam2-yolo-run" disabled={!modelReady || running || (dynamicPromptMode && !promptText.trim())} onClick={() => void runInference()}>
        <Play size={14}/><span>{running ? "Running segmentation…" : "Run segmentation"}</span>
      </button>
    </div>

    <div className={`sam2-yolo-status ${error ? "has-error" : modelReady ? "is-ready" : ""}`} role="status">
      <span className="sam2-yolo-status-indicator" aria-hidden="true"/>
      <span>{status}</span>
    </div>
    {backend && modelReady && <div className="sam2-yolo-runtime"><span>RUNTIME</span><strong>{backend.toUpperCase()}</strong></div>}
    {error && <div className="sam2-yolo-error" role="alert"><AlertCircle size={14}/><span>{error}</span></div>}

    <div className="sam2-yolo-review">
      <div className="sam2-yolo-review-heading">
        <div><span className="sam2-toolkit-kicker">PROPOSAL REVIEW</span><small>Accept or reject each detected instance</small></div>
        <span className="sam2-yolo-count">{pendingCandidates.length}</span>
      </div>
      {pendingCandidates.length ? <div className="sam2-yolo-candidate-list">
        {pendingCandidates.map(candidate =>
          <article className="sam2-yolo-candidate" key={candidate.id}>
            <div className="sam2-yolo-candidate-top">
              <div><strong>{getCandidateClassName(candidate)}</strong><span>Detection {String(candidate.prediction.metadata?.query ?? "—")}</span></div>
              <span className="sam2-yolo-confidence">{Math.round((candidate.prediction.score ?? 0) * 100)}<small>%</small></span>
            </div>
            {getCandidateQualityWarnings(candidate).length > 0 && <div className="sam2-yolo-quality-warning" role="note">
              <AlertCircle size={13}/>
              <div><strong>Check this mask before accepting</strong><ul>{getCandidateQualityWarnings(candidate).map(warning => <li key={warning}>{warning}</li>)}</ul></div>
            </div>}
            <div className="sam2-yolo-candidate-actions">
              <button type="button" className="sam2-yolo-accept" disabled={busy} onClick={() => void review(candidate, "accepted")}><Check size={13}/>Accept as vectors</button>
              <button type="button" className="sam2-yolo-reject" disabled={busy} onClick={() => void review(candidate, "rejected")}>Reject</button>
            </div>
          </article>
        )}
      </div> : <div className="sam2-yolo-empty"><span className="sam2-yolo-empty-mark">—</span><span>No pending YOLO proposals for this image.</span></div>}
    </div>

    <p className="sam2-yolo-license">{modelLabel} · AGPL-3.0. {isYoloE ? (dynamicPromptMode ? "Dynamic text prompts run through the browser MobileCLIP2 encoder and YOLOE detector. Prompt names are not semantic guarantees; review every proposal." : `Static fallback profile: ${modelClassNames.length} baked classes.`) : isYolo11 ? "Raw YOLO11 segmentation output with browser-side NMS." : "YOLO26 NMS-free segmentation output."}</p>
  </section>;
}
