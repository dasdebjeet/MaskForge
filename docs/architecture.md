# maskforge architecture

## Product boundary

maskforge is a browser-first annotation environment for semantic and instance segmentation. The current product foundation covers local dataset management and human-authored annotations. Model-assisted and semi-supervised workflows are planned as separate, measurable capabilities.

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
| Workspace | Project discovery, creation/editing, task configuration, archive/restore, and safe deletion | Project management v1 implemented; duplication and project archive portability planned |
| Dataset manager | Image ingestion, metadata, and local persistence | Foundation implemented |
| Annotation studio | Viewport, tools, semantic masks, polygon geometry, selection, and history | Core editing implemented; interaction polish ongoing |
| Instance annotations | Stable object identity distinct from semantic classes | Polygon instance foundation implemented |
| Suggestion queue | Candidate masks, confidence, acceptance, and correction | Planned |
| Experiments | Compare manual labels and model suggestions | Planned |
| Export | Per-image interchange formats, dataset ZIP bundles, and image-mask output | Implemented; external round-trip QA ongoing |

## Storage architecture

- React + TypeScript for application UI.
- Native IndexedDB, wrapped by `src/storage/database.ts`, for local persistence.
- `projects` stores project metadata, including optional task type and archive timestamp fields; `datasets` stores dataset metadata; `images` stores lightweight metadata and thumbnails; `imageOriginals` stores original image blobs separately; `annotations` stores annotation records.
- Image decoding and thumbnail generation are isolated in `src/features/datasets/imageIngestion.ts`.
- Original image blobs are never modified. Gallery hydration reads thumbnails only; the annotation studio fetches one original blob on demand. Thumbnails are derived WebP previews capped at 320 pixels on the longest edge.
- Each imported image is limited to 25 MB. The importer accepts JPEG, PNG, WebP, GIF, BMP, and AVIF when the browser can decode them.
- Browser storage usage is reported where the Storage API is available. Users should export important data before clearing browser site data.

## Annotation data model

### Canonical model: vector source of truth

The canonical annotation representation is a collection of vector objects in source-image coordinates. Each object has a stable ID, semantic class reference, optional instance reference, geometry, and timestamps. Supported geometry is native point/circle, ellipse, rectangle, polyline, and polygon geometry. A point is a circle with an explicit radius, never a brush dab. Geometry is rendered directly at the current viewport transform, so zoom does not reduce annotation fidelity. Selection, hit testing, transforms, and undo/redo operate on object IDs and geometry snapshots.

`src/features/annotation/vectorGeometry.ts` defines typed, validated source-coordinate geometry, bounds, translation, and path tracing. `src/features/annotation/vectorOperations.ts` provides hit-testing, topmost-object lookup, vertex updates, and explicit export rasterization. `AnnotationCanvas.tsx` uses native SVG elements for all annotation rendering and keeps the editable collection in `vectorObjects`. Save/load stores geometry, class metadata, and instance metadata only. The image bitmap is a separate read-only layer. Semantic and instance masks are generated transiently only when the user invokes PNG export.

### Legacy compatibility model (being retired)

Older IndexedDB records may still contain these legacy fields. They are read only during migration and are not written by the current vector editor:

- **Semantic label raster (`mask`):** legacy `Uint8Array` data, decoded only during import/migration.
- **Instance label raster (`instanceMask`):** legacy `Uint32Array` data, decoded only during import/migration.
- **Classes and instances:** metadata is retained and associated with migrated vector objects.
- **Legacy conversion:** raster-only regions are represented as exact-coverage, vertically merged vector rectangles. Where polygon vertices were saved, those vectors are retained instead. The old primitive type or intended contour cannot be inferred from pixel data alone.

## Annotation editing and history

