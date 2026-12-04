# SAM 3 / SAM 3.1 browser-runtime feasibility

**Decision: do not enable SAM 3 in the browser-only AI Assist yet.** Keep SAM 2.1 Tiny as the only active interactive provider. SAM 3 is a strong functional candidate, but its official distribution is not currently a drop-in replacement for the existing ONNX Runtime Web worker.

## Why SAM 3 is attractive

SAM 3 adds promptable concept segmentation: short text prompts and image exemplars can find all matching instances, while retaining visual prompts such as positive/negative points, boxes, and masks. That would add a genuinely different workflow to MaskForge rather than merely duplicating SAM 2. Meta's current release notes identify SAM 3.1 as an updated checkpoint line focused on more efficient multi-object video tracking.

For MaskForge's single-image workflow, the useful first target is the image detector/segmenter and its text + visual refinement path. Video tracking is out of scope for this integration.

## Browser feasibility findings

- The official repository documents a Python/PyTorch implementation. Its current setup instructions require PyTorch 2.7+, a CUDA-capable GPU with CUDA 12.6+, and authenticated access to the gated Hugging Face checkpoints.
- The official model is 848M parameters and combines a DETR-style concept detector with a tracker/interactive refinement architecture.
- The official examples return masks, boxes, and scores, so the output can conceptually map to MaskForge's raster prediction candidate format.
- The official repository and model card do not provide a supported ONNX export or ONNX Runtime Web deployment path. A browser build therefore requires a separate export/porting effort; it cannot safely reuse the SAM 2.1 worker or assume that the current ONNX Runtime WebGPU path will execute it.
- A custom export must preserve the detector, text/image-exemplar conditioning, visual refinement, preprocessing, and postprocessing. Dynamic shapes, tokenizer/text encoder dependencies, model operators, memory use, and WebGPU kernel coverage all need explicit validation. Exporting only one subgraph would not constitute a complete SAM 3 integration.
- The Hugging Face checkpoint is gated and requires accepting Meta's model access conditions before download.

## License and distribution gate

SAM 3 is distributed under Meta's custom **SAM License**, not Apache-2.0 or MIT. The license grants limited rights and includes redistribution conditions, use restrictions, and other obligations. The model card labels the license as `other`. Treat the code and weights as SAM-Licensed; do not mark them permissively licensed or bundle/redistribute the checkpoints until the exact terms have been reviewed for MaskForge's intended distribution.

Training-data provenance and the complete runtime dependency/license picture are not sufficiently established for a permissive-license claim. The catalog therefore records these fields as unresolved.

## Recommended integration route

1. Keep SAM 3 / SAM 3.1 in the model catalog as a **candidate only**, with no browser runtime declared and no provider registered.
2. Prototype export in an isolated branch/workspace, starting with a minimal image-only inference graph and one fixed-size input. Do not change the production SAM 2.1 worker.
3. Prove end-to-end parity against official PyTorch outputs on a small representative image set: text prompts, positive/negative visual refinement, multiple returned instances, original-resolution binary masks, boxes, and scores.
4. Test the exported graph in ONNX Runtime Web with WebGPU and WASM separately. Record model download size, peak browser memory, first-run load time, warm inference latency, and failure behavior on unsupported browsers.
5. Only add an interactive provider after the complete pipeline passes those tests and license/access/distribution review is complete. The provider should expose text and visual capabilities separately; the current point/box-only SAM 2 UI must not be assumed to represent SAM 3's full workflow.
6. If a reliable browser export is not practical, keep SAM 3 out of the browser-only product rather than silently introducing a hosted inference dependency.

## Current status

| Area | Finding |
|---|---|
| Segmentation capability | Strong fit; text + visual prompts and multi-instance concept masks |
| Official inference path | PyTorch / CUDA |
| Official ONNX Runtime Web path | Not documented / not provided |
| Browser WebGPU/WASM | Unverified; custom export required |
| Checkpoint access | Gated Hugging Face access |
| License | Custom SAM License; review required |
| MaskForge adapter | Not implemented |
| AI Assist availability | Disabled; SAM 2.1 remains the only active provider |

## Sources

- Meta SAM 3 repository and installation/model details: https://github.com/facebookresearch/sam3
- Official SAM License: https://github.com/facebookresearch/sam3/blob/main/LICENSE
- Official gated model card and Transformers usage: https://huggingface.co/facebook/sam3
- Meta SAM 3 overview: https://ai.meta.com/sam3/
- ONNX Runtime Web execution-provider/browser support matrix: https://onnxruntime.ai/docs/get-started/with-javascript/web.html
