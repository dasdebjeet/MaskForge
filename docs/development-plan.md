# maskforge development plan

This document describes the planned evolution of maskforge from a vector-first annotation workspace into an end-to-end computer-vision dataset and semi-supervised learning workspace.

It is a forward-looking plan, not a claim that the planned capabilities are already implemented. Shipped functionality remains tracked separately in [the roadmap](./roadmap.md).

## Product vision

maskforge should let a researcher or team manage the complete computer-vision data lifecycle in one workspace:

1. Create projects and organise one or more datasets.
2. Import, inspect, filter, and curate image collections.
3. Define project-wide classes and annotate images manually.
4. Maintain reproducible dataset versions and train/validation/test splits.
5. Use trained models to propose annotations for unlabelled images.
6. Review, accept, reject, or correct model suggestions.
7. Retrain and evaluate models using reviewed annotations.
8. Track experiments, checkpoints, and model versions.
9. Export datasets and models for external workflows.

## Primary product objective: semi-supervised segmentation

The central product goal is not simply to run pretrained models over images and collect their masks. maskforge should ultimately let users train a segmentation model from a relatively small, trusted labelled training set while also learning from a separate pool of unlabelled training images.

The intended workflow is:

1. Prepare a dataset and assign images to train, validation, and test splits.
2. Within the **training split**, distinguish trusted labelled images from unlabelled images.
3. Train an initial segmentation model using the human-labelled training subset.
4. Use a supported semi-supervised method to learn from the unlabelled training subset. Depending on the chosen method, this may include teacher–student consistency, pseudo-label generation, confidence filtering, or iterative self-training.
5. Evaluate checkpoints against the labelled validation split and select models without using test data.
6. Run final evaluation against the held-out test split only after model selection is complete.
7. Record the experiment, dataset version, model configuration, pseudo-label policy, metrics, and artifacts so the process can be reproduced.

**Split isolation is mandatory:** validation and test images are not part of the unlabelled training pool. They must not contribute to gradient updates, pseudo-label selection, or iterative training. The test split remains untouched until final evaluation.

The initial target is a reproducible baseline-to-semi-supervised experiment: compare a model trained only on labelled training images with one trained using the same labelled subset plus the unlabelled training pool. Report metrics on the same fixed validation/test protocol.

### Supporting capability: model-assisted annotation

Interactive model assistance in Annotation Studio is a useful supporting workflow, not a substitute for semi-supervised training and not a prerequisite that should indefinitely delay it. SAM-style point/box prompting, YOLO-seg instance proposals, and semantic segmentation models can help humans create or correct labels and can provide candidate pseudo-labels where appropriate. A pretrained model generating a mask for one prompted image does **not** by itself mean that the model has learned from the user's dataset.

Keep the two workflows connected through shared model adapters, lossless raster masks, dataset identities, and annotation provenance, but preserve their distinct purposes:

- **Assisted annotation:** a human prompts or reviews a model prediction for an image.
- **Semi-supervised training:** a training process learns from labelled and unlabelled training data using an explicit learning objective and reproducible experiment configuration.

The core learning cycle is:

`Labelled training images + unlabelled training images → semi-supervised training → validation-based model selection → final test evaluation`

An optional human-in-the-loop refinement cycle can then use the trained model to propose masks, collect corrections, create a new dataset version, and start another recorded experiment.

## Workspace and data model

The workspace should use a clear hierarchy:

- **Workspace:** user-level settings and the collection of projects.
- **Project:** task configuration, class catalogue, annotation settings, and project activity.
- **Dataset:** a named collection of images and their associated metadata/annotations.
- **Dataset version:** an immutable, reproducible snapshot of image membership, annotations, class definitions, and split assignments.
- **Experiment:** a training or evaluation run against a specific dataset version and model/configuration.
- **Model registry entry:** model architecture, weights/checkpoint, version, provenance, and supported inference format.

A project may contain multiple datasets. Dataset versions must not silently change when images or annotations are edited later.

### Dataset management capabilities

The dataset workspace should progressively provide:

- Multi-image import with format/size validation and useful rejected-file feedback.
- Original-image storage separated from lightweight thumbnails and metadata.
- SHA-256-based duplicate detection, with explicit handling for exact duplicates.
- Search and filters for filename, dimensions, annotation status, class presence, and other useful metadata.
- Bulk selection and dataset-level operations.
- Labelled, unlabelled, validation, and test pools, with explicit split assignment.
- Dataset statistics, including image counts, annotated-image counts, class distribution, and annotation counts.
- Dataset version snapshots, comparison, backup, and restore.
- Import/export manifests that preserve stable image and annotation identities where possible.

