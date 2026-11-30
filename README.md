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

The repository currently contains the first frontend foundation:

- Responsive workspace dashboard and navigation shell.
- Project creation interaction (session-only until persistence lands).
- Image-file selection entry points.
- Initial design tokens and responsive styling.
- Architecture notes, roadmap, and GitHub Actions build workflow.

The dashboard currently uses sample project/activity metrics. Dataset ingestion, IndexedDB persistence, and the annotation canvas are not implemented yet.

## Tech stack

- React + TypeScript
- Vite
- Custom CSS design system
- Lucide icons
- Planned: IndexedDB, Web Workers, and ONNX Runtime Web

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
