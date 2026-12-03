# Model integration architecture

## Policy

maskforge uses a permissive-license-only policy for bundled model integrations. A model is not eligible merely because its repository is public or its implementation code is permissively licensed.

Before an adapter can be marked available, review and record the exact terms for:

1. Model implementation code.
2. The exact pretrained checkpoint/weights distributed or downloaded.
3. Training data and any dataset-specific restrictions that affect the intended use.
4. Required runtime and redistributed dependencies.

The initial SPDX allowlist is Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD and Zlib and CC-BY-4.0 for attributed content/data assets. This is a project policy, not a legal conclusion. Unknown, custom, research-only, non-commercial, attribution-restricted or copyleft terms remain blocked until explicitly reviewed. Keep authoritative license URLs and a verification date with every model record. Re-check terms when changing model versions or checkpoints.

The repository's own license is a separate decision from third-party model licenses. Do not infer or change the repository license from an adapter's license.

## Architecture

The model layer is isolated under `src/features/models` and does not depend on a specific inference engine.

- `ModelDescriptor` describes provider, version, tasks, supported runtimes and license evidence.
- `ModelAdapter` defines initialize, predict and dispose lifecycle methods.
- `ModelRegistry` exposes only adapters that pass the license gate and are explicitly marked available.
- `ImageTensor` is a normalized transport contract (source-sized RGBA bytes); preprocessing remains the adapter's responsibility.
- `ModelPrediction` carries task, class, confidence, optional box and optional mask.

No inference engine is bundled yet. ONNX Runtime Web, WebGPU/WASM, Web Workers and external training/inference services will be evaluated independently. Do not add a runtime dependency until an end-to-end model export and browser benchmark demonstrates support for the selected model's operators and output decoding.

## Candidate model families

These are evaluation candidates, not enabled integrations. A model family name is not a license grant.

| Candidate | Intended workflow | Current status |
|---|---|---|
| RF-DETR Seg (standard sizes only) | Class-aware automatic instance masks | Code/checkpoints: Apache-2.0; COCO image rights and runtime still require review |
| SAM 2.1 | Point/box-prompted interactive masks | Code/checkpoints: Apache-2.0; SA-V data: CC BY 4.0; browser runtime still requires validation |
| YOLO implementations | Class-aware detection/instance masks | Evaluate only individual implementations/checkpoints that pass the permissive policy; do not assume Ultralytics licensing qualifies |
| Semantic segmentation models | Per-pixel class predictions | Add after selecting a permissively licensed code + weights combination |

The initial benchmark should compare RF-DETR Seg and SAM 2 because they solve complementary tasks: automatic class-aware masks versus prompt-driven interactive masks. A future provider picker can expose multiple adapters without branching the annotation workflow.

## Prediction and mask integrity

Masks remain raster data at the model boundary. Do not immediately convert them into the current single-contour polygon geometry.

A binary mask may contain disconnected components, interior holes, thin structures or details that contour simplification would destroy. Preserve the source-sized raster mask losslessly through candidate review. Any later vector conversion must explicitly support multiple outer rings and holes, be reversible where possible, and report conversion loss. Candidate predictions must not overwrite trusted annotations.

Prediction metadata must retain model ID/version, runtime, inference settings, prompt inputs, confidence, and a stable prediction ID. Review decisions must distinguish pending, accepted, rejected and human-corrected suggestions. A human correction must retain a link to the original prediction.

## Runtime and lifecycle

The target browser flow is:

1. Load an eligible model adapter on demand.
2. Decode the source image to RGBA and validate dimensions.
3. Run inference off the main UI thread where supported.
4. Validate prediction dimensions, bounds and confidence before presenting candidates.
5. Keep raster masks intact while the user accepts, rejects or edits suggestions.
6. Dispose model resources when switching models or leaving the inference workflow.

Large-scale training and fine-tuning remain outside the browser. The training interface should be backend-neutral and record dataset snapshot, split, model/checkpoint, configuration, seed, metrics and artifacts for reproducibility.

## Benchmark gates

Before an adapter is enabled, record:

- License evidence for code, checkpoint, training data and runtime.
- Supported task and output semantics (detection, instance, semantic or promptable segmentation).
- Model size, cold-start time, peak memory and inference latency on representative images.
- Browser/runtime compatibility, operator coverage and fallback behavior.
- Output quality on a fixed, documented validation set.
- Mask fidelity, including disconnected components and holes.
- Failure handling, cancellation and deterministic cleanup.

An adapter remains a candidate until all required gates pass.


## Upstream license review (2026-12-03)

- **RF-DETR Seg:** upstream documentation identifies the standard RF-DETR-Seg checkpoints and package as Apache-2.0. Do not include RF-DETR `plus` or NAS variants in this shortlist because their model terms differ. The pretrained checkpoints are COCO-pretrained; COCO's annotations are CC BY 4.0, but COCO does not own the underlying Flickr image copyrights. The image terms therefore remain unresolved for our strict training-data gate.
- **SAM 2.1:** upstream states that the model code, checkpoints, demo and training code are Apache-2.0. The SA-V dataset is CC BY 4.0. Browser export/runtime compatibility is not established by those license statements and remains a separate benchmark gate.
- Both remain catalog candidates, not registered/available adapters. No weights or third-party runtime have been added to the application.

Authoritative references:
- [RF-DETR pretrained model licensing](https://rfdetr.roboflow.com/latest/learn/pretrained/)
- [RF-DETR repository licensing](https://github.com/roboflow/rf-detr)
- [SAM 2 repository and checkpoint license](https://github.com/facebookresearch/sam2)
- [SA-V dataset terms](https://ai.meta.com/datasets/segment-anything-video-downloads/)
- [COCO terms of use](https://cocodataset.org/dataset/termsofuse.htm)
- [RF-DETR ONNX export guide](https://rfdetr.roboflow.com/latest/exports/basics/)
