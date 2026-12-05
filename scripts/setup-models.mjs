import { createWriteStream } from "node:fs";
import { access, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "public", "models", "manifest.json");
const modelsRoot = join(root, "public", "models");
const force = process.argv.includes("--force");
const MIB = 1024 * 1024;
const EXPECTED_BYTES = {
  "sam2.1-tiny": {
    "vision_encoder_fp16.onnx": 67_313_499,
    "prompt_encoder_mask_decoder_fp16.onnx": 8_755_200,
    "vision_encoder.onnx": 134_429_092,
    "prompt_encoder_mask_decoder.onnx": 17_068_058,
  },
  "yolo26n-seg": {
    "yolo26n-seg.onnx": 11_219_178,
  },
};
const WASM_ENCODER_PART_BYTES = 90 * MIB;

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function isValidFile(path, expectedBytes) {
  if (force || !(await exists(path))) return false;
  const details = await stat(path);
  if (details.size === expectedBytes) return true;
  console.warn(`Re-downloading incomplete asset: ${path} (${details.size}/${expectedBytes} bytes)`);
  return false;
}

async function downloadAsset(modelId, tag, filename, destination) {
  const expectedBytes = EXPECTED_BYTES[modelId]?.[filename];
  if (!expectedBytes) throw new Error(`No expected size is registered for ${modelId}/${filename}.`);
  await mkdir(dirname(destination), { recursive: true });
  if (await isValidFile(destination, expectedBytes)) {
    console.log(`Already present: ${modelId}/${filename}`);
    return;
  }

  const url = `https://github.com/dasdebjeet/maskforge/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`;
  const temporary = `${destination}.download`;
  await rm(temporary, { force: true });
  console.log(`Downloading ${modelId}/${filename} (${(expectedBytes / MIB).toFixed(1)} MiB)…`);

  try {
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok || !response.body) {
      throw new Error(`GitHub Release download failed (HTTP ${response.status}) for ${filename}.`);
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      throw new Error(`GitHub returned HTML instead of the model asset ${filename}. Check that release tag ${tag} contains this asset.`);
    }

    let received = 0;
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length;
        if (received > expectedBytes) {
          callback(new Error(`Downloaded ${filename} is larger than expected (${received}/${expectedBytes} bytes).`));
          return;
        }
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(temporary));
    if (received !== expectedBytes) {
      throw new Error(`Downloaded ${filename} has an unexpected size (${received}/${expectedBytes} bytes).`);
    }
    await rename(temporary, destination);
    console.log(`Saved ${filename} (${received.toLocaleString()} bytes).`);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function prepareSam(model) {
  const target = join(modelsRoot, "sam2.1-tiny");
  const releaseTag = model.release?.tag;
  const assets = model.assets;
  if (!releaseTag || !assets?.webgpu?.length || assets.webgpu.length !== 2 ||
      !assets.wasmEncoderParts?.length || assets.wasmEncoderParts.length !== 2 || !assets.wasmDecoder) {
    throw new Error("The SAM 2.1 Tiny entry in public/models/manifest.json is incomplete.");
  }

  for (const filename of assets.webgpu) {
    await downloadAsset("sam2.1-tiny", releaseTag, filename, join(target, filename));
  }
  await downloadAsset("sam2.1-tiny", releaseTag, assets.wasmDecoder, join(target, assets.wasmDecoder));

  const partPaths = assets.wasmEncoderParts.map(filename => join(target, filename));
  const partsReady = await Promise.all(partPaths.map(async (path, index) => {
    const expected = index === 0 ? WASM_ENCODER_PART_BYTES : EXPECTED_BYTES["sam2.1-tiny"]["vision_encoder.onnx"] - WASM_ENCODER_PART_BYTES;
    return isValidFile(path, expected);
  }));
  if (partsReady.every(Boolean)) {
    console.log("Already present: split SAM WASM image encoder");
    return;
  }

  const fullEncoder = join(target, "vision_encoder.onnx");
  await downloadAsset("sam2.1-tiny", releaseTag, "vision_encoder.onnx", fullEncoder);
  const bytes = await readFile(fullEncoder);
  const splitAt = WASM_ENCODER_PART_BYTES;
  await writeFile(`${partPaths[0]}.download`, bytes.subarray(0, splitAt));
  await writeFile(`${partPaths[1]}.download`, bytes.subarray(splitAt));
  await rename(`${partPaths[0]}.download`, partPaths[0]);
  await rename(`${partPaths[1]}.download`, partPaths[1]);
  await rm(fullEncoder, { force: true });
  console.log(`Prepared split SAM WASM encoder: ${partPaths.map(path => path.split(/[\\/]/).pop()).join(" + ")}`);
}

async function prepareYolo(model) {
  const releaseTag = model.release?.tag;
  const filename = model.assets?.default;
  if (!releaseTag || !filename) throw new Error("The YOLO26-seg entry in public/models/manifest.json is incomplete.");
  await downloadAsset("yolo26n-seg", releaseTag, filename, join(modelsRoot, "yolo26n-seg", filename));
}

async function main() {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const models = manifest.models ?? {};
  if (!models["sam2.1-tiny"] || !models["yolo26n-seg"]) {
    throw new Error("The model manifest must define sam2.1-tiny and yolo26n-seg.");
  }

  await mkdir(modelsRoot, { recursive: true });
  await prepareSam(models["sam2.1-tiny"]);
  await prepareYolo(models["yolo26n-seg"]);
  console.log("\nLocal model assets are ready. Restart or refresh the Vite dev server before testing AI Assist.");
}

main().catch(error => {
  console.error("\nModel setup failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
