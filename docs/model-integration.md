# Model integration architecture

## Licensing policy

maskforge follows a **permissively licensed core with optional copyleft model integrations**.

The intent is to keep the main application available under a permissive project license while allowing users to opt into additional model integrations whose licenses carry copyleft obligations. Supporting an AGPL model is allowed by project policy; AGPL is not a prohibited or non-commercial license.

Every model release must be reviewed component by component before it is enabled:

1. Model implementation code.
2. The exact pretrained checkpoint/weights distributed or loaded.
3. Training-data terms and any restrictions relevant to the intended use.
4. Required inference runtime and redistributed dependencies.

### Integration classes

- **Permissive integrations:** Apache-2.0, MIT, BSD and other approved permissive software licenses. These are eligible by default once all code, weight, data and runtime evidence is complete.
- **Optional copyleft integrations:** GPL/AGPL-family software licenses may be supported, but require an explicit registration opt-in and a documented compliance review. The default registry policy does not enable them silently.
- **Restricted or unknown integrations:** Non-commercial, research-only, custom restrictive or unverified terms remain disabled unless a separate review establishes that the intended use is permitted.

Training-data/content licenses are evaluated separately from software licenses. For example, CC BY 4.0 is an attribution-based content license; it is not treated as a software license. Preserve attribution and any other applicable dataset terms.

### Important AGPL boundary

An AGPL integration does not automatically make every independent part of maskforge AGPL. Whether combining or distributing programs creates a work covered by AGPL depends on the actual technical and legal relationship between them. A separate adapter, package, process or service can help keep boundaries clear, but **separation by folder or process is not, by itself, a legal guarantee**.

Before distributing an AGPL integration, review the exact upstream license, checkpoint terms, how the integration communicates with the application, what is shipped together, and the source-code/network-use obligations that apply. Do not promise users that the core is unaffected until that review is complete. AGPL permits commercial use; it imposes conditions rather than banning commercial use.

The repository's own license is a separate project-level decision and has not been selected by this model-integration policy. Do not infer or change it from a third-party model's license.

Keep authoritative license URLs, the exact model/checkpoint version, a verification date, and the review outcome with every model record. Re-check terms when changing model versions or checkpoints.

## Architecture

The model layer is isolated under src/features/models and does not depend on a specific inference engine.

- ModelDescriptor describes provider, version, tasks, supported runtimes and license evidence.
- ModelAdapter defines initialize, predict and dispose lifecycle methods.
- ModelRegistry exposes only adapters that pass license checks and are explicitly marked available. Copyleft adapters require explicit opt-in at registration.
- ImageTensor is a normalized transport contract (source-sized RGBA bytes); preprocessing remains the adapter's responsibility.
- ModelPrediction carries task, class, confidence, optional box and optional mask.
- PredictionCandidate wraps model output with image/project scope, model/version/runtime provenance, prompt inputs, and a human-review status.

The production model layer does not bundle an inference engine. An isolated SAM 2.1 browser lab is being used to validate ONNX Runtime Web, WebGPU/WASM, Web Workers, preprocessing and prompt decoding before any production adapter or editor integration is approved.

## Candidate model families

These are evaluation candidates, not enabled integrations. A model family name is not a license grant.

| Candidate | Intended workflow | License direction | Current status |
|---|---|---|---|
| RF-DETR Seg | Class-aware automatic instance masks | Apache-2.0 code/checkpoints | Candidate; COCO image rights and runtime still require review |
| SAM 2.1 | Point/box-prompted interactive masks | Apache-2.0 code/checkpoints; SA-V data CC BY 4.0 | Candidate; browser runtime still requires validation |
| Ultralytics YOLO | Class-aware detection/instance masks | AGPL-3.0 code; optional copyleft path | Candidate; exact checkpoint, data, runtime and integration review remain open |
| Semantic segmentation models | Per-pixel class predictions | Evaluate permissive and copyleft candidates | Add after selecting a verified code + weights combination |

The initial benchmark should compare RF-DETR Seg and SAM 2 because they solve complementary tasks: automatic class-aware masks versus prompt-driven interactive masks. Ultralytics YOLO remains an optional candidate and can be evaluated once a specific checkpoint and compliant integration route are selected. A future provider picker can expose multiple adapters without branching the annotation workflow.

