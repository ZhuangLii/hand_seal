import { SEAL_BY_CLASS_ID, SEAL_BY_KEY } from '../jutsu/seals';
import type { SealKey, SealTrackerSnapshot } from '../types';
import type { SealDetection } from './yoloxCore';

interface TrackProcessorLike {
  readable: ReadableStream<VideoFrame>;
}
type TrackProcessorCtor = new (init: { track: MediaStreamTrack }) => TrackProcessorLike;

interface WorkerOutMsg {
  type: 'ready' | 'error' | 'result';
  message?: string;
  detections?: SealDetection[];
  inferenceMs?: number;
}

const EXPECTED_CONFIDENCE = 0.36; // Snappy lock when player forms the expected next seal
const OTHER_CONFIDENCE = 0.56; // Stricter threshold for stray/non-target seals to avoid transition false-positives
const EXPECTED_HOLD_SEC = 0.15;
const OTHER_HOLD_SEC = 0.24;

export class SealTracker {
  private video: HTMLVideoElement;
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D;

  private captureCanvas: HTMLCanvasElement;
  private captureCtx: CanvasRenderingContext2D;
  private readonly captureW = 320;
  private readonly captureH = 240;

  private stream: MediaStream | null = null;
  private workerTrack: MediaStreamTrack | null = null;
  private worker: Worker | null = null;
  private workerReady = false;
  private workerBusy = false;
  private workerBusySince = 0;
  private usingDirectStream = false;
  private pumpTimer: number | null = null;
  private testTimer: number | null = null;
  private lastVideoTime = -1;

  private active = false;
  private paused = false;
  private source: 'webcam' | 'manual' | 'test' = 'manual';

  private candidateSeal: SealKey | null = null;
  private candidateScore = 0;
  private candidateHoldSec = 0;
  private lastUpdateMs = 0;
  private lastLockedSeal: SealKey | null = null;
  private sameSealCooldownUntil = 0;
  private lastBbox: { x1: number; y1: number; x2: number; y2: number } | null = null;
  private lastInferenceMs = 0;
  private expectedSeal: SealKey | null = null;

  public onSealLocked?: (seal: SealKey, score: number) => void;

  constructor(videoEl: HTMLVideoElement, overlayCanvas: HTMLCanvasElement) {
    this.video = videoEl;
    this.overlayCanvas = overlayCanvas;
    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for seal overlay');
    this.overlayCtx = ctx;

    this.captureCanvas = document.createElement('canvas');
    this.captureCanvas.width = this.captureW;
    this.captureCanvas.height = this.captureH;
    const cCtx = this.captureCanvas.getContext('2d', { willReadFrequently: true });
    if (!cCtx) throw new Error('2D context unavailable for capture');
    this.captureCtx = cCtx;
  }

  public isActive(): boolean {
    return this.active;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.worker?.postMessage({ type: 'pause', paused });
  }

  /** Tells the tracker which seal the player is currently aiming for to boost responsiveness & reduce transition misclicks. */
  public setExpectedSeal(seal: SealKey | null): void {
    this.expectedSeal = seal;
  }

  /** Allows switching back to allowing the same seal again (e.g., when combo resets). */
  public resetLockMemory(): void {
    this.lastLockedSeal = null;
    this.candidateHoldSec = 0;
  }

