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

fs.mkdirSync(dstDir, { recursive: true });
let copied = 0;
for (const entry of fs.readdirSync(srcDir)) {
  if (/^ort-wasm-simd-threaded.*\.(wasm|mjs)$/.test(entry)) {
    fs.copyFileSync(path.join(srcDir, entry), path.join(dstDir, entry));
    copied++;
  }
}
console.log(`[copy-ort-wasm] Copied ${copied} ONNX Runtime WASM assets into public/ort/`);
