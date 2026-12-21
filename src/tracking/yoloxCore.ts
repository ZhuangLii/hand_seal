/**
 * Pure (DOM-free) YOLOX-nano pre/post-processing for the NARUTO hand-sign detector
 * (Kazuhito00/NARUTO-HandSignDetection, MIT). Model: input [1,3,416,416] float32 BGR 0..255,
 * letterboxed top-left with pad value 114. Output: [1, 3549, 21] = cx,cy,w,h,obj + 16 class logits(sigmoided).
 */

export const YOLOX_INPUT = 416;
export const YOLOX_STRIDES = [8, 16, 32];
export const YOLOX_NUM_CLASSES = 16;

export interface SealDetection {
  /** Model class id (0 = 子 … 11 = 亥, 12 = 合掌, 13 = unknown, 14 = 壬) */
  classId: number;
  score: number;
  /** Bounding box in source-image normalized coords [0,1] */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

let gridCache: { gx: Float32Array; gy: Float32Array; st: Float32Array } | null = null;

function getGrid() {
  if (gridCache) return gridCache;
  let total = 0;
  for (const s of YOLOX_STRIDES) total += (YOLOX_INPUT / s) * (YOLOX_INPUT / s);
  const gx = new Float32Array(total);
  const gy = new Float32Array(total);
  const st = new Float32Array(total);
  let k = 0;
  for (const s of YOLOX_STRIDES) {
    const n = YOLOX_INPUT / s;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        gx[k] = x;
        gy[k] = y;
        st[k] = s;
        k++;
      }
    }
  }
  gridCache = { gx, gy, st };
  return gridCache;
}

/** Letterbox ratio used for a source frame of size w×h. */
export function letterboxRatio(w: number, h: number): number {
  return Math.min(YOLOX_INPUT / h, YOLOX_INPUT / w);
}

/**
 * Convert an RGBA 416×416 letterboxed image (already padded with 114 grey) to CHW BGR float32.
 */
export function rgbaToBgrChw(rgba: Uint8ClampedArray | Uint8Array, out?: Float32Array): Float32Array {
  const area = YOLOX_INPUT * YOLOX_INPUT;
  const t = out ?? new Float32Array(3 * area);
  for (let i = 0, p = 0; i < area; i++, p += 4) {
    t[i] = rgba[p + 2]; // B
    t[area + i] = rgba[p + 1]; // G
    t[2 * area + i] = rgba[p]; // R
  }
  return t;
}

/**
 * Decode raw YOLOX output. Returns the best detections (class-agnostic NMS, max `maxDet`).
 */
export function decodeYolox(
  data: Float32Array,
  ratio: number,
  srcW: number,
  srcH: number,
  scoreThreshold = 0.3,
  nmsIou = 0.45,
  maxDet = 3
): SealDetection[] {
  const { gx, gy, st } = getGrid();
  const stride = 5 + YOLOX_NUM_CLASSES;
  const n = data.length / stride;
  const cands: Array<SealDetection & { bx1: number; by1: number; bx2: number; by2: number }> = [];

  for (let i = 0; i < n; i++) {
    const o = i * stride;
    const obj = data[o + 4];
    if (obj < scoreThreshold) continue;
    let best = -1;
    let bestScore = 0;
    for (let c = 0; c < YOLOX_NUM_CLASSES; c++) {
      const s = obj * data[o + 5 + c];
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    if (best < 0 || bestScore < scoreThreshold) continue;
    const cx = (data[o] + gx[i]) * st[i];
    const cy = (data[o + 1] + gy[i]) * st[i];
    const w = Math.exp(data[o + 2]) * st[i];
    const h = Math.exp(data[o + 3]) * st[i];
    const bx1 = (cx - w / 2) / ratio;
    const by1 = (cy - h / 2) / ratio;
    const bx2 = (cx + w / 2) / ratio;
    const by2 = (cy + h / 2) / ratio;
    cands.push({
      classId: best,
      score: bestScore,
      bx1,
      by1,
      bx2,
      by2,
      x1: Math.max(0, bx1 / srcW),
      y1: Math.max(0, by1 / srcH),
      x2: Math.min(1, bx2 / srcW),
      y2: Math.min(1, by2 / srcH)
    });
  }

  cands.sort((a, b) => b.score - a.score);
  const keep: SealDetection[] = [];
  const kept: typeof cands = [];
  for (const c of cands) {
    let suppressed = false;
    for (const k of kept) {
      const ix = Math.max(0, Math.min(c.bx2, k.bx2) - Math.max(c.bx1, k.bx1));
      const iy = Math.max(0, Math.min(c.by2, k.by2) - Math.max(c.by1, k.by1));
      const inter = ix * iy;
      const areaA = (c.bx2 - c.bx1) * (c.by2 - c.by1);
      const areaB = (k.bx2 - k.bx1) * (k.by2 - k.by1);
      if (inter / Math.max(1e-6, areaA + areaB - inter) > nmsIou) {
        suppressed = true;
        break;
      }
    }
    if (suppressed) continue;
    kept.push(c);
    keep.push({ classId: c.classId, score: c.score, x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2 });
    if (keep.length >= maxDet) break;
  }
  return keep;
}
