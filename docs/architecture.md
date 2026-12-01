# MaskForge architecture

## Product boundary

MaskForge is a browser-first annotation environment for semantic and instance segmentation. The current product foundation covers local dataset management and human-authored annotations. Model-assisted and semi-supervised workflows are planned as separate, measurable capabilities.

## MVP principles

- Browser execution first; no mandatory application server for the initial workflow.
- Keep original image pixels untouched and render labels as separate overlays.
- Treat annotations as structured data, not flattened image edits.
- Keep semantic class identity separate from object instance identity.
- Make human review explicit in every future model-assisted workflow.
- Keep the canvas responsive and move expensive image processing off the main thread as workloads grow.
- Prefer portable dataset exports over proprietary project formats.

## Frontend modules

| Module | Responsibility | Current state |
| --- | --- | --- |
| Workspace | Project discovery, creation, and recent activity | Foundation implemented |
| Dataset manager | Image ingestion, metadata, and local persistence | Foundation implemented |
| Annotation studio | Viewport, tools, semantic masks, polygon geometry, selection, and history | Core editing implemented; interaction polish ongoing |
| Instance annotations | Stable object identity distinct from semantic classes | Polygon instance foundation implemented |
| Suggestion queue | Candidate masks, confidence, acceptance, and correction | Planned |
| Experiments | Compare manual labels and model suggestions | Planned |
| Export | COCO-style and image-mask dataset output | Planned |

## Storage architecture

- React + TypeScript for application UI.
- Native IndexedDB, wrapped by `src/storage/database.ts`, for local persistence.
- `projects` stores project metadata; `datasets` stores dataset metadata; `images` stores lightweight metadata and thumbnails; `imageOriginals` stores original image blobs separately; `annotations` stores annotation records.
- Image decoding and thumbnail generation are isolated in `src/features/datasets/imageIngestion.ts`.
- Original image blobs are never modified. Gallery hydration reads thumbnails only; the annotation studio fetches one original blob on demand. Thumbnails are derived WebP previews capped at 320 pixels on the longest edge.
- Each imported image is limited to 25 MB. The importer accepts JPEG, PNG, WebP, GIF, BMP, and AVIF when the browser can decode them.
- Browser storage usage is reported where the Storage API is available. Users should export important data before clearing browser site data.

## Annotation data model

### Target model: vector source of truth

The canonical annotation representation is a collection of vector objects in source-image coordinates. Each object has a stable ID, semantic class reference, optional instance reference, geometry, and timestamps. Supported geometry is native point/circle, ellipse, rectangle, polyline, and polygon geometry. A point is a circle with an explicit radius, never a brush dab. Geometry is rendered directly at the current viewport transform, so zoom does not reduce annotation fidelity. Selection, hit testing, transforms, and undo/redo operate on object IDs and geometry snapshots.

`src/features/annotation/vectorGeometry.ts` defines the typed geometry contract, validation, bounds, translation, and native Canvas path tracing. `AnnotationRecord.vectorObjects` is the persistence entry point. This is the first migration slice: the current canvas interaction layer still uses legacy raster buffers and must be migrated before vector-only editing is complete. Do not treat the compatibility fields below as the target architecture.

### Legacy compatibility model (being retired)

Existing records may still contain the following fields while migration is in progress:

- **Semantic label raster (`mask`):** an `ArrayBuffer` interpreted as `Uint8Array`. Value `0` is background; values `1–255` identify semantic classes.
- **Instance label raster (`instanceMask`):** an optional `ArrayBuffer` interpreted as `Uint32Array`. Value `0` means no assigned instance; non-zero values identify object instances independently of the semantic class.
- **Classes:** records map stable class IDs and raster values to class names and display colors.
- **Instances:** records map stable instance IDs and raster values to a semantic class and a user-facing object name.
- **Polygon geometry:** vector vertices are stored separately from the raster and linked to an instance record where available. This supports polygon node editing without treating the original image as editable content.

This separation allows multiple objects to share one semantic class while retaining distinct object identity. The current user-facing instance workflow creates explicit instance records for polygon-created objects. Brush strokes currently write semantic labels and do not yet assign a distinct instance ID per painted object.

Older annotation records may not contain `instanceMask` or instance metadata. These load as unassigned instance pixels so existing semantic work remains usable. Older raster-only polygons cannot recover vector vertices that were never persisted.

## Annotation editing and history

- `src/features/annotation/AnnotationCanvas.tsx` owns the active image viewport and editing interactions.
- The annotation workspace keeps an icon-only dock, maximum 50px wide, vertically centered at the canvas left. It exposes tool names on hover/focus and provides select, pan, polyline, polygon, rectangle, circle, ellipse, and point tools. Zoom controls sit at the canvas bottom-right; undo/redo and mask actions share one context-aware command bar.
- Selection supports connected same-class regions and marquee selection. Polygon geometry provides direct object selection and editable vertex handles.
- Polygon, rectangle, circle, ellipse, and polyline geometries are rasterized into the semantic and instance layers and retained as editable polygon-backed objects. Point tools create compact raster marks without polygon geometry or editable vertex nodes. Circle and ellipse outlines use 10 vertices; editable vertex handles are intentionally small. Point marks render as compact circular raster dots without polygon geometry or control nodes. The object-instance list has a bounded height and independent scrolling so additional annotations do not expand the editor layout. Shape creation, body movement, vertex edits, deletion, and supported raster edits are recorded in undo/redo history.
- The semantic and instance rasters must remain aligned: every pixel edit, move, delete, clear, and history replay must update both representations where applicable.
- Original image pixels remain on a separate, read-only rendering layer.
- Desktop mouse and keyboard interactions are the primary target. Mobile touch dragging for polygon nodes and selected masks remains a known interaction gap.

## Export and future learning workflow

The annotation schema is designed to support later conversion into portable semantic and instance formats, including COCO-style output. Export is not implemented yet. Future model suggestions will be stored separately from accepted annotations and require explicit human review. Semi-supervised experiments will build on labelled/unlabelled dataset splits, pseudo-label confidence thresholds, and tracked evaluation metrics.

## Non-goals for the first milestone

- Multi-user collaboration and cloud synchronization.
- A hosted training platform.
- Automatic acceptance of model predictions.
- Server-side image processing as a requirement.
