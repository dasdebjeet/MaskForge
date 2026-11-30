import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { ArrowLeft, Brush, Eraser, Eye, EyeOff, Hand, Minus, Plus, Redo2, RotateCcw, Save, Tag, Trash2, Undo2, Pentagon } from "lucide-react";
import { getAnnotation, getOriginalImage, saveAnnotation } from "../../storage/database";
import type { AnnotationClass, AnnotationRecord, ImportedImage } from "../datasets/types";

type AnnotationCanvasProps = { image: ImportedImage; onClose: () => void };
type Point = { x: number; y: number };
type DragState = { pointerId: number; start: Point; offset: Point };
type Tool = "pan" | "brush" | "eraser" | "polygon";
type HistoryEntry = { indices: Uint32Array; before: Uint8Array; after: Uint8Array };
const HISTORY_LIMIT = 30;
const HISTORY_MEMORY_LIMIT = 32 * 1024 * 1024;
const MAX_STROKE_HISTORY_PIXELS = Math.floor(HISTORY_MEMORY_LIMIT / 32);

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const DEFAULT_CLASS: AnnotationClass = { id: "foreground", value: 1, name: "Foreground", color: "#ff7048" };

function hueToHex(hue: number): string {
  const saturation = 0.72;
  const lightness = 0.66;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const section = hue / 60;
  const secondary = chroma * (1 - Math.abs((section % 2) - 1));
  const [red, green, blue] = section < 1 ? [chroma, secondary, 0]
    : section < 2 ? [secondary, chroma, 0]
      : section < 3 ? [0, chroma, secondary]
        : section < 4 ? [0, secondary, chroma]
          : section < 5 ? [secondary, 0, chroma] : [chroma, 0, secondary];
  const match = lightness - chroma / 2;
  return "#" + [red, green, blue].map((channel) => Math.round((channel + match) * 255).toString(16).padStart(2, "0")).join("");
}

function pointInPolygon(point: Point, vertices: Point[]): boolean {
  let inside = false;
  for (let current = 0, previous = vertices.length - 1; current < vertices.length; previous = current, current += 1) {
    const a = vertices[current];
    const b = vertices[previous];
    const intersects = (a.y > point.y) !== (b.y > point.y)
      && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function hexToRgb(color: string): [number, number, number] {
  const normalized = color.startsWith("#") ? color.slice(1) : color;
  const value = normalized.length === 3 ? normalized.split("").map((part) => part + part).join("") : normalized;
  const parsed = Number.parseInt(value, 16);
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

async function decodeLegacyMask(mask: Blob, width: number, height: number, classes: AnnotationClass[]) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser could not decode the saved annotation.");
  const bitmap = await createImageBitmap(mask);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, width, height).data;
  const colors = classes.map((item) => ({ value: item.value, rgb: hexToRgb(item.color) }));
  const labels = new Uint8Array(width * height);
  for (let pixel = 0; pixel < labels.length; pixel += 1) {
    const offset = pixel * 4;
    if (pixels[offset + 3] < 96) continue;
    let nearestValue = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of colors) {
      const distance = (pixels[offset] - candidate.rgb[0]) ** 2
        + (pixels[offset + 1] - candidate.rgb[1]) ** 2
        + (pixels[offset + 2] - candidate.rgb[2]) ** 2;
      if (distance < nearestDistance) {
        nearestValue = candidate.value;
        nearestDistance = distance;
      }
    }
    labels[pixel] = nearestValue;
  }
  return labels;
}