- `src/features/annotation/AnnotationCanvas.tsx` owns the active image viewport and editing interactions.
- The annotation workspace keeps an icon-only dock, maximum 50px wide, vertically centered at the canvas left. SVG geometry is layered over a read-only Canvas-rendered source image.
- Select mode uses vector hit testing and topmost-object lookup. Polygon and polyline vertices are directly editable; object movement and marquee selection operate on geometry bounds.
- Undo/redo stores vector-object snapshots. Deletion and clear-all remove objects rather than painting background pixels.
- Export rasterization is an isolated operation; no pixel mask is retained in editor state or newly saved records.
- Original image pixels remain on a separate, read-only rendering layer.
- Mouse, keyboard, touch-pointer dragging, and two-finger pinch zoom are implemented. Physical mobile-device QA remains outstanding.

## Export and future learning workflow

Vector JSON and CSV exports are implemented alongside COCO instance JSON, YOLO detection labels, YOLO segmentation polygons, Pascal VOC XML, LabelMe JSON, CVAT for images 1.1 XML, and Supervisely image annotation JSON. Semantic and instance PNG exports rasterize vector objects at source-image resolution and include a JSON sidecar mapping class and instance values to stable metadata. Export conversion is explicit and does not alter vector persistence. Format-specific dataset ZIP bundles and imports are implemented. Automated external-tool round-trip validation remains planned.

### Interoperability notes

- maskforge JSON is the lossless native interchange format and preserves IDs, class/instance metadata, timestamps, and exact geometry.
- COCO uses absolute pixel coordinates and polygon segmentation; circles/ellipses are sampled as polygons, while polylines export as bbox-only annotations with empty segmentation. The `maskforge` extension preserves exact geometry and stable IDs for maskforge-aware consumers.
- YOLO detection exports normalized axis-aligned boxes; YOLO segmentation exports normalized polygon vertices. Dataset ZIPs contain `data.yaml` with zero-based class names and `images/{train,val}` / `labels/{train,val}` pairing. Curves and point marks are polygonized; polylines are represented by their enclosing rectangle because YOLO segmentation has no line primitive.
- Pascal VOC is detection-only and exports axis-aligned enclosing boxes; the external XML cannot represent native vector contours or stable instance IDs, so the maskforge sidecar preserves them for round-trip import.
- LabelMe exports its supported point, line, line-strip, rectangle, circle, and polygon primitives in per-image JSON files. Ellipses are polygonized; maskforge metadata retains exact source geometry.
- CVAT for images exports boxes, ellipses (including circles), points, polylines, and polygons in `annotations.xml`, paired with an `images/` directory. Instance IDs are mapped to CVAT group IDs. Rotated ellipses lose rotation because the CVAT ellipse primitive is axis-aligned.
- Supervisely exports a project archive containing `meta.json`, `dataset-1/img/`, and `dataset-1/ann/`. Classes declare a consistent polygon shape; each object's polygon geometry is accepted by Supervisely, while maskforge metadata retains the original primitive and IDs.
- Semantic and instance PNGs are raster derivatives generated only on explicit export; they are not persisted as the editor's source of truth. Future model suggestions will be stored separately from accepted annotations and require explicit human review. Semi-supervised experiments will build on labelled/unlabelled dataset splits, pseudo-label confidence thresholds, and tracked evaluation metrics.

## Non-goals for the first milestone

- Multi-user collaboration and cloud synchronization.
- A hosted training platform.
- Automatic acceptance of model predictions.
- Server-side image processing as a requirement.


## Dataset archive interchange

Dataset ZIP export/import is available for maskforge native JSON, CSV, YOLO detection, YOLO segmentation, COCO instances, Pascal VOC, LabelMe, CVAT for images 1.1, and Supervisely projects. Each exporter writes its format's expected directory structure, source images, annotation files, metadata and configuration. Each importer is selected explicitly by format and parses that format's schema. Every non-native archive also carries `maskforge-vector-metadata.json`; after validating the selected external format, maskforge uses this sidecar to restore exact native geometry, class/instance IDs, and timestamps on round-trip. Third-party applications can ignore the sidecar.

