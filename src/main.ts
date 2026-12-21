import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { HeatDistortionController } from './vfx/HeatDistortionPass';
import './style.css';
import { JUTSUS, getJutsuSeals } from './jutsu/JutsuRegistry';
import { SEAL_BY_KEY, SEALS } from './jutsu/seals';
import { SealSequencer } from './jutsu/SealSequencer';
import { SealTracker } from './tracking/SealTracker';
import { createValleyWorld, getValleyHeight } from './world/ValleyWorld';
import { TrainingTargets } from './world/TrainingTargets';
import { ChakraSealRing } from './vfx/ChakraSealRing';
import { JutsuVfxSystem } from './vfx/JutsuVfxSystem';
import { NarutoCharacter } from './character/NarutoCharacter';
import { SoundEngine } from './audio/SoundEngine';
import { Hud } from './ui/Hud';
import type { JutsuDefinition, SealKey } from './types';
import type { HorizontalFacingFrame } from './vfx/BouncingSparks';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const videoEl = document.getElementById('webcam-video') as HTMLVideoElement;
const overlayEl = document.getElementById('seal-overlay') as HTMLCanvasElement;

// 1. Renderer & Camera
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.15));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const baseFov = 58;
const camera = new THREE.PerspectiveCamera(baseFov, window.innerWidth / window.innerHeight, 0.15, 360);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const heatDistortion = new HeatDistortionController(window.innerWidth / window.innerHeight);
composer.addPass(heatDistortion.pass);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5)),
  0.34,
  0.4,
  1.05
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

const firstPersonAnchor = new THREE.Vector3(0, getValleyHeight(0, 11.5) + 3.1, 11.5);
const narutoAnchor = new THREE.Vector3(0, getValleyHeight(0, 9.6), 9.6);
let cameraView: 'third' | 'first' = 'third';
let thirdPersonDist = 4.65;
let inspectYawOffset = 0; // Right-drag 360° orbit inspection around Naruto
let yaw = 0;
let pitch = -0.11;
let shakeIntensity = 0;
let fovBoost = 0;
let hitStopTimer = 0;

// Smoothly interpolated live camera vectors for buttery 1P <-> 3P transitions
const smoothCamPos = new THREE.Vector3(0.95, narutoAnchor.y + 2.35, narutoAnchor.z + thirdPersonDist);
const smoothLookAt = new THREE.Vector3(0, narutoAnchor.y + 1.55, narutoAnchor.z - 8);
const desiredCamPos = new THREE.Vector3();
const desiredLookAt = new THREE.Vector3();

// 2. World, PBR Sky Environment, Targets, VFX & Audio
const valley = createValleyWorld(scene);

// Bake lightweight PMREM sky environment so metallic/wet surfaces reflect golden-hour sky
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
envScene.add(new THREE.HemisphereLight(0xaad6ff, 0x4b5e36, 1.5));
const envSun = new THREE.DirectionalLight(0xffddb0, 2.5);
envSun.position.copy(valley.sunDir).multiplyScalar(10);
envScene.add(envSun);
const envSphere = new THREE.Mesh(
  new THREE.SphereGeometry(20, 16, 12),
  new THREE.MeshBasicMaterial({ color: 0x89b8e6, side: THREE.BackSide })
);
envScene.add(envSphere);
scene.environment = pmrem.fromScene(envScene, 0.04).texture;
pmrem.dispose();

const targets = new TrainingTargets(scene);
const naruto = new NarutoCharacter(scene, narutoAnchor);
const sealRings = new ChakraSealRing(scene);
const vfx = new JutsuVfxSystem(scene, targets);
const sound = new SoundEngine();

vfx.onCameraShake = (intensity, fov) => {
  shakeIntensity = Math.max(shakeIntensity, intensity);
  fovBoost = Math.max(fovBoost, fov);
};
vfx.onHitStop = (dur) => {
  hitStopTimer = Math.max(hitStopTimer, dur);
};
vfx.onFlash = (elem) => hud.triggerFlash(elem);
vfx.onSakugaFlash = (ms) => hud.triggerSakugaFlash(ms);
vfx.onSpeedLines = (ms) => hud.triggerSpeedLines(ms);
vfx.onHeatPulse = (worldPos, radiusUv, strength) => {
  heatDistortion.pulseHeat(worldPos, camera, radiusUv, strength);
};
vfx.onHeatShockwave = (worldPos, strength) => {
  heatDistortion.triggerShockwave(worldPos, camera, strength);
};

