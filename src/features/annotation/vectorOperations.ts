import {
  getVectorBounds,
  type VectorAnnotation,
  type VectorGeometry,
  type VectorPoint,
} from "./vectorGeometry";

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
    const bounds = getVectorBounds(annotation.geometry);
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
    context.clearRect(0, 0, width, height);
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
    const pixels = context.getImageData(0, 0, width, height).data;
    for (let pixel = 0; pixel < semanticMask.length; pixel += 1) {
      if (pixels[pixel * 4 + 3] === 0) continue;
      semanticMask[pixel] = annotation.classValue;
      if (annotation.instanceId) {
        if (!instanceValues.has(annotation.instanceId)) instanceValues.set(annotation.instanceId, instanceValues.size + 1);
        instanceMask[pixel] = instanceValues.get(annotation.instanceId)!;
      } else {
        instanceMask[pixel] = 0;
      }
    }
  }
  return { semanticMask, instanceMask, instanceValues };
}
