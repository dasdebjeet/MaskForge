import {
  getVectorBounds,
  type VectorAnnotation,
  type VectorGeometry,
  type VectorPoint,
  type VectorBounds,
} from "./vectorGeometry";

// Geometry objects are immutable between edits, so their bounds can be reused
// across pointer-down hit tests instead of rebuilding polygon coordinate arrays.
const boundsCache = new WeakMap<VectorGeometry, VectorBounds>();
function getCachedBounds(geometry: VectorGeometry): VectorBounds {
  const cached = boundsCache.get(geometry);
  if (cached) return cached;
  const bounds = getVectorBounds(geometry);
  boundsCache.set(geometry, bounds);
  return bounds;
}

const distanceToSegment = (point: VectorPoint, start: VectorPoint, end: VectorPoint) => {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
};

function pointInPolygon(point: VectorPoint, vertices: VectorPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i];
    const b = vertices[j];
    if ((a.y > point.y) !== (b.y > point.y)
      && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function hitTestVectorGeometry(geometry: VectorGeometry, point: VectorPoint, tolerance = 5): boolean {
  switch (geometry.type) {
    case "point":
    case "circle":
      return Math.hypot(point.x - geometry.center.x, point.y - geometry.center.y) <= geometry.radius + tolerance;
    case "ellipse": {
      const angle = -(geometry.rotation ?? 0);
      const dx = point.x - geometry.center.x;
      const dy = point.y - geometry.center.y;
      const x = dx * Math.cos(angle) - dy * Math.sin(angle);
      const y = dx * Math.sin(angle) + dy * Math.cos(angle);
      const normalized = (x / geometry.radiusX) ** 2 + (y / geometry.radiusY) ** 2;
      return normalized <= 1 + tolerance / Math.max(geometry.radiusX, geometry.radiusY);
    }
    case "rectangle": {
      const left = Math.min(geometry.x, geometry.x + geometry.width);
      const right = Math.max(geometry.x, geometry.x + geometry.width);
      const top = Math.min(geometry.y, geometry.y + geometry.height);
      const bottom = Math.max(geometry.y, geometry.y + geometry.height);
      return point.x >= left - tolerance && point.x <= right + tolerance
        && point.y >= top - tolerance && point.y <= bottom + tolerance;
    }
    case "polygon":
      return pointInPolygon(point, geometry.points)
        || geometry.points.some((vertex, index) => distanceToSegment(point, vertex, geometry.points[(index + 1) % geometry.points.length]) <= tolerance);
    case "line":
      return geometry.points.slice(1).some((vertex, index) =>
        distanceToSegment(point, geometry.points[index], vertex) <= tolerance + geometry.strokeWidth / 2);
  }
}

export function findTopmostVectorAt(
  annotations: VectorAnnotation[],
  point: VectorPoint,
  tolerance = 5,
): VectorAnnotation | undefined {
  for (let index = annotations.length - 1; index >= 0; index -= 1) {
    const annotation = annotations[index];
    const bounds = getCachedBounds(annotation.geometry);
    if (point.x < bounds.x - tolerance || point.x > bounds.x + bounds.width + tolerance
      || point.y < bounds.y - tolerance || point.y > bounds.y + bounds.height + tolerance) continue;
    if (hitTestVectorGeometry(annotation.geometry, point, tolerance)) return annotation;
  }
  return undefined;
}

export function moveVectorVertex(
  annotation: VectorAnnotation,
  vertexIndex: number,
  point: VectorPoint,
): VectorAnnotation {
  const geometry = annotation.geometry;
  if (geometry.type !== "polygon" && geometry.type !== "line") return annotation;
  if (!geometry.points[vertexIndex]) return annotation;
  return {
    ...annotation,
    geometry: { ...geometry, points: geometry.points.map((vertex, index) =>
      index === vertexIndex ? { ...point } : { ...vertex }) },
    updatedAt: Date.now(),
  };
}

/**
 * Explicit export boundary: raster buffers are generated on demand from vector
 * objects and are never retained as the editor's working state.
 * Later annotations win where geometries overlap.
 */
export function rasterizeVectorAnnotations(
  annotations: VectorAnnotation[],
  width: number,
  height: number,
): { semanticMask: Uint8Array; instanceMask: Uint32Array; instanceValues: Map<string, number> } {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("Export dimensions must be positive integers.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser could not create an export surface.");
  const semanticMask = new Uint8Array(width * height);
  const instanceMask = new Uint32Array(width * height);
  const instanceValues = new Map<string, number>();

  for (const annotation of annotations) {
    const geometry = annotation.geometry;
    const bounds = getVectorBounds(geometry);
    const x0 = Math.max(0, Math.floor(bounds.x - 1));
    const y0 = Math.max(0, Math.floor(bounds.y - 1));
    const x1 = Math.min(width, Math.ceil(bounds.x + bounds.width + 1));
    const y1 = Math.min(height, Math.ceil(bounds.y + bounds.height + 1));
    const regionWidth = x1 - x0;
    const regionHeight = y1 - y0;
    if (regionWidth <= 0 || regionHeight <= 0) continue;
    context.clearRect(x0, y0, regionWidth, regionHeight);
    context.beginPath();
    switch (geometry.type) {
      case "point":
      case "circle":
        context.arc(geometry.center.x, geometry.center.y, geometry.radius, 0, Math.PI * 2);
        context.fill();
        break;
      case "ellipse":
        context.ellipse(geometry.center.x, geometry.center.y, geometry.radiusX, geometry.radiusY, geometry.rotation ?? 0, 0, Math.PI * 2);
        context.fill();
        break;
      case "rectangle":
        context.rect(geometry.x, geometry.y, geometry.width, geometry.height);
        context.fill();
        break;
      case "polygon":
        geometry.points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
        context.closePath();
        context.fill();
        break;
      case "line":
        context.lineCap = "round";
        context.lineJoin = "round";
        context.lineWidth = geometry.strokeWidth;
        geometry.points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
        context.stroke();
        break;
    }
    const pixels = context.getImageData(x0, y0, regionWidth, regionHeight).data;
    const instanceValue = annotation.instanceId
      ? (instanceValues.get(annotation.instanceId) ?? instanceValues.size + 1)
      : 0;
    if (annotation.instanceId && !instanceValues.has(annotation.instanceId)) {
      instanceValues.set(annotation.instanceId, instanceValue);
    }
    for (let localY = 0; localY < regionHeight; localY += 1) {
      for (let localX = 0; localX < regionWidth; localX += 1) {
        const localPixel = localY * regionWidth + localX;
        if (pixels[localPixel * 4 + 3] === 0) continue;
        const pixel = (y0 + localY) * width + x0 + localX;
        semanticMask[pixel] = annotation.classValue;
        instanceMask[pixel] = instanceValue;
      }
    }
  }
  return { semanticMask, instanceMask, instanceValues };
}


/** Trace a binary mask into softened polygon contours for editable vector output. */
export function vectorizeBinaryMask(data: Uint8Array, width: number, height: number): VectorPoint[][] {
  if (data.length !== width * height || width < 1 || height < 1) return [];
  const outgoing = new Map<string, { point: VectorPoint; key: string }[]>();
  const edgeKey = (a: VectorPoint, b: VectorPoint) => `${a.x},${a.y}>${b.x},${b.y}`;
  const addEdge = (a: VectorPoint, b: VectorPoint) => {
    const key = edgeKey(a, b), start = `${a.x},${a.y}`;
    const list = outgoing.get(start) ?? [];
    list.push({ point: b, key }); outgoing.set(start, list);
  };
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] !== 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!filled(x, y)) continue;
    if (!filled(x, y - 1)) addEdge({ x, y }, { x: x + 1, y });
    if (!filled(x + 1, y)) addEdge({ x: x + 1, y }, { x: x + 1, y: y + 1 });
    if (!filled(x, y + 1)) addEdge({ x: x + 1, y: y + 1 }, { x, y: y + 1 });
    if (!filled(x - 1, y)) addEdge({ x, y: y + 1 }, { x, y });
  }
  const used = new Set<string>(), contours: VectorPoint[][] = [];
  for (const edges of outgoing.values()) for (const first of edges) {
    if (used.has(first.key)) continue;
    const [sx, sy] = first.key.split(">")[0].split(",").map(Number);
    const points: VectorPoint[] = [{ x: sx, y: sy }];
    let edge: typeof first | undefined = first, guard = 0;
    while (edge && !used.has(edge.key) && guard++ < data.length * 4 + 8) {
      used.add(edge.key); points.push(edge.point);
      if (edge.point.x === sx && edge.point.y === sy) break;
      edge = (outgoing.get(`${edge.point.x},${edge.point.y}`) ?? []).find(item => !used.has(item.key));
    }
    if (points.length < 5 || points[points.length - 1].x !== sx || points[points.length - 1].y !== sy) continue;
    points.pop();
    let area = 0;
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i], b = points[(i + 1) % points.length];
      area += a.x * b.y - b.x * a.y;
    }
    if (area <= 0) continue; // Ignore inner hole contours; outer boundaries are clockwise.
    // Repeated Chaikin corner-cutting turns pixel-step corners into a smooth
    // closed polyline. Two passes preserve small details; larger contours get
    // a third pass for a visibly softer silhouette.
    let reduced = points;
    const smoothingPasses = points.length > 48 ? 3 : 2;
    for (let pass = 0; pass < smoothingPasses; pass += 1) {
      const softened: VectorPoint[] = [];
      for (let i = 0; i < reduced.length; i += 1) {
        const a = reduced[i], b = reduced[(i + 1) % reduced.length];
        softened.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
        softened.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      }
      reduced = softened;
    }
    // Drop near-collinear samples without reintroducing the original pixel corners.
    let changed = true;
    while (changed && reduced.length > 18) {
      changed = false;
      const kept: VectorPoint[] = [];
      for (let i = 0; i < reduced.length; i += 1) {
        const a = reduced[(i + reduced.length - 1) % reduced.length];
        const p = reduced[i], b = reduced[(i + 1) % reduced.length];
        const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy) || 1;
        const distance = Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / length;
        if (distance > 0.7) kept.push(p); else changed = true;
      }
      if (kept.length < 3) break;
      reduced = kept;
    }
    if (reduced.length > 1800) {
      const stride = Math.ceil(reduced.length / 1800);
      reduced = reduced.filter((_, index) => index % stride === 0);
    }
    if (reduced.length >= 3) contours.push(reduced);
  }
  return contours;
}