// 3. Seal Sequencer & Tracker
const sequencer = new SealSequencer();
const tracker = new SealTracker(videoEl, overlayEl);
const hud = new Hud();

let demoTimer: number | null = null;
let pendingCastTimer: number | null = null;
let started = false;
let atmosphere: 'night' | 'day' = 'night';

function toggleAtmosphere(): void {
  atmosphere = atmosphere === 'night' ? 'day' : 'night';
  valley.setAtmosphere(atmosphere);
  vfx.setAtmosphere(atmosphere);
  hud.setAtmosphereLabel(atmosphere);
  hud.showToast(atmosphere === 'night' ? '已切换：月夜修行（高反差火光氛围）' : '已切换：晴日木叶峡谷', 1800);
}

function toggleCameraView(): void {
  cameraView = cameraView === 'third' ? 'first' : 'third';
  inspectYawOffset = 0;
  naruto.setVisible(cameraView === 'third');
  hud.setCameraViewLabel(cameraView);
  hud.showToast(
    cameraView === 'third'
      ? '已切换：第三视角（漩涡鸣人 · 滚轮缩放 / 右键环绕视角）'
      : '已切换：第一视角（沉浸结印视角）',
    2200
  );
}

function buildActiveCastOrigin(): Partial<HorizontalFacingFrame> | undefined {
  if (cameraView !== 'third') return undefined;
  const facingYaw = naruto.getFacingYaw();
  const forwardXZ = new THREE.Vector3(-Math.sin(facingYaw), 0, -Math.cos(facingYaw)).normalize();
  const rightXZ = new THREE.Vector3().crossVectors(forwardXZ, new THREE.Vector3(0, 1, 0)).normalize();
  const bodyOrigin = naruto.getPosition().add(new THREE.Vector3(0, 1.55, 0));
  const mouthPos = naruto.getMouthWorldPosition();
  return {
    originPos: bodyOrigin,
    mouthPos,
    forwardXZ,
    rightXZ,
    facingYaw
  };
}

function refreshTrackHud(): void {
  const guided = sequencer.getGuidedJutsu();
  tracker.setExpectedSeal(sequencer.getExpectedNextSeal());
  hud.renderGuidedJutsu(
    guided,
    sequencer.getMode(),
    sequencer.computeGuidedProgress(),
    sequencer.getHistory()
  );
}

function handleSealInput(seal: SealKey): void {
  if (!started) return;
  sound.unlock();

  const sealDef = SEAL_BY_KEY[seal];
  const guided = sequencer.getGuidedJutsu();
  const outcome = sequencer.pushSeal(seal);

  if (outcome.cleared) {
    if (pendingCastTimer !== null) {
      window.clearTimeout(pendingCastTimer);
      pendingCastTimer = null;
    }
    sound.playClearSeals();
    naruto.triggerSealPose('gassho', guided.element, 0xffe49e, 0.55);
    const stampPos =
      cameraView === 'third'
        ? naruto
            .getHandsWorldPosition()
            .add(new THREE.Vector3(-Math.sin(yaw) * 0.45, 0.25, -Math.cos(yaw) * 0.45))
        : undefined;
    sealRings.spawnStamp(camera, '合掌', 0xffe49e, cameraView === 'third' ? 0.9 : 1.05, stampPos);
    tracker.resetLockMemory();
    hud.showToast('已清空当前结印序列', 1400);
    refreshTrackHud();
    return;
  }

  // Visual, exact 14-zodiac hand-seal animation & audio feedback for every locked seal
  const finalMatch = outcome.matchedJutsu;
  naruto.triggerSealPose(seal, guided.element, guided.accentHex, finalMatch ? 0.36 : 1.65);
  const stampPos =
    cameraView === 'third'
      ? naruto
          .getHandsWorldPosition()
          .add(new THREE.Vector3(-Math.sin(yaw) * 0.45, 0.25, -Math.cos(yaw) * 0.45))
      : undefined;
  sealRings.spawnStamp(camera, sealDef.kanji, guided.accentHex, cameraView === 'third' ? 0.92 : 1.15, stampPos);
  sound.playSealLock(Math.max(0, outcome.history.length - 1), guided.element);

  if (finalMatch) {
    tracker.resetLockMemory();
    if (pendingCastTimer !== null) {
      window.clearTimeout(pendingCastTimer);
    }
    // Hold Naruto's exact final hand-seal clearly (~270ms) before snapping into the jutsu release pose!
    pendingCastTimer = window.setTimeout(() => {
      pendingCastTimer = null;
      castJutsu(finalMatch);
    }, 270);
  }

  refreshTrackHud();
}

