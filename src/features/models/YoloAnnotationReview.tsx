/// <reference types="vite/client" />
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Play } from "lucide-react";
import { getOriginalImage, getPredictionCandidates, savePredictionCandidate, updatePredictionCandidateReview } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { PredictionCandidate } from "./modelTypes";

type WorkerCandidate = {
  query: number;
  classIndex: number;
  score: number;
  box: { x: number; y: number; width: number; height: number };
  mask: Uint8Array;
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
type Props = {
  image: ImportedImage;
  projectId: string;
  onAccept: (candidate: PredictionCandidate) => Promise<string>;
  open: boolean;
  embedded?: boolean;
};
const actionStyle: React.CSSProperties = {
  border: "1px solid #3b414a", borderRadius: 5, padding: "7px 9px",
  background: "#252a31", color: "#d5d1c9", fontSize: 11, cursor: "pointer",
};
export function YoloAnnotationReview({ image, projectId, onAccept, open }: Props) {
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const pending = useRef(new Map<number, { resolve: (reply: WorkerReply) => void; reject: (error: Error) => void; timer: number }>());
  const [modelReady, setModelReady] = useState(false);
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [threshold, setThreshold] = useState(0.35);
  const [status, setStatus] = useState("Preparing the bundled YOLO26-seg model…");
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<PredictionCandidate[]>([]);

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
    setStatus("Loading bundled YOLO26-seg ONNX weights in the browser…");
    try {
      const modelUrl = `${import.meta.env.BASE_URL}models/yolo26n-seg/yolo26n-seg.onnx`;
      const response = await fetch(modelUrl);
      if (!response.ok) throw new Error(`Bundled YOLO model could not be fetched (HTTP ${response.status}).`);
      const buffer = await response.arrayBuffer();
      if (!buffer.byteLength) throw new Error("The bundled YOLO model file is empty.");
      ensureWorker();
      const reply = await send("init", { model: buffer }, [buffer]);
      if (reply.type !== "ready") throw new Error(reply.message || "The bundled model did not initialize.");
      setBackend(reply.backend ?? null);
      setModelReady(true);
      setStatus(`Bundled model ready · ${reply.inputWidth} × ${reply.inputHeight} · ${(reply.backend ?? "unknown").toUpperCase()}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the bundled YOLO model.");
      setStatus("Bundled model unavailable. Check that the model asset is deployed with the app.");
    }
  }

  async function runInference() {
    if (!modelReady || running) return;
    setRunning(true); setError(""); setStatus("Running instance segmentation locally…");
    try {
      const blob = await getOriginalImage(image.id);
      if (!blob) throw new Error("The original image is unavailable in local storage.");
      const bitmap = await createImageBitmap(blob);
      const reply = await send("predict", { bitmap, threshold }, [bitmap]);
      if (reply.type !== "predictions" || !reply.candidates) throw new Error(reply.message || "YOLO returned no usable predictions.");
      const runtime = backend === "webgpu" ? "browser-webgpu" : "browser-wasm";
      const saved: PredictionCandidate[] = [];
      for (const result of reply.candidates) {
        const candidate: PredictionCandidate = {
          id: crypto.randomUUID(), projectId, imageId: image.id,
          modelId: "yolo-seg-local", modelName: "Ultralytics YOLO26 Seg (local ONNX)",
          modelVersion: "YOLO26-seg-nms-free", runtime,
          prediction: {
            id: crypto.randomUUID(), task: "instance-segmentation",
            mask: { width: image.width, height: image.height, data: result.mask },
            box: result.box, classId: String(result.classIndex),
            className: `Class ${result.classIndex}`, score: result.score,
            metadata: { query: result.query, backend: backend ?? "unknown", inference: "onnx-runtime-web", outputContract: "yolo26-seg-nms-free" },
          },
          status: "pending", createdAt: Date.now(),
        };
        await savePredictionCandidate(candidate);
        saved.push(candidate);
      }
      await refresh();
      setStatus(saved.length ? `Saved ${saved.length} instance proposal(s) for review.` : "No objects met the confidence threshold. Lower it and try again.");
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
  return <div className="sam2-toolkit-section sam2-yolo-section" style={{ display: "grid", gap: 12 }}>
    <span className="sam2-toolkit-kicker">YOLO26 SEG · AUTOMATIC INSTANCE PROPOSALS</span>
    <p style={{ margin: 0, color: "#bdb9b0", lineHeight: 1.5 }}>MaskForge loads its bundled YOLO26n-seg ONNX checkpoint automatically. Inference and mask reconstruction run locally in this browser; model weights are not uploaded. Each detection is reviewed independently and accepted through MaskForge's existing vector workflow.</p>
    <div style={{ color: "#a6a39b", fontSize: 11 }}>MODEL · Bundled YOLO26n-seg · ONNX · Runs locally in this browser</div>
    <label style={{ display: "grid", gap: 6 }}>
      <span>CONFIDENCE THRESHOLD · {threshold.toFixed(2)}</span>
      <input type="range" min="0.05" max="0.95" step="0.05" value={threshold} onChange={event => setThreshold(Number(event.target.value))}/>
    </label>
    <button type="button" style={{ ...actionStyle, opacity: !modelReady || running ? 0.5 : 1 }} disabled={!modelReady || running} onClick={() => void runInference()}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}><Play size={13}/>{running ? "Running…" : "Run segmentation"}</span>
    </button>
    <div role="status" style={{ color: "#bdb9b0" }}>{status}</div>
    {backend && modelReady && <div style={{ color: "#8eaa9a", fontSize: 10 }}>RUNTIME · {backend.toUpperCase()}</div>}
    {error && <div role="alert" style={{ color: "#ff9b83", display: "flex", gap: 6 }}><AlertCircle size={14}/>{error}</div>}
    <div style={{ borderTop: "1px solid #343941", paddingTop: 10, display: "grid", gap: 8 }}>
      <strong>PROPOSAL REVIEW · {candidates.filter(item => item.modelId === "yolo-seg-local" && item.status === "pending").length}</strong>
      {candidates.filter(item => item.modelId === "yolo-seg-local" && item.status === "pending").map(candidate =>
        <div key={candidate.id} style={{ display: "grid", gap: 6, padding: 9, background: "#22272e", borderRadius: 5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>{candidate.prediction.className} · detection {String(candidate.prediction.metadata?.query ?? "—")}</span>
            <strong>{Math.round((candidate.prediction.score ?? 0) * 100)}%</strong>
          </div>
          <div style={{ display: "flex", gap: 7 }}>
            <button type="button" style={actionStyle} disabled={busy} onClick={() => void review(candidate, "accepted")}><Check size={12}/> Accept as vectors</button>
            <button type="button" style={actionStyle} disabled={busy} onClick={() => void review(candidate, "rejected")}>Reject</button>
          </div>
        </div>
      )}
      {!candidates.some(item => item.modelId === "yolo-seg-local" && item.status === "pending") && <span style={{ color: "#a6a39b" }}>No pending YOLO proposals for this image.</span>}
    </div>
    <small style={{ color: "#89867f", lineHeight: 1.4 }}>Experimental · YOLO26-seg and the Ultralytics runtime are AGPL-3.0. This first adapter accepts the YOLO26 NMS-free segmentation output contract only; other YOLO export layouts are rejected.</small>
  </div>;
}
