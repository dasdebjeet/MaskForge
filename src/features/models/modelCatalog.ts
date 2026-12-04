import type { ModelDescriptor } from "./modelTypes";

/**
 * Curated evaluation shortlist. These are deliberately candidates, not enabled
 * adapters: runtime/export compatibility and complete license evidence remain
 * mandatory before registration.
 */
export const MODEL_CATALOG: ModelDescriptor[] = [
  {
    id: "roboflow/rf-detr-seg",
    name: "RF-DETR Seg",
    provider: "Roboflow",
    version: "official-segmentation-checkpoints",
    description: "Class-aware automatic instance segmentation; official RF-DETR-Seg sizes are Apache-2.0.",
    tasks: ["instance-segmentation"],
    runtimes: ["browser-webgpu", "browser-wasm"],
    availability: "candidate",
    license: {
      code: "Apache-2.0",
      weights: "Apache-2.0",
      // COCO images have source-specific Flickr rights; do not infer a blanket
      // training-data grant from the model checkpoint's Apache license.
      trainingData: null,
      runtime: null,
      sources: [
        "https://rfdetr.roboflow.com/latest/learn/pretrained/",
        "https://github.com/roboflow/rf-detr",
        "https://cocodataset.org/dataset/termsofuse.htm",
      ],
    },
  },
  {
    id: "facebookresearch/sam3",
    name: "SAM 3 / SAM 3.1",
    provider: "Meta AI",
    version: "SAM 3.1",
    description: "Open-vocabulary concept segmentation with text, exemplar, point, box, and mask prompts. Browser runtime and license evidence require separate validation.",
    tasks: ["promptable-segmentation", "instance-segmentation"],
    // No browser runtime is claimed: the official implementation currently
    // documents a PyTorch/CUDA path, not an ONNX Runtime Web deployment.
    runtimes: [],
    availability: "candidate",
    license: {
      code: "SAM License",
      weights: "SAM License",
      trainingData: null,
      runtime: null,
      sources: [
        "https://github.com/facebookresearch/sam3",
        "https://github.com/facebookresearch/sam3/blob/main/LICENSE",
        "https://huggingface.co/facebook/sam3",
      ],
    },
  },
  {
    id: "facebookresearch/sam2",
    name: "SAM 2",
    provider: "Meta AI",
    version: "SAM 2.1",
    description: "Promptable image/video segmentation from points and boxes; suitable for interactive mask refinement.",
    tasks: ["promptable-segmentation"],
    runtimes: ["browser-webgpu", "browser-wasm"],
    availability: "candidate",
    license: {
      code: "Apache-2.0",
      weights: "Apache-2.0",
      trainingData: "CC-BY-4.0",
      // A browser-compatible execution/export path still needs validation.
      runtime: null,
      sources: [
        "https://github.com/facebookresearch/sam2",
        "https://ai.meta.com/datasets/segment-anything-video-downloads/",
      ],
    },
  },
  {
    id: "ultralytics/yolo",
    name: "Ultralytics YOLO (optional copyleft integration)",
    provider: "Ultralytics",
    version: "checkpoint-to-be-selected",
    description: "Optional class-aware detection/instance-segmentation integration; requires explicit AGPL review and opt-in.",
    tasks: ["object-detection", "instance-segmentation"],
    runtimes: ["browser-webgpu", "browser-wasm"],
    availability: "candidate",
    license: {
      code: "AGPL-3.0-only",
      // Exact checkpoint, training-data provenance and inference runtime are
      // intentionally unresolved until a concrete YOLO release is selected.
      weights: null,
      trainingData: null,
      runtime: null,
      sources: [
        "https://github.com/ultralytics/ultralytics",
        "https://www.ultralytics.com/license",
      ],
    },
  },
];
