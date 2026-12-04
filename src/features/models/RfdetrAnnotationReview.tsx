import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Play, X, AlertCircle } from "lucide-react";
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
  stage?: string;
};
type Props = {
  image: ImportedImage;
  projectId: string;
  onAccept: (candidate: PredictionCandidate) => Promise<string>;
  open: boolean;
  onClose?: () => void;
  embedded?: boolean;
};
const panelStyle: React.CSSProperties = {
  position: "absolute", zIndex: 30, top: 12, right: 12, width: "min(390px, calc(100% - 24px))",
  maxHeight: "calc(100% - 24px)", overflow: "auto", display: "grid", gap: 12,
  padding: 14, borderRadius: 7, border: "1px solid #343941", background: "#1b1f25",
  color: "#e9e5dc", boxShadow: "0 12px 36px #0008", fontSize: 12,
};
const actionStyle: React.CSSProperties = {
  border: "1px solid #3b414a", borderRadius: 5, padding: "7px 9px",
  background: "#252a31", color: "#d5d1c9", fontSize: 11, cursor: "pointer",
};
export function RfdetrAnnotationReview({ image, projectId, onAccept, open, onClose, embedded = false }: Props) {
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const pending = useRef(new Map<number, (reply: WorkerReply) => void>());
  const [fileName, setFileName] = useState("");
  const [modelReady, setModelReady] = useState(false);
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [threshold, setThreshold] = useState(0.45);
  const [status, setStatus] = useState("Choose a compatible RF-DETR-Seg ONNX export to run local inference.");
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<PredictionCandidate[]>([]);

  const refresh = useCallback(async () => {
    try { setCandidates(await getPredictionCandidates(image.id, projectId)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load saved suggestions."); }
  }, [image.id, projectId]);
  useEffect(() => { void refresh(); }, [refresh]);

  const send = useCallback((type: string, payload: Record<string, unknown>, transfer: Transferable[] = []) => {
    const worker = workerRef.current;
    if (!worker) throw new Error("RF-DETR worker is not initialized.");
    const id = ++requestId.current;
    return new Promise<WorkerReply>((resolve, reject) => {
      pending.current.set(id, resolve);
      worker.postMessage({ id, type, ...payload }, transfer);
      window.setTimeout(() => {
        if (pending.current.has(id)) {
          pending.current.delete(id);
          reject(new Error("RF-DETR worker timed out. Try a smaller model or image."));
        }
      }, 180000);
    });
  }, []);

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    pending.current.clear();
  }, []);

  function ensureWorker() {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL("./rfdetr.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (reply.type === "fallback") { setStatus(reply.message ?? "Switching runtime…"); return; }
      const resolve = pending.current.get(reply.id);
      if (resolve) { pending.current.delete(reply.id); resolve(reply); }
    };
    worker.onerror = event => {
      setError(event.message || "RF-DETR worker failed.");
      setRunning(false);
      setModelReady(false);
    };
    workerRef.current = worker;
    return worker;
  }

  async function loadModel(file?: File) {
    if (!file) return;
    setError("");
    setModelReady(false);
    setFileName(file.name);
    setStatus("Loading local ONNX model in the browser…");
    try {
      const buffer = await file.arrayBuffer();
      ensureWorker();
      const reply = await send("init", { model: buffer }, [buffer]);
      if (reply.type !== "ready") throw new Error(reply.message || "The selected model did not initialize.");
      setBackend(reply.backend ?? null);
      setModelReady(true);
      setStatus(`Model ready · ${reply.inputWidth} × ${reply.inputHeight} · ${(reply.backend ?? "unknown").toUpperCase()}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the selected ONNX model.");
      setStatus("Model unavailable. Choose a supported RF-DETR-Seg ONNX export.");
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
      if (reply.type !== "predictions" || !reply.candidates) throw new Error(reply.message || "RF-DETR returned no usable predictions.");
      const runtime = backend === "webgpu" ? "browser-webgpu" : "browser-wasm";
      const saved: PredictionCandidate[] = [];
      for (const result of reply.candidates) {
        const candidate: PredictionCandidate = {
          id: crypto.randomUUID(), projectId, imageId: image.id,
          modelId: "rfdetr-seg-local", modelName: "RF-DETR Seg (local ONNX)",
          modelVersion: "local-checkpoint", runtime,
          prediction: {
            id: crypto.randomUUID(), task: "instance-segmentation",
            mask: { width: image.width, height: image.height, data: result.mask },
            box: result.box, classId: String(result.classIndex),
            className: `Class ${result.classIndex}`, score: result.score,
            metadata: { query: result.query, backend: backend ?? "unknown", inference: "onnx-runtime-web" },
          },
          status: "pending", createdAt: Date.now(),
        };
        await savePredictionCandidate(candidate);
        saved.push(candidate);
      }
      await refresh();
      setStatus(saved.length ? `Saved ${saved.length} proposal(s) for review.` : "No objects met the confidence threshold. Lower it and try again.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "RF-DETR inference failed.");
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
  const content = <>
    {!embedded && <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
      <div><strong>RF-DETR SEG</strong><div style={{ color: "#a6a39b", fontSize: 10, marginTop: 3 }}>AUTOMATIC INSTANCE PROPOSALS · LOCAL ONNX</div></div>
      <button type="button" style={actionStyle} onClick={onClose} aria-label="Close RF-DETR"><X size={14}/></button>
    </header>}
    {embedded && <span className="sam2-toolkit-kicker">RF-DETR SEG · AUTOMATIC INSTANCE PROPOSALS</span>}
    <p style={{ margin: 0, color: "#bdb9b0", lineHeight: 1.5 }}>Select an RF-DETR-Seg ONNX export. The model runs in this browser; weights are not uploaded. This first adapter accepts the documented named outputs <code>dets</code>, <code>labels</code> and <code>masks</code>.</p>
    <label style={{ display: "grid", gap: 6 }}>
      <span>LOCAL MODEL FILE</span>
      <input type="file" accept=".onnx,application/onnx" onChange={event => void loadModel(event.currentTarget.files?.[0])} style={{ maxWidth: "100%", fontSize: 11 }}/>
    </label>
    {fileName && <div style={{ color: "#a6a39b", overflowWrap: "anywhere" }}>{fileName}</div>}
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
      <strong>PROPOSAL REVIEW · {candidates.filter(item => item.modelId === "rfdetr-seg-local" && item.status === "pending").length}</strong>
      {candidates.filter(item => item.modelId === "rfdetr-seg-local" && item.status === "pending").map(candidate =>
        <div key={candidate.id} style={{ display: "grid", gap: 6, padding: 9, background: "#22272e", borderRadius: 5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>{candidate.prediction.className} · query {String(candidate.prediction.metadata?.query ?? "—")}</span>
            <strong>{Math.round((candidate.prediction.score ?? 0) * 100)}%</strong>
          </div>
          <div style={{ display: "flex", gap: 7 }}>
            <button type="button" style={actionStyle} disabled={busy} onClick={() => void review(candidate, "accepted")}><Check size={12}/> Accept as vectors</button>
            <button type="button" style={actionStyle} disabled={busy} onClick={() => void review(candidate, "rejected")}>Reject</button>
          </div>
        </div>
      )}
      {!candidates.some(item => item.modelId === "rfdetr-seg-local" && item.status === "pending") && <span style={{ color: "#a6a39b" }}>No pending RF-DETR proposals for this image.</span>}
    </div>
    <small style={{ color: "#89867f", lineHeight: 1.4 }}>Experimental adapter. Check the checkpoint's license and export metadata before use. Unknown output contracts are rejected rather than guessed.</small>
  </>;
  return embedded
    ? <div className="sam2-toolkit-section sam2-rfdetr-section" style={{ display: "grid", gap: 12 }}>{content}</div>
    : <section role="dialog" aria-label="RF-DETR instance segmentation" style={panelStyle}>{content}</section>;
}
