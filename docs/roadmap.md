# MaskForge roadmap

This roadmap tracks shipped foundations separately from remaining product work. A checked item means the capability exists in the current development branch; it does not imply every browser/device interaction has received manual QA.

## Milestone 0 — Foundation

- [x] Establish product identity and Foundry visual direction.
- [x] Create the repository and development-branch workflow.
- [x] Bootstrap React, TypeScript, and Vite.
- [x] Build the responsive workspace dashboard.
- [x] Add GitHub Actions for TypeScript validation, production build, and development preview deployment.
- [ ] Add linting, formatting, and a contribution guide.

## Milestone 1 — Dataset foundation

- [x] Create and persist projects and datasets in IndexedDB.
- [x] Import multiple image files with format and size validation.
- [x] Generate WebP thumbnails in the browser.
- [x] Keep original image blobs separate from lightweight thumbnail/metadata records.
- [x] Add dataset image previews, metadata, and rejected-file feedback.
- [x] Define project, dataset, image, semantic class, and annotation record types.
- [ ] Add duplicate detection and dataset filtering/splits.

## Milestone 2 — Annotation studio

- [x] Build a zoomable and pannable image viewport with source-pixel coordinate mapping.
- [x] Add polyline, polygon, rectangle, circle, ellipse, and point annotation tools.
- [x] Add polygon drawing with persisted vector vertices.
- [x] Implement semantic label raster and class palette.
- [x] Add mask visibility, selection, movement, deletion, and polygon vertex editing.
- [x] Add undo/redo and keyboard shortcuts for supported annotation operations.
- [x] Consolidate the annotation UI into a canvas-first tool dock, in-canvas zoom controls, and a contextual command bar.
- [x] Center the floating tool dock vertically and constrain it to a 50px maximum width.
- [x] Replace freehand brush/eraser controls with compact geometric annotation tools.
- [x] Persist annotations locally and reload them when reopening an image.
- [x] Add a separate instance-ID raster and stable instance metadata for polygon-created objects.
- [ ] Assign instance IDs to brush-painted objects and define richer instance-level selection workflows.
- [ ] Complete mobile touch interaction for dragging selected masks and polygon nodes.
- [ ] Add automated browser-level tests for annotation interactions.

## Milestone 3 — Assisted annotation

- [ ] Add a model adapter interface and evaluate ONNX Runtime Web.
- [ ] Generate candidate masks with confidence metadata.
- [ ] Build an accept, reject, and edit review queue.
- [ ] Track human correction and suggestion quality.

## Milestone 4 — Semi-supervised experiments

- [ ] Define labelled/unlabelled dataset splits.
- [ ] Add pseudo-label generation and confidence thresholds.
- [ ] Compare manual labels, pseudo-labels, and corrected predictions.
- [ ] Record experiment configuration and evaluation metrics.

## Milestone 5 — Export and portfolio polish

- [ ] Export semantic masks and instance annotations in documented formats.
- [ ] Add COCO-style instance export with category/instance mapping and validation.
- [ ] Add a reproducible demo dataset and guided walkthrough.
- [ ] Add end-to-end tests and accessibility review.
- [ ] Publish architecture notes and a technical case study.