### Storage direction

The initial architecture should remain practical for a single-user browser workspace while keeping a migration path open:

- **Initial/local mode:** IndexedDB for project metadata, image blobs, thumbnails, and vector annotations; portable archive/manifest exports for backup and transfer.
- **Future cloud mode:** object storage for original images, thumbnails, and model artifacts; a server database for workspace/project/dataset metadata, permissions, and version records.
- Keep storage interfaces behind repository/service abstractions so the UI and annotation engine do not depend directly on one storage provider.

The local-first versus cloud-backed deployment choice is still an architectural decision to confirm. Do not present cloud synchronisation or multi-user collaboration as implemented until it exists.

## Annotation provenance and review

Every annotation used in learning workflows must retain its origin and review state. At minimum, distinguish:

- **Human-labelled:** created manually by an annotator.
- **Pseudo-labelled:** proposed by a model and not yet human-verified.
- **Human-corrected:** derived from a model suggestion and edited or explicitly verified by a human.

Store provenance as structured metadata rather than relying on UI labels alone. Preserve the model/version, inference configuration, confidence information, and review action for pseudo-labels. Model predictions must never silently overwrite trusted human annotations.

The review workflow should support:

- A queue of candidate annotations awaiting review.
- Accept, reject, and edit/correct actions.
- Confidence and model provenance display.
- Navigation between candidates and their source images.
- Separate counts for pending, accepted, rejected, and corrected suggestions.
- Audit/history records for review decisions.

## Semi-supervised learning approach

The first learning workflow should use a human-in-the-loop teacher–student/pseudo-labelling approach:

1. Select a labelled training pool and a separate unlabelled pool.
2. Train an initial model using trusted human labels.
3. Run inference over unlabelled images.
4. Generate candidate annotations with confidence and model provenance.
5. Apply configurable thresholds to prioritise candidates; confidence alone must not be treated as proof of correctness.
6. Route candidates through human review.
7. Add accepted or corrected annotations to a new dataset version.
8. Train a new model and evaluate it against a fixed validation/test protocol.
9. Compare the new run with the baseline before promoting the model or repeating the cycle.

Keep the test set isolated from training and pseudo-label selection to avoid evaluation leakage. Dataset splits and experiment inputs must be recorded so results can be reproduced.

## Model and training architecture

Separate browser inference from resource-intensive training. Keep the provider layer architecture-neutral so users can select among eligible model families (for example, class-aware detection/instance segmentation and promptable SAM-style segmentation) without changing the annotation workflow.

### Model licensing and integration policy

maskforge follows a permissively licensed core with optional, explicitly reviewed copyleft model integrations. The model registry accepts approved permissive software licenses by default; GPL/AGPL-family integrations require explicit opt-in and a documented compliance review. This does not mean AGPL models are prohibited: their obligations must be understood before deciding how the integration is packaged and distributed.

Review implementation code, exact checkpoint/weights, training-data/content terms and runtime dependencies independently. Unknown, non-commercial, research-only or otherwise incompatible terms block an integration. Record SPDX identifiers where applicable, authoritative source URLs and verification dates. Content licenses such as CC BY must be evaluated as content terms, not software licenses. This policy does not select or change the repository's own license.

RF-DETR Seg and SAM 2 are initial permissive evaluation candidates, not enabled dependencies. Ultralytics YOLO remains an optional AGPL candidate. Verify exact artifacts and integration boundaries before distribution or activation.

### Common model provider contract

The provider contract lives in `src/features/models`. It defines model descriptors, tasks, runtime capabilities, lifecycle methods, source-sized RGBA inputs, prompts, predictions, and raster masks. The registry enforces license evidence and explicit copyleft opt-in. Inference engines remain optional until an actual exported checkpoint is benchmarked in the target browser environment.

Keep masks as lossless raster data at the inference/review boundary. A single polygon cannot represent every mask: disconnected components, interior holes and thin structures must survive. Any vector conversion must explicitly preserve multiple rings/holes or report conversion loss. Store model/version, runtime, prompt and inference configuration with every suggestion.

### Benchmark harness

`benchmarkModelAdapter` provides repeatable adapter-level measurements using a fixed image/request: initialization time, warm-up runs, per-run inference latency, median/p95 latency, prediction counts, invalid-output counts and images per second. It does not claim to measure model download time, browser/GPU memory, runtime operator coverage or segmentation quality. Those require target-browser instrumentation and a labelled validation dataset. The caller owns adapter disposal.

