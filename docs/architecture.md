# MaskForge architecture

## Product boundary

MaskForge is a browser-first annotation environment for semantic and instance segmentation. The first milestone focuses on a reliable annotation workspace and local project lifecycle; model-assisted and semi-supervised workflows follow as separate, measurable capabilities.

## MVP principles

- Browser execution first; no mandatory application server for the initial workflow.
- Keep original image pixels untouched and render labels as separate overlays.
- Treat annotations as structured data, not flattened image edits.
- Make human review explicit in every model-assisted workflow.
- Keep the canvas responsive and move expensive image processing off the main thread.
- Prefer portable dataset exports over proprietary project formats.

## Frontend modules

| Module | Responsibility |
| --- | --- |
| Workspace | Project discovery, creation, and recent activity |
| Dataset manager | Image ingestion, metadata, splits, and class definitions |
| Annotation studio | Viewport, tools, layers, history, and mask editing |
| Suggestion queue | Candidate masks, confidence, acceptance, and correction |
| Experiments | Compare manual labels and model suggestions |
| Export | COCO-style and image-mask dataset output |

## Storage architecture

- React + TypeScript for application UI.
- Native IndexedDB, wrapped by `src/storage/database.ts`, for local persistence.
- `projects` stores project metadata; `datasets` stores dataset metadata; `images` stores lightweight metadata and thumbnails; `imageOriginals` stores original image blobs separately.
- Image decoding and thumbnail generation are isolated in `src/features/datasets/imageIngestion.ts`.
- Original image blobs are never modified. Gallery hydration reads thumbnails only; the annotation studio fetches one original blob on demand. Thumbnails are derived WebP previews capped at 320 pixels on the longest edge.
- Each image is limited to 25 MB. The importer accepts JPEG, PNG, WebP, GIF, BMP, and AVIF when the browser can decode them.
- Browser storage usage is reported where the Storage API is available. Users should export important data before clearing browser site data.

## Annotation viewport foundation\n\n- `src/features/annotation/AnnotationCanvas.tsx` owns the active image viewport and loads its original blob only after an image is opened.\n- The browser decodes only the active source image into a transient `ImageBitmap`; closing or switching images releases that bitmap.\n- The viewport uses a source-pixel coordinate transform with fit-to-viewport scaling, cursor-anchored wheel zoom, and pointer-drag panning. Original image pixels remain on a separate, read-only rendering layer.\n- Mask layers, drawing tools, undo/redo, and persisted annotation records are intentionally not part of this foundation yet.\n\n## Annotation data model (next direction)

A project owns datasets, categories, and images. Each image owns zero or more annotation records. Semantic masks represent class membership per pixel; instance masks additionally carry stable instance identifiers. Model suggestions remain separate from accepted annotations until a human accepts or edits them.

## Non-goals for the first milestone

- Multi-user collaboration and cloud synchronization.
- A hosted training platform.
- Automatic acceptance of model predictions.
- Server-side image processing as a requirement.
