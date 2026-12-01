export type VectorPoint = { x: number; y: number };

export type VectorGeometry =
  | { type: "point"; center: VectorPoint; radius: number }
  | { type: "line"; points: VectorPoint[]; closed?: false; strokeWidth: number }
  | { type: "polygon"; points: VectorPoint[] }
  | { type: "rectangle"; x: number; y: number; width: number; height: number }
  | { type: "circle"; center: VectorPoint; radius: number }
  | { type: "ellipse"; center: VectorPoint; radiusX: number; radiusY: number; rotation?: number };

export type VectorAnnotation = {
  id: string;
  classId: string;
  classValue: number;
  instanceId?: string;
  geometry: VectorGeometry;
  createdAt: number;
  updatedAt: number;
};

export type VectorBounds = { x: number; y: number; width: number; height: number };

const finite = (value: number) => Number.isFinite(value);
const validPoint = (point: VectorPoint) => finite(point.x) && finite(point.y);

export function validateVectorAnnotation(annotation: VectorAnnotation): boolean {
  const geometry = annotation.geometry;
  if (!annotation.id || !annotation.classId || !Number.isInteger(annotation.classValue)
    || annotation.classValue < 1 || annotation.classValue > 255) return false;

  switch (geometry.type) {
    case "point":
    case "circle":
      return validPoint(geometry.center) && finite(geometry.radius) && geometry.radius > 0;
    case "ellipse":
      return validPoint(geometry.center) && finite(geometry.radiusX) && finite(geometry.radiusY)
        && geometry.radiusX > 0 && geometry.radiusY > 0
        && finite(geometry.rotation ?? 0);
    case "rectangle":
      return [geometry.x, geometry.y, geometry.width, geometry.height].every(finite)
        && geometry.width > 0 && geometry.height > 0;
    case "line":
      return geometry.points.length >= 2 && geometry.points.every(validPoint)
        && finite(geometry.strokeWidth) && geometry.strokeWidth > 0;
    case "polygon":
      return geometry.points.length >= 3 && geometry.points.every(validPoint);
  }
}

export function getVectorBounds(geometry: VectorGeometry): VectorBounds {
  if (geometry.type === "circle" || geometry.type === "point") {
    return {
      x: geometry.center.x - geometry.radius,
      y: geometry.center.y - geometry.radius,
      width: geometry.radius * 2,
      height: geometry.radius * 2,
    };
  }
  if (geometry.type === "ellipse") {
    const rotation = geometry.rotation ?? 0;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const extentX = Math.hypot(geometry.radiusX * cos, geometry.radiusY * sin);
    const extentY = Math.hypot(geometry.radiusX * sin, geometry.radiusY * cos);
    return { x: geometry.center.x - extentX, y: geometry.center.y - extentY, width: extentX * 2, height: extentY * 2 };
  }
  if (geometry.type === "rectangle") {
    return { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height };
  }
  const xs = geometry.points.map((point) => point.x);
  const ys = geometry.points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  const padding = geometry.type === "line" ? geometry.strokeWidth / 2 : 0;
  return { x: minX - padding, y: minY - padding, width: maxX - minX + padding * 2, height: maxY - minY + padding * 2 };
}

export function translateVectorAnnotation(annotation: VectorAnnotation, delta: VectorPoint): VectorAnnotation {
  const move = (point: VectorPoint): VectorPoint => ({ x: point.x + delta.x, y: point.y + delta.y });
  const geometry = annotation.geometry;
  let translated: VectorGeometry;
  switch (geometry.type) {
    case "point":
    case "circle":
    case "ellipse":
      translated = { ...geometry, center: move(geometry.center) };
      break;
    case "rectangle":
      translated = { ...geometry, x: geometry.x + delta.x, y: geometry.y + delta.y };
      break;
    case "line":
    case "polygon":
      translated = { ...geometry, points: geometry.points.map(move) };
      break;
  }
  return { ...annotation, geometry: translated, updatedAt: Date.now() };
}

export function traceVectorGeometry(context: CanvasRenderingContext2D, geometry: VectorGeometry): void {
  context.beginPath();
  switch (geometry.type) {
    case "point":
    case "circle":
      context.arc(geometry.center.x, geometry.center.y, geometry.radius, 0, Math.PI * 2);
      break;
    case "ellipse":
      context.ellipse(geometry.center.x, geometry.center.y, geometry.radiusX, geometry.radiusY, geometry.rotation ?? 0, 0, Math.PI * 2);
      break;
    case "rectangle":
      context.rect(geometry.x, geometry.y, geometry.width, geometry.height);
      break;
    case "line":
    case "polygon":
      geometry.points.forEach((point, index) => {
        if (index === 0) context.moveTo(point.x, point.y);
        else context.lineTo(point.x, point.y);
      });
      if (geometry.type === "polygon") context.closePath();
      break;
  }
}