export function AnnotationCanvas({ image, onClose }: AnnotationCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const labelsRef = useRef<Uint8Array | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const strokeRef = useRef<{ pointerId: number; last: Point } | null>(null);
  const strokeChangesRef = useRef<Map<number, number> | null>(null);
  const undoStackRef = useRef<HistoryEntry[]>([]);
  const redoStackRef = useRef<HistoryEntry[]>([]);
  const historyBytesRef = useRef(0);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [cursor, setCursor] = useState<Point | null>(null);
  const [polygonPoints, setPolygonPoints] = useState<Point[]>([]);
  const [tool, setTool] = useState<Tool>("brush");
  const [brushSize, setBrushSize] = useState(24);
  const [classes, setClasses] = useState<AnnotationClass[]>([DEFAULT_CLASS]);
  const [activeClassId, setActiveClassId] = useState(DEFAULT_CLASS.id);
  const [className, setClassName] = useState("");
  const [maskRevision, setMaskRevision] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [showMask, setShowMask] = useState(true);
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
    setHistoryRevision(0);
    setPolygonPoints([]);
    undoStackRef.current = [];
    redoStackRef.current = [];
    historyBytesRef.current = 0;
    strokeChangesRef.current = null;
    setShowMask(true);
    setSaveMessage("UNSAVED CHANGES");
    labelsRef.current = null;

    Promise.all([getOriginalImage(image.id), getAnnotation(image.id)])
      .then(async ([blob, annotation]) => {
        if (!blob) throw new Error("The original image could not be found in local storage.");
        const source = await createImageBitmap(blob);
        if (cancelled) { source.close(); return; }
        decoded = source;
        const labels = new Uint8Array(source.width * source.height);
        if (annotation) {
          const normalizedClasses = annotation.classes.length
            ? annotation.classes.map((item, index) => ({ ...item, value: item.value ?? index + 1 }))
            : [DEFAULT_CLASS];
          if (annotation.mask instanceof Blob) {
            const migrated = await decodeLegacyMask(annotation.mask, source.width, source.height, normalizedClasses);
            labels.set(migrated.subarray(0, labels.length));
          } else {
            const stored = new Uint8Array(annotation.mask.slice(0));
            labels.set(stored.subarray(0, labels.length));
          }
          setClasses(normalizedClasses.length ? normalizedClasses : [DEFAULT_CLASS]);
          setActiveClassId(normalizedClasses[0]?.id ?? DEFAULT_CLASS.id);
          setSaveMessage(annotation.mask instanceof Blob
            ? "LEGACY MASK LOADED · SAVE TO UPGRADE"
            : `SAVED ${new Date(annotation.updatedAt).toLocaleString()}`);
        }
        if (cancelled) { source.close(); return; }
        labelsRef.current = labels;
        const maskCanvas = document.createElement("canvas");
        maskCanvas.width = source.width;
        maskCanvas.height = source.height;
        maskCanvasRef.current = maskCanvas;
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
      labelsRef.current = null;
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

  useEffect(() => {
    if (tool !== "polygon") return;
    function handlePolygonKeys(event: KeyboardEvent) {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "Escape") setPolygonPoints([]);
      if (event.key === "Enter") {
        event.preventDefault();
        finishPolygon();
      }
    }
    window.addEventListener("keydown", handlePolygonKeys);
    return () => window.removeEventListener("keydown", handlePolygonKeys);
  }, [polygonPoints, tool, bitmap, classes, activeClassId]);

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
    if (!rect || !bitmap) return null;
    const x = (clientX - bounds.left - rect.x) / rect.scale;
    const y = (clientY - bounds.top - rect.y) / rect.scale;
    if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) return null;
    return { x, y };
  }, [bitmap, imageRect]);

  useEffect(() => {
    const canvas = maskCanvasRef.current;
    const labels = labelsRef.current;
    if (!canvas || !bitmap || !labels) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const imageData = context.createImageData(bitmap.width, bitmap.height);
    const colorByValue = new Map(classes.map((item) => [item.value, hexToRgb(item.color)]));
    for (let pixel = 0; pixel < labels.length; pixel += 1) {
      const color = colorByValue.get(labels[pixel]);
      if (!color) continue;
      const offset = pixel * 4;
      imageData.data[offset] = color[0];
      imageData.data[offset + 1] = color[1];
      imageData.data[offset + 2] = color[2];
      imageData.data[offset + 3] = 158;
    }
    context.putImageData(imageData, 0, 0);
  }, [bitmap, classes]);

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
    if (showMask && maskCanvasRef.current) context.drawImage(maskCanvasRef.current, rect.x, rect.y, rect.width, rect.height);
    if (tool === "polygon" && polygonPoints.length > 0) {
      context.beginPath();
      polygonPoints.forEach((point, index) => {
        const x = rect.x + point.x * rect.scale;
        const y = rect.y + point.y * rect.scale;
        if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
      });
      if (cursor) {
        const bounds = canvas.getBoundingClientRect();
        const hover = sourcePointAt(bounds.left + cursor.x, bounds.top + cursor.y, canvas);
        if (hover) context.lineTo(rect.x + hover.x * rect.scale, rect.y + hover.y * rect.scale);
      }
      context.strokeStyle = classes.find((item) => item.id === activeClassId)?.color ?? DEFAULT_CLASS.color;
      context.lineWidth = 1.5;
      context.setLineDash([5, 4]);
      context.stroke();
      context.setLineDash([]);
      for (const point of polygonPoints) {
        context.beginPath();
        context.arc(rect.x + point.x * rect.scale, rect.y + point.y * rect.scale, 3.5, 0, Math.PI * 2);
        context.fillStyle = "#f4eee5";
        context.fill();
      }
    }
    if (cursor && (tool === "brush" || tool === "eraser")) {
      const bounds = canvas.getBoundingClientRect();
      const source = sourcePointAt(bounds.left + cursor.x, bounds.top + cursor.y, canvas);
      if (source) {
        context.beginPath();
        context.arc(rect.x + source.x * rect.scale, rect.y + source.y * rect.scale, Math.max(2, brushSize * rect.scale / 2), 0, Math.PI * 2);
        context.strokeStyle = tool === "eraser" ? "#f4eee5" : (classes.find((item) => item.id === activeClassId)?.color ?? DEFAULT_CLASS.color);
        context.lineWidth = 1.25;
        context.setLineDash([3, 3]);
        context.stroke();
        context.setLineDash([]);
      }
    }
  }, [activeClassId, bitmap, brushSize, classes, cursor, imageRect, maskRevision, polygonPoints, showMask, sourcePointAt, tool, viewport]);

  function localPoint(clientX: number, clientY: number, canvas: HTMLCanvasElement): Point {
    const bounds = canvas.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  }

  function stamp(point: Point, label: number) {
    const labels = labelsRef.current;
    if (!labels || !bitmap) return;
    const changes = strokeChangesRef.current;
    const radius = brushSize / 2;
    const minX = Math.max(0, Math.floor(point.x - radius));
    const maxX = Math.min(bitmap.width - 1, Math.ceil(point.x + radius));
    const minY = Math.max(0, Math.floor(point.y - radius));
    const maxY = Math.min(bitmap.height - 1, Math.ceil(point.y + radius));
    const radiusSquared = radius * radius;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const dx = x + 0.5 - point.x;
        const dy = y + 0.5 - point.y;
        const isCenterPixel = x === Math.floor(point.x) && y === Math.floor(point.y);
        if (isCenterPixel || dx * dx + dy * dy <= radiusSquared) {
          const index = y * bitmap.width + x;
          if (labels[index] !== label) {
            if (changes && strokeChangesRef.current === changes && !changes.has(index)) {
              if (changes.size >= MAX_STROKE_HISTORY_PIXELS) {
                changes.clear();
                strokeChangesRef.current = null;
                undoStackRef.current = [];
                redoStackRef.current = [];
                historyBytesRef.current = 0;
                setHistoryRevision((value) => value + 1);
              } else {
                changes.set(index, labels[index]);
              }
            }
            labels[index] = label;
          }
        }
      }
    }
  }

  function commitHistory(changes: Map<number, number> | null) {
    if (!changes?.size) return;
    const indices = new Uint32Array(changes.size);
    const before = new Uint8Array(changes.size);
    const after = new Uint8Array(changes.size);
    const labels = labelsRef.current;
    if (!labels) return;
    let cursor = 0;
    for (const [index, previous] of changes) {
      indices[cursor] = index;
      before[cursor] = previous;
      after[cursor] = labels[index];
      cursor += 1;
    }
    const entry: HistoryEntry = { indices, before, after };
    const bytes = indices.byteLength + before.byteLength + after.byteLength;
    undoStackRef.current.push(entry);
    historyBytesRef.current += bytes;
    for (const redoEntry of redoStackRef.current) historyBytesRef.current -= redoEntry.indices.byteLength + redoEntry.before.byteLength + redoEntry.after.byteLength;
    redoStackRef.current = [];
    while (undoStackRef.current.length > HISTORY_LIMIT || historyBytesRef.current > HISTORY_MEMORY_LIMIT) {
      const removed = undoStackRef.current.shift();
      if (!removed) break;
      historyBytesRef.current -= removed.indices.byteLength + removed.before.byteLength + removed.after.byteLength;
    }
    setHistoryRevision((value) => value + 1);
  }

  function redrawMaskOverlay() {
    const labels = labelsRef.current;
    const canvas = maskCanvasRef.current;
    if (!labels || !canvas || !bitmap) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const imageData = context.createImageData(bitmap.width, bitmap.height);
    const colorByValue = new Map(classes.map((item) => [item.value, hexToRgb(item.color)]));
    for (let pixel = 0; pixel < labels.length; pixel += 1) {
      const color = colorByValue.get(labels[pixel]);
      if (!color) continue;
      const offset = pixel * 4;
      imageData.data[offset] = color[0];
      imageData.data[offset + 1] = color[1];
      imageData.data[offset + 2] = color[2];
      imageData.data[offset + 3] = 158;
    }
    context.putImageData(imageData, 0, 0);
    setMaskRevision((value) => value + 1);
  }

  function finishPolygon() {
    if (!bitmap || polygonPoints.length < 3) return;
    const labels = labelsRef.current;
    if (!labels) return;
    const label = classes.find((item) => item.id === activeClassId)?.value ?? 1;
    const minX = Math.max(0, Math.floor(Math.min(...polygonPoints.map((point) => point.x))));
    const maxX = Math.min(bitmap.width - 1, Math.ceil(Math.max(...polygonPoints.map((point) => point.x))));
    const minY = Math.max(0, Math.floor(Math.min(...polygonPoints.map((point) => point.y))));
    const maxY = Math.min(bitmap.height - 1, Math.ceil(Math.max(...polygonPoints.map((point) => point.y))));
    let changes: Map<number, number> | null = new Map();
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const index = y * bitmap.width + x;
        if (!pointInPolygon({ x: x + 0.5, y: y + 0.5 }, polygonPoints) || labels[index] === label) continue;
        if (changes && !changes.has(index)) {
          if (changes.size >= MAX_STROKE_HISTORY_PIXELS) {
            changes.clear();
            changes = null;
            undoStackRef.current = [];
            redoStackRef.current = [];
            historyBytesRef.current = 0;
            setHistoryRevision((value) => value + 1);
          } else {
            changes.set(index, labels[index]);
          }
        }
        labels[index] = label;
      }
    }
    const historyAvailable = changes !== null;
    commitHistory(changes);
    redrawMaskOverlay();
    setPolygonPoints([]);
    setSaveMessage(historyAvailable ? "UNSAVED CHANGES" : "POLYGON APPLIED · HISTORY RESET TO PROTECT MEMORY");
  }

  function applyHistory(entry: HistoryEntry, direction: "undo" | "redo") {
    const labels = labelsRef.current;
    if (!labels) return;
    const values = direction === "undo" ? entry.before : entry.after;
    for (let index = 0; index < entry.indices.length; index += 1) {
      labels[entry.indices[index]] = values[index];
    }
    redrawMaskOverlay();
    setSaveMessage("UNSAVED CHANGES");
  }

  function undo() {
    const entry = undoStackRef.current.pop();
    if (!entry) return;
    redoStackRef.current.push(entry);
    applyHistory(entry, "undo");
    setHistoryRevision((value) => value + 1);
  }

  function redo() {
    const entry = redoStackRef.current.pop();
    if (!entry) return;
    undoStackRef.current.push(entry);
    applyHistory(entry, "redo");
    setHistoryRevision((value) => value + 1);
  }

  function paintSegment(from: Point, to: Point) {
    const label = tool === "eraser" ? 0 : (classes.find((item) => item.id === activeClassId)?.value ?? 1);
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const spacing = Math.max(1, brushSize / 4);
    const steps = Math.max(1, Math.ceil(distance / spacing));
    for (let step = 0; step <= steps; step += 1) {
      const ratio = step / steps;
      stamp({ x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio }, label);
    }

    // Update only the visible overlay along this stroke. The integer raster
    // remains authoritative; this RGBA canvas is a disposable display layer.
    const overlayContext = maskCanvasRef.current?.getContext("2d");
    if (overlayContext) {
      overlayContext.save();
      overlayContext.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
      overlayContext.strokeStyle = classes.find((item) => item.id === activeClassId)?.color ?? DEFAULT_CLASS.color;
      overlayContext.fillStyle = overlayContext.strokeStyle;
      overlayContext.lineWidth = brushSize;
      overlayContext.lineCap = "round";
      overlayContext.lineJoin = "round";
      overlayContext.beginPath();
      overlayContext.moveTo(from.x, from.y);
      overlayContext.lineTo(to.x, to.y);
      overlayContext.stroke();
      overlayContext.beginPath();
      overlayContext.arc(to.x, to.y, brushSize / 2, 0, Math.PI * 2);
      overlayContext.fill();
      overlayContext.restore();
    }
    setMaskRevision((value) => value + 1);
    setSaveMessage("UNSAVED CHANGES");
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    const point = localPoint(event.clientX, event.clientY, event.currentTarget);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "polygon") {
      const sourcePoint = sourcePointAt(event.clientX, event.clientY, event.currentTarget);
      if (sourcePoint) setPolygonPoints((points) => points.length < 4096 ? [...points, sourcePoint] : points);
      return;
    }
    if (tool === "pan") {
      dragRef.current = { pointerId: event.pointerId, start: point, offset };
      return;
    }
    const sourcePoint = sourcePointAt(event.clientX, event.clientY, event.currentTarget);
    if (!sourcePoint) return;
    strokeChangesRef.current = new Map();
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
      if (!sourcePoint) {
        strokeRef.current = null;
        commitHistory(strokeChangesRef.current);
        strokeChangesRef.current = null;
        return;
      }
      paintSegment(stroke.last, sourcePoint);
      strokeRef.current = { ...stroke, last: sourcePoint };
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
    if (strokeRef.current?.pointerId === event.pointerId) {
      strokeRef.current = null;
      commitHistory(strokeChangesRef.current);
      strokeChangesRef.current = null;
    }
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
    if (!name || classes.length >= 255 || classes.some((item) => item.name.toLowerCase() === name.toLowerCase())) return;
    const nextClass: AnnotationClass = {
      id: crypto.randomUUID(),
      value: Math.max(0, ...classes.map((item) => item.value)) + 1,
      name,
      color: hueToHex((classes.length * 137.508) % 360),
    };
    setClasses((current) => [...current, nextClass]);
    setActiveClassId(nextClass.id);
    setClassName("");
    setSaveMessage("UNSAVED CHANGES");
  }

  function clearMask() {
    const labels = labelsRef.current;
    if (!labels) return;
    let changedCount = 0;
    for (let index = 0; index < labels.length; index += 1) if (labels[index] !== 0) changedCount += 1;
    if (changedCount * 6 <= HISTORY_MEMORY_LIMIT) {
      const indices = new Uint32Array(changedCount);
      const before = new Uint8Array(changedCount);
      const after = new Uint8Array(changedCount);
      let cursor = 0;
      for (let index = 0; index < labels.length; index += 1) {
        if (labels[index] === 0) continue;
        indices[cursor] = index;
        before[cursor] = labels[index];
        cursor += 1;
      }
      const entry: HistoryEntry = { indices, before, after };
      undoStackRef.current.push(entry);
      historyBytesRef.current += indices.byteLength + before.byteLength + after.byteLength;
      for (const redoEntry of redoStackRef.current) historyBytesRef.current -= redoEntry.indices.byteLength + redoEntry.before.byteLength + redoEntry.after.byteLength;
      redoStackRef.current = [];
      while (undoStackRef.current.length > HISTORY_LIMIT || historyBytesRef.current > HISTORY_MEMORY_LIMIT) {
        const removed = undoStackRef.current.shift();
        if (!removed) break;
        historyBytesRef.current -= removed.indices.byteLength + removed.before.byteLength + removed.after.byteLength;
      }
    } else {
      // Clearing a very dense, large mask would exceed the history budget.
      // Keep the clear operation responsive and reset history rather than
      // retaining an oversized command that could exhaust browser memory.
      undoStackRef.current = [];
      redoStackRef.current = [];
      historyBytesRef.current = 0;
    }
    setHistoryRevision((value) => value + 1);
    labels.fill(0);
    const context = maskCanvasRef.current?.getContext("2d");
    context?.clearRect(0, 0, bitmap?.width ?? 0, bitmap?.height ?? 0);
    setMaskRevision((value) => value + 1);
    setSaveMessage(changedCount * 6 <= HISTORY_MEMORY_LIMIT ? "UNSAVED CHANGES" : "CLEARED · HISTORY RESET TO PROTECT MEMORY");
  }

  async function handleSave() {
    const labels = labelsRef.current;
    if (!bitmap || !labels || isSaving) return;
    setIsSaving(true);
    try {
      const record: AnnotationRecord = {
        id: image.id,
        imageId: image.id,
        width: bitmap.width,
        height: bitmap.height,
        classes,
        mask: (() => {
          const buffer = new ArrayBuffer(labels.byteLength);
          new Uint8Array(buffer).set(labels);
          return buffer;
        })(),
        updatedAt: Date.now(),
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

  const sourcePoint = bitmap && cursor && canvasRef.current
    ? sourcePointAt(
        canvasRef.current.getBoundingClientRect().left + cursor.x,
        canvasRef.current.getBoundingClientRect().top + cursor.y,
        canvasRef.current,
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
          <button className={tool === "pan" ? "studio-tool-button active" : "studio-tool-button"} onClick={() => { setTool("pan"); setPolygonPoints([]); }} aria-pressed={tool === "pan"}><Hand size={14} /> Pan</button>
          <button className={tool === "brush" ? "studio-tool-button active" : "studio-tool-button"} onClick={() => { setTool("brush"); setPolygonPoints([]); }} aria-pressed={tool === "brush"}><Brush size={14} /> Brush</button>
          <button className={tool === "eraser" ? "studio-tool-button active" : "studio-tool-button"} onClick={() => { setTool("eraser"); setPolygonPoints([]); }} aria-pressed={tool === "eraser"}><Eraser size={14} /> Eraser</button>
          <button className={tool === "polygon" ? "studio-tool-button active" : "studio-tool-button"} onClick={() => { setTool("polygon"); setPolygonPoints([]); }} aria-pressed={tool === "polygon"}><Pentagon size={14} /> Polygon</button>
          {tool !== "polygon" && <label className="brush-size-control"><span>SIZE</span><input type="range" min="1" max="160" value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} /><output>{brushSize}px</output></label>}
        </div>
        <div className="studio-tool-group studio-zoom-controls">
          <button aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value / 1.2))}><Minus size={14} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value * 1.2))}><Plus size={14} /></button>
          <button aria-label="Reset view" onClick={resetView}><RotateCcw size={13} /></button>
        </div>
      </div>
      <div className="studio-toolbar studio-history-actions">
        <div className="studio-tool-group">
          <button className="studio-tool-button" onClick={undo} disabled={undoStackRef.current.length === 0} title="Undo last stroke"><Undo2 size={14} /> Undo</button>
          <button className="studio-tool-button" onClick={redo} disabled={redoStackRef.current.length === 0} title="Redo last undone stroke"><Redo2 size={14} /> Redo</button>
        </div>
        <span className="studio-mask-format" title={`History revision ${historyRevision}; individual strokes are capped to protect browser memory`}>HISTORY · {undoStackRef.current.length} UNDO · {redoStackRef.current.length} REDO · 32 MB RETAINED LIMIT</span>
      </div>
      {tool === "polygon" && (
        <div className="studio-toolbar studio-polygon-actions">
          <span className="studio-mask-format">POLYGON · {polygonPoints.length}/4096 VERTICES · ENTER TO FINISH · ESC TO CANCEL</span>
          <div className="studio-tool-group">
            <button className="studio-tool-button" onClick={() => setPolygonPoints([])} disabled={polygonPoints.length === 0}>Cancel</button>
            <button className="studio-tool-button active" onClick={finishPolygon} disabled={polygonPoints.length < 3}>Finish polygon</button>
          </div>
        </div>
      )}
      <div className="studio-toolbar studio-mask-actions">
        <span className="studio-mask-format">PIXEL LABELS · UINT8 · 0 = BACKGROUND</span>
        <div className="studio-tool-group">
          <button className="studio-tool-button" onClick={() => setShowMask((value) => !value)} aria-pressed={showMask}>{showMask ? <Eye size={14} /> : <EyeOff size={14} />}{showMask ? "Hide mask" : "Show mask"}</button>
          <button className="studio-tool-button studio-clear-mask" onClick={clearMask} disabled={!bitmap}><Trash2 size={14} /> Clear mask</button>
        </div>
      </div>
      <div className="studio-editor-body">
        <div className="studio-viewport" ref={viewportRef}>
          {loading && <div className="studio-state">Loading original image and annotation…</div>}
          {error && <div className="studio-state studio-error">{error}</div>}
          <canvas
            ref={canvasRef}
            className={bitmap ? `studio-canvas ${tool === "brush" ? "tool-brush" : tool === "eraser" ? "tool-eraser" : tool === "polygon" ? "tool-polygon" : ""}` : "studio-canvas is-hidden"}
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
          <div className="class-panel-heading"><div><span className="section-kicker">SEMANTIC LABELS</span><h3><Tag size={15} /> Classes</h3></div><span>{classes.length.toString().padStart(2, "0")}/255</span></div>
          <div className="class-list">{classes.map((item) => <button key={item.id} className={activeClassId === item.id ? "class-item active" : "class-item"} onClick={() => { setActiveClassId(item.id); if (tool === "pan") setTool("brush"); }}><span className="class-swatch" style={{ backgroundColor: item.color }} /><span>{item.name}</span><span className="class-selected">{activeClassId === item.id ? "ACTIVE" : ""}</span></button>)}</div>
          <form className="class-add-form" onSubmit={(event) => { event.preventDefault(); addClass(); }}><input value={className} onChange={(event) => setClassName(event.target.value)} placeholder="New class name" aria-label="New class name" maxLength={32} /><button type="submit" disabled={!className.trim() || classes.length >= 255 || classes.some((item) => item.name.toLowerCase() === className.trim().toLowerCase())}>Add</button></form>
          <p className="class-panel-hint">Choose a class, then paint with the brush or click polygon vertices and finish the shape. Each pixel stores one integer label; eraser writes background label 0. The original image remains read-only.</p>
          <div className="class-panel-footer"><span>MASK STORAGE</span><strong>UINT8 · {bitmap ? `${bitmap.width} × ${bitmap.height}` : "—"}</strong></div>
        </aside>
      </div>
      <footer className="studio-statusbar">
        <span>{bitmap ? "SOURCE IMAGE · READ ONLY" : "SOURCE IMAGE"}</span>
        <span>{sourcePoint ? `X ${Math.floor(sourcePoint.x)} · Y ${Math.floor(sourcePoint.y)}` : "X — · Y —"}</span>
        <span>{saveMessage}</span>
      </footer>
      <div className="studio-next-step">SEMANTIC MASK <span>—</span> INTEGER PIXEL LABELS, LEGACY UPGRADE, VISIBILITY AND CLEAR · UNDO, REDO AND POLYGON TOOLS</div>
    </section>
  );
}
