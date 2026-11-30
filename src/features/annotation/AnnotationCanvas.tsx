import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { ArrowLeft, Brush, Eraser, Hand, Minus, Plus, RotateCcw, Save, Tag } from "lucide-react";
import { getAnnotation, getOriginalImage, saveAnnotation } from "../../storage/database";
import type { AnnotationClass, AnnotationRecord, ImportedImage } from "../datasets/types";

type AnnotationCanvasProps = { image: ImportedImage; onClose: () => void };
type Point = { x: number; y: number };
type DragState = { pointerId: number; start: Point; offset: Point };
type Tool = "pan" | "brush" | "eraser";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const DEFAULT_CLASS: AnnotationClass = { id: "foreground", name: "Foreground", color: "#ff7048" };
const CLASS_COLORS = ["#ff7048", "#6b91ff", "#a4c66a", "#c58be8", "#e6bd65", "#55c4b0"];

export function AnnotationCanvas({ image, onClose }: AnnotationCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const strokeRef = useRef<{ pointerId: number; last: Point } | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [cursor, setCursor] = useState<Point | null>(null);
  const [tool, setTool] = useState<Tool>("brush");
  const [brushSize, setBrushSize] = useState(24);
  const [classes, setClasses] = useState<AnnotationClass[]>([DEFAULT_CLASS]);
  const [activeClassId, setActiveClassId] = useState(DEFAULT_CLASS.id);
  const [className, setClassName] = useState("");
  const [maskRevision, setMaskRevision] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("UNSAVED CHANGES");

  useEffect(() => {
    let cancelled = false;
    let decoded: ImageBitmap | null = null;
    setLoading(true);
    setError("");
    setBitmap(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setClasses([DEFAULT_CLASS]);
    setActiveClassId(DEFAULT_CLASS.id);
    setMaskRevision(0);
    setSaveMessage("UNSAVED CHANGES");

    Promise.all([getOriginalImage(image.id), getAnnotation(image.id)])
      .then(async ([blob, annotation]) => {
        if (!blob) throw new Error("The original image could not be found in local storage.");
        const source = await createImageBitmap(blob);
        if (cancelled) { source.close(); return; }
        decoded = source;
        const maskCanvas = document.createElement("canvas");
        maskCanvas.width = source.width;
        maskCanvas.height = source.height;
        maskCanvasRef.current = maskCanvas;
        if (annotation) {
          const maskBitmap = await createImageBitmap(annotation.mask);
          const context = maskCanvas.getContext("2d");
          context?.drawImage(maskBitmap, 0, 0);
          maskBitmap.close();
          setClasses(annotation.classes.length ? annotation.classes : [DEFAULT_CLASS]);
          setActiveClassId(annotation.classes[0]?.id ?? DEFAULT_CLASS.id);
          setSaveMessage(`SAVED ${new Date(annotation.updatedAt).toLocaleString()}`);
        }
        if (cancelled) { source.close(); return; }
        setBitmap(source);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : "Could not load this image or its annotation.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
      decoded?.close();
      maskCanvasRef.current = null;
    };
  }, [image.id]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fitScale = useMemo(() => {
    if (!bitmap || !viewport.width || !viewport.height) return 1;
    return Math.min(viewport.width / bitmap.width, viewport.height / bitmap.height);
  }, [bitmap, viewport]);

  const imageRect = useCallback(() => {
    if (!bitmap) return null;
    const scale = fitScale * zoom;
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    return { x: (viewport.width - width) / 2 + offset.x, y: (viewport.height - height) / 2 + offset.y, width, height, scale };
  }, [bitmap, fitScale, offset, viewport, zoom]);

  const sourcePointAt = useCallback((clientX: number, clientY: number, canvas: HTMLCanvasElement): Point | null => {
    const bounds = canvas.getBoundingClientRect();
    const rect = imageRect();
    if (!rect) return null;
    const x = (clientX - bounds.left - rect.x) / rect.scale;
    const y = (clientY - bounds.top - rect.y) / rect.scale;
    if (x < 0 || y < 0 || x >= bitmap!.width || y >= bitmap!.height) return null;
    return { x, y };
  }, [bitmap, imageRect]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bitmap || !viewport.width || !viewport.height) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(viewport.width * dpr));
    canvas.height = Math.max(1, Math.round(viewport.height * dpr));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, viewport.width, viewport.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    const rect = imageRect();
    if (!rect) return;
    context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height);
    const maskCanvas = maskCanvasRef.current;
    if (maskCanvas) context.drawImage(maskCanvas, rect.x, rect.y, rect.width, rect.height);
    if (cursor && tool !== "pan") {
      const bounds = canvas.getBoundingClientRect();
      const source = sourcePointAt(bounds.left + cursor.x, bounds.top + cursor.y, canvas);
      if (source) {
        context.beginPath();
        context.arc(rect.x + source.x * rect.scale, rect.y + source.y * rect.scale, Math.max(2, brushSize * rect.scale / 2), 0, Math.PI * 2);
        context.strokeStyle = tool === "eraser" ? "#f4eee5" : (classes.find((item) => item.id === activeClassId)?.color ?? "#ff7048");
        context.lineWidth = 1.25;
        context.setLineDash([3, 3]);
        context.stroke();
        context.setLineDash([]);
      }
    }
  }, [activeClassId, bitmap, brushSize, classes, cursor, imageRect, maskRevision, sourcePointAt, tool, viewport]);

  function localPoint(clientX: number, clientY: number, canvas: HTMLCanvasElement): Point {
    const bounds = canvas.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  }

  function paintSegment(from: Point, to: Point) {
    const maskCanvas = maskCanvasRef.current;
    const context = maskCanvas?.getContext("2d");
    if (!context) return;
    context.save();
    context.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
    context.strokeStyle = classes.find((item) => item.id === activeClassId)?.color ?? DEFAULT_CLASS.color;
    context.fillStyle = context.strokeStyle;
    context.lineWidth = brushSize;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    context.beginPath();
    context.arc(to.x, to.y, brushSize / 2, 0, Math.PI * 2);
    context.fill();
    context.restore();
    setMaskRevision((value) => value + 1);
    setSaveMessage("UNSAVED CHANGES");
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    const point = localPoint(event.clientX, event.clientY, event.currentTarget);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "pan") {
      dragRef.current = { pointerId: event.pointerId, start: point, offset };
      return;
    }
    const sourcePoint = sourcePointAt(event.clientX, event.clientY, event.currentTarget);
    if (!sourcePoint) return;
    strokeRef.current = { pointerId: event.pointerId, last: sourcePoint };
    paintSegment(sourcePoint, sourcePoint);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const point = localPoint(event.clientX, event.clientY, event.currentTarget);
    setCursor(point);
    const drag = dragRef.current;
    if (drag?.pointerId === event.pointerId) {
      setOffset({ x: drag.offset.x + point.x - drag.start.x, y: drag.offset.y + point.y - drag.start.y });
      return;
    }
    const stroke = strokeRef.current;
    if (stroke?.pointerId === event.pointerId) {
      const sourcePoint = sourcePointAt(event.clientX, event.clientY, event.currentTarget);
      if (!sourcePoint) return;
      paintSegment(stroke.last, sourcePoint);
      strokeRef.current = { ...stroke, last: sourcePoint };
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
    if (strokeRef.current?.pointerId === event.pointerId) strokeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function handleWheel(event: ReactWheelEvent<HTMLCanvasElement>) {
    event.preventDefault();
    const point = localPoint(event.clientX, event.clientY, event.currentTarget);
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    const ratio = next / zoom;
    setOffset((currentOffset) => ({
      x: (point.x - viewport.width / 2) * (1 - ratio) + currentOffset.x * ratio,
      y: (point.y - viewport.height / 2) * (1 - ratio) + currentOffset.y * ratio,
    }));
    setZoom(next);
  }

  function resetView() { setZoom(1); setOffset({ x: 0, y: 0 }); }

  function addClass() {
    const name = className.trim();
    if (!name || classes.some((item) => item.name.toLowerCase() === name.toLowerCase())) return;
    const nextClass = { id: crypto.randomUUID(), name, color: CLASS_COLORS[classes.length % CLASS_COLORS.length] };
    setClasses((current) => [...current, nextClass]);
    setActiveClassId(nextClass.id);
    setClassName("");
    setSaveMessage("UNSAVED CHANGES");
  }

  async function handleSave() {
    const maskCanvas = maskCanvasRef.current;
    if (!bitmap || !maskCanvas || isSaving) return;
    setIsSaving(true);
    try {
      const mask = await new Promise<Blob>((resolve, reject) => {
        maskCanvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not encode the annotation mask.")), "image/png");
      });
      const record: AnnotationRecord = {
        id: image.id, imageId: image.id, width: bitmap.width, height: bitmap.height,
        classes, mask, updatedAt: Date.now(),
      };
      await saveAnnotation(record);
      setSaveMessage(`SAVED ${new Date(record.updatedAt).toLocaleTimeString()}`);
    } catch (reason) {
      setSaveMessage("SAVE FAILED");
      setError(reason instanceof Error ? reason.message : "Could not save annotation.");
    } finally {
      setIsSaving(false);
    }
  }

  const sourcePoint = bitmap && cursor
    ? sourcePointAt(
        (canvasRef.current?.getBoundingClientRect().left ?? 0) + cursor.x,
        (canvasRef.current?.getBoundingClientRect().top ?? 0) + cursor.y,
        canvasRef.current!,
      )
    : null;

  return (
    <section className="annotation-studio">
      <header className="studio-header">
        <button className="studio-back" onClick={onClose}><ArrowLeft size={16} /> Back to dataset</button>
        <div className="studio-file"><strong title={image.name}>{image.name}</strong><span>{image.width} × {image.height} px</span></div>
        <div className="studio-header-actions"><span className="studio-header-tag"><span /> ORIGINAL SOURCE</span><button className="studio-save" onClick={() => void handleSave()} disabled={!bitmap || isSaving}><Save size={14} /> {isSaving ? "Saving…" : "Save mask"}</button></div>
      </header>
      <div className="studio-toolbar studio-tools">
        <div className="studio-tool-group">
          <button className={tool === "pan" ? "studio-tool-button active" : "studio-tool-button"} onClick={() => setTool("pan")} aria-pressed={tool === "pan"}><Hand size={14} /> Pan</button>
          <button className={tool === "brush" ? "studio-tool-button active" : "studio-tool-button"} onClick={() => setTool("brush")} aria-pressed={tool === "brush"}><Brush size={14} /> Brush</button>
          <button className={tool === "eraser" ? "studio-tool-button active" : "studio-tool-button"} onClick={() => setTool("eraser")} aria-pressed={tool === "eraser"}><Eraser size={14} /> Eraser</button>
          <label className="brush-size-control"><span>SIZE</span><input type="range" min="1" max="160" value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} /><output>{brushSize}px</output></label>
        </div>
        <div className="studio-tool-group studio-zoom-controls">
          <button aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value / 1.2))}><Minus size={14} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value * 1.2))}><Plus size={14} /></button>
          <button aria-label="Reset view" onClick={resetView}><RotateCcw size={13} /></button>
        </div>
      </div>
      <div className="studio-editor-body">
        <div className="studio-viewport" ref={viewportRef}>
          {loading && <div className="studio-state">Loading original image and annotation…</div>}
          {error && <div className="studio-state studio-error">{error}</div>}
          <canvas
            ref={canvasRef}
            className={bitmap ? `studio-canvas ${tool === "brush" ? "tool-brush" : tool === "eraser" ? "tool-eraser" : ""}` : "studio-canvas is-hidden"}
            aria-label={`Image annotation viewport for ${image.name}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => setCursor(null)}
            onWheel={handleWheel}
          />
          <div className="studio-crosshair" aria-hidden="true"><span /><span /></div>
        </div>
        <aside className="class-panel">
          <div className="class-panel-heading"><div><span className="section-kicker">SEMANTIC LABELS</span><h3><Tag size={15} /> Classes</h3></div><span>{classes.length.toString().padStart(2, "0")}</span></div>
          <div className="class-list">{classes.map((item) => <button key={item.id} className={activeClassId === item.id ? "class-item active" : "class-item"} onClick={() => { setActiveClassId(item.id); if (tool === "pan") setTool("brush"); }}><span className="class-swatch" style={{ backgroundColor: item.color }} /><span>{item.name}</span><span className="class-selected">{activeClassId === item.id ? "ACTIVE" : ""}</span></button>)}</div>
          <form className="class-add-form" onSubmit={(event) => { event.preventDefault(); addClass(); }}><input value={className} onChange={(event) => setClassName(event.target.value)} placeholder="New class name" aria-label="New class name" maxLength={32} /><button type="submit" disabled={!className.trim() || classes.some((item) => item.name.toLowerCase() === className.trim().toLowerCase())}>Add</button></form>
          <p className="class-panel-hint">Choose a class, then paint on the image. Eraser removes mask pixels without changing the source.</p>
          <div className="class-panel-footer"><span>MASK STORAGE</span><strong>PNG · {bitmap ? `${bitmap.width} × ${bitmap.height}` : "—"}</strong></div>
        </aside>
      </div>
      <footer className="studio-statusbar">
        <span>{bitmap ? "SOURCE IMAGE · READ ONLY" : "SOURCE IMAGE"}</span>
        <span>{sourcePoint ? `X ${Math.floor(sourcePoint.x)} · Y ${Math.floor(sourcePoint.y)}` : "X — · Y —"}</span>
        <span>{saveMessage}</span>
      </footer>
      <div className="studio-next-step">SEMANTIC MASK <span>—</span> BRUSH, ERASER, CLASS LABELS AND LOCAL PERSISTENCE · INSTANCE IDs AND HISTORY FOLLOW NEXT</div>
    </section>
  );
}
