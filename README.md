# MaskForge

**From Pixels to Intelligence.**

MaskForge is a browser-first image annotation studio for semantic and instance segmentation. It is being built around a human-in-the-loop workflow, with semi-supervised learning and model-assisted suggestions as planned capabilities.

> The goal is not to hide annotation behind automation. The goal is to make high-quality annotation faster, more inspectable, and easier to experiment with.

## Product direction

MaskForge is designed as a precision-focused digital atelier rather than a generic SaaS dashboard.

- **Foundry visual identity:** Obsidian and graphite surfaces, warm bone typography, signal-orange actions, and cobalt model cues.
- **Canvas-first workflow:** image pixels remain untouched; masks and annotations are independent layers.
- **Human-in-the-loop:** generated suggestions remain candidates until a person reviews and accepts or edits them.
- **Browser-first:** local project persistence and browser inference are the initial architectural direction.

## Current status

The current development milestone includes:

- Persistent project and dataset metadata using IndexedDB.
- Multi-image local import with format validation and a 25 MB per-image limit.
- Browser-side image decoding, dimension extraction, and WebP thumbnail generation.
- Original image blobs and thumbnails persisted separately in IndexedDB.
- Dataset manager with image previews, file metadata, and rejected-file feedback.
- On-demand original-image loading in a dedicated annotation viewport; only the active source image is decoded into transient browser memory.
- Canvas fit-to-viewport rendering, cursor-anchored zoom, pointer-drag panning, and source-pixel coordinate readout.
- Responsive Foundry workspace, design tokens, and GitHub Actions build workflow.

Brush and polygon tools, mask layers, annotation history and persistence, dataset export, and model-assisted semi-supervised workflows remain upcoming milestones. Data remains in the current browser profile; clearing site data removes locally stored projects and images.

## Tech stack

- React + TypeScript
- Vite
- Native IndexedDB
- Canvas image decoding and WebP thumbnails
- Lucide icons
- Planned: Web Workers and ONNX Runtime Web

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
- Open pull requests into `development` for review and integration.
- Promote `development` to `main` only after checks pass.

GitHub Actions runs TypeScript checks and a production build on pushes and pull requests targeting `main` or `development`.

## Documentation

- [Architecture](docs/architecture.md)
- [Roadmap](docs/roadmap.md)
- [Changelog](CHANGELOG.md)

## License

A license has not been selected yet. Until one is added, all rights are reserved by the copyright holder.