function castJutsu(jutsu: JutsuDefinition): void {
  sound.playJutsuCast(jutsu.element, jutsu.id);
  hud.triggerJutsuCallout(jutsu);
  naruto.triggerCastPose(jutsu.element);
  vfx.triggerJutsu(jutsu, camera, buildActiveCastOrigin());
}

function runDemoSequence(): void {
  if (demoTimer !== null) {
    window.clearInterval(demoTimer);
    demoTimer = null;
  }
  sequencer.clear();
  refreshTrackHud();

  const jutsu = sequencer.getGuidedJutsu();
  const seq = getJutsuSeals(jutsu, sequencer.getMode());
  let idx = 0;

  handleSealInput(seq[idx++]);
  if (idx >= seq.length) return;

  demoTimer = window.setInterval(() => {
    if (idx >= seq.length) {
      if (demoTimer !== null) window.clearInterval(demoTimer);
      demoTimer = null;
      return;
    }
    handleSealInput(seq[idx++]);
  }, 360);
}

tracker.onSealLocked = (seal) => {
  handleSealInput(seal);
};

// 4. HUD Callbacks
hud.onSelectJutsu = (jutsu) => {
  sequencer.setGuidedJutsu(jutsu);
  refreshTrackHud();
};

hud.onManualSeal = (seal) => {
  handleSealInput(seal);
};

hud.onClearBuffer = () => {
  handleSealInput('gassho');
};

hud.onChangeMode = (mode) => {
  sequencer.setMode(mode);
  tracker.resetLockMemory();
  refreshTrackHud();
  hud.showToast(mode === 'quick' ? '已切换至疾速三印模式' : '已切换至标准原版结印模式', 1800);
};

hud.onResetTargets = () => {
  targets.resetAll();
  hud.showToast('修行木桩已复原', 1500);
};

hud.onToggleAtmosphere = () => {
  toggleAtmosphere();
};

hud.onToggleCameraView = () => {
  toggleCameraView();
};

hud.onToggleMute = () => {
  sound.unlock();
  sound.setMuted(!sound.isMuted());
  hud.setMuted(sound.isMuted());
};

async function enableWebcam(): Promise<void> {
  hud.showToast('正在加载本地手印识别模型…', 3500);
  const res = await tracker.start();
  if (res.ok) {
    hud.setCameraVisible(true);
    hud.showToast('手印识别已就绪！请对准摄像头结印', 2600);
  } else {
    hud.setCameraVisible(false);
    hud.showToast(`未启用摄像头（${res.error ?? '权限或设备不可用'}），可使用键鼠结印`, 3500);
  }
}

hud.onStartWebcam = async () => {
  started = true;
  sound.unlock();
  hud.showGameplay();
  refreshTrackHud();
  await enableWebcam();
};

hud.onStartManual = () => {
  started = true;
  sound.unlock();
  hud.showGameplay();
  hud.setCameraVisible(false);
  refreshTrackHud();
  hud.showToast('已进入键鼠练习模式：点击右侧图鉴或按 Space 演示结印', 3200);
};

hud.onEnableCamera = () => {
  void enableWebcam();
};

