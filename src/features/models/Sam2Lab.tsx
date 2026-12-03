import { useEffect, useRef, useState, type PointerEvent } from "react";
import { FaceParsingLab } from "./FaceParsingLab";

type PromptPoint = { x: number; y: number; label: 0 | 1 };
type PromptBox = { x1: number; y1: number; x2: number; y2: number };
type WorkerReply = {
  id: number;
  type: string;
  message?: string;
  backend?: "webgpu" | "wasm";
  encoderMs?: number;
  inferenceMs?: number;
  mask?: Uint8Array;
  width?: number;
  height?: number;
  score?: number;
  bytes?: number;
  totalBytes?: number;
};


export function Sam2Lab() {
  if (new URLSearchParams(window.location.search).get("mode") === "face-parsing") return <FaceParsingLab />;
  return <Sam2LabOriginal />;
}

function Sam2LabOriginal() {
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [imageName, setImageName] = useState("");
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [status, setStatus] = useState("Choose an image to begin.");
  const [phase, setPhase] = useState<"idle" | "loading" | "encoding" | "ready" | "error">("idle");
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [progress, setProgress] = useState(0);
  const [points, setPoints] = useState<PromptPoint[]>([]);
  const [box, setBox] = useState<PromptBox | null>(null);
  const [mode, setMode] = useState<"positive" | "negative" | "box">("positive");
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [encodeMs, setEncodeMs] = useState<number | null>(null);
  const [decodeMs, setDecodeMs] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const worker = new Worker(new URL("./sam21.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (reply.type === "progress") {
        setProgress(reply.totalBytes ? Math.round((reply.bytes ?? 0) / reply.totalBytes * 100) : 0);
        setStatus(reply.message ?? "Loading model…");
      } else if (reply.type === "ready") {
        setBackend(reply.backend ?? null);
        setPhase("ready");
        setProgress(100);
        setStatus(`SAM 2.1 Tiny ready · ${reply.backend?.toUpperCase() ?? "unknown"} backend`);
      } else if (reply.type === "encoded") {
        setEncodeMs(reply.encoderMs ?? null);
        setPhase("ready");
        setStatus("Image encoded. Add a foreground point, background point, or box.");
      } else if (reply.type === "mask") {
        setMask(reply.mask ?? null);
        setScore(reply.score ?? null);
        setDecodeMs(reply.inferenceMs ?? null);
        setStatus("Mask generated. Add more prompts to refine it.");
      } else if (reply.type === "error") {
        setError(reply.message ?? "Model worker failed.");
        setPhase("error");
        setStatus("The model could not complete this step.");
      } else if (reply.type === "disposed") {
        setStatus("Model resources released.");
      }
    };
    worker.onerror = (event) => {
      setError(event.message || "The inference worker stopped unexpectedly.");
      setPhase("error");
    };
    return () => {
      worker.postMessage({ id: ++requestId.current, type: "dispose" });
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageSize.width || !imageSize.height) return;
    canvas.width = imageSize.width;
    canvas.height = imageSize.height;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (mask) {
      const rgba = new Uint8ClampedArray(mask.length * 4);
      for (let i = 0; i < mask.length; i += 1) {
        if (mask[i]) {
          rgba[i * 4] = 255;
          rgba[i * 4 + 1] = 112;
          rgba[i * 4 + 2] = 72;
          rgba[i * 4 + 3] = 105;
        }
      }
      context.putImageData(new ImageData(rgba, imageSize.width, imageSize.height), 0, 0);
    }
    context.lineWidth = Math.max(2, imageSize.width / 500);
    context.strokeStyle = "#f4d7c9";
    if (box) {
      context.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
    }
    points.forEach((point) => {
      context.beginPath();
      context.arc(point.x, point.y, Math.max(5, imageSize.width / 120), 0, Math.PI * 2);
      context.fillStyle = point.label === 1 ? "#77d69a" : "#ef7777";
      context.fill();
      context.strokeStyle = "#17191d";
      context.stroke();
    });
  }, [mask, points, box, imageSize]);

  function send(type: string, payload: Record<string, unknown> = {}) {
    const id = ++requestId.current;
    workerRef.current?.postMessage({ id, type, ...payload });
  }

  function chooseImage(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Choose a supported image file.");
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(nextUrl);
    setImageName(file.name);
    setMask(null);
    setPoints([]);
    setBox(null);
    setEncodeMs(null);
    setDecodeMs(null);
    setScore(null);
    setError("");
    setPhase("idle");
    setStatus("Preparing image…");
  }

  async function loadModel() {
    setError("");
    setPhase("loading");
    setProgress(0);
    setStatus("Loading SAM 2.1 Tiny model assets…");
    send("init");
  }

  async function encodeCurrentImage() {
    const image = imageRef.current;
    if (!image || !image.complete || !image.naturalWidth || !workerRef.current) return;
    setPhase("encoding");
    setStatus("Preparing image and computing its embedding…");
    try {
      const bitmap = await createImageBitmap(image);
      // Transfer the bitmap to avoid copying decoded pixel memory.
      workerRef.current.postMessage({ id: ++requestId.current, type: "encode", bitmap }, [bitmap]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare the image.");
      setPhase("error");
    }
  }

  function decode(nextPoints: PromptPoint[], nextBox: PromptBox | null) {
    if (!imageSize.width || !imageSize.height) return;
    setPoints(nextPoints);
    setBox(nextBox);
    setStatus("Running prompt decoder…");
    send("decode", { points: nextPoints, box: nextBox, width: imageSize.width, height: imageSize.height });
  }

  function imageCoordinates(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(imageSize.width, (event.clientX - bounds.left) * imageSize.width / bounds.width)),
      y: Math.max(0, Math.min(imageSize.height, (event.clientY - bounds.top) * imageSize.height / bounds.height)),
    };
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (phase !== "ready" || encodeMs === null || !imageRef.current) return;
    if (mode === "box") {
      dragStart.current = imageCoordinates(event);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    if (phase !== "ready" || encodeMs === null) return;
    const location = imageCoordinates(event);
    if (mode === "box" && dragStart.current) {
      const start = dragStart.current;
      dragStart.current = null;
      const nextBox = {
        x1: Math.min(start.x, location.x), y1: Math.min(start.y, location.y),
        x2: Math.max(start.x, location.x), y2: Math.max(start.y, location.y),
      };
      if (nextBox.x2 - nextBox.x1 > 4 && nextBox.y2 - nextBox.y1 > 4) decode(points, nextBox);
      return;
    }
    if (mode !== "box") {
      const nextPoints = [...points, { ...location, label: event.button === 2 || mode === "negative" ? 0 : 1 } as PromptPoint];
      decode(nextPoints, box);
    }
  }

  function clearPrompts() {
    setPoints([]);
    setBox(null);
    setMask(null);
    setScore(null);
    setDecodeMs(null);
    setStatus("Prompts cleared. Add a new point or box.");
  }

  function releaseModel() {
    send("dispose");
    setPhase("idle");
    setBackend(null);
    setMask(null);
    setPoints([]);
    setBox(null);
    setEncodeMs(null);
    setDecodeMs(null);
    setStatus("Model resources released.");
  }

  return (
    <main style={{ minHeight: "100vh", background: "#17191d", color: "#e9e5dc", padding: "28px clamp(16px, 4vw, 56px)", fontFamily: '"DM Sans", sans-serif' }}>
      <div style={{ maxWidth: 1180, margin: "0 auto" }}>
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, borderBottom: "1px solid #30343b", paddingBottom: 20 }}>
          <div>
            <a href={window.location.pathname.replace(/sam2-lab\/?$/, "") || "/"} style={{ color: "#b9b2a7", textDecoration: "none", fontSize: 12 }}>← Back to maskforge</a>
            <p style={{ color: "#ff987b", font: "10px monospace", letterSpacing: 1.5, margin: "18px 0 8px" }}>MODEL PROOF OF CONCEPT</p>
            <h1 style={{ fontSize: "clamp(25px, 4vw, 38px)", margin: 0, letterSpacing: -1.2 }}>SAM 2.1 Tiny · Browser lab</h1>
            <p style={{ color: "#999da5", maxWidth: 680, lineHeight: 1.6, fontSize: 13 }}>An isolated experiment for point- and box-prompted segmentation. Images and inference stay in this browser; model files are fetched from Hugging Face and cached by the browser.</p>
            <a href="?mode=face-parsing" style={{ display: "inline-block", marginTop: 8, color: "#ff987b", fontSize: 12, textDecoration: "none" }}>Try the face-parsing experiment →</a>
          </div>
          <span style={{ border: "1px solid #3a403f", borderRadius: 5, padding: "7px 10px", color: "#a9c9b2", fontSize: 11, whiteSpace: "nowrap" }}>EXPERIMENTAL</span>
        </header>

        <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 290px", gap: 22, marginTop: 24 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 9, marginBottom: 14 }}>
              <label style={actionStyle}>
                Choose image
                <input type="file" accept="image/*" onChange={(event) => void chooseImage(event.target.files?.[0])} style={{ display: "none" }} />
              </label>
              <button style={actionStyle} onClick={() => void loadModel()} disabled={phase === "loading" || phase === "encoding"}>Load model</button>
              <button style={actionStyle} onClick={() => void encodeCurrentImage()} disabled={phase !== "ready" || !imageUrl || !imageSize.width}>Encode image</button>
              <button style={actionStyle} onClick={clearPrompts} disabled={!points.length && !box && !mask}>Clear prompts</button>
              <button style={actionStyle} onClick={releaseModel} disabled={phase === "idle"}>Unload model</button>
            </div>
            <div style={{ background: "#202329", border: "1px solid #343941", borderRadius: 7, minHeight: 300, display: "grid", placeItems: "center", overflow: "hidden" }}>
              {imageUrl ? (
                <div style={{ position: "relative", width: "100%", lineHeight: 0 }}>
                  <img ref={imageRef} src={imageUrl} alt={imageName} onLoad={(event) => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={{ display: "block", width: "100%", height: "auto" }} />
                  <canvas ref={canvasRef} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onContextMenu={(event) => event.preventDefault()} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", cursor: phase === "ready" && encodeMs ? "crosshair" : "default" }} />
                </div>
              ) : <div style={{ color: "#888e98", padding: 35, textAlign: "center", fontSize: 13 }}>Choose an image to start the browser inference experiment.</div>}
            </div>
            <p style={{ color: "#777e89", fontSize: 11, lineHeight: 1.5, marginTop: 10 }}>Green = foreground · Red = background · Drag a rectangle in box mode. Encode each new image once, then refine it with additional prompts.</p>
          </div>

          <aside style={{ display: "grid", alignContent: "start", gap: 12 }}>
            <div style={panelStyle}>
              <strong style={{ fontSize: 12 }}>Inference controls</strong>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 5, marginTop: 12 }}>
                {(["positive", "negative", "box"] as const).map((item) => <button key={item} onClick={() => setMode(item)} style={{ ...actionStyle, padding: "8px 4px", borderColor: mode === item ? "#ff7048" : "#3b414a", color: mode === item ? "#ffd1c2" : "#a8adb5" }}>{item === "positive" ? "+ Point" : item === "negative" ? "− Point" : "Box"}</button>)}
              </div>
              <p style={{ color: "#8c929b", fontSize: 11, lineHeight: 1.5, margin: "12px 0 0" }}>Right-click also adds a background point. More points refine the same object mask.</p>
            </div>
            <div style={panelStyle}>
              <strong style={{ fontSize: 12 }}>Runtime status</strong>
              <p role="status" style={{ color: "#b8bec6", fontSize: 11, lineHeight: 1.55, minHeight: 38 }}>{status}</p>
              {phase === "loading" && <div style={{ height: 4, background: "#343941", borderRadius: 5, overflow: "hidden" }}><div style={{ height: "100%", width: `${progress}%`, background: "#ff7048" }} /></div>}
              <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
                <Metric label="Backend" value={backend?.toUpperCase() ?? "Not loaded"} />
                <Metric label="Image embedding" value={encodeMs === null ? "—" : `${encodeMs.toFixed(0)} ms`} />
                <Metric label="Prompt inference" value={decodeMs === null ? "—" : `${decodeMs.toFixed(0)} ms`} />
                <Metric label="Mask score" value={score === null ? "—" : score.toFixed(3)} />
                <Metric label="Image size" value={imageSize.width ? `${imageSize.width} × ${imageSize.height}` : "—"} />
                <Metric label="Prompts" value={String(points.length + (box ? 1 : 0))} />
              </div>
            </div>
            {error && <div role="alert" style={{ ...panelStyle, borderColor: "#754740", color: "#f09b8e", fontSize: 11, lineHeight: 1.5 }}>{error}</div>}
            <div style={{ ...panelStyle, color: "#838a94", fontSize: 10, lineHeight: 1.6 }}>
              <strong style={{ color: "#b7bdc5" }}>Important limitations</strong>
              <p style={{ margin: "8px 0 0" }}>This lab does not save masks into projects or annotations. The first model download is roughly 80 MB on the WebGPU path or 155 MB on the WASM path. WebGPU is attempted first; WASM is a compatibility fallback and may be very slow. Browser support and available GPU memory vary.</p>
            </div>
          </aside>
        </section>
        <footer style={{ borderTop: "1px solid #30343b", marginTop: 28, paddingTop: 16, color: "#6f7680", fontSize: 10, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span>maskforge · SAM 2.1 Tiny browser experiment</span>
          <a href="https://huggingface.co/Geo-IA/evo-sam2.1-onnx" target="_blank" rel="noreferrer" style={{ color: "#9ba3ad" }}>Model files & license ↗</a>
        </footer>
      </div>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 10 }}><span style={{ color: "#858c96" }}>{label}</span><strong style={{ color: "#d9d5cd", fontWeight: 500, textAlign: "right" }}>{value}</strong></div>;
}

const panelStyle: React.CSSProperties = { background: "#202329", border: "1px solid #343941", borderRadius: 6, padding: 14 };
const actionStyle: React.CSSProperties = { border: "1px solid #3b414a", borderRadius: 5, padding: "9px 12px", background: "#252a31", color: "#d5d1c9", fontSize: 11, cursor: "pointer" };
