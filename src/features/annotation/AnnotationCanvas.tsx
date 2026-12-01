import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { ArrowLeft, Eye, EyeOff, Hand, Minus, Plus, Redo2, RotateCcw, Save, Trash2, Undo2, Pentagon, MousePointer2, Spline, Square, Circle, CircleDashed, Dot } from "lucide-react";
import { getAnnotation, getOriginalImage, saveAnnotation } from "../../storage/database";
import type { AnnotationClass, AnnotationInstance, AnnotationRecord, ImportedImage, PolygonAnnotation } from "../datasets/types";

type AnnotationCanvasProps = { image: ImportedImage; onClose: () => void };
type Point = { x: number; y: number };
type DragState = { pointerId: number; start: Point; offset: Point };
type SelectionRect = { x: number; y: number; width: number; height: number };
type SelectionSnapshot = { indices: Uint32Array; values: Uint8Array; instanceValues: Uint32Array; bounds: SelectionRect };
type SelectionDrag = { pointerId: number; mode: "marquee" | "move" | "vertex"; start: Point; origin: SelectionRect; snapshot?: SelectionSnapshot; preview?: Point; currentRect?: SelectionRect; polygonId?: string; vertexIndex?: number; currentPoint?: Point };
type PinchState = { distance: number; zoom: number; offset: Point; midpoint: Point };
type Tool = "select" | "pan" | "polyline" | "polygon" | "rectangle" | "circle" | "ellipse" | "point";
type HistoryEntry = { indices: Uint32Array; before: Uint8Array; after: Uint8Array; instanceIndices?: Uint32Array; instanceBefore?: Uint32Array; instanceAfter?: Uint32Array; instancesBefore?: AnnotationInstance[]; instancesAfter?: AnnotationInstance[]; polygonBefore?: PolygonAnnotation[]; polygonAfter?: PolygonAnnotation[] };
const HISTORY_LIMIT = 30;
const HISTORY_MEMORY_LIMIT = 32 * 1024 * 1024;
const MAX_STROKE_HISTORY_PIXELS = Math.floor(HISTORY_MEMORY_LIMIT / 32);
const MAX_SELECTION_PIXELS = Math.floor(MAX_STROKE_HISTORY_PIXELS / 2);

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

function ellipsePoints(start: Point, end: Point, circle = false): Point[] {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const width = Math.abs(end.x - start.x);
  const height = Math.abs(end.y - start.y);
  const center = { x: left + width / 2, y: top + height / 2 };
  const radiusX = circle ? Math.min(width, height) / 2 : width / 2;
  const radiusY = circle ? radiusX : height / 2;
  return Array.from({ length: 48 }, (_, index) => {
    const angle = (index / 48) * Math.PI * 2;
    return { x: center.x + Math.cos(angle) * radiusX, y: center.y + Math.sin(angle) * radiusY };
  });
}

function polylineOutline(points: Point[], thickness = 3): Point[] {
  if (points.length < 2) return [];
  const half = thickness / 2;
  const left: Point[] = [];
  const right: Point[] = [];
  points.forEach((point, index) => {
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    left.push({ x: point.x + nx * half, y: point.y + ny * half });
    right.push({ x: point.x - nx * half, y: point.y - ny * half });
  });
  return [...left, ...right.reverse()];
}

