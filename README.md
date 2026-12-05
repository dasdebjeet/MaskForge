# maskforge

**From Pixels to Intelligence.**

maskforge is a browser-first image annotation studio for semantic and instance segmentation. It is being built around a human-in-the-loop workflow, with semi-supervised learning and model-assisted suggestions as planned capabilities.

> The goal is not to hide annotation behind automation. The goal is to make high-quality annotation faster, more inspectable, and easier to experiment with.

## Product direction

maskforge is designed as a precision-focused digital atelier rather than a generic SaaS dashboard.

- **Foundry visual identity:** obsidian and graphite surfaces, warm bone typography, signal-orange actions, and cobalt model cues.
- **Vector-first workflow:** annotations are editable vector objects in source-image coordinates; raster masks are generated only for explicit export.
- **Human-in-the-loop:** generated suggestions will remain candidates until a person reviews and accepts or edits them.
- **Browser-first:** local project persistence and browser-side annotation are the initial architectural direction.

## Current implementation

> **Vector-first editor:** the active annotation canvas now creates, renders, selects, moves, edits, deletes, saves, and histories vector objects. Raster masks are generated only when the user explicitly exports semantic/instance PNGs. Existing raster-only records are converted to vector rectangles during load; their pixel coverage is retained, but original hand-drawn boundaries that were never stored as geometry cannot be reconstructed.

The development branch currently includes:

- Persistent projects, datasets, image metadata, thumbnails, originals, and annotations using IndexedDB.
- Multi-image local import with format validation and a 25 MB per-image limit.
- Browser-side image decoding, dimension extraction, and WebP thumbnail generation (320 px maximum longest edge).
- Separate IndexedDB stores for lightweight image previews and original image blobs; gallery views load thumbnails, while the annotation workspace fetches the active original on demand.
- Annotation viewport with fit-to-view, zoom, pan, and source-pixel coordinate mapping.
- Canvas-first editing layout with a vertically centered, icon-only 50px tool dock, hover tooltips, in-canvas zoom controls, and a consolidated history/mask command bar.
- Vector annotation editor with native SVG rendering for point, polyline, polygon, rectangle, circle, and ellipse geometries in source-image coordinates.
- Object-level hit testing, topmost selection, object movement, polygon/polyline vertex editing, marquee selection, deletion, clear-all, and snapshot-based undo/redo.
- Vector-only persistence in IndexedDB: class metadata, instance metadata, and vector geometry. No semantic or instance pixel arrays are stored for newly saved annotations.
- Explicit semantic/instance PNG export rasterizes vectors on demand at original image dimensions and writes a JSON class/instance mapping sidecar; export is not part of the editable state.
- Legacy migration converts pixel-only label regions into vertically merged vector rectangles, while previously saved polygon vertices are retained where available.
- GitHub Actions workflows for TypeScript validation, production builds, and development preview deployment.

### Vector and export model

Semantic class identity and object identity remain separate metadata attached to each vector object. maskforge JSON is the lossless native interchange format. Per-image exports also include CSV, COCO, YOLO detection and segmentation, Pascal VOC XML, LabelMe JSON, CVAT for images XML, and Supervisely JSON. Explicit mask export produces a grayscale semantic PNG, an RGB-encoded instance PNG, and a JSON sidecar mapping class values and encoded instance values back to stable IDs and names. Formats with limited geometry support use documented conversions; no raster mask is stored during normal editing or saving.

### Known limitations

- Touch pointer interaction and two-finger pinch zoom are implemented; manual QA on physical mobile devices is still required.
- Older raster-only annotations are converted to exact-coverage vector rectangles. This preserves labelled pixels but cannot recover the original human-drawn boundary or primitive type when that geometry was never saved.
- Per-image annotation export is available in CSV, maskforge JSON, COCO, YOLO detection, YOLO segmentation, Pascal VOC XML, LabelMe JSON, CVAT for images XML, and Supervisely JSON. Dataset-wide format-specific ZIP archives include source images, labels, metadata, configuration and each format's expected directory structure. Matching archive import validates image identity and restores editable vectors for images already present in the selected dataset.
- Data is stored in the current browser profile. Export important work before clearing site data or browser storage.

## Tech stack

- React + TypeScript
- Vite
- Native IndexedDB
- SVG vector rendering and Canvas image decoding/export
- WebP thumbnails
- Lucide icons
- Planned: Web Workers, ONNX Runtime Web, model suggestion/review workflows

## Run locally

Requirements: Node.js 24 or a compatible current LTS release, and npm.

```bash
git clone https://github.com/dasdebjeet/maskforge.git
cd maskforge
git switch development
copy .env.example .env
npm install
npm run models:setup
npm run dev
```

Open the local URL printed by Vite.

### Environment and model defaults

- Copy `.env.example` to `.env` for local overrides. The checked-in example is the documented default configuration; local `.env` files are ignored by Git.
- All `VITE_*` values are public build-time configuration and must never contain secrets.
- `src/config/appConfig.ts` is the typed source for application defaults used by browser code. Environment values override safe defaults there.
- `public/models/manifest.json` is the single model asset manifest. It records each model's version, GitHub Release source/tag, ONNX runtime, asset filenames, and license. Browser workers and the Pages deployment workflow read this manifest rather than maintaining separate release tags and asset names.
- `npm run models:setup` downloads the pinned SAM 2.1 Tiny and YOLO26-seg ONNX assets from the GitHub Releases referenced by the manifest into `public/models/`. It also splits the SAM FP32 encoder into the two chunks expected by the browser WASM fallback. The downloaded weights are git-ignored and are not committed to the source repository. Run this once after cloning (or after changing model releases); use `npm run models:setup -- --force` to re-download them.
- The first setup downloads roughly 220 MiB of model weights. A failed or interrupted download can be safely retried; completed assets with the expected byte size are reused.
- To add or update a model release, update the manifest and the matching asset preparation step together; keep the Pages mirror under the shared `/models/` path so production and development use the same assets.


Validate the project:

```bash
npm run typecheck
npm run build
npm run preview
```

## Repository workflow

- `main` is the stable branch.
- `development` is the integration branch.
- Create focused feature branches from the latest `development` commit; never commit directly to `main` or `development`.
- Before opening a PR, run `npm run typecheck`, `npm run build`, and `npm run test:e2e`, plus any targeted tests relevant to the change.
- Open feature PRs into `development`. Wait for TypeScript/build and Chromium browser checks to pass before merging.
- After merging, wait for the development preview deployment and verify the changed workflow in a real browser.
- Promote `development` to `main` only through a release PR after preview verification and successful release checks.
- After merging a release, wait for production deployment and smoke-test the live site.
- Documentation-only changes may skip CI; application code and workflow/configuration changes must use relevant validation workflows.

See the [development and release workflow](docs/development-workflow.md) for the full policy and PR checklist. GitHub Actions runs must be reported accurately: pending is not passed, and automated checks do not replace manual preview verification.

## Documentation

- [Documentation index and end-to-end workflow](docs/README.md)
- [Architecture](docs/architecture.md)
- [Development plan](docs/development-plan.md)
- [Roadmap](docs/roadmap.md)
- [Changelog](CHANGELOG.md)

Each implemented or planned workspace page has its own README under `docs/pages/`. These documents describe page purpose, inputs, outputs, workflow diagrams, data ownership, current capabilities and planned work.

## License

A license has not been selected yet. Until one is added, all rights are reserved by the copyright holder.
