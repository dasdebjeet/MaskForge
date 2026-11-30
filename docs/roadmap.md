# MaskForge roadmap

## Milestone 0 — Foundation

- [x] Establish product identity and Foundry visual direction.
- [x] Create the repository and protected development workflow.
- [x] Bootstrap React, TypeScript, and Vite.
- [x] Build the first responsive workspace dashboard.
- [ ] Add CI checks for typecheck and production build.
- [ ] Add linting, formatting, and a contribution guide.

## Milestone 1 — Dataset foundation

- [ ] Create and persist projects in IndexedDB.
- [ ] Import image files and folders with validation and duplicate detection.
- [ ] Generate image thumbnails without blocking the UI.
- [ ] Add dataset grid, filtering, and image metadata.
- [ ] Define project, category, image, and annotation schemas.

## Milestone 2 — Annotation studio

- [ ] Build a zoomable and pannable image viewport.
- [ ] Add brush, eraser, polygon, and fill tools.
- [ ] Implement semantic mask layers and class palette.
- [ ] Add undo/redo history and keyboard shortcuts.
- [ ] Support instance IDs and per-object visibility.

## Milestone 3 — Assisted annotation

- [ ] Add model adapter interface and ONNX Runtime Web spike.
- [ ] Generate candidate masks with confidence metadata.
- [ ] Build accept, reject, and edit review queue.
- [ ] Track human correction and suggestion quality.

## Milestone 4 — Semi-supervised experiments

- [ ] Define labelled/unlabelled dataset splits.
- [ ] Add pseudo-label generation and confidence thresholds.
- [ ] Compare manual labels, pseudo-labels, and corrected predictions.
- [ ] Record experiment configuration and evaluation metrics.

## Milestone 5 — Export and portfolio polish

- [ ] Export images, masks, and metadata in documented formats.
- [ ] Add reproducible demo dataset and guided walkthrough.
- [ ] Add end-to-end tests and accessibility review.
- [ ] Publish architecture notes and a technical case study.