### Browser-side inference

- Evaluate ONNX Runtime Web for supported inference workloads, including WebGPU and WASM fallback.
- Isolate inference in a Web Worker where supported; provide cancellation and deterministic resource cleanup.
- Load compatible models and run inference on selected images or batches.
- Convert outputs into lossless candidate masks and task-specific metadata before optional vector conversion.
- Surface confidence, model version and inference provenance to the review UI.

### Training and evaluation

- Use a separate PyTorch-capable training service for GPU-intensive training, fine-tuning, and large-scale pseudo-label generation.
- Record model architecture, code/configuration version, dataset version, split, random seed, hyperparameters, runtime/device, and metrics for every experiment.
- Store checkpoints and logs as experiment artifacts.
- Support exporting compatible models, such as ONNX, for browser-side inference.
- Keep the training integration API-based so maskforge can support an external service as well as an optional self-hosted trainer.

The exact deployment model (external training service, self-hosted trainer, or both) remains to be decided before implementation.

## Development milestones

### Milestone 1 — Complete dataset management

- Duplicate detection and duplicate handling.
- Dataset search, filtering, and bulk operations.
- Explicit labelled/unlabelled/validation/test splits.
- Dataset statistics and class-distribution summaries.
- Immutable dataset snapshots and version comparison.
- Backup/restore and portable manifests.
- Storage abstraction that preserves a future cloud migration path.

**Exit criteria:** a user can curate a dataset, define reproducible splits, create a versioned snapshot, and restore/export it without losing image-to-annotation relationships.

### Milestone 2 — Annotation quality and workflow

- Annotation status and provenance metadata.
- Human, pseudo, and human-corrected annotation states.
- Review queue with accept/reject/edit actions.
- Review history and suggestion-quality metrics.
- Automated browser-level tests for critical annotation and review interactions.

**Exit criteria:** model suggestions can be reviewed without compromising the identity or integrity of trusted annotations.

### Milestone 3 — Model-assisted annotation

- Architecture-neutral model adapter.
- Evaluate and integrate ONNX Runtime Web where suitable.
- Model loading and inference lifecycle.
- Candidate mask/geometry generation with confidence metadata.
- Review UI integrated with the existing vector editor.

**Exit criteria:** a compatible model can propose editable annotations and the user can review them end-to-end.

### Milestone 4 — Semi-supervised experiments

- Labelled and unlabelled dataset pools.
- Reproducible pseudo-label generation and configurable thresholds.
- Teacher–student or iterative self-training pipeline.
- Strict validation/test isolation.
- Comparison of human labels, raw pseudo-labels, and corrected predictions.
- Experiment configuration, logs, checkpoints, and evaluation metrics.

**Exit criteria:** a complete, reproducible baseline-to-iteration experiment can be run and compared without data leakage.

### Milestone 5 — Complete ML workspace

- Experiment dashboard and run comparison.
- Model registry and checkpoint management.
- Training/evaluation status and metrics.
- Model export and deployment handoff.
- Reproducible experiment reports and dataset/model lineage.

**Exit criteria:** users can trace a deployed/exported model back to its training run and exact dataset version.

## Non-goals and safeguards

- Do not make browser-based training the default for large models; use a training backend.
- Do not automatically promote unreviewed pseudo-labels to ground truth.
- Do not mix test data into training or pseudo-label selection.
- Do not mutate an existing dataset version when an experiment depends on it.
- Do not couple the annotation editor to one model architecture or storage provider.
- Do not claim cloud sync, collaboration, training, or model registry features until they are implemented and validated.

## Immediate next step

Dataset and annotation foundations are already substantially implemented in the current development branch. Do not reopen those completed milestones without a demonstrated defect. First, finish the **native raster-mask annotation foundation** so masks from SAM, YOLO-seg, and trained segmentation models can be stored, edited, reviewed, and exported without lossy polygon conversion. Then prioritize the **semi-supervised training workflow**: define labelled and unlabelled pools inside the training split, establish a reproducible supervised baseline, add a first semi-supervised training method, and evaluate it with strict validation/test isolation.

Continue model-assisted annotation as a supporting capability where it materially helps label creation and review. Do not let optional interactive-assistance polish become a blocker for the training engine. YOLO-seg and other model families remain candidates for task-appropriate detection/instance/semantic segmentation experiments; select training methods and adapters according to the task rather than assuming one architecture fits every segmentation type.