hud.onCloseCamera = () => {
  tracker.stop();
  hud.setCameraVisible(false);
};

// 5. Camera Drag Orbit (Left-Drag Aim / Right-Drag 360° Inspect Naruto / Wheel Zoom) & Keyboard Controls
let dragButton = -1;
let prevX = 0;
let prevY = 0;

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  dragButton = e.button;
  prevX = e.clientX;
  prevY = e.clientY;
});
window.addEventListener('pointermove', (e) => {
  if (dragButton === -1) return;
  const dx = e.clientX - prevX;
  const dy = e.clientY - prevY;
  prevX = e.clientX;
  prevY = e.clientY;

  if (cameraView === 'third' && (dragButton === 2 || e.shiftKey)) {
    // Free 360° orbit inspection around Naruto (view his face, headband & hand-seals from any angle!)
    inspectYawOffset -= dx * 0.0065;
    pitch = THREE.MathUtils.clamp(pitch - dy * 0.0032, -0.52, 0.36);
  } else {
    inspectYawOffset *= 0.82;
    yaw = THREE.MathUtils.clamp(yaw - dx * 0.0035, -1.1, 1.1);
    pitch = THREE.MathUtils.clamp(pitch - dy * 0.0028, -0.45, 0.35);
  }
});
window.addEventListener('pointerup', () => {
  dragButton = -1;
});
canvas.addEventListener(
  'wheel',
  (e) => {
    if (cameraView !== 'third') return;
    e.preventDefault();
    thirdPersonDist = THREE.MathUtils.clamp(thirdPersonDist + e.deltaY * 0.004, 2.7, 8.2);
  },
  { passive: false }
);

const hotkeyToSeal = new Map<string, SealKey>();
for (const s of SEALS) {
  hotkeyToSeal.set(s.hotkey.toLowerCase(), s.key);
}

window.addEventListener('keydown', (e) => {
  if (!started) return;
  const k = e.key.toLowerCase();

  if (k === 'q' || k === 'e') {
    const cur = sequencer.getGuidedJutsu();
    const idx = JUTSUS.findIndex((j) => j.id === cur.id);
    const nextIdx = (idx + (k === 'e' ? 1 : -1) + JUTSUS.length) % JUTSUS.length;
    sequencer.setGuidedJutsu(JUTSUS[nextIdx]);
    refreshTrackHud();
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    runDemoSequence();
    return;
  }
  if (k === 'r') {
    targets.resetAll();
    hud.showToast('修行木桩已复原', 1400);
    return;
  }
  if (k === 'g') {
    hud.toggleDrawer();
    return;
  }
  if (k === 'n') {
    toggleAtmosphere();
    return;
  }
  if (k === 'v') {
    toggleCameraView();
    return;
  }
  if (k === 'c') {
    if (tracker.isActive()) hud.onCloseCamera?.();
    else void enableWebcam();
    return;
  }
  if (e.key === 'Backspace') {
    e.preventDefault();
    handleSealInput('gassho');
    return;
  }

  const seal = hotkeyToSeal.get(k);
  if (seal) {
    handleSealInput(seal);
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  heatDistortion.setAspect(window.innerWidth / window.innerHeight);
  bloomPass.resolution.set(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5));
});

// Auto-launch test harness when ?testSeal=1 or ?testWorker=1 is present
if (window.location.search.includes('testSeal=1') || window.location.search.includes('testWorker=1')) {
  started = true;
  hud.showGameplay();
  refreshTrackHud();
  void enableWebcam();
}

// 6. Main Render Loop
const clock = new THREE.Clock();
let elapsed = 0;

