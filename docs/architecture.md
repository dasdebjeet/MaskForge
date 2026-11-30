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

## Planned frontend modules

| Module | Responsibility |
| --- | --- |
| Workspace | Project discovery, creation, and recent activity |
| Dataset manager | Image ingestion, metadata, splits, and class definitions |
| Annotation studio | Viewport, tools, layers, history, and mask editing |
| Suggestion queue | Candidate masks, confidence, acceptance, and correction |
| Experiments | Compare manual labels and model suggestions |
| Export | COCO-style and image-mask dataset output |

## Planned technical boundaries

- React + TypeScript for application UI.
- A dedicated canvas layer for image rendering and annotation interaction.
- Web Workers for decoding, preprocessing, and non-UI computation.
- IndexedDB for local project metadata and image/annotation persistence.
- ONNX Runtime Web as a future inference adapter, isolated behind a model interface.
- Versioned annotation schemas to support undo/redo, migrations, and export.

## Annotation data model (initial direction)

A project owns datasets, categories, and images. Each image owns zero or more annotation records. Semantic masks represent class membership per pixel; instance masks additionally carry stable instance identifiers. Model suggestions remain separate from accepted annotations until a human accepts or edits them.

## Non-goals for the first milestone

- Multi-user collaboration and cloud synchronization.
- A hosted training platform.
- Automatic acceptance of model predictions.
- Server-side image processing as a requirement.
