import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
const dstDir = path.join(root, 'public', 'ort');

if (!fs.existsSync(srcDir)) {
  console.warn('[copy-ort-wasm] onnxruntime-web dist not found; skipping.');
  process.exit(0);
}

fs.rmSync(dstDir, { recursive: true, force: true });
fs.mkdirSync(dstDir, { recursive: true });

// Only copy the exact SIMD WASM runtime used by `onnxruntime-web/wasm` (saves ~72 MB!)
const needed = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
let copied = 0;
for (const file of needed) {
  const src = path.join(srcDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(dstDir, file));
    copied++;
  }
}
console.log(`[copy-ort-wasm] Copied ${copied} ONNX Runtime WASM assets into public/ort/`);