## Prediction and mask integrity

Masks remain raster data at the model boundary. Do not immediately convert them into the current single-contour polygon geometry.

A binary mask may contain disconnected components, interior holes, thin structures or details that contour simplification would destroy. Preserve the source-sized raster mask losslessly through candidate review. Any later vector conversion must explicitly support multiple outer rings and holes, be reversible where possible, and report conversion loss. Candidate predictions must not overwrite trusted annotations.

Prediction metadata must retain model ID/version, runtime, inference settings, prompt inputs, confidence, and a stable prediction ID. Review decisions must distinguish pending, accepted, rejected and human-corrected suggestions. A human correction must retain a link to the original prediction.

Candidate records are stored separately from AnnotationRecord in the browser-local IndexedDB `modelPredictions` store. This keeps unreviewed suggestions from changing trusted labels or image workflow state. The candidate lifecycle supports pending, accepted, rejected and corrected states; accepted/corrected records can retain the IDs of the annotations created from them. Rejecting a candidate changes its review state but does not discard the original raster output. The Annotation Studio now exposes an experimental SAM 2.1 assistant. It loads the current image's original blob, runs the existing SAM 2.1 worker, supports foreground/background points and box prompts, previews the returned source-sized raster mask, and saves a pending candidate with model revision, runtime, prompts, score and image/project identity. Reviewers can mark a pending candidate accepted or rejected. These review decisions update only the candidate record; they do not yet insert the raster into AnnotationRecord or create editable annotation objects.

## Runtime and lifecycle

The target browser flow is:

1. Load an eligible model adapter on demand.
2. Decode the source image to RGBA and validate dimensions.
3. Run inference off the main UI thread where supported.
4. Validate prediction dimensions, bounds and confidence before presenting candidates.
5. Keep raster masks intact while the user accepts, rejects or edits suggestions.
6. Dispose model resources when switching models or leaving the inference workflow.

Large-scale training and fine-tuning remain outside the browser. The training interface should be backend-neutral and record dataset snapshot, split, model/checkpoint, configuration, seed, metrics and artifacts for reproducibility.

## SAM 2.1 browser proof of concept

The experimental route `/sam2-lab` is isolated from the annotation editor. It loads SAM 2.1 Hiera-Tiny ONNX files from the `Geo-IA/evo-sam2.1-onnx` Hugging Face repository, pinned to revision `b3234dc`, and imports ONNX Runtime Web 1.22.0 from jsDelivr at runtime. No model weights or runtime package are committed to this repository. The model files are fetched on demand; the browser may cache them.

The lab runs preprocessing, encoder and prompt-decoder work inside a dedicated Web Worker. It attempts WebGPU first and falls back to WASM if session initialization fails. It supports foreground/background point prompts and a bounding-box prompt, displays the generated raster mask and reports image-encoding and prompt-inference latency. The image embedding is reused for subsequent prompts on the same image.

The standalone lab remains a feasibility harness and does not save masks. The Annotation Studio assistant reuses the same worker and stores masks as separate review candidates; candidates are not yet exported or inserted into annotations. It does not yet measure peak GPU memory, operator-by-operator placement, segmentation quality on a labelled dataset, cancellation during an active inference, or long-session memory stability. The external model export and CDN runtime are experimental dependencies, not a supported production integration. A successful build or session initialization is not evidence of segmentation quality.

The Evo model card describes self-contained ONNX encoder/decoder exports and documents the decoder prompt and mask-refinement tensor contract. Its repository is marked Apache-2.0; the underlying SAM 2.1 implementation/checkpoint and SA-V dataset terms remain independently documented above. Re-verify the exact artifact revision and license before relying on or redistributing it.

