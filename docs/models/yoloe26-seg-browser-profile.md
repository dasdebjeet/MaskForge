# YOLOE-26n-seg browser export profile

MaskForge's first YOLOE browser target is a **static text-prompt profile**. Ultralytics documents that text or visual prompt embeddings are baked into static exports such as ONNX. The exported ONNX file cannot accept a new prompt list at inference time; changing the categories requires another export from the original checkpoint.

## Create a profile

1. Open **Actions → Prepare YOLOE-26n-seg Prompt Profile → Run workflow**.
2. Enter comma-separated class prompts (up to 80 unique labels), for example: `person, bus, bicycle`.
3. Choose a short profile name and run the workflow.
4. The workflow exports `yoloe-26n-seg.onnx`, validates its static input and segmentation output contract, executes a zero-input forward pass with ONNX Runtime CPU, and publishes the ONNX file plus `yoloe-26n-seg-profile.json` to the `yoloe-26n-seg-profile-v1` release. This validates the exported graph on CPU; it does not validate browser WebGPU/WASM execution or model quality.

The feature branch now includes a browser adapter path: it loads the profile metadata and ONNX checkpoint, validates the prompt-dependent channel count, decodes instance masks in the existing YOLO worker, and saves proposals through the existing review flow. Each accepted proposal uses MaskForge's existing vector-conversion path. The default UI profile is a fixed COCO-style 80-class vocabulary; changing it requires exporting and publishing a replacement profile.

The adapter is implementation-complete but must still pass the repository build, browser WebGPU/WASM initialization, and real-image segmentation checks before it is considered a verified working model.

## Constraints

- The model's prompt vocabulary is fixed at export time.
- The workflow does not download weights into the application source tree.
- YOLOE's Ultralytics code/checkpoint path is AGPL-3.0 and must remain clearly labelled as optional copyleft.
- A successful export and ONNX Runtime CPU forward pass are not proof of browser WebGPU/WASM compatibility, real-image segmentation quality, or acceptable browser memory/latency.
- Keep accepted proposals on MaskForge's existing vector-conversion path; do not introduce raster-native accepted annotations.

## References

- [Ultralytics YOLOE documentation](https://docs.ultralytics.com/models/yoloe)
- [Ultralytics ONNX export documentation](https://docs.ultralytics.com/integrations/onnx)
