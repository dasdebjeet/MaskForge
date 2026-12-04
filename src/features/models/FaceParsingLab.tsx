import { useEffect, useRef, useState, type PointerEvent } from "react";

type Crop = { x: number; y: number; width: number; height: number };
type Reply = {
  id: number;
  type: string;
  message?: string;
  backend?: "webgpu" | "wasm";
  inferenceMs?: number;
  mask?: Uint8Array;
  crop?: Crop;
  inputSize?: number;
};
type WorkerHandle = Worker & { onmessage: ((event: MessageEvent<Reply>) => void) | null };

export function FaceParsingLab() {
  const workerRef = useRef<WorkerHandle | null>(null);
  const requestId = useRef(0);
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [imageName, setImageName] = useState("");
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [crop, setCrop] = useState<Crop | null>(null);
  const [modelName, setModelName] = useState("");
  const [modelReady, setModelReady] = useState(false);
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [status, setStatus] = useState("Choose an image and a compatible face-parsing ONNX model.");
  const [error, setError] = useState("");
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [maskSize, setMaskSize] = useState(512);

  useEffect(() => {
    const worker = new Worker(new URL("./faceParsing.worker.ts", import.meta.url), { type: "module" }) as WorkerHandle;
    workerRef.current = worker;
    worker.onmessage = ({ data }) => {
      if (data.type === "ready") {
        setModelReady(true);
        setBackend(data.backend ?? null);
        setStatus(`Face parser ready · ${data.backend?.toUpperCase() ?? "unknown"} backend`);
      } else if (data.type === "mask") {
        setMask(data.mask ?? null);
        if (data.crop) setCrop(data.crop);
        setMaskSize(data.inputSize ?? 512);
        setInferenceMs(data.inferenceMs ?? null);
        setStatus("Face mask generated. The neck, hair, clothing and background classes are excluded.");
      } else if (data.type === "error") {
        setError(data.message ?? "Face-parsing inference failed.");
        setStatus("The model could not complete this step.");
      } else if (data.type === "disposed") {
        setModelReady(false);
        setBackend(null);
      }
    };
    worker.onerror = (event) => {
      setError(event.message || "The face-parsing worker stopped unexpectedly.");
    };
    return () => {
      worker.postMessage({ id: ++requestId.current, type: "dispose" });
      worker.terminate();
      workerRef.current = null;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, []);

  useEffect(() => () => { if (imageUrl) URL.revokeObjectURL(imageUrl); }, [imageUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageSize.width || !imageSize.height) return;
    canvas.width = imageSize.width;
    canvas.height = imageSize.height;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (mask && crop) {
      const pixels = new Uint8ClampedArray(mask.length * 4);
      for (let index = 0; index < mask.length; index += 1) {
        if (mask[index]) {
          pixels[index * 4] = 255;
          pixels[index * 4 + 1] = 126;
          pixels[index * 4 + 2] = 74;
          pixels[index * 4 + 3] = 155;
        }
      }
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = maskSize;
      maskCanvas.height = maskSize;
      maskCanvas.getContext("2d")?.putImageData(new ImageData(pixels, maskSize, maskSize), 0, 0);
      context.imageSmoothingEnabled = false;
      context.drawImage(maskCanvas, crop.x, crop.y, crop.width, crop.height);
    }
    if (crop) {
      context.strokeStyle = "#f3c7ad";
      context.lineWidth = Math.max(2, imageSize.width / 600);
      context.setLineDash([8, 5]);
      context.strokeRect(crop.x, crop.y, crop.width, crop.height);
      context.setLineDash([]);
    }
  }, [mask, crop, imageSize, maskSize]);

  function send(type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) {
    workerRef.current?.postMessage({ id: ++requestId.current, type, ...payload }, transfer);
  }

  function chooseImage(file?: File) {
    if (!file || !file.type.startsWith("image/")) return;
    setImageUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return URL.createObjectURL(file);
    });
    setImageName(file.name);
    setCrop(null);
    setMask(null);
    setInferenceMs(null);
    setError("");
    setStatus("Image loaded. Draw a square-ish crop around the face, including a little margin.");
  }

  function loadModel(file?: File) {
    if (!file || !file.name.toLowerCase().endsWith(".onnx")) {
      setError("Choose the ResNet18 or ResNet34 face-parsing ONNX model.");
      return;
    }
    setModelReady(false);
    setBackend(null);
    setError("");
    setModelName(file.name);
    setStatus("Loading the selected ONNX model in a browser worker…");
    void file.arrayBuffer().then((buffer) => send("init", { model: buffer }, [buffer]));
  }

  function imagePoint(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(imageSize.width, (event.clientX - bounds.left) * imageSize.width / bounds.width)),
      y: Math.max(0, Math.min(imageSize.height, (event.clientY - bounds.top) * imageSize.height / bounds.height)),
    };
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (!imageUrl || !imageSize.width) return;
    dragRef.current = imagePoint(event);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!dragRef.current) return;
    const start = dragRef.current;
    dragRef.current = null;
    const end = imagePoint(event);
    const next = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    };
    if (next.width < 12 || next.height < 12) return;
    setCrop(next);
    setMask(null);
    setInferenceMs(null);
    setStatus("Crop selected. Load a face-parsing model, then run inference.");
  }

  function runInference() {
    const image = imageRef.current;
    if (!image || !crop || !modelReady) return;
    setError("");
    setStatus("Parsing facial regions…");
    void createImageBitmap(image).then((bitmap) => {
      send("predict", { bitmap, crop, width: imageSize.width, height: imageSize.height }, [bitmap]);
    }).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "Could not prepare the image crop.");
    });
  }

  function clearCrop() {
    setCrop(null);
    setMask(null);
    setInferenceMs(null);
    setStatus("Draw a new crop around the face.");
  }

  function unloadModel() {
    send("dispose");
    setModelReady(false);
    setBackend(null);
    setMask(null);
    setInferenceMs(null);
    setStatus("Model resources released.");
  }

  return (
    <main style={{ minHeight: "100vh", background: "#17191d", color: "#e9e5dc", padding: "28px clamp(16px, 4vw, 56px)", fontFamily: '"DM Sans", sans-serif' }}>
      <div style={{ maxWidth: 1180, margin: "0 auto" }}>
        <header style={{ borderBottom: "1px solid #30343b", paddingBottom: 20 }}>
          <a href={window.location.pathname} style={{ color: "#b9b2a7", textDecoration: "none", fontSize: 12 }}>← Back to SAM 2.1 lab</a>
          <p style={{ color: "#ff987b", font: "10px monospace", letterSpacing: 1.5, margin: "18px 0 8px" }}>MODEL PROOF OF CONCEPT</p>
          <h1 style={{ fontSize: "clamp(25px, 4vw, 38px)", margin: 0, letterSpacing: -1.2 }}>BiSeNet · Face parsing lab</h1>
          <p style={{ color: "#999da5", maxWidth: 760, lineHeight: 1.6, fontSize: 13 }}>A face-specialist experiment. Select a face crop and run a 19-class parser; the preview combines facial components while excluding the neck, hair, clothing and background.</p>
        </header>

        <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 290px", gap: 22, marginTop: 24 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 9, marginBottom: 14 }}>
              <label style={actionStyle}>Choose image<input type="file" accept="image/*" onChange={(event) => chooseImage(event.target.files?.[0])} style={{ display: "none" }} /></label>
              <label style={actionStyle}>Load ONNX model<input type="file" accept=".onnx,application/onnx" onChange={(event) => loadModel(event.target.files?.[0])} style={{ display: "none" }} /></label>
              <button style={actionStyle} onClick={runInference} disabled={!modelReady || !crop || !imageUrl}>Generate face mask</button>
              <button style={actionStyle} onClick={clearCrop} disabled={!crop}>Clear crop</button>
              <button style={actionStyle} onClick={unloadModel} disabled={!modelReady}>Unload model</button>
            </div>
            <div style={{ background: "#202329", border: "1px solid #343941", borderRadius: 7, minHeight: 300, display: "grid", placeItems: "center", overflow: "hidden" }}>
              {imageUrl ? <div style={{ position: "relative", width: "100%", lineHeight: 0 }}>
                <img ref={imageRef} src={imageUrl} alt={imageName} onLoad={(event) => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={{ display: "block", width: "100%", height: "auto" }} />
                <canvas ref={canvasRef} onPointerDown={onPointerDown} onPointerUp={onPointerUp} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", cursor: "crosshair" }} />
              </div> : <div style={{ color: "#888e98", padding: 35, textAlign: "center", fontSize: 13 }}>Choose a portrait image to begin.</div>}
            </div>
            <p style={{ color: "#777e89", fontSize: 11, lineHeight: 1.5, marginTop: 10 }}>Draw a square-ish region around one face. The selected region is cropped at source resolution and resized to the parser's 512 × 512 input.</p>
          </div>

          <aside style={{ display: "grid", alignContent: "start", gap: 12 }}>
            <div style={panelStyle}>
              <strong style={{ fontSize: 12 }}>Runtime status</strong>
              <p role="status" style={{ color: "#b8bec6", fontSize: 11, lineHeight: 1.55, minHeight: 38 }}>{status}</p>
              <Metric label="Model" value={modelName || "Not loaded"} />
              <Metric label="Backend" value={backend?.toUpperCase() ?? "Not loaded"} />
              <Metric label="Inference" value={inferenceMs === null ? "—" : `${inferenceMs.toFixed(0)} ms`} />
              <Metric label="Image size" value={imageSize.width ? `${imageSize.width} × ${imageSize.height}` : "—"} />
              <Metric label="Crop" value={crop ? `${Math.round(crop.width)} × ${Math.round(crop.height)} px` : "Not selected"} />
            </div>
            {error && <div role="alert" style={{ ...panelStyle, borderColor: "#754740", color: "#f09b8e", fontSize: 11, lineHeight: 1.5 }}>{error}</div>}
            <div style={{ ...panelStyle, color: "#a7adb6", fontSize: 10, lineHeight: 1.65 }}>
              <strong style={{ color: "#e3ded5" }}>Model and data terms</strong>
              <p>The model implementation is MIT-licensed, but its published weights were trained on CelebAMask-HQ. The dataset is described as non-commercial research/educational use. Treat these weights as research-only until the weight and dataset terms are independently cleared for your intended use. MaskForge does not bundle or redistribute the weights; select a local ONNX file.</p>
              <p>Expected model: yakhyo/face-parsing ResNet18 or ResNet34 ONNX, 19 output classes, 512 × 512 RGB input.</p><a href="https://github.com/yakhyo/face-parsing/releases" target="_blank" rel="noreferrer" style={{ color: "#ff987b", textDecoration: "none" }}>Open upstream model releases ↗</a>
            </div>
          </aside>
        </section>
      </div>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 10, marginTop: 9 }}><span style={{ color: "#858c96" }}>{label}</span><strong style={{ color: "#d9d5cd", fontWeight: 500, textAlign: "right", maxWidth: 170, overflowWrap: "anywhere" }}>{value}</strong></div>;
}

const panelStyle: React.CSSProperties = { background: "#202329", border: "1px solid #343941", borderRadius: 6, padding: 14 };
const actionStyle: React.CSSProperties = { border: "1px solid #3b414a", borderRadius: 5, padding: "9px 12px", background: "#252a31", color: "#d5d1c9", fontSize: 11, cursor: "pointer" };
