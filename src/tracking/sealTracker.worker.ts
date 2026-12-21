import * as ort from 'onnxruntime-web/wasm';
import { YOLOX_INPUT, decodeYolox, letterboxRatio, rgbaToBgrChw, type SealDetection } from './yoloxCore';

interface InitMsg {
  type: 'init';
  origin: string;
}
interface StartStreamMsg {
  type: 'startStream';
  readable: ReadableStream<VideoFrame>;
}
interface StopStreamMsg {
  type: 'stopStream';
}
interface PauseMsg {
  type: 'pause';
  paused: boolean;
}
interface FrameMsg {
  type: 'frame';
  buffer: ArrayBuffer;
  width: number;
  height: number;
}

type InMsg = InitMsg | StartStreamMsg | StopStreamMsg | PauseMsg | FrameMsg;

const MIN_INFER_INTERVAL_MS = 80; // ~12 Hz steady cadence

let session: ort.InferenceSession | null = null;
let inputName = 'images';
let paused = false;
let lastRunMs = 0;
let activeReader: ReadableStreamDefaultReader<VideoFrame> | null = null;
let streamToken = 0;

let lbCanvas: OffscreenCanvas | null = null;
let lbCtx: OffscreenCanvasRenderingContext2D | null = null;
let srcCanvas: OffscreenCanvas | null = null;
let srcCtx: OffscreenCanvasRenderingContext2D | null = null;
const inputBuffer = new Float32Array(3 * YOLOX_INPUT * YOLOX_INPUT);

function ensureLetterboxCtx(): OffscreenCanvasRenderingContext2D | null {
  if (lbCtx) return lbCtx;
  if (typeof OffscreenCanvas === 'undefined') return null;
  lbCanvas = new OffscreenCanvas(YOLOX_INPUT, YOLOX_INPUT);
  lbCtx = lbCanvas.getContext('2d', { willReadFrequently: true });
  return lbCtx;
}

async function stopActiveReader(): Promise<void> {
  streamToken++;
  if (activeReader) {
    try {
      await activeReader.cancel();
    } catch {
      // ignore
    }
    try {
      activeReader.releaseLock();
    } catch {
      // ignore
    }
    activeReader = null;
  }
}

async function runInferenceOnSource(
  source: CanvasImageSource,
  srcW: number,
  srcH: number
): Promise<{ dets: SealDetection[]; inferenceMs: number }> {
  const ctx = ensureLetterboxCtx();
  if (!ctx || !session) return { dets: [], inferenceMs: 0 };

  const ratio = letterboxRatio(srcW, srcH);
  const drawW = Math.max(1, Math.floor(srcW * ratio));
  const drawH = Math.max(1, Math.floor(srcH * ratio));

  ctx.fillStyle = 'rgb(114, 114, 114)';
  ctx.fillRect(0, 0, YOLOX_INPUT, YOLOX_INPUT);
  ctx.drawImage(source, 0, 0, drawW, drawH);

  const imgData = ctx.getImageData(0, 0, YOLOX_INPUT, YOLOX_INPUT);
  rgbaToBgrChw(imgData.data, inputBuffer);

  const tensor = new ort.Tensor('float32', inputBuffer, [1, 3, YOLOX_INPUT, YOLOX_INPUT]);
  const t0 = performance.now();
  const outputs = await session.run({ [inputName]: tensor });
  const inferenceMs = performance.now() - t0;

  const firstKey = Object.keys(outputs)[0];
  const outTensor = outputs[firstKey];
  const dets = decodeYolox(outTensor.data as Float32Array, ratio, srcW, srcH, 0.28, 0.5, 4).filter(
    (d) => d.classId !== 13
  );
  return { dets, inferenceMs };
}

async function consumeStream(readable: ReadableStream<VideoFrame>, token: number): Promise<void> {
  const reader = readable.getReader();
  activeReader = reader;

  try {
    while (token === streamToken) {
      const { value: frame, done } = await reader.read();
      if (done || !frame) break;

      try {
        if (token !== streamToken || paused || !session) continue;
        const now = performance.now();
        if (now - lastRunMs < MIN_INFER_INTERVAL_MS) continue;
        lastRunMs = now;

        const w = frame.displayWidth || frame.codedWidth || 320;
        const h = frame.displayHeight || frame.codedHeight || 240;
        const result = await runInferenceOnSource(frame, w, h);
        self.postMessage({
          type: 'result',
          detections: result.dets,
          inferenceMs: result.inferenceMs
        });
      } catch {
        // drop single bad frame
      } finally {
        frame.close();
      }
    }
  } catch {
    // stream ended
  } finally {
    if (activeReader === reader) activeReader = null;
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

self.onmessage = async (ev: MessageEvent<InMsg>) => {
  const msg = ev.data;

  if (msg.type === 'init') {
    try {
      ort.env.wasm.wasmPaths = `${msg.origin}/ort/`;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;

      const modelRes = await fetch(`${msg.origin}/models/yolox_nano.onnx`);
      if (!modelRes.ok) {
        throw new Error(`Failed to fetch model (${modelRes.status})`);
      }
      const modelBuf = await modelRes.arrayBuffer();
      session = await ort.InferenceSession.create(modelBuf, {
        executionProviders: ['wasm']
      });
      inputName = session.inputNames[0] ?? 'images';
      self.postMessage({ type: 'ready' });
    } catch (err) {
      self.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : 'Seal worker init failed'
      });
    }
    return;
  }

  if (msg.type === 'pause') {
    paused = msg.paused;
    return;
  }

  if (msg.type === 'stopStream') {
    await stopActiveReader();
    return;
  }

  if (msg.type === 'startStream') {
    await stopActiveReader();
    const token = ++streamToken;
    void consumeStream(msg.readable, token);
    return;
  }

  if (msg.type === 'frame') {
    try {
      if (!session || paused) {
        self.postMessage({ type: 'result', detections: [], inferenceMs: 0 });
        return;
      }
      if (!srcCanvas || srcCanvas.width !== msg.width || srcCanvas.height !== msg.height) {
        srcCanvas = new OffscreenCanvas(msg.width, msg.height);
        srcCtx = srcCanvas.getContext('2d');
      }
      if (!srcCtx) {
        self.postMessage({ type: 'result', detections: [], inferenceMs: 0 });
        return;
      }
      const imgData = new ImageData(new Uint8ClampedArray(msg.buffer), msg.width, msg.height);
      srcCtx.putImageData(imgData, 0, 0);
      const result = await runInferenceOnSource(srcCanvas, msg.width, msg.height);
      self.postMessage({
        type: 'result',
        detections: result.dets,
        inferenceMs: result.inferenceMs
      });
    } catch {
      self.postMessage({ type: 'result', detections: [], inferenceMs: 0 });
    }
  }
};
