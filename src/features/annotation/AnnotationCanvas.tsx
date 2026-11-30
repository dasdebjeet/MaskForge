import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { ArrowLeft, Crosshair, Minus, Plus, RotateCcw } from "lucide-react";
import { getOriginalImage } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";

type AnnotationCanvasProps = {
  image: ImportedImage;
  onClose: () => void;
};

type Point = { x: number; y: number };
type DragState = { pointerId: number; start: Point; offset: Point };

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

export function AnnotationCanvas({ image, onClose }: AnnotationCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [cursor, setCursor] = useState<Point | null>(null);

  useEffect(() => {
    let cancelled = false;
    let decoded: ImageBitmap | null = null;
    setLoading(true);
    setError("");
    setBitmap(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });

    getOriginalImage(image.id)
      .then((blob) => {
        if (!blob) throw new Error("The original image could not be found in local storage.");
        return createImageBitmap(blob);
      })
      .then((result) => {
        decoded = result;
        if (cancelled) {
          result.close();
          return;
        }
        setBitmap(result);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : "Could not decode this image.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
      decoded?.close();
    };
  }, [image.id]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fitScale = useMemo(() => {
    if (!bitmap || !viewport.width || !viewport.height) return 1;
    return Math.min(viewport.width / bitmap.width, viewport.height / bitmap.height);
  }, [bitmap, viewport]);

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
    const scale = fitScale * zoom;
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    context.drawImage(
      bitmap,
      (viewport.width - width) / 2 + offset.x,
      (viewport.height - height) / 2 + offset.y,
      width,
      height,
    );
  }, [bitmap, fitScale, offset, viewport, zoom]);

  function localPoint(event: ReactPointerEvent<HTMLCanvasElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    const point = localPoint(event.clientX, event.clientY, event.currentTarget);
    dragRef.current = { pointerId: event.pointerId, start: point, offset };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const point = localPoint(event.clientX, event.clientY, event.currentTarget);
    setCursor(point);
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setOffset({ x: drag.offset.x + point.x - drag.start.x, y: drag.offset.y + point.y - drag.start.y });
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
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

  function resetView() {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }

  const sourcePoint = bitmap && cursor && fitScale
    ? {
        x: Math.floor((cursor.x - viewport.width / 2 - offset.x) / (fitScale * zoom) + bitmap.width / 2),
        y: Math.floor((cursor.y - viewport.height / 2 - offset.y) / (fitScale * zoom) + bitmap.height / 2),
      }
    : null;
  const cursorInsideImage = !!sourcePoint && !!bitmap
    && sourcePoint.x >= 0 && sourcePoint.y >= 0
    && sourcePoint.x < bitmap.width && sourcePoint.y < bitmap.height;

  return (
    <section className="annotation-studio">
      <header className="studio-header">
        <button className="studio-back" onClick={onClose}><ArrowLeft size={16} /> Back to dataset</button>
        <div className="studio-file"><strong title={image.name}>{image.name}</strong><span>{image.width} × {image.height} px</span></div>
        <div className="studio-header-tag"><span /> ORIGINAL SOURCE</div>
      </header>
      <div className="studio-toolbar">
        <div className="studio-tool-group"><span className="studio-tool-active"><Crosshair size={14} /> PAN</span><span className="studio-tool-hint">Drag to move · Scroll to zoom</span></div>
        <div className="studio-tool-group studio-zoom-controls">
          <button aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value / 1.2))}><Minus size={14} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value * 1.2))}><Plus size={14} /></button>
          <button aria-label="Reset view" onClick={resetView}><RotateCcw size={13} /></button>
        </div>
      </div>
      <div className="studio-viewport" ref={viewportRef}>
        {loading && <div className="studio-state">Loading original image from local storage…</div>}
        {error && <div className="studio-state studio-error">{error}</div>}
        <canvas
          ref={canvasRef}
          className={bitmap ? "studio-canvas" : "studio-canvas is-hidden"}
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
      <footer className="studio-statusbar">
        <span>{bitmap ? "SOURCE IMAGE LOADED · ORIGINAL PIXELS" : "SOURCE IMAGE"}</span>
        <span>{cursorInsideImage ? `X ${sourcePoint!.x} · Y ${sourcePoint!.y}` : "X — · Y —"}</span>
        <span>{bitmap ? `${bitmap.width} × ${bitmap.height} PX` : "WAITING"}</span>
      </footer>
      <div className="studio-next-step">ANNOTATION TOOLS <span>—</span> BRUSH, POLYGON AND MASK LAYERS FOLLOW IN THE NEXT CANVAS ITERATION</div>
    </section>
  );
}
