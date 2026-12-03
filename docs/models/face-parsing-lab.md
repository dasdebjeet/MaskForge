# Face-parsing browser experiment

Route: `/sam2-lab?mode=face-parsing`

This isolated proof of concept evaluates a face-specialist parser alongside SAM 2.1. It does not write annotations to projects, change the annotation editor, or train/fine-tune a model.

## Model under evaluation

The initial target is the BiSeNet face-parsing ONNX model published by [yakhyo/face-parsing](https://github.com/yakhyo/face-parsing). The upstream project provides ResNet18 and ResNet34 ONNX weights and describes a 19-class output trained on CelebAMask-HQ. The lab asks the user to select a local ONNX file; MaskForge does not bundle or redistribute model weights.

- Upstream code license: MIT.
- Model input: RGB, 512 × 512, ImageNet mean/std normalization.
- Expected output: `[1, 19, H, W]` class logits.
- Backends: WebGPU first when available, WASM fallback.
- Model source: [official upstream releases](https://github.com/yakhyo/face-parsing/releases).

## Crop workflow

1. Load a portrait image.
2. Select the local ResNet18 or ResNet34 ONNX file.
3. Draw a roughly square crop around one face, leaving a little margin.
4. Run inference.
5. Inspect the composite face mask over the original image.

The selected crop is taken from the original image before resizing to 512 × 512. This preserves more face detail than resizing an entire high-resolution image to the model input. The mask is mapped back to the crop's original-image coordinates.

The composite mask includes classes 1–13 (skin, facial features, ears and related facial components) and excludes class 14 neck, class 15 neck lace, class 16 clothing, class 17 hair, class 18 hat and class 0 background. This is a deliberate initial policy for testing a face-without-neck mask; it may need adjustment after visual evaluation.

## Important licensing caution

The upstream implementation is MIT-licensed, but that does not automatically clear the pretrained weights or their training data for every use. The model is reported as trained on CelebAMask-HQ; some third-party model listings flag non-commercial research/educational restrictions for that dataset. Treat the pretrained weights as research-only until the exact dataset and checkpoint terms are verified for the intended use. This is not a legal determination.

## Known limitations

- This is a single-face crop experiment, not automatic face detection or multi-face instance segmentation.
- The crop is square-expanded around the user's selection. Very tight or poorly centered crops can reduce quality.
- The output is a semantic composite mask, not a separate instance per facial component.
- The upstream model itself resizes to 512 × 512, so crop selection helps small faces but does not create native-resolution inference.
- Browser execution, WebGPU operator support, memory use and prediction quality require real-device smoke testing.
- No mask is accepted into the annotation editor or persisted.

## Next evaluation

Compare the face-parsing result against SAM 2.1 on the same portraits, especially face/neck separation, hairline, ears, profile views, occlusion, small faces and high-resolution originals. Record mask quality, inference time, backend and crop dimensions. Only after that should we decide whether to promote this model to a supported provider.
