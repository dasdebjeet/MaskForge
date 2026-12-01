# MaskForge

**From Pixels to Intelligence.**

MaskForge is a browser-first image annotation studio for semantic and instance segmentation. It is being built around a human-in-the-loop workflow, with semi-supervised learning and model-assisted suggestions as planned capabilities.

> The goal is not to hide annotation behind automation. The goal is to make high-quality annotation faster, more inspectable, and easier to experiment with.

## Product direction

MaskForge is designed as a precision-focused digital atelier rather than a generic SaaS dashboard.

- **Foundry visual identity:** obsidian and graphite surfaces, warm bone typography, signal-orange actions, and cobalt model cues.
- **Vector-first workflow:** annotations are intended to remain editable vector objects in source-image coordinates; raster masks are generated only for explicit export. The editor is undergoing a staged migration from its initial raster-backed implementation.
- **Human-in-the-loop:** generated suggestions will remain candidates until a person reviews and accepts or edits them.
- **Browser-first:** local project persistence and browser-side annotation are the initial architectural direction.

## Current implementation

> **Architecture migration in progress:** the vector geometry contract is now defined and wired into the annotation record type. The existing canvas still contains legacy raster-backed editing paths; those are being replaced in follow-up migration steps. Until that work is complete, this branch should not be described as fully vector-only.

The development branch currently includes:

- Persistent projects, datasets, image metadata, thumbnails, originals, and annotations using IndexedDB.
- Multi-image local import with format validation and a 25 MB per-image limit.
- Browser-side image decoding, dimension extraction, and WebP thumbnail generation (320 px maximum longest edge).
- Separate IndexedDB stores for lightweight image previews and original image blobs; gallery views load thumbnails, while the annotation workspace fetches the active original on demand.
- Annotation viewport with fit-to-view, zoom, pan, and source-pixel coordinate mapping.
- Canvas-first editing layout with a vertically centered, icon-only 50px tool dock, hover tooltips, in-canvas zoom controls, and a consolidated history/mask command bar.
- Geometric annotation tools: polyline, polygon, rectangle, circle, ellipse, and point, with a shared active-class color, compact vertex handles, and 10-vertex circle/ellipse geometry. Point marks are compact circular raster dots without control nodes. The object-instance list scrolls independently to keep the editor layout stable.
- Legacy compatibility: existing annotations still load through the current `Uint8` semantic and `Uint32` instance raster paths while the canvas migration is underway. These are not the intended editable representation.
- Selection and editing: connected-region and marquee selection, polygon body movement, polygon vertex editing, deletion, and keyboard nudging.
- Undo/redo for supported mask and polygon operations.
- Persisted polygon geometry and a separate `Uint32` instance-ID raster, with stable instance records for polygon-created objects.
- Instance identity carried through polygon selection, movement, deletion, vertex edits, save/reopen, and supported undo/redo operations.
- GitHub Actions workflows for TypeScript validation, production builds, and development preview deployment.

### Current instance-segmentation scope

Semantic class identity and object identity are separate data concepts. The current increment assigns explicit instance identities to polygon-created objects, allowing separate polygons to share a semantic class. Brush-painted regions are currently semantic-only and do not yet receive per-object instance IDs. Existing annotations without instance data remain compatible and load with unassigned instance IDs.

### Known limitations

- Mobile touch dragging for polygon nodes and selected masks still needs a dedicated interaction pass; desktop mouse and keyboard are the primary workflow for now.
- Older raster-only polygon annotations cannot recover their original vector vertices automatically.
- Dataset export, COCO-format export, model-assisted suggestions, and semi-supervised experiment workflows are not implemented yet.
- Data is stored in the current browser profile. Export important work before clearing site data or browser storage.

## Tech stack

- React + TypeScript
- Vite
- Native IndexedDB
- Canvas rendering and image decoding
- WebP thumbnails
- Lucide icons
- Planned: Web Workers, ONNX Runtime Web, model suggestion/review workflows

## Run locally

Requirements: Node.js 24 or a compatible current LTS release, and npm.

```bash
git clone https://github.com/dasdebjeet/MaskForge.git
cd MaskForge
git switch development
npm install
npm run dev
```

Open the local URL printed by Vite.

Validate the project:

```bash
npm run typecheck
npm run build
npm run preview
```

## Repository workflow

- `main` is the stable branch.
- `development` is the integration branch.
- Create focused feature branches from `development`.
- Open pull requests into `development` for code review and integration.
- Promote `development` to `main` only after checks pass.
- Documentation-only updates do not need a CI run; code and configuration changes use the relevant validation workflows.

GitHub Actions workflow names are intentionally descriptive: **TypeScript Validation & Production Build** and **Development Preview Deployment**.

## Documentation

- [Architecture](docs/architecture.md)
- [Roadmap](docs/roadmap.md)
- [Changelog](CHANGELOG.md)

## License

A license has not been selected yet. Until one is added, all rights are reserved by the copyright holder.