References: [Evo SAM 2.1 ONNX model card](https://huggingface.co/Geo-IA/evo-sam2.1-onnx), [SAM 2 upstream repository](https://github.com/facebookresearch/sam2), [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/), and [WebGPU execution provider](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html).

## Benchmark gates

Before an adapter is enabled, record:

- License evidence and review outcome for code, checkpoint, training data and runtime.
- Whether the adapter is permissive or copyleft, and any required user-facing notices or compliance steps.
- Supported task and output semantics (detection, instance, semantic or promptable segmentation).
- Model size, cold-start time, peak memory and inference latency on representative images.
- Browser/runtime compatibility, operator coverage and fallback behavior.
- Output quality on a fixed, documented validation set.
- Mask fidelity, including disconnected components and holes.
- Failure handling, cancellation and deterministic cleanup.

An adapter remains a candidate until all required gates pass.

## Upstream license review (2026-12-03)

- **RF-DETR Seg:** upstream documentation identifies all official RF-DETR-Seg sizes, Nano through 2XLarge, as Apache-2.0. The different terms associated with certain plus/NAS detection offerings should not be generalized to the Seg checkpoints. The pretrained checkpoints are COCO-pretrained; COCO does not own the underlying Flickr image copyrights, so dataset provenance still needs review for our training-data gate.
- **SAM 2.1:** upstream states that the model code, checkpoints, demo and training code are Apache-2.0. The SA-V dataset is CC BY 4.0. Browser export/runtime compatibility is not established by those license statements and remains a separate benchmark gate.
- **Ultralytics YOLO:** upstream's default licensing path is AGPL-3.0, with a separate commercial licensing option. We are not excluding it. The catalog entry remains a candidate until an exact release/checkpoint, training-data provenance, runtime and integration/distribution approach have been reviewed.
- No weights or third-party runtime have been added to the application.

Authoritative references:
- [RF-DETR pretrained model licensing](https://rfdetr.roboflow.com/latest/learn/pretrained/)
- [RF-DETR repository licensing](https://github.com/roboflow/rf-detr)
- [SAM 2 repository and checkpoint license](https://github.com/facebookresearch/sam2)
- [SA-V dataset terms](https://ai.meta.com/datasets/segment-anything-video-downloads/)
- [COCO terms of use](https://cocodataset.org/dataset/termsofuse.htm)
- [Ultralytics licensing](https://www.ultralytics.com/license)
- [Ultralytics repository](https://github.com/ultralytics/ultralytics)
- [RF-DETR ONNX export guide](https://rfdetr.roboflow.com/latest/exports/basics/)


## Native raster-mask annotations

Accepted SAM 2.1 suggestions are now materialized as first-class `rasterMasks` on the image's annotation record. Each object stores source-sized binary mask bytes, class and instance identity, timestamps, and provenance linking it to the original prediction and model version. IndexedDB structured cloning preserves the `Uint8Array` mask data without contour conversion.

The Annotation Studio renders these masks as a translucent class-coloured overlay alongside vector geometry. Native raster masks are included when saving the annotation record, and project class rename/merge/delete operations preserve or update their class references. This first increment supports accepting and displaying the native mask; direct raster selection, translation, brush/erase editing, and complete lossless native-JSON/archive round trips remain follow-up work. Do not describe those editing/export capabilities as complete until implemented and tested.

External polygon-only formats must not silently convert a raster mask into a single polygon. Until a format-specific lossless representation is implemented, report the limitation and preserve the original mask in maskforge-native data.


## Shared-canvas AI assistance

SAM 2.1 AI Assist is integrated into the Annotation Studio side panel. The prompt layer is rendered over the primary annotation viewport and maps pointer coordinates through the same image rectangle transform used by vector editing, so prompts and mask previews stay aligned while zooming and panning. Model loading, image encoding, prompt mode, candidate history, and human review remain in the side panel. Accepted predictions are saved as native raster masks using the active class; they are not converted into polygons.


## Native raster-mask editing

Accepted prediction masks are editable as source-sized raster annotations inside the single-image Annotation Canvas. Select a mask by clicking a foreground pixel, drag it to reposition it, or use the Raster Mask toolbar to paint/erase pixels with an adjustable circular brush. Delete removes only the selected raster annotation. Raster edits preserve the original prediction provenance and class/instance identity; brush, erase, move, delete, and undo/redo operate on copied pixel buffers so prior history snapshots remain intact. Save the image annotation record to persist edits. Dataset-wide batch prediction and review remain outside this single-image workflow.