- YOLO archives contain `images/{train,val}`, `labels/{train,val}`, and `data.yaml`, with zero-based class indices and normalized coordinates. A deterministic split is generated for datasets with at least two images; a single-image archive has no independent validation holdout.
- COCO archives contain `images/` and `annotations/instances_default.json` with `images`, `annotations`, and `categories` arrays.
- Pascal VOC archives contain `JPEGImages/`, `Annotations/`, `ImageSets/Main/train.txt` and `default.txt`, `labelmap.txt`, and `classes.txt`; the external XML representation remains bounding-box-only. The maskforge sidecar preserves native shapes and instances for re-import.
- LabelMe archives contain paired `img/` and `ann/` directories with one LabelMe JSON per image and relative `imagePath` references.
- CVAT for images archives contain `images/` and one `annotations.xml` file with image entries ordered by filename.
- Supervisely archives use `meta.json`, `dataset-1/img/`, and `dataset-1/ann/`; class metadata uses a consistent polygon shape while a maskforge extension retains exact native geometry.
- maskforge and CSV archives contain source images and dataset-level annotation files.

Imports match archive image filenames and dimensions against images already present in the currently selected dataset. When source images are included, SHA-256 fingerprints are checked as well to prevent same-name/same-dimension mismatches. They ask before replacing matching annotations and save imported geometry as editable vectors. They do not add new image records; images must already exist in the selected dataset. Raster semantic/instance PNG exports remain separate explicit derivatives and are never stored as the editor's source of truth.


## Project management

The Projects workspace is local-first and backed by the existing IndexedDB `projects`, `datasets`, and `images` stores. Project records remain backward-compatible: task type and archive timestamp are optional fields, so existing projects continue to load without a migration. Projects can be created, edited, searched, archived, restored, and permanently deleted. Archive/restore changes only project metadata and retains all associated data. Permanent deletion removes the project and its dependent datasets, image previews, original blobs, and image-keyed annotations in one IndexedDB read-write transaction after explicit user confirmation. Multi-user collaboration, cloud sync, project duplication, and full project archive portability remain out of scope for this local single-user version.


## Project management and portability

Project records are stored in the existing IndexedDB `projects` store. Optional task-type and archive timestamp fields preserve compatibility with earlier local records. The Projects workspace supports create/edit, search, archive/restore, and confirmed cascading deletion. Project duplication and portable backup/restore operate on complete project-owned data: project metadata and classes, datasets, image metadata and thumbnails, original image blobs, and image-keyed annotation records. Imported or duplicated records receive new project, dataset, and image identities; annotation image references are remapped so the copy remains independent of its source. Project overview statistics are derived from the stored annotation records and do not mutate them.

Portable backups use the versioned `.maskforge-project.json` format. They are local user-controlled files, not cloud backups. Large image collections can produce large JSON files because binary image and mask data are encoded for portability. The importer validates the archive format/version and image-to-dataset and annotation-to-image relationships before writing all records in one IndexedDB transaction.


## Project action UI

Every project action icon is grouped inside the card's `pm-secondary-actions` container. Hover and keyboard-focus feedback changes icon colour only; it does not change background, border, transform, or element geometry. Project deletion uses an accessible, branded in-app confirmation dialog rather than a native browser confirm box. Project overview opens a dedicated modal dialog with annotation coverage and class statistics.


## Project image library

Each project exposes an image library spanning all of its datasets. Image metadata remains in the existing `images` store and may carry an optional workflow status (`unannotated`, `in-progress`, `annotated`, or `needs-review`) and status timestamp. These optional fields require no IndexedDB schema migration. Existing images without a status are presented as unannotated or in progress based on whether annotation content exists; geometry presence is never treated as completion. Saving edited annotations moves the image back to in progress, while completion and review remain explicit user decisions.

The library supports filename search, dataset and workflow filters, sorting, per-image annotation counts, original-file download, bulk status updates, moving images between datasets, and bulk deletion. Moving preserves image IDs and annotation references. Deletion removes image metadata, original blobs, and image-keyed annotations in one IndexedDB transaction and adjusts affected dataset image counts. The project-level view is a navigation and workflow layer over the same source records, not a second copy of image data.