function geometryPoints(tool: Tool, start: Point, end: Point): Point[] {
  if (tool === "rectangle") return [
    { x: start.x, y: start.y }, { x: end.x, y: start.y },
    { x: end.x, y: end.y }, { x: start.x, y: end.y },
  ];
  if (tool === "circle") return ellipsePoints(start, end, true);
  if (tool === "ellipse") return ellipsePoints(start, end);
  if (tool === "point") return ellipsePoints(start, { x: start.x + 7, y: start.y + 7 });
  return [];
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

function polygonRowIntervals(vertices: Point[], row: number, width: number): [number, number][] {
  const scanY = row + 0.5;
  const intersections: number[] = [];
  for (let current = 0, previous = vertices.length - 1; current < vertices.length; previous = current, current += 1) {
    const a = vertices[current];
    const b = vertices[previous];
    if ((a.y > scanY) === (b.y > scanY)) continue;
    intersections.push(((b.x - a.x) * (scanY - a.y)) / (b.y - a.y) + a.x);
  }
  intersections.sort((a, b) => a - b);
  const intervals: [number, number][] = [];
  for (let index = 0; index + 1 < intersections.length; index += 2) {
    const left = Math.max(0, Math.ceil(intersections[index] - 0.5));
    const right = Math.min(width - 1, Math.ceil(intersections[index + 1] - 0.5) - 1);
    if (right >= left) intervals.push([left, right]);
  }
  return intervals;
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
  const instanceIdsRef = useRef<Uint32Array | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const shapeDraftRef = useRef<{ pointerId: number; tool: Tool; start: Point; current: Point } | null>(null);
  const activePointersRef = useRef(new Map<number, { point: Point; pointerType: string }>());
  const pinchRef = useRef<PinchState | null>(null);
  const selectionDragRef = useRef<SelectionDrag | null>(null);
  const selectedMaskRef = useRef<SelectionSnapshot | null>(null);
  const strokeChangesRef = useRef<Map<number, number> | null>(null);
  const strokeInstanceChangesRef = useRef<Map<number, number> | null>(null);
  const undoStackRef = useRef<HistoryEntry[]>([]);
  const redoStackRef = useRef<HistoryEntry[]>([]);
  const historyBytesRef = useRef(0);
  const nextInstanceValueRef = useRef(1);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [cursor, setCursor] = useState<Point | null>(null);
  const [polygonPoints, setPolygonPoints] = useState<Point[]>([]);
  const [polylinePoints, setPolylinePoints] = useState<Point[]>([]);
  const [shapePreview, setShapePreview] = useState<{ tool: Tool; start: Point; end: Point } | null>(null);
  const [polygonAnnotations, setPolygonAnnotations] = useState<PolygonAnnotation[]>([]);
  const [instances, setInstances] = useState<AnnotationInstance[]>([]);
  const [selectedPolygonId, setSelectedPolygonId] = useState<string | null>(null);
  const [polygonVertexPreview, setPolygonVertexPreview] = useState<{ polygonId: string; vertexIndex: number; point: Point } | null>(null);
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
  const [selectionPreview, setSelectionPreview] = useState<Point | null>(null);
  const [selectionCount, setSelectionCount] = useState(0);
  const [tool, setTool] = useState<Tool>("select");
  const [classes, setClasses] = useState<AnnotationClass[]>([DEFAULT_CLASS]);
  const [activeClassId, setActiveClassId] = useState(DEFAULT_CLASS.id);
  const [className, setClassName] = useState("");
  const [maskRevision, setMaskRevision] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [showMask, setShowMask] = useState(true);
  const [hasMaskContent, setHasMaskContent] = useState(false);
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
    setPolylinePoints([]);
    setShapePreview(null);
    shapeDraftRef.current = null;
    setPolygonAnnotations([]);
    setInstances([]);
    instanceIdsRef.current = null;
    nextInstanceValueRef.current = 1;
    setSelectedPolygonId(null);
    setPolygonVertexPreview(null);
    setSelectionRect(null);
    setSelectionPreview(null);
    setSelectionCount(0);
    selectedMaskRef.current = null;
    activePointersRef.current.clear();
    pinchRef.current = null;
    selectionDragRef.current = null;
    undoStackRef.current = [];
    redoStackRef.current = [];
    historyBytesRef.current = 0;
    strokeChangesRef.current = null;
    strokeInstanceChangesRef.current = null;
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
        const instanceIds = new Uint32Array(source.width * source.height);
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
          setPolygonAnnotations(annotation.polygons ?? []);
          if (annotation.instanceMask) instanceIds.set(new Uint32Array(annotation.instanceMask.slice(0)).subarray(0, instanceIds.length));
          setInstances(annotation.instances ?? []);
          nextInstanceValueRef.current = Math.max(0, ...(annotation.instances ?? []).map((item) => item.value)) + 1;
          setClasses(normalizedClasses.length ? normalizedClasses : [DEFAULT_CLASS]);
          setActiveClassId(normalizedClasses[0]?.id ?? DEFAULT_CLASS.id);
          setSaveMessage(annotation.mask instanceof Blob
            ? "LEGACY MASK LOADED · SAVE TO UPGRADE"
            : `SAVED ${new Date(annotation.updatedAt).toLocaleString()}`);
        }
        if (cancelled) { source.close(); return; }
        setHasMaskContent(labels.some((value) => value !== 0));
        labelsRef.current = labels;
        instanceIdsRef.current = instanceIds;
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
      instanceIdsRef.current = null;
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
    if (selectionRect) {
      const delta = selectionPreview ?? { x: 0, y: 0 };
      const left = rect.x + (selectionRect.x + delta.x) * rect.scale;
      const top = rect.y + (selectionRect.y + delta.y) * rect.scale;
      context.save();
      context.strokeStyle = "#ff9a78";
      context.lineWidth = 1.25;
      context.setLineDash([7, 4]);
      context.strokeRect(left, top, selectionRect.width * rect.scale, selectionRect.height * rect.scale);
      context.setLineDash([]);
      context.restore();
    }
    const selectedPolygon = polygonAnnotations.find((item) => item.id === selectedPolygonId);
    if (selectedPolygon) {
      const points = selectedPolygon.points.map((point, index) =>
        polygonVertexPreview?.polygonId === selectedPolygon.id && polygonVertexPreview.vertexIndex === index
          ? polygonVertexPreview.point : point
      );
      context.beginPath();
      points.forEach((point, index) => {
        const x = rect.x + point.x * rect.scale;
        const y = rect.y + point.y * rect.scale;
        if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.closePath();
      context.strokeStyle = "#fff0a8";
      context.lineWidth = 2;
      context.setLineDash([6, 3]);
      context.stroke();
      context.setLineDash([]);
      for (const point of points) {
        context.beginPath();
        context.arc(rect.x + point.x * rect.scale, rect.y + point.y * rect.scale, 5, 0, Math.PI * 2);
        context.fillStyle = "#ff9a38";
        context.fill();
        context.strokeStyle = "#171717";
        context.lineWidth = 1.5;
        context.stroke();
      }
    }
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
      if (polygonPoints.length >= 3) {
        const first = polygonPoints[0];
        context.lineTo(rect.x + first.x * rect.scale, rect.y + first.y * rect.scale);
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
    if (tool === "polyline" && polylinePoints.length > 0) {
      const bounds = canvas.getBoundingClientRect();
      const hover = cursor ? sourcePointAt(bounds.left + cursor.x, bounds.top + cursor.y, canvas) : null;
      const points = hover ? [...polylinePoints, hover] : polylinePoints;
      context.beginPath();
      points.forEach((point, index) => {
        const x = rect.x + point.x * rect.scale;
        const y = rect.y + point.y * rect.scale;
        if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.strokeStyle = classes.find((item) => item.id === activeClassId)?.color ?? DEFAULT_CLASS.color;
      context.lineWidth = 2;
      context.setLineDash([5, 4]);
      context.stroke();
      context.setLineDash([]);
      points.forEach((point) => {
        context.beginPath();
        context.arc(rect.x + point.x * rect.scale, rect.y + point.y * rect.scale, 3, 0, Math.PI * 2);
        context.fillStyle = "#f4eee5";
        context.fill();
      });
    }
    if (shapePreview && ["rectangle", "circle", "ellipse"].includes(shapePreview.tool)) {
      const points = geometryPoints(shapePreview.tool, shapePreview.start, shapePreview.end);
      context.beginPath();
      points.forEach((point, index) => {
        const x = rect.x + point.x * rect.scale;
        const y = rect.y + point.y * rect.scale;
        if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.closePath();
      context.strokeStyle = classes.find((item) => item.id === activeClassId)?.color ?? DEFAULT_CLASS.color;
      context.lineWidth = 2;
      context.setLineDash([6, 4]);
      context.stroke();
      context.setLineDash([]);
    }
    if (false) {
      const bounds = canvas.getBoundingClientRect();
      const source = sourcePointAt(bounds.left + cursor.x, bounds.top + cursor.y, canvas);
      if (source) {
        context.beginPath();
        context.arc(rect.x + source.x * rect.scale, rect.y + source.y * rect.scale, 2, 0, Math.PI * 2);
        context.strokeStyle = classes.find((item) => item.id === activeClassId)?.color ?? DEFAULT_CLASS.color;
        context.lineWidth = 1.25;
        context.setLineDash([3, 3]);
        context.stroke();
        context.setLineDash([]);
      }
    }
  }, [activeClassId, bitmap, classes, cursor, imageRect, maskRevision, polygonAnnotations, polygonPoints, polylinePoints, shapePreview, polygonVertexPreview, selectedPolygonId, selectionPreview, selectionRect, showMask, sourcePointAt, tool, viewport]);

  function createInstance(classValue: number): AnnotationInstance {
    const value = nextInstanceValueRef.current++;
    const instance: AnnotationInstance = { id: crypto.randomUUID(), value, classValue, name: `Object ${value}` };
    setInstances((current) => [...current, instance]);
    return instance;
  }

  function localPoint(clientX: number, clientY: number, canvas: HTMLCanvasElement): Point {
    const bounds = canvas.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  }

  function stamp(point: Point, label: number) {
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    if (!labels || !instanceIds || !bitmap) return;
    const changes = strokeChangesRef.current;
    const instanceChanges = strokeInstanceChangesRef.current;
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
          if (labels[index] !== label || instanceIds[index] !== 0) {
            if (changes && strokeChangesRef.current === changes && !changes.has(index)) {
              if (changes.size >= MAX_STROKE_HISTORY_PIXELS) {
                changes.clear();
                instanceChanges?.clear();
                strokeInstanceChangesRef.current = null;
                strokeChangesRef.current = null;
                undoStackRef.current = [];
                redoStackRef.current = [];
                historyBytesRef.current = 0;
                setHistoryRevision((value) => value + 1);
              } else {
                changes.set(index, labels[index]);
              }
            }
            if (instanceChanges && strokeInstanceChangesRef.current === instanceChanges && !instanceChanges.has(index)) instanceChanges.set(index, instanceIds[index]);
            labels[index] = label;
            instanceIds[index] = 0;
          }
        }
      }
    }
  }

  function commitHistory(changes: Map<number, number> | null, polygonChange?: { before: PolygonAnnotation[]; after: PolygonAnnotation[] }, instanceChanges?: Map<number, number> | null, instanceMetadataChange?: { before: AnnotationInstance[]; after: AnnotationInstance[] }) {
    if (!changes?.size && !polygonChange) return;
    const indices = new Uint32Array(changes?.size ?? 0);
    const before = new Uint8Array(changes?.size ?? 0);
    const after = new Uint8Array(changes?.size ?? 0);
    const labels = labelsRef.current;
    if (!labels) return;
    let cursor = 0;
    for (const [index, previous] of changes ?? []) {
      indices[cursor] = index;
      before[cursor] = previous;
      after[cursor] = labels[index];
      cursor += 1;
    }
    const instanceIndices = new Uint32Array(instanceChanges?.size ?? 0);
    const instanceBefore = new Uint32Array(instanceChanges?.size ?? 0);
    const instanceAfter = new Uint32Array(instanceChanges?.size ?? 0);
    const instanceIds = instanceIdsRef.current;
    let instanceCursor = 0;
    for (const [index, previous] of instanceChanges ?? []) {
      instanceIndices[instanceCursor] = index;
      instanceBefore[instanceCursor] = previous;
      instanceAfter[instanceCursor] = instanceIds?.[index] ?? 0;
      instanceCursor += 1;
    }
    setHasMaskContent(true);
    const entry: HistoryEntry = { indices, before, after, instanceIndices, instanceBefore, instanceAfter, ...(polygonChange ? { polygonBefore: polygonChange.before, polygonAfter: polygonChange.after } : {}), ...(instanceMetadataChange ? { instancesBefore: instanceMetadataChange.before, instancesAfter: instanceMetadataChange.after } : {}) };
    const bytes = indices.byteLength + before.byteLength + after.byteLength + instanceIndices.byteLength + instanceBefore.byteLength + instanceAfter.byteLength + (instanceMetadataChange ? (instanceMetadataChange.before.length + instanceMetadataChange.after.length) * 96 : 0);
    undoStackRef.current.push(entry);
    historyBytesRef.current += bytes;
    for (const redoEntry of redoStackRef.current) historyBytesRef.current -= redoEntry.indices.byteLength + redoEntry.before.byteLength + redoEntry.after.byteLength + (redoEntry.instanceIndices?.byteLength ?? 0) + (redoEntry.instanceBefore?.byteLength ?? 0) + (redoEntry.instanceAfter?.byteLength ?? 0);
    redoStackRef.current = [];
    while (undoStackRef.current.length > HISTORY_LIMIT || historyBytesRef.current > HISTORY_MEMORY_LIMIT) {
      const removed = undoStackRef.current.shift();
      if (!removed) break;
      historyBytesRef.current -= removed.indices.byteLength + removed.before.byteLength + removed.after.byteLength + (removed.instanceIndices?.byteLength ?? 0) + (removed.instanceBefore?.byteLength ?? 0) + (removed.instanceAfter?.byteLength ?? 0);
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

  function finishPolygon(pointsToCommit: Point[] = polygonPoints, operation = "POLYGON") {
    if (!bitmap || pointsToCommit.length < 3) return;
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    if (!labels || !instanceIds) return;
    const label = classes.find((item) => item.id === activeClassId)?.value ?? 1;
    const previousInstances = instances;
    const instance = createInstance(label);
    const instanceChanges = new Map<number, number>();
    const minY = Math.max(0, Math.floor(Math.min(...pointsToCommit.map((point) => point.y))));
    const maxY = Math.min(bitmap.height - 1, Math.ceil(Math.max(...pointsToCommit.map((point) => point.y))));
    let changes: Map<number, number> | null = new Map();
    for (let y = minY; y <= maxY; y += 1) {
      const intervals = polygonRowIntervals(pointsToCommit, y, bitmap.width);
      for (const [left, right] of intervals) {
        for (let x = left; x <= right; x += 1) {
          const index = y * bitmap.width + x;
          if (labels[index] === label && instanceIds[index] === instance.value) continue;
          if (changes && !changes.has(index)) {
            if (changes.size >= MAX_STROKE_HISTORY_PIXELS) {
              changes.clear();
              instanceChanges.clear();
              changes = null;
              undoStackRef.current = [];
              redoStackRef.current = [];
              historyBytesRef.current = 0;
              setHistoryRevision((value) => value + 1);
            } else {
              changes.set(index, labels[index]);
            }
          }
          if (changes && !instanceChanges.has(index)) instanceChanges.set(index, instanceIds[index]);
          labels[index] = label;
          instanceIds[index] = instance.value;
        }
      }
    }
    const historyAvailable = changes !== null;
    const createdPolygon: PolygonAnnotation = { id: crypto.randomUUID(), classValue: label, instanceId: instance.id, points: pointsToCommit.map((point) => ({ ...point })) };
    const nextPolygons = [...polygonAnnotations, createdPolygon];
    commitHistory(historyAvailable ? changes : null, historyAvailable ? { before: polygonAnnotations, after: nextPolygons } : undefined, historyAvailable ? instanceChanges : null, { before: previousInstances, after: [...previousInstances, instance] });
    redrawMaskOverlay();
    setPolygonAnnotations(nextPolygons);
    setSelectedPolygonId(createdPolygon.id);
    const createdSelection = createPolygonSelection(createdPolygon, instance.value);
    selectedMaskRef.current = createdSelection;
    setSelectionRect(createdSelection?.bounds ?? null);
    setSelectionCount(createdSelection?.indices.length ?? 0);
    setPolygonPoints([]);
    setPolylinePoints([]);
    setShapePreview(null);
    setSaveMessage(historyAvailable ? `${operation} APPLIED · UNSAVED CHANGES` : `${operation} APPLIED · HISTORY RESET TO PROTECT MEMORY`);
  }

  function applyHistory(entry: HistoryEntry, direction: "undo" | "redo") {
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    if (!labels) return;
    const values = direction === "undo" ? entry.before : entry.after;
    for (let index = 0; index < entry.indices.length; index += 1) {
      labels[entry.indices[index]] = values[index];
    }
    const instanceValues = direction === "undo" ? entry.instanceBefore : entry.instanceAfter;
    if (instanceIds && entry.instanceIndices && instanceValues) {
      for (let index = 0; index < entry.instanceIndices.length; index += 1) instanceIds[entry.instanceIndices[index]] = instanceValues[index];
    }
    redrawMaskOverlay();
    setHasMaskContent(labels.some((value) => value !== 0));
    if (entry.polygonBefore && entry.polygonAfter) setPolygonAnnotations(direction === "undo" ? entry.polygonBefore : entry.polygonAfter);
    if (entry.instancesBefore && entry.instancesAfter) setInstances(direction === "undo" ? entry.instancesBefore : entry.instancesAfter);
    setSelectionRect(null);
    setSelectionPreview(null);
    selectedMaskRef.current = null;
    setSelectionCount(0);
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

  function normalizedRect(a: Point, b: Point): SelectionRect {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  }

  function clampedSourcePoint(clientX: number, clientY: number, canvas: HTMLCanvasElement): Point | null {
    const bounds = canvas.getBoundingClientRect();
    const rect = imageRect();
    if (!rect || !bitmap) return null;
    return {
      x: Math.min(bitmap.width, Math.max(0, (clientX - bounds.left - rect.x) / rect.scale)),
      y: Math.min(bitmap.height, Math.max(0, (clientY - bounds.top - rect.y) / rect.scale)),
    };
  }

  function createSelectionSnapshot(rectangle: SelectionRect): SelectionSnapshot | null {
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    if (!labels || !instanceIds || !bitmap) return null;
    const x0 = Math.max(0, Math.floor(Math.min(rectangle.x, rectangle.x + rectangle.width)));
    const y0 = Math.max(0, Math.floor(Math.min(rectangle.y, rectangle.y + rectangle.height)));
    const x1 = Math.min(bitmap.width, Math.ceil(Math.max(rectangle.x, rectangle.x + rectangle.width)));
    const y1 = Math.min(bitmap.height, Math.ceil(Math.max(rectangle.y, rectangle.y + rectangle.height)));
    let count = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) if (labels[y * bitmap.width + x] !== 0) count += 1;
    }
    if (!count || count > MAX_SELECTION_PIXELS) return null;
    const indices = new Uint32Array(count);
    const values = new Uint8Array(count);
    const instanceValues = new Uint32Array(count);
    let cursor = 0;
    let minX = bitmap.width, minY = bitmap.height, maxX = -1, maxY = -1;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const index = y * bitmap.width + x;
        const value = labels[index];
        if (value === 0) continue;
        indices[cursor] = index;
        values[cursor] = value;
        instanceValues[cursor] = instanceIds[index];
        cursor += 1;
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
    return { indices, values, instanceValues, bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } };
  }

  function createPolygonSelection(polygon: PolygonAnnotation, instanceValueOverride?: number): SelectionSnapshot | null {
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    const instanceValue = instanceValueOverride ?? instances.find((item) => item.id === polygon.instanceId)?.value ?? 0;
    if (!labels || !instanceIds || !bitmap || polygon.points.length < 3) return null;
    const minY = Math.max(0, Math.floor(Math.min(...polygon.points.map((point) => point.y))));
    const maxY = Math.min(bitmap.height - 1, Math.ceil(Math.max(...polygon.points.map((point) => point.y))));
    const indices: number[] = [];
    let minX = bitmap.width, maxX = -1, actualMinY = bitmap.height, actualMaxY = -1;
    for (let y = minY; y <= maxY; y += 1) {
      const intervals = polygonRowIntervals(polygon.points, y, bitmap.width);
      for (const [left, right] of intervals) {
        for (let x = left; x <= right; x += 1) {
          const index = y * bitmap.width + x;
          if (instanceValue ? instanceIds[index] !== instanceValue : labels[index] !== polygon.classValue) continue;
          indices.push(index);
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          actualMinY = Math.min(actualMinY, y); actualMaxY = Math.max(actualMaxY, y);
          if (indices.length > MAX_SELECTION_PIXELS) return null;
        }
      }
    }
    if (!indices.length) return null;
    const selected = Uint32Array.from(indices);
    const values = new Uint8Array(indices.length);
    const selectedInstances = new Uint32Array(indices.length);
    values.fill(polygon.classValue);
    selectedInstances.fill(instanceValue);
    return { indices: selected, values, instanceValues: selectedInstances, bounds: { x: minX, y: actualMinY, width: maxX - minX + 1, height: actualMaxY - actualMinY + 1 } };
  }

  function applyPolygonVertexEdit(polygonId: string, vertexIndex: number, point: Point) {
    const polygon = polygonAnnotations.find((item) => item.id === polygonId);
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    const instanceValue = instances.find((item) => item.id === polygon?.instanceId)?.value ?? 0;
    if (!polygon || !labels || !instanceIds || !bitmap || !polygon.points[vertexIndex]) return;
    const nextPoints = polygon.points.map((vertex, index) => index === vertexIndex ? { ...point } : { ...vertex });
    const nextPolygon = { ...polygon, points: nextPoints };
    const allX = [...polygon.points.map((vertex) => vertex.x), ...nextPoints.map((vertex) => vertex.x)];
    const allY = [...polygon.points.map((vertex) => vertex.y), ...nextPoints.map((vertex) => vertex.y)];
    const x0 = Math.max(0, Math.floor(Math.min(...allX)));
    const y0 = Math.max(0, Math.floor(Math.min(...allY)));
    const x1 = Math.min(bitmap.width, Math.ceil(Math.max(...allX)));
    const y1 = Math.min(bitmap.height, Math.ceil(Math.max(...allY)));
    const changes = new Map<number, number>();
    const instanceChanges = new Map<number, number>();
    let historyAvailable = true;
    for (let y = y0; y < y1; y += 1) {
      const oldIntervals = polygonRowIntervals(polygon.points, y, bitmap.width);
      const newIntervals = polygonRowIntervals(nextPoints, y, bitmap.width);
      let oldIntervalIndex = 0;
      let newIntervalIndex = 0;
      for (let x = x0; x < x1; x += 1) {
        while (oldIntervalIndex < oldIntervals.length && x > oldIntervals[oldIntervalIndex][1]) oldIntervalIndex += 1;
        while (newIntervalIndex < newIntervals.length && x > newIntervals[newIntervalIndex][1]) newIntervalIndex += 1;
        const wasInside = oldIntervalIndex < oldIntervals.length && x >= oldIntervals[oldIntervalIndex][0];
        const isInside = newIntervalIndex < newIntervals.length && x >= newIntervals[newIntervalIndex][0];
        const index = y * bitmap.width + x;
        const ownsPixel = instanceValue ? instanceIds[index] === instanceValue : labels[index] === polygon.classValue;
        const nextValue = wasInside && !isInside && ownsPixel
          ? 0
          : isInside && labels[index] === 0 ? polygon.classValue : labels[index];
        const nextInstanceValue = wasInside && !isInside && ownsPixel
          ? 0
          : isInside && labels[index] === 0 ? instanceValue : instanceIds[index];
        if (nextValue === labels[index] && nextInstanceValue === instanceIds[index]) continue;
        if (historyAvailable) {
          if (changes.size >= MAX_STROKE_HISTORY_PIXELS) {
            historyAvailable = false;
            changes.clear();
            instanceChanges.clear();
            undoStackRef.current = [];
            redoStackRef.current = [];
            historyBytesRef.current = 0;
            setHistoryRevision((value) => value + 1);
          } else {
            changes.set(index, labels[index]);
            instanceChanges.set(index, instanceIds[index]);
          }
        }
        labels[index] = nextValue;
        instanceIds[index] = nextInstanceValue;
      }
    }
    const nextPolygons = polygonAnnotations.map((item) => item.id === polygonId ? nextPolygon : item);
    commitHistory(historyAvailable ? changes : null, historyAvailable ? { before: polygonAnnotations, after: nextPolygons } : undefined, historyAvailable ? instanceChanges : null)
    redrawMaskOverlay();
    setPolygonAnnotations(nextPolygons);
    setSelectedPolygonId(polygonId);
    const snapshot = createPolygonSelection(nextPolygon);
    selectedMaskRef.current = snapshot;
    setSelectionRect(snapshot?.bounds ?? null);
    setSelectionCount(snapshot?.indices.length ?? 0);
    setSaveMessage(historyAvailable ? "POLYGON VERTEX UPDATED · UNSAVED CHANGES" : "POLYGON UPDATED · HISTORY RESET TO PROTECT MEMORY");
  }

  function createConnectedSelection(point: Point): SelectionSnapshot | null {
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    if (!labels || !instanceIds || !bitmap) return null;
    const startX = Math.floor(point.x);
    const startY = Math.floor(point.y);
    if (startX < 0 || startY < 0 || startX >= bitmap.width || startY >= bitmap.height) return null;
    const startIndex = startY * bitmap.width + startX;
    const targetValue = labels[startIndex];
    if (targetValue === 0) return null;

    // Queue one seed per unique horizontal run. This avoids allocating
    // visited/queued bitmaps proportional to the entire source image.
    const width = bitmap.width;
    const height = bitmap.height;
    const queue: number[] = [];
    const queuedRuns = new Set<number>();
    const runLengths: number[] = [];
    const runStarts: number[] = [];
    let firstRunX = startX;
    while (firstRunX > 0 && labels[startY * width + firstRunX - 1] === targetValue) firstRunX -= 1;
    const firstRunStart = startY * width + firstRunX;
    queue.push(firstRunStart);
    queuedRuns.add(firstRunStart);
    let head = 0;
    let selectedCount = 0;
    let minX = width, minY = height, maxX = -1, maxY = -1;

    while (head < queue.length) {
      const seed = queue[head++];
      const y = Math.floor(seed / width);
      const rowStart = y * width;
      const left = seed - rowStart;
      let right = left;
      while (right + 1 < width && labels[rowStart + right + 1] === targetValue) right += 1;

      const runLength = right - left + 1;
      runStarts.push(seed);
      runLengths.push(runLength);
      selectedCount += runLength;
      if (selectedCount > MAX_SELECTION_PIXELS) return null;
      minX = Math.min(minX, left);
      maxX = Math.max(maxX, right);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);

      // Adjacent rows are scanned with a one-pixel horizontal margin to
      // retain 8-connectivity. A run key prevents duplicate queue entries.
      for (const adjacentY of [y - 1, y + 1]) {
        if (adjacentY < 0 || adjacentY >= height) continue;
        const adjacentStart = adjacentY * width;
        const scanLeft = Math.max(0, left - 1);
        const scanRight = Math.min(width - 1, right + 1);
        let x = scanLeft;
        while (x <= scanRight) {
          if (labels[adjacentStart + x] !== targetValue) {
            x += 1;
            continue;
          }
          let runStartX = x;
          while (runStartX > 0 && labels[adjacentStart + runStartX - 1] === targetValue) runStartX -= 1;
          const runStart = adjacentStart + runStartX;
          if (!queuedRuns.has(runStart)) {
            queuedRuns.add(runStart);
            queue.push(runStart);
          }
          while (x <= scanRight && labels[adjacentStart + x] === targetValue) x += 1;
        }
      }
    }

    const indices = new Uint32Array(selectedCount);
    const values = new Uint8Array(selectedCount);
    const instanceValues = new Uint32Array(selectedCount);
    let cursor = 0;
    for (let run = 0; run < runStarts.length; run += 1) {
      const runStart = runStarts[run];
      const runLength = runLengths[run];
      for (let offset = 0; offset < runLength; offset += 1) {
        indices[cursor] = runStart + offset;
        values[cursor] = targetValue;
        instanceValues[cursor] = instanceIds[runStart + offset];
        cursor += 1;
      }
    }
    return { indices, values, instanceValues, bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } };
  }

  function deleteSelection() {
    const snapshot = selectedMaskRef.current;
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    if (!snapshot || !labels || !instanceIds || snapshot.indices.length === 0) return;
    const changes = new Map<number, number>();
    const instanceChanges = new Map<number, number>();
    for (const index of snapshot.indices) {
      if (labels[index] !== 0) changes.set(index, labels[index]);
      if (instanceIds[index] !== 0) instanceChanges.set(index, instanceIds[index]);
      labels[index] = 0;
      instanceIds[index] = 0;
    }
    const polygonBefore = selectedPolygonId ? polygonAnnotations : null;
    const polygonAfter = polygonBefore?.filter((polygon) => polygon.id !== selectedPolygonId);
    const removedInstance = selectedPolygonId ? polygonBefore?.find((polygon) => polygon.id === selectedPolygonId)?.instanceId : undefined;
    const nextInstances = removedInstance ? instances.filter((item) => item.id !== removedInstance) : instances;
    commitHistory(changes, polygonBefore && polygonAfter ? { before: polygonBefore, after: polygonAfter } : undefined, instanceChanges, removedInstance ? { before: instances, after: nextInstances } : undefined);
    if (polygonAfter) setPolygonAnnotations(polygonAfter);
    if (removedInstance) setInstances(nextInstances);
    setSelectedPolygonId(null);
    redrawMaskOverlay();
    selectedMaskRef.current = null;
    setSelectionRect(null);
    setSelectionPreview(null);
    setSelectionCount(0);
    setSaveMessage("SELECTION DELETED · UNSAVED CHANGES");
  }

  function applySelectionMove(snapshot: SelectionSnapshot, delta: Point) {
    const labels = labelsRef.current;
    const instanceIds = instanceIdsRef.current;
    if (!labels || !instanceIds || !bitmap) return;
    const dx = Math.round(delta.x);
    const dy = Math.round(delta.y);
    if (!dx && !dy) return;
    const changes = new Map<number, number>();
    const instanceChanges = new Map<number, number>();
    const destinationIndices = new Uint32Array(snapshot.indices.length);
    for (let cursor = 0; cursor < snapshot.indices.length; cursor += 1) {
      const sourceIndex = snapshot.indices[cursor];
      if (!changes.has(sourceIndex)) changes.set(sourceIndex, labels[sourceIndex]);
      if (!instanceChanges.has(sourceIndex)) instanceChanges.set(sourceIndex, instanceIds[sourceIndex]);
      const x = sourceIndex % bitmap.width;
      const y = Math.floor(sourceIndex / bitmap.width);
      const targetX = x + dx;
      const targetY = y + dy;
      if (targetX < 0 || targetY < 0 || targetX >= bitmap.width || targetY >= bitmap.height) {
        destinationIndices[cursor] = 0xffffffff;
        continue;
      }
      const targetIndex = targetY * bitmap.width + targetX;
      destinationIndices[cursor] = targetIndex;
      if (!changes.has(targetIndex)) changes.set(targetIndex, labels[targetIndex]);
      if (!instanceChanges.has(targetIndex)) instanceChanges.set(targetIndex, instanceIds[targetIndex]);
    }
    for (const sourceIndex of snapshot.indices) { labels[sourceIndex] = 0; instanceIds[sourceIndex] = 0; }
    for (let cursor = 0; cursor < destinationIndices.length; cursor += 1) {
      const targetIndex = destinationIndices[cursor];
      if (targetIndex !== 0xffffffff) { labels[targetIndex] = snapshot.values[cursor]; instanceIds[targetIndex] = snapshot.instanceValues[cursor]; }
    }
    const polygonBefore = selectedPolygonId ? polygonAnnotations : null;
    const polygonAfter = polygonBefore?.map((polygon) => polygon.id === selectedPolygonId
      ? { ...polygon, points: polygon.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) }
      : polygon);
    commitHistory(changes, polygonBefore && polygonAfter ? { before: polygonBefore, after: polygonAfter } : undefined, instanceChanges);
    if (polygonAfter) setPolygonAnnotations(polygonAfter);
    redrawMaskOverlay();
    const movedIndices: number[] = [];
    const movedValues: number[] = [];
    const movedInstanceValues: number[] = [];
    for (let cursor = 0; cursor < destinationIndices.length; cursor += 1) {
      if (destinationIndices[cursor] === 0xffffffff) continue;
      movedIndices.push(destinationIndices[cursor]);
      movedValues.push(snapshot.values[cursor]);
      movedInstanceValues.push(snapshot.instanceValues[cursor]);
    }
    const nextBounds = {
      x: Math.max(0, Math.min(bitmap.width, snapshot.bounds.x + dx)),
      y: Math.max(0, Math.min(bitmap.height, snapshot.bounds.y + dy)),
      width: Math.min(snapshot.bounds.width, bitmap.width - Math.max(0, Math.min(bitmap.width, snapshot.bounds.x + dx))),
      height: Math.min(snapshot.bounds.height, bitmap.height - Math.max(0, Math.min(bitmap.height, snapshot.bounds.y + dy))),
    };
    selectedMaskRef.current = { indices: Uint32Array.from(movedIndices), values: Uint8Array.from(movedValues), instanceValues: Uint32Array.from(movedInstanceValues), bounds: nextBounds };
    setSelectionRect(nextBounds);
    setSelectionCount(movedIndices.length);
    setSelectionPreview(null);
    setSaveMessage("UNSAVED CHANGES");
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    const canvas = event.currentTarget;
    canvas.setPointerCapture(event.pointerId);
    activePointersRef.current.set(event.pointerId, { point: { x: event.clientX, y: event.clientY }, pointerType: event.pointerType });
    const touchPointers = [...activePointersRef.current.values()].filter((pointer) => pointer.pointerType === "touch");
    if (touchPointers.length >= 2) {
      // A second finger means this is a gesture, not a paint stroke. Restore
      // any first-finger brush stamps so pinch-to-zoom never leaves stray dots.
      const pendingChanges = strokeChangesRef.current;
      const labels = labelsRef.current;
      if (pendingChanges && labels) {
        for (const [index, previous] of pendingChanges) labels[index] = previous;
        const pendingInstanceChanges = strokeInstanceChangesRef.current;
        const instanceIds = instanceIdsRef.current;
        if (pendingInstanceChanges && instanceIds) for (const [index, previous] of pendingInstanceChanges) instanceIds[index] = previous;
        redrawMaskOverlay();
      }
      strokeRef.current = null;
      strokeChangesRef.current = null;
      strokeInstanceChangesRef.current = null;
      dragRef.current = null;
      selectionDragRef.current = null;
      setPolygonVertexPreview(null);
      setSelectionPreview(null);
      const first = touchPointers[0].point;
      const second = touchPointers[1].point;
      const firstLocal = localPoint(first.x, first.y, canvas);
      const secondLocal = localPoint(second.x, second.y, canvas);
      const midpoint = { x: (firstLocal.x + secondLocal.x) / 2, y: (firstLocal.y + secondLocal.y) / 2 };
      pinchRef.current = {
        distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
        zoom,
        offset,
        midpoint,
      };
      return;
    }
    const point = localPoint(event.clientX, event.clientY, canvas);
    if (tool === "polygon") {
      const source = sourcePointAt(event.clientX, event.clientY, canvas);
      if (source) setPolygonPoints((points) => points.length < 4096 ? [...points, source] : points);
      return;
    }
    if (tool === "polyline") {
      const source = sourcePointAt(event.clientX, event.clientY, canvas);
      if (source) setPolylinePoints((points) => points.length < 4096 ? [...points, source] : points);
      return;
    }
    if (["rectangle", "circle", "ellipse"].includes(tool)) {
      const source = sourcePointAt(event.clientX, event.clientY, canvas);
      if (source) {
        shapeDraftRef.current = { pointerId: event.pointerId, tool, start: source, current: source };
        setShapePreview({ tool, start: source, end: source });
      }
      return;
    }
    if (tool === "point") {
      const source = sourcePointAt(event.clientX, event.clientY, canvas);
      if (source) finishPolygon(geometryPoints("point", source, source), "POINT");
      return;
    }
    if (tool === "pan") {
      dragRef.current = { pointerId: event.pointerId, start: point, offset };
      return;
    }
    const sourcePoint = sourcePointAt(event.clientX, event.clientY, canvas);
    if (!sourcePoint) return;
    if (tool === "select") {
      const selectedPolygon = polygonAnnotations.find((polygon) => polygon.id === selectedPolygonId);
      const rect = imageRect();
      if (selectedPolygon && rect) {
        const tolerance = Math.max(2, 10 / rect.scale);
        let nearest = -1;
        let nearestDistance = tolerance;
        selectedPolygon.points.forEach((vertex, index) => {
          const distance = Math.hypot(vertex.x - sourcePoint.x, vertex.y - sourcePoint.y);
          if (distance <= nearestDistance) { nearest = index; nearestDistance = distance; }
        });
        if (nearest >= 0) {
          selectionDragRef.current = { pointerId: event.pointerId, mode: "vertex", start: sourcePoint, origin: selectedMaskRef.current?.bounds ?? { x: 0, y: 0, width: 0, height: 0 }, polygonId: selectedPolygon.id, vertexIndex: nearest, currentPoint: sourcePoint };
          setPolygonVertexPreview({ polygonId: selectedPolygon.id, vertexIndex: nearest, point: sourcePoint });
          return;
        }
      }
      const labels = labelsRef.current;
      const pixelX = Math.floor(sourcePoint.x);
      const pixelY = Math.floor(sourcePoint.y);
      const pixelIndex = labels && bitmap ? pixelY * bitmap.width + pixelX : -1;
      const currentSelection = selectedMaskRef.current;
      let clickedSelectedPixel = false;
      if (currentSelection && pixelIndex >= 0) {
        for (const index of currentSelection.indices) {
          if (index === pixelIndex) { clickedSelectedPixel = true; break; }
        }
      }
      if (clickedSelectedPixel && currentSelection) {
        selectionDragRef.current = { pointerId: event.pointerId, mode: "move", start: sourcePoint, origin: currentSelection.bounds, snapshot: currentSelection, preview: { x: 0, y: 0 } };
        setSelectionPreview({ x: 0, y: 0 });
        return;
      }
      const activePolygon = [...polygonAnnotations].reverse().find((polygon) => pointInPolygon(sourcePoint, polygon.points));
      if (activePolygon) {
        const snapshot = createPolygonSelection(activePolygon);
        if (snapshot) {
          setSelectedPolygonId(activePolygon.id);
          selectedMaskRef.current = snapshot;
          setSelectionRect(snapshot.bounds);
          setSelectionCount(snapshot.indices.length);
          setSelectionPreview({ x: 0, y: 0 });
          // Select and begin a potential body drag in the same pointer gesture.
          // A click simply leaves the polygon selected; moving the pointer moves it.
          selectionDragRef.current = {
            pointerId: event.pointerId,
            mode: "move",
            start: sourcePoint,
            origin: snapshot.bounds,
            snapshot,
            preview: { x: 0, y: 0 },
          };
          setSaveMessage("POLYGON SELECTED · DRAG BODY TO MOVE OR DRAG A NODE TO RESHAPE");
          return;
        }
      }
      if (labels && pixelIndex >= 0 && labels[pixelIndex] !== 0) {
        const snapshot = createConnectedSelection(sourcePoint);
        if (!snapshot) {
          setSaveMessage("OBJECT TOO LARGE TO SELECT · USE MARQUEE SELECTION");
          return;
        }
        setSelectedPolygonId(null);
        selectedMaskRef.current = snapshot;
        setSelectionRect(snapshot.bounds);
        setSelectionCount(snapshot.indices.length);
        setSelectionPreview(null);
        setSaveMessage(`SELECTED ${snapshot.indices.length.toLocaleString()} MASK PIXELS · DRAG TO MOVE`);
        return;
      }
      selectedMaskRef.current = null;
      setSelectedPolygonId(null);
      setPolygonVertexPreview(null);
      setSelectionCount(0);
      const startRect = { x: sourcePoint.x, y: sourcePoint.y, width: 0, height: 0 };
      selectionDragRef.current = { pointerId: event.pointerId, mode: "marquee", start: sourcePoint, origin: startRect, currentRect: startRect };
      setSelectionRect(startRect);
      setSelectionPreview(null);
      return;
    }
    setSelectionRect(null);
    setSelectionPreview(null);
    selectedMaskRef.current = null;
    setSelectionCount(0);
    strokeChangesRef.current = new Map();
    strokeInstanceChangesRef.current = new Map();
    strokeRef.current = { pointerId: event.pointerId, last: sourcePoint };
    paintSegment(sourcePoint, sourcePoint);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget;
    activePointersRef.current.set(event.pointerId, { point: { x: event.clientX, y: event.clientY }, pointerType: event.pointerType });
    const touchPointers = [...activePointersRef.current.values()].filter((pointer) => pointer.pointerType === "touch");
    const point = localPoint(event.clientX, event.clientY, canvas);
    setCursor(point);
    if (pinchRef.current && touchPointers.length >= 2) {
      const first = touchPointers[0].point;
      const second = touchPointers[1].point;
      const firstLocal = localPoint(first.x, first.y, canvas);
      const secondLocal = localPoint(second.x, second.y, canvas);
      const midpoint = { x: (firstLocal.x + secondLocal.x) / 2, y: (firstLocal.y + secondLocal.y) / 2 };
      const pinch = pinchRef.current;
      const distance = Math.max(1, Math.hypot(first.x - second.x, first.y - second.y));
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.zoom * distance / pinch.distance));
      const ratio = nextZoom / pinch.zoom;
      setOffset({
        x: midpoint.x - viewport.width / 2 - (pinch.midpoint.x - viewport.width / 2 - pinch.offset.x) * ratio,
        y: midpoint.y - viewport.height / 2 - (pinch.midpoint.y - viewport.height / 2 - pinch.offset.y) * ratio,
      });
      setZoom(nextZoom);
      return;
    }
    const shapeDraft = shapeDraftRef.current;
    if (shapeDraft?.pointerId === event.pointerId) {
      const source = clampedSourcePoint(event.clientX, event.clientY, canvas);
      if (source) {
        shapeDraft.current = source;
        setShapePreview({ tool: shapeDraft.tool, start: shapeDraft.start, end: source });
      }
      return;
    }
    const shapeDraft = shapeDraftRef.current;
    if (shapeDraft?.pointerId === event.pointerId) {
      shapeDraftRef.current = null;
      const points = geometryPoints(shapeDraft.tool, shapeDraft.start, shapeDraft.current);
      setShapePreview(null);
      if (points.length >= 3) finishPolygon(points, shapeDraft.tool.toUpperCase());
    }
    const selectionDrag = selectionDragRef.current;
    if (selectionDrag?.pointerId === event.pointerId) {
      const source = clampedSourcePoint(event.clientX, event.clientY, canvas);
      if (!source) return;
      if (selectionDrag.mode === "vertex") {
        selectionDrag.currentPoint = source;
        if (selectionDrag.polygonId && selectionDrag.vertexIndex !== undefined) {
          setPolygonVertexPreview({ polygonId: selectionDrag.polygonId, vertexIndex: selectionDrag.vertexIndex, point: source });
        }
      } else if (selectionDrag.mode === "marquee") {
        const nextRect = normalizedRect(selectionDrag.start, source);
        selectionDrag.currentRect = nextRect;
        setSelectionRect(nextRect);
      } else {
        const delta = { x: source.x - selectionDrag.start.x, y: source.y - selectionDrag.start.y };
        selectionDrag.preview = delta;
        setSelectionPreview(delta);
      }
      return;
    }
    const drag = dragRef.current;
    if (drag?.pointerId === event.pointerId) {
      setOffset({ x: drag.offset.x + point.x - drag.start.x, y: drag.offset.y + point.y - drag.start.y });
      return;
    }
    const stroke = strokeRef.current;
    if (stroke?.pointerId === event.pointerId) {
      const sourcePoint = sourcePointAt(event.clientX, event.clientY, canvas);
      if (!sourcePoint) {
        strokeRef.current = null;
        commitHistory(strokeChangesRef.current, undefined, strokeInstanceChangesRef.current);
        strokeChangesRef.current = null;
        strokeInstanceChangesRef.current = null;
        return;
      }
      paintSegment(stroke.last, sourcePoint);
      strokeRef.current = { ...stroke, last: sourcePoint };
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    activePointersRef.current.delete(event.pointerId);
    if (pinchRef.current) pinchRef.current = null;
    const selectionDrag = selectionDragRef.current;
    if (selectionDrag?.pointerId === event.pointerId) {
      if (selectionDrag.mode === "vertex" && selectionDrag.polygonId && selectionDrag.vertexIndex !== undefined && selectionDrag.currentPoint) {
        applyPolygonVertexEdit(selectionDrag.polygonId, selectionDrag.vertexIndex, selectionDrag.currentPoint);
        setPolygonVertexPreview(null);
      } else if (selectionDrag.mode === "move" && selectionDrag.snapshot && selectionDrag.preview) {
        applySelectionMove(selectionDrag.snapshot, selectionDrag.preview);
      } else if (selectionDrag.mode === "marquee" && selectionDrag.currentRect) {
        const snapshot = createSelectionSnapshot(selectionDrag.currentRect);
        if (snapshot) {
          selectedMaskRef.current = snapshot;
          setSelectionRect(snapshot.bounds);
          setSelectionCount(snapshot.indices.length);
          setSaveMessage(`SELECTED ${snapshot.indices.length.toLocaleString()} MASK PIXELS · DRAG INSIDE TO MOVE`);
        } else {
          selectedMaskRef.current = null;
          setSelectionRect(null);
          setSelectionCount(0);
          setSaveMessage("NO ANNOTATED PIXELS IN SELECTION");
        }
      }
      selectionDragRef.current = null;
      setSelectionPreview(null);
    }
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
    if (strokeRef.current?.pointerId === event.pointerId) {
      strokeRef.current = null;
      commitHistory(strokeChangesRef.current, undefined, strokeInstanceChangesRef.current);
      strokeChangesRef.current = null;
      strokeInstanceChangesRef.current = null;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function handleWheel(event: ReactWheelEvent<HTMLCanvasElement>) {
    event.preventDefault();
    const point = localPoint(event.clientX, event.clientY, event.currentTarget);
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018));
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    const ratio = next / zoom;
    setOffset((currentOffset) => ({
      x: (point.x - viewport.width / 2) * (1 - ratio) + currentOffset.x * ratio,
      y: (point.y - viewport.height / 2) * (1 - ratio) + currentOffset.y * ratio,
    }));
    setZoom(next);
  }

  function zoomBy(factor: number) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    const ratio = next / zoom;
    setOffset((currentOffset) => ({
      x: currentOffset.x * ratio,
      y: currentOffset.y * ratio,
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
    const instanceIds = instanceIdsRef.current;
    if (!labels || !instanceIds) return;
    let changedCount = 0;
    for (let index = 0; index < labels.length; index += 1) if (labels[index] !== 0 || instanceIds[index] !== 0) changedCount += 1;
    if (changedCount * 18 <= HISTORY_MEMORY_LIMIT) {
      const indices = new Uint32Array(changedCount);
      const before = new Uint8Array(changedCount);
      const after = new Uint8Array(changedCount);
      const instanceIndices = new Uint32Array(changedCount);
      const instanceBefore = new Uint32Array(changedCount);
      const instanceAfter = new Uint32Array(changedCount);
      let cursor = 0;
      for (let index = 0; index < labels.length; index += 1) {
        if (labels[index] === 0 && instanceIds[index] === 0) continue;
        indices[cursor] = index;
        before[cursor] = labels[index];
        instanceIndices[cursor] = index;
        instanceBefore[cursor] = instanceIds[index];
        cursor += 1;
      }
      const polygonBefore = polygonAnnotations;
      const entry: HistoryEntry = {
        indices, before, after, instanceIndices, instanceBefore, instanceAfter,
        instancesBefore: instances,
        instancesAfter: [],
        polygonBefore,
        polygonAfter: [],
      };
      undoStackRef.current.push(entry);
      historyBytesRef.current += indices.byteLength + before.byteLength + after.byteLength + instanceIndices.byteLength + instanceBefore.byteLength + instanceAfter.byteLength;
      for (const redoEntry of redoStackRef.current) historyBytesRef.current -= redoEntry.indices.byteLength + redoEntry.before.byteLength + redoEntry.after.byteLength + (redoEntry.instanceIndices?.byteLength ?? 0) + (redoEntry.instanceBefore?.byteLength ?? 0) + (redoEntry.instanceAfter?.byteLength ?? 0);
      redoStackRef.current = [];
      while (undoStackRef.current.length > HISTORY_LIMIT || historyBytesRef.current > HISTORY_MEMORY_LIMIT) {
        const removed = undoStackRef.current.shift();
        if (!removed) break;
        historyBytesRef.current -= removed.indices.byteLength + removed.before.byteLength + removed.after.byteLength + (removed.instanceIndices?.byteLength ?? 0) + (removed.instanceBefore?.byteLength ?? 0) + (removed.instanceAfter?.byteLength ?? 0);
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
    selectedMaskRef.current = null;
    setSelectionRect(null);
    setSelectionPreview(null);
    setSelectionCount(0);
    labels.fill(0);
    setHasMaskContent(false);
    instanceIds.fill(0);
    setInstances([]);
    setPolygonAnnotations([]);
    setSelectedPolygonId(null);
    const context = maskCanvasRef.current?.getContext("2d");
    context?.clearRect(0, 0, bitmap?.width ?? 0, bitmap?.height ?? 0);
    setMaskRevision((value) => value + 1);
    setSaveMessage(changedCount * 18 <= HISTORY_MEMORY_LIMIT ? "UNSAVED CHANGES" : "CLEARED · HISTORY RESET TO PROTECT MEMORY");
  }

  async function handleSave() {
    const labels = labelsRef.current;
    if (!bitmap || !labels || !instanceIdsRef.current || isSaving) return;
    setIsSaving(true);
    try {
      const record: AnnotationRecord = {
        id: image.id,
        imageId: image.id,
        width: bitmap.width,
        height: bitmap.height,
        classes,
        instances,
        instanceMask: (() => { const buffer = new ArrayBuffer(instanceIdsRef.current?.byteLength ?? 0); if (instanceIdsRef.current) new Uint32Array(buffer).set(instanceIdsRef.current); return buffer; })(),
        polygons: polygonAnnotations,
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

  useEffect(() => {
    function handleEditorShortcut(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) return;
      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
        return;
      }
      if (modifier && key === "y") { event.preventDefault(); redo(); return; }
      if (modifier && key === "s") { event.preventDefault(); void handleSave(); return; }
      if (modifier || event.altKey) return;
      if ((key === "delete" || key === "backspace") && selectedMaskRef.current) {
        event.preventDefault();
        deleteSelection();
        return;
      }
      if (["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key) && selectedMaskRef.current) {
        event.preventDefault();
        const distance = event.shiftKey ? 10 : 1;
        const delta = {
          x: key === "arrowleft" ? -distance : key === "arrowright" ? distance : 0,
          y: key === "arrowup" ? -distance : key === "arrowdown" ? distance : 0,
        };
        applySelectionMove(selectedMaskRef.current, delta);
        return;
      }
      if (key === "escape") {
        if (polygonPoints.length) setPolygonPoints([]);
        else if (polylinePoints.length) setPolylinePoints([]);
        else { setShapePreview(null); shapeDraftRef.current = null; setSelectionRect(null); setSelectionPreview(null); selectionDragRef.current = null; }
        return;
      }
      if (key === "enter" && tool === "polygon") { event.preventDefault(); finishPolygon(); return; }
      if (key === "enter" && tool === "polyline") { event.preventDefault(); finishPolygon(polylineOutline(polylinePoints), "POLYLINE"); return; }
      if (event.repeat) return;
      if (key === "v") setTool("pan");
      else if (key === "s") setTool("select");
      else if (key === "l") { setTool("polyline"); setPolylinePoints([]); }
      else if (key === "p") { setTool("polygon"); setPolygonPoints([]); }
      else if (key === "r") setTool("rectangle");
      else if (key === "c") setTool("circle");
      else if (key === "o") setTool("ellipse");
      else if (key === ".") setTool("point");
      else if (key === "m") setShowMask((value) => !value);
      else if (key === "+" || key === "=") zoomBy(1.2);
      else if (key === "-") zoomBy(1 / 1.2);
      else if (key === "0") resetView();
      else if (key === "[") setBrushSize((value) => Math.max(1, value - 2));
      else if (key === "]") setBrushSize((value) => Math.min(160, value + 2));
    }
    window.addEventListener("keydown", handleEditorShortcut);
    return () => window.removeEventListener("keydown", handleEditorShortcut);
  }, [polygonPoints, polylinePoints, polygonAnnotations, selectedPolygonId, tool, zoom, viewport, selectionRect, selectionPreview, classes, activeClassId, bitmap, isSaving, showMask, image.id]);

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
      <div className="studio-toolbar studio-commandbar">
        <div className="studio-command-group">
          <button className="studio-tool-button" onClick={undo} disabled={undoStackRef.current.length === 0} title="Undo (Ctrl/⌘+Z)" aria-label="Undo"><Undo2 size={14} /> Undo</button>
          <button className="studio-tool-button" onClick={redo} disabled={redoStackRef.current.length === 0} title="Redo (Ctrl/⌘+Shift+Z)" aria-label="Redo"><Redo2 size={14} /> Redo</button>
          <span className="studio-command-divider" />
          <button className="studio-tool-button" onClick={() => setShowMask((value) => !value)} disabled={!bitmap || !hasMaskContent} aria-pressed={showMask} title={showMask ? "Hide mask overlay (M)" : "Show mask overlay (M)"}>{showMask ? <Eye size={14} /> : <EyeOff size={14} />}{showMask ? "Hide mask" : "Show mask"}</button>
          <button className="studio-tool-button" onClick={deleteSelection} disabled={selectionCount === 0} title="Delete selected mask (Delete / Backspace)"><Trash2 size={14} /> Delete selected</button>
          <button className="studio-tool-button studio-clear-mask" onClick={clearMask} disabled={!bitmap || !hasMaskContent} title="Clear all annotations"><Trash2 size={14} /> Clear mask</button>
        </div>
        <span className="studio-mask-format" title={`History revision ${historyRevision}; retained history is capped at 32 MB`}>HISTORY · {undoStackRef.current.length} UNDO · {redoStackRef.current.length} REDO{selectionCount > 0 ? ` · ${selectionCount.toLocaleString()} SELECTED` : ""}</span>
      </div>
      <div className="studio-editor-body">
        <div className="studio-viewport" ref={viewportRef}>
          <nav className="studio-tool-dock" aria-label="Annotation tools">
            <button className={tool === "select" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("select"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); }} aria-label="Select and move" aria-pressed={tool === "select"} title="Select and move (S)"><MousePointer2 size={16} /></button>
            <button className={tool === "pan" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("pan"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); setSelectedPolygonId(null); setPolygonVertexPreview(null); }} aria-label="Pan canvas" aria-pressed={tool === "pan"} title="Pan canvas (V)"><Hand size={16} /></button>
            <button className={tool === "polyline" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("polyline"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); setSelectedPolygonId(null); setPolygonVertexPreview(null); }} aria-label="Polyline" aria-pressed={tool === "polyline"} title="Polyline (L)"><Spline size={16} /></button>
            <button className={tool === "polygon" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("polygon"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); setSelectedPolygonId(null); setPolygonVertexPreview(null); }} aria-label="Polygon" aria-pressed={tool === "polygon"} title="Polygon (P)"><Pentagon size={16} /></button>
            <button className={tool === "rectangle" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("rectangle"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); setSelectedPolygonId(null); }} aria-label="Rectangle" aria-pressed={tool === "rectangle"} title="Rectangle (R)"><Square size={16} /></button>
            <button className={tool === "circle" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("circle"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); setSelectedPolygonId(null); }} aria-label="Circle" aria-pressed={tool === "circle"} title="Circle (C)"><Circle size={16} /></button>
            <button className={tool === "ellipse" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("ellipse"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); setSelectedPolygonId(null); }} aria-label="Ellipse" aria-pressed={tool === "ellipse"} title="Ellipse (O)"><CircleDashed size={16} /></button>
            <button className={tool === "point" ? "studio-dock-button active" : "studio-dock-button"} onClick={() => { setTool("point"); setPolygonPoints([]); setPolylinePoints([]); setShapePreview(null); setSelectedPolygonId(null); }} aria-label="Point" aria-pressed={tool === "point"} title="Point (.)"><Dot size={16} /></button>
            {(tool === "polygon" || tool === "polyline") && <div className="studio-dock-polygon-actions">
              <span>{tool === "polygon" ? polygonPoints.length : polylinePoints.length}/4096</span>
              <button onClick={() => { setPolygonPoints([]); setPolylinePoints([]); }} disabled={tool === "polygon" ? polygonPoints.length === 0 : polylinePoints.length === 0} title="Cancel drawing">×</button>
              <button onClick={() => tool === "polygon" ? finishPolygon() : finishPolygon(polylineOutline(polylinePoints), "POLYLINE")} disabled={tool === "polygon" ? polygonPoints.length < 3 : polylinePoints.length < 2} title="Finish drawing">✓</button>
            </div>}
          </nav>
          <div className="studio-zoom-controls" aria-label="Canvas zoom controls">
            <button aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value / 1.2))} title="Zoom out"><Minus size={14} /></button>
            <span title="Mouse wheel / pinch to zoom · + / − keys">{Math.round(zoom * 100)}%</span>
            <button aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value * 1.2))} title="Zoom in"><Plus size={14} /></button>
            <button aria-label="Reset view" onClick={resetView} title="Fit image to canvas (0)"><RotateCcw size={13} /></button>
          </div>
          {loading && <div className="studio-state">Loading original image and annotation…</div>}
          {error && <div className="studio-state studio-error">{error}</div>}
          <canvas
            ref={canvasRef}
            className={bitmap ? `studio-canvas tool-${tool}` : "studio-canvas is-hidden"}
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
          {instances.length > 0 && <div className="instance-list"><span className="section-kicker">OBJECT INSTANCES</span>{instances.map((instance) => { const instanceClass = classes.find((item) => item.value === instance.classValue); return <button key={instance.id} className={selectedPolygonId === polygonAnnotations.find((polygon) => polygon.instanceId === instance.id)?.id ? "class-item active" : "class-item"} onClick={() => { const polygon = polygonAnnotations.find((item) => item.instanceId === instance.id); if (!polygon) return; const snapshot = createPolygonSelection(polygon); setTool("select"); setSelectedPolygonId(polygon.id); selectedMaskRef.current = snapshot; setSelectionRect(snapshot?.bounds ?? null); setSelectionCount(snapshot?.indices.length ?? 0); }}><span className="class-swatch" style={{ backgroundColor: instanceClass?.color ?? "#ff7048" }} /><span>{instance.name}</span><span className="class-selected">{instanceClass?.name ?? "Object"}</span></button>; })}</div>}
          <form className="class-add-form" onSubmit={(event) => { event.preventDefault(); addClass(); }}><input value={className} onChange={(event) => setClassName(event.target.value)} placeholder="New class name" aria-label="New class name" maxLength={32} /><button type="submit" disabled={!className.trim() || classes.length >= 255 || classes.some((item) => item.name.toLowerCase() === className.trim().toLowerCase())}>Add</button></form>
          <p className="class-panel-hint">Choose a class and paint. In Select mode, click a painted region to select it; drag the selected mask to move it, use arrow keys to nudge (Shift + arrow for 10 px), or press Delete to remove it. Click a polygon to reveal its nodes, then drag any node to reshape it. Drag on empty canvas to select a marquee. Each pixel stores one integer label; polygon geometry is saved separately and the original image remains read-only.</p>
          <div className="class-panel-footer"><span>MASK STORAGE</span><strong>UINT8 · {bitmap ? `${bitmap.width} × ${bitmap.height}` : "—"}</strong></div>
        </aside>
      </div>
      <footer className="studio-statusbar">
        <span>{bitmap ? "SOURCE IMAGE · READ ONLY" : "SOURCE IMAGE"}</span>
        <span>{sourcePoint ? `X ${Math.floor(sourcePoint.x)} · Y ${Math.floor(sourcePoint.y)}` : "X — · Y —"}</span>
        <span title="Shortcuts: V pan · S select · B brush · E eraser · P polygon · M mask · Ctrl/⌘+Z undo · Ctrl/⌘+S save">{saveMessage}</span>
      </footer>
      <div className="studio-next-step">CANVAS SHORTCUTS <span>—</span> V PAN · S SELECT/MOVE · DELETE SELECTED · ARROWS NUDGE · B BRUSH · E ERASER · P POLYGON · M MASK · +/− ZOOM · 0 RESET · CTRL/⌘+Z UNDO · CTRL/⌘+S SAVE</div>
    </section>
  );
}