function animate(): void {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.05, clock.getDelta());
  let simDt = rawDt;
  if (hitStopTimer > 0) {
    hitStopTimer = Math.max(0, hitStopTimer - rawDt);
    simDt = rawDt * 0.12; // Brief cinematic impact freeze
  }
  elapsed += simDt;

  valley.update(elapsed, simDt);
  targets.update(simDt);
  naruto.setFacingYaw(yaw);
  naruto.update(elapsed, simDt);
  sealRings.update(rawDt);
  vfx.update(simDt, renderer, elapsed);
  heatDistortion.update(elapsed, rawDt);

  // Camera breathing + shake + FOV punch + smooth 1P <-> 3P over-the-shoulder controller
  shakeIntensity = Math.max(0, shakeIntensity - rawDt * 2.1);
  fovBoost = Math.max(0, fovBoost - rawDt * 16);

  const sx = (Math.random() - 0.5) * shakeIntensity * 0.42;
  const sy = (Math.random() - 0.5) * shakeIntensity * 0.42;
  const breathY = Math.sin(elapsed * 1.4) * 0.04;

  if (cameraView === 'third') {
    const camYaw = yaw + inspectYawOffset;
    const camFwdX = -Math.sin(camYaw);
    const camFwdZ = -Math.cos(camYaw);
    const camRightX = Math.cos(camYaw);
    const camRightZ = -Math.sin(camYaw);

    // Over-the-shoulder right offset when aiming behind Naruto; centers cleanly when inspecting from the front
    const shoulderWeight = Math.cos(inspectYawOffset);
    const shoulderOffset = 0.88 * Math.max(0, shoulderWeight);

    const pitchClamped = THREE.MathUtils.clamp(pitch, -0.48, 0.36);
    const horizDist = thirdPersonDist * Math.cos(pitchClamped);
    const vertOffset = 2.05 - thirdPersonDist * Math.sin(pitchClamped) * 0.82;

    desiredCamPos.set(
      narutoAnchor.x - camFwdX * horizDist + camRightX * shoulderOffset,
      Math.max(
        getValleyHeight(
          narutoAnchor.x - camFwdX * horizDist + camRightX * shoulderOffset,
          narutoAnchor.z - camFwdZ * horizDist + camRightZ * shoulderOffset
        ) + 0.65,
        narutoAnchor.y + vertOffset + breathY
      ),
      narutoAnchor.z - camFwdZ * horizDist + camRightZ * shoulderOffset
    );

    const aimFwdX = -Math.sin(yaw);
    const aimFwdZ = -Math.cos(yaw);
    const lookForwardDist = THREE.MathUtils.lerp(0.2, 11.5, Math.max(0, shoulderWeight));
    desiredLookAt.set(
      narutoAnchor.x + aimFwdX * lookForwardDist + camRightX * (shoulderOffset * 0.35),
      narutoAnchor.y + 1.48 + Math.sin(pitchClamped) * 3.8,
      narutoAnchor.z + aimFwdZ * lookForwardDist + camRightZ * (shoulderOffset * 0.35)
    );

    const followAlpha = 1 - Math.exp(-11.0 * rawDt);
    smoothCamPos.lerp(desiredCamPos, followAlpha);
    smoothLookAt.lerp(desiredLookAt, followAlpha);

    camera.position.set(smoothCamPos.x + sx, smoothCamPos.y + sy, smoothCamPos.z);
    camera.lookAt(smoothLookAt);
  } else {
    desiredCamPos.set(firstPersonAnchor.x, firstPersonAnchor.y + breathY, firstPersonAnchor.z);
    const followAlpha = 1 - Math.exp(-14.0 * rawDt);
    smoothCamPos.lerp(desiredCamPos, followAlpha);

    camera.position.set(smoothCamPos.x + sx, smoothCamPos.y + sy, smoothCamPos.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;

    // Keep smoothLookAt synced so toggling back to 3P transitions without a jump
    const fX = -Math.sin(yaw);
    const fZ = -Math.cos(yaw);
    smoothLookAt.set(
      firstPersonAnchor.x + fX * 12,
      firstPersonAnchor.y + Math.sin(pitch) * 12,
      firstPersonAnchor.z + fZ * 12
    );
  }

  if (Math.abs(camera.fov - (baseFov + fovBoost)) > 0.05) {
    camera.fov = baseFov + fovBoost;
    camera.updateProjectionMatrix();
  }

  hud.updateTrackerStatus(tracker.getSnapshot());
  composer.render();
}

animate();
