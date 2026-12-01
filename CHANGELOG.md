# Changelog

## Unreleased

### Architecture migration
- Introduced the canonical vector annotation geometry contract for points/circles, ellipses, rectangles, polylines, and polygons, including validation, bounds, translation, and native path tracing.
- Added `vectorObjects` to the annotation record as the persistence entry point for vector objects; legacy raster fields remain temporarily for staged compatibility and have not yet been removed from the editor.
- Added vector geometry hit-testing, topmost-object selection lookup, polygon/polyline vertex updates, and an on-demand semantic/instance rasterization utility with deterministic instance-value mapping. The utility is not yet connected to the editor or export UI.

### Added
- Replaced brush and eraser with polyline, rectangle, circle, ellipse, and point tools; retained polygon, select, and pan in the compact 50px canvas dock.
- Added drag previews for rectangle, circle, and ellipse, click-to-place polyline vertices, and single-click point marks without editable vertex nodes. Reduced geometric vertex handles and circle/ellipse tessellation to 10 vertices. Point marks are compact circular dots, and the object-instance list scrolls independently.
- Added a canvas-first annotation layout with a compact icon-only tool dock, hover tooltips, in-canvas zoom controls, and a consolidated history/mask command bar with context-aware disabled states.
- Added browser-local project, dataset, image, and annotation persistence using IndexedDB.
- Added multi-image import, MIME/size validation, image dimension extraction, and WebP thumbnail generation.
- Added separate storage for image previews and original blobs so gallery reads do not load full-resolution originals.
- Added an annotation viewport with on-demand original-image decoding, fit-to-view rendering, zoom, pan, and source-pixel coordinate mapping.
- Added geometric annotation tools with semantic class coloring, editable polygon-backed geometry, and an integer label raster.
- Added polygon annotation geometry, closed polygon previews, vertex editing, mask selection, movement, deletion, and keyboard nudging.
- Added undo/redo coverage for supported mask and polygon edits.
- Added a separate `Uint32` instance-ID raster and stable instance metadata for polygon-created objects.
- Added persistence and editing support for polygon instance identity across selection, movement, deletion, vertex edits, save/reopen, and supported undo/redo flows.
- Added descriptive GitHub Actions workflow and job names for code validation and development preview deployment.

### Compatibility and limitations
- Existing annotations without an instance raster load with unassigned instance IDs; legacy polygon geometry without vector points cannot regain editable vertices automatically.

- Mobile touch dragging for polygon nodes and selected masks remains a known limitation.
- COCO-style export, model-assisted suggestions, and semi-supervised experiments are planned, not yet implemented.
