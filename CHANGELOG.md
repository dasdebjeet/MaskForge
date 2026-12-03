# Changelog

## Unreleased

### Improved
- Adopt a permissively licensed maskforge core with optional, explicitly reviewed copyleft model integrations; distinguish software licenses from training-data/content terms.
- Add an explicit copyleft opt-in to model adapter registration and list Ultralytics YOLO as an optional AGPL candidate pending exact checkpoint, dataset, runtime and integration review.
- Record the upstream license review for RF-DETR Seg and SAM 2, while keeping candidates blocked until outstanding dataset/runtime terms are verified.

### Added
- Establish a model-provider foundation with architecture-neutral adapter contracts, prediction metadata, source-sized raster-mask transport, and license checks covering code, weights, training data, and runtime terms.
- Document model integration policy, RF-DETR Seg, SAM 2 and optional Ultralytics YOLO evaluation candidates, runtime/benchmark gates, and lossless mask handling.

### Fixed
- Avoid redrawing the source image on every vector drag frame, improving annotation selection and movement responsiveness.
- Cache immutable vector geometry bounds for repeated topmost-object hit tests.
- Close polygons when the user clicks near the starting vertex or presses Enter; remove duplicate adjacent and terminal vertices before saving polygon geometry.