  public async start(): Promise<{ ok: boolean; error?: string }> {
    if (this.active) return { ok: true };

    if (window.location.search.includes('testSeal=1')) {
      this.startTestHarness();
      return { ok: true };
    }

    if (window.location.search.includes('testWorker=1')) {
      return this.startWorkerImageTest();
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      return { ok: false, error: '当前浏览器不支持摄像头接口' };
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 20, max: 24 },
          facingMode: 'user'
        },
        audio: false
      });
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '未获得摄像头权限';
      return { ok: false, error: msg };
    }

    try {
      if (!this.workerReady) {
        const res = await this.initWorker();
        if (!res.ok) {
          this.stop();
          return { ok: false, error: res.reason ?? '结印识别模型加载失败' };
        }
      }
      this.active = true;
      this.source = 'webcam';
      this.lastUpdateMs = performance.now();
      this.startFrameDelivery();
      return { ok: true };
    } catch (err) {
      this.stop();
      return { ok: false, error: err instanceof Error ? err.message : '手印追踪初始化失败' };
    }
  }

  /**
   * Real ONNX Web Worker test (?testWorker=1): loads /models/yolox_nano.onnx in the worker
   * and feeds real seal photos (/seals/dragon.jpg, tiger.jpg, hare.jpg) to trigger Water Trumpet.
   */
  private async startWorkerImageTest(): Promise<{ ok: boolean; error?: string }> {
    const res = await this.initWorker();
    if (!res.ok) return { ok: false, error: res.reason };

    const urls = ['/seals/dragon.jpg', '/seals/tiger.jpg', '/seals/hare.jpg'];
    const imgs = await Promise.all(
      urls.map(
        (u) =>
          new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error(`Failed to load ${u}`));
            img.src = u;
          })
      )
    );

    const simCanvas = document.createElement('canvas');
    simCanvas.width = this.captureW;
    simCanvas.height = this.captureH;
    const sCtx = simCanvas.getContext('2d', { willReadFrequently: true })!;
    this.stream = simCanvas.captureStream(15);
    this.video.srcObject = this.stream;
    void this.video.play().catch(() => undefined);

    this.active = true;
    this.source = 'test';
    this.lastUpdateMs = performance.now();

    let idx = 0;
    let ticks = 0;
    this.testTimer = window.setInterval(() => {
      if (!this.active || this.paused || this.workerBusy || !this.worker) return;
      const img = imgs[idx % imgs.length];
      sCtx.fillStyle = '#0f1724';
      sCtx.fillRect(0, 0, this.captureW, this.captureH);
      // Mirror-draw onto canvas so the CSS-mirrored video shows it upright, and feed raw to worker
      sCtx.drawImage(img, 0, 0, this.captureW, this.captureH);
      const data = sCtx.getImageData(0, 0, this.captureW, this.captureH);
      this.workerBusy = true;
      this.workerBusySince = performance.now();
      this.worker.postMessage(
        { type: 'frame', buffer: data.data.buffer, width: this.captureW, height: this.captureH },
        [data.data.buffer]
      );
      ticks++;
      if (ticks >= 5) {
        ticks = 0;
        idx++;
      }
    }, 150);

    return { ok: true };
  }

  /**
   * Synthetic test harness (?testSeal=1): cycles through Fireball & Water Dragon seals
   * through the exact same detection-to-lock pipeline for automated verification.
   */
  private startTestHarness(): void {
    this.active = true;
    this.workerReady = true;
    this.source = 'test';
    this.lastUpdateMs = performance.now();

    const simCanvas = document.createElement('canvas');
    simCanvas.width = 320;
    simCanvas.height = 240;
    const sCtx = simCanvas.getContext('2d')!;
    sCtx.fillStyle = '#121826';
    sCtx.fillRect(0, 0, 320, 240);
    this.stream = simCanvas.captureStream(15);
    this.video.srcObject = this.stream;
    void this.video.play().catch(() => undefined);

    const script: Array<{ key: SealKey; classId: number }> = [
      { key: 'snake', classId: 5 },
      { key: 'horse', classId: 6 },
      { key: 'tiger', classId: 2 },
      { key: 'ox', classId: 1 },
      { key: 'monkey', classId: 8 },
      { key: 'mizunoe', classId: 14 }
    ];
    let step = 0;
    let tickInStep = 0;

    this.testTimer = window.setInterval(() => {
      if (!this.active || this.paused) return;
      const cur = script[step % script.length];
      this.handleDetections(
        [
          {
            classId: cur.classId,
            score: 0.91,
            x1: 0.3,
            y1: 0.22,
            x2: 0.7,
            y2: 0.78
          }
        ],
        14
      );
      tickInStep++;
      if (tickInStep >= 7) {
        tickInStep = 0;
        step++;
      }
    }, 65);
  }

  private initWorker(): Promise<{ ok: boolean; reason?: string }> {
    if (typeof Worker === 'undefined') {
      return Promise.resolve({ ok: false, reason: '当前环境不支持 Web Worker' });
    }
    return new Promise((resolve) => {
      try {
        const worker = new Worker(new URL('./sealTracker.worker.ts', import.meta.url), {
          type: 'module'
        });
        this.worker = worker;

        const timeout = window.setTimeout(() => {
          resolve({ ok: false, reason: '模型初始化超时 (20s)' });
        }, 20000);

        worker.onmessage = (ev: MessageEvent<WorkerOutMsg>) => {
          const msg = ev.data;
          if (msg.type === 'ready') {
            window.clearTimeout(timeout);
            this.workerReady = true;
            resolve({ ok: true });
          } else if (msg.type === 'error') {
            window.clearTimeout(timeout);
            resolve({ ok: false, reason: msg.message });
          } else if (msg.type === 'result') {
            this.workerBusy = false;
            this.handleDetections(msg.detections ?? [], msg.inferenceMs ?? 0);
          }
        };

        worker.onerror = (e) => {
          window.clearTimeout(timeout);
          this.workerBusy = false;
          resolve({ ok: false, reason: e.message || 'Worker 运行出错' });
        };

        worker.postMessage({ type: 'init', origin: window.location.origin });
      } catch (err) {
        resolve({ ok: false, reason: err instanceof Error ? err.message : 'Worker 创建失败' });
      }
    });
  }

  private startFrameDelivery(): void {
    const TrackProcessor = (
      window as unknown as { MediaStreamTrackProcessor?: TrackProcessorCtor }
    ).MediaStreamTrackProcessor;
    const videoTrack = this.stream?.getVideoTracks()[0];

    if (this.worker && TrackProcessor && videoTrack && typeof videoTrack.clone === 'function') {
      try {
        this.workerTrack = videoTrack.clone();
        const processor = new TrackProcessor({ track: this.workerTrack });
        const readable = processor.readable;
        this.worker.postMessage({ type: 'startStream', readable }, [
          readable as unknown as Transferable
        ]);
        this.usingDirectStream = true;
        return;
      } catch {
        this.usingDirectStream = false;
        this.workerTrack?.stop();
        this.workerTrack = null;
      }
    }

    this.usingDirectStream = false;
    if (this.pumpTimer !== null) window.clearInterval(this.pumpTimer);
    this.pumpTimer = window.setInterval(() => this.pumpFallbackFrame(), 90);
  }

  private pumpFallbackFrame(): void {
    if (!this.active || this.paused || this.usingDirectStream || this.video.readyState < 2) return;
    const now = performance.now();
    if (this.workerBusy && now - this.workerBusySince > 1500) {
      this.workerBusy = false;
    }
    if (this.workerBusy || !this.worker || !this.workerReady) return;
    if (this.video.currentTime === this.lastVideoTime) return;

    this.lastVideoTime = this.video.currentTime;
    this.workerBusy = true;
    this.workerBusySince = now;

    this.captureCtx.drawImage(this.video, 0, 0, this.captureW, this.captureH);
    const imgData = this.captureCtx.getImageData(0, 0, this.captureW, this.captureH);
    const buffer = imgData.data.buffer;
    this.worker.postMessage(
      { type: 'frame', buffer, width: this.captureW, height: this.captureH },
      [buffer]
    );
  }

  private handleDetections(dets: SealDetection[], inferenceMs: number): void {
    const now = performance.now();
    const dt = Math.min(0.25, Math.max(0.01, (now - this.lastUpdateMs) / 1000));
    this.lastUpdateMs = now;
    this.lastInferenceMs = inferenceMs;

    // Prioritize the expected next seal if present among model candidates above EXPECTED_CONFIDENCE
    let chosen: SealDetection | null = null;
    if (this.expectedSeal) {
      const expectedClassId = SEAL_BY_KEY[this.expectedSeal].classId;
      const match = dets.find((d) => d.classId === expectedClassId && d.score >= EXPECTED_CONFIDENCE);
      if (match) chosen = match;
    }
    if (!chosen && dets.length > 0) {
      chosen = dets[0];
    }

    const def = chosen ? SEAL_BY_CLASS_ID.get(chosen.classId) ?? null : null;
    const isExpected = def !== null && def.key === this.expectedSeal;
    const requiredConf = isExpected ? EXPECTED_CONFIDENCE : OTHER_CONFIDENCE;
    const requiredHold = isExpected ? EXPECTED_HOLD_SEC : OTHER_HOLD_SEC;

    if (!chosen || !def || chosen.score < 0.28) {
      this.candidateHoldSec = Math.max(0, this.candidateHoldSec - dt * 1.8);
      if (this.candidateHoldSec === 0) {
        this.candidateSeal = null;
        this.candidateScore = 0;
        this.lastBbox = null;
        this.lastLockedSeal = null;
      }
      this.drawOverlay(requiredHold);
      return;
    }

    // Mirror X coordinates because the PiP video is CSS-flipped horizontally
    this.lastBbox = {
      x1: 1 - chosen.x2,
      y1: chosen.y1,
      x2: 1 - chosen.x1,
      y2: chosen.y2
    };

    if (chosen.score < requiredConf) {
      // Show faint detection preview on PiP without advancing lock timer
      this.candidateSeal = def.key;
      this.candidateScore = chosen.score;
      this.candidateHoldSec = Math.max(0, this.candidateHoldSec - dt * 1.2);
      this.drawOverlay(requiredHold);
      return;
    }

    if (this.candidateSeal === def.key) {
      this.candidateHoldSec += dt;
      this.candidateScore = chosen.score;
    } else {
      this.candidateSeal = def.key;
      this.candidateScore = chosen.score;
      this.candidateHoldSec = dt * 0.85;
    }

    const canLockSame =
      this.lastLockedSeal !== def.key || (now > this.sameSealCooldownUntil && def.key !== 'gassho');

    if (this.candidateHoldSec >= requiredHold && canLockSame) {
      this.lastLockedSeal = def.key;
      this.sameSealCooldownUntil = now + 999999;
      this.onSealLocked?.(def.key, chosen.score);
    }

    this.drawOverlay(requiredHold);
  }

  private drawOverlay(requiredHold = EXPECTED_HOLD_SEC): void {
    const w = this.overlayCanvas.width;
    const h = this.overlayCanvas.height;
    this.overlayCtx.clearRect(0, 0, w, h);

    if (!this.lastBbox || !this.candidateSeal) return;
    const def = SEAL_BY_KEY[this.candidateSeal];
    const isExpected = this.candidateSeal === this.expectedSeal;
    const progress = Math.min(1, this.candidateHoldSec / requiredHold);
    const locked = this.lastLockedSeal === this.candidateSeal;

    const x = this.lastBbox.x1 * w;
    const y = this.lastBbox.y1 * h;
    const bw = (this.lastBbox.x2 - this.lastBbox.x1) * w;
    const bh = (this.lastBbox.y2 - this.lastBbox.y1) * h;

    this.overlayCtx.save();
    this.overlayCtx.strokeStyle = locked ? '#ffd86b' : isExpected ? '#5effa8' : '#5de6ff';
    this.overlayCtx.lineWidth = locked || isExpected ? 3 : 2;
    this.overlayCtx.strokeRect(x, y, bw, bh);

    // Hold progress bar along top edge of bbox
    this.overlayCtx.fillStyle = locked ? '#ffd86b' : isExpected ? '#5effa8' : '#5de6ff';
    this.overlayCtx.fillRect(x, Math.max(0, y - 5), bw * progress, 4);

    // Kanji pill label
    const label = `${def.kanji} ${(this.candidateScore * 100).toFixed(0)}%${isExpected ? ' ★' : ''}`;
    this.overlayCtx.font = 'bold 14px "Songti SC", "PingFang SC", serif';
    const tw = this.overlayCtx.measureText(label).width;
    this.overlayCtx.fillStyle = 'rgba(10, 14, 24, 0.84)';
    this.overlayCtx.fillRect(x, Math.max(0, y - 28), tw + 12, 22);
    this.overlayCtx.fillStyle = locked ? '#ffe68e' : isExpected ? '#8bffbe' : '#ffffff';
    this.overlayCtx.fillText(label, x + 6, Math.max(16, y - 12));
    this.overlayCtx.restore();
  }

  public getSnapshot(): SealTrackerSnapshot {
    const req = this.candidateSeal === this.expectedSeal ? EXPECTED_HOLD_SEC : OTHER_HOLD_SEC;
    return {
      active: this.active,
      ready: this.workerReady,
      hasDetection: this.candidateSeal !== null,
      candidateSeal: this.candidateSeal,
      candidateScore: this.candidateScore,
      holdProgress: Math.min(1, this.candidateHoldSec / req),
      bbox: this.lastBbox,
      inferenceMs: this.lastInferenceMs,
      source: this.active ? this.source : 'manual'
    };
  }

  public stop(): void {
    this.active = false;
    this.workerBusy = false;
    this.usingDirectStream = false;

    if (this.pumpTimer !== null) {
      window.clearInterval(this.pumpTimer);
      this.pumpTimer = null;
    }
    if (this.testTimer !== null) {
      window.clearInterval(this.testTimer);
      this.testTimer = null;
    }
    if (this.worker && this.workerReady) {
      this.worker.postMessage({ type: 'stopStream' });
    }
    if (this.workerTrack) {
      this.workerTrack.stop();
      this.workerTrack = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.candidateSeal = null;
    this.lastBbox = null;
    this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
  }
}
