import * as THREE from 'three';
import { getValleyHeight } from '../world/ValleyWorld';
import { TrainingTargets } from '../world/TrainingTargets';
import { GpuParticleSystem } from './GpuParticleSystem';
import { getSharedVolumeNoise3D } from './VolumeNoise3D';
import { FlipbookBillowLayer } from './FlipbookBillows';
import type { FluidFireballState } from './FluidVolume3D';
import { extractHorizontalFacing, type HorizontalFacingFrame } from './BouncingSparks';

/**
 * Radial Ground Fire-Wave Carpet Shader: roaring tongues of flame racing outward along the ground!
 */
function createGroundFireWaveMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uNoise3D: { value: noise3D },
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uOpacity: { value: 1.0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler3D uNoise3D;
      uniform float uTime;
      uniform float uProgress;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);

        vec3 uvw = vec3(cos(ang) * 0.75, sin(ang) * 0.75, r * 1.4 - uTime * 2.0);
        vec4 n = texture(uNoise3D, uvw * 0.85);
        float flameNoise = n.r * 0.6 + n.g * 0.4;

        float ringDist = abs(r - uProgress * 0.92);
        float ring = smoothstep(0.32, 0.0, ringDist + (flameNoise - 0.5) * 0.25);
        float coreFill = smoothstep(uProgress * 0.95, 0.0, r) * (flameNoise - 0.28);
        float intensity = clamp(ring * 1.2 + max(0.0, coreFill) * 0.72, 0.0, 1.35) * (1.0 - smoothstep(0.75, 1.0, r));

        if (intensity < 0.03) discard;
        vec3 col = mix(vec3(0.95, 0.14, 0.02), vec3(1.55, 0.56, 0.08), smoothstep(0.15, 0.65, intensity));
        col = mix(col, vec3(2.15, 1.72, 0.85), smoothstep(0.72, 1.15, intensity));
        gl_FragColor = vec4(col * intensity * uOpacity, clamp(intensity * uOpacity, 0.0, 0.95));
      }
    `
  });
}

interface BouncingSpark {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  bounces: number;
  restitution: number;
  tailLen: number;
}

export interface GokakyuCallbacks {
  onCameraShake?: (intensity: number, fovBoost: number) => void;
  onHitStop?: (durSec: number) => void;
  onFlash?: (element: 'fire' | 'water') => void;
  onSakugaFlash?: (durMs?: number) => void;
  onSpeedLines?: (durMs?: number) => void;
  onHeatPulse?: (worldPos: THREE.Vector3, radiusUv: number, strength: number) => void;
  onHeatShockwave?: (worldPos: THREE.Vector3, strength?: number) => void;
}

/**
 * Upgraded Great Fireball Jutsu (火遁 · 豪火球之术):
 * Powered by a REAL-TIME 30,720-voxel 3D Navier-Stokes fluid impact simulation (FluidVolume3D)
 * paired with:
 *   - 450 physical ground-bouncing HDR long-streak sparks (RepinSky / UE5 Niagara signature!)
 *   - Dual warm flickering firelights casting intense ground bounce across the moonlit arena
 *   - 64-frame Navier-Stokes Fire Flipbook impact flare licks
 *   - Ground radial fire-wave blanket & scorched crater trench
 *   - Screen-space thermal air refraction + impact shockwave
 */
export class GokakyuEffect {
  private scene: THREE.Scene;
  private targets: TrainingTargets;
  private gpuParticles: GpuParticleSystem;
  private cb: GokakyuCallbacks;

  private root = new THREE.Group();
  private originPos: THREE.Vector3;
  private facingYaw: number;
  private forwardXZ: THREE.Vector3;
  private mouthOrigin: THREE.Vector3;
  private impactTarget: THREE.Vector3;

  // Dual flickering dynamic firelights (jet stream light + ground impact bounce light)
  private jetLight: THREE.PointLight;
  private impactLight: THREE.PointLight;

  // Ground radial fire-wave blanket
  private fireWaveMesh: THREE.Mesh;
  private fireWaveMat: THREE.ShaderMaterial;
  private waveStarted = false;
  private waveAge = 0;

  // Accent Navier-Stokes Flipbook flame licks at collision flare
  private flipbooks: FlipbookBillowLayer;
  private flareTimer = 0;

  // 450 Physical Ground-Bouncing Glowing Long-Streak Sparks (HDR vertex-colored LineSegments!)
  private readonly maxSparks = 450;
  private sparks: BouncingSpark[] = [];
  private sparkPos: Float32Array;
  private sparkCol: Float32Array;
  private sparkGeo: THREE.BufferGeometry;
  private sparkLines: THREE.LineSegments;
  private sparkStreamTimer = 0;

  private age = 0;
  private readonly maxAge = 4.6;
  private jetIgnited = false;
  private impactHit = false;
  private secondWaveHit = false;
  private disposed = false;
  private currentBallPos = new THREE.Vector3(0, 2.7, 5.2);
  private currentBallRadius = 0.01;

  constructor(
    scene: THREE.Scene,
    targets: TrainingTargets,
    gpuParticles: GpuParticleSystem,
    camera: THREE.PerspectiveCamera,
    cb: GokakyuCallbacks,
    castOrigin?: Partial<HorizontalFacingFrame>
  ) {
    this.scene = scene;
    this.targets = targets;
    this.gpuParticles = gpuParticles;
    this.cb = cb;

    const noise3D = getSharedVolumeNoise3D();
    this.flipbooks = new FlipbookBillowLayer(this.root);

    // Derive exact horizontal facing direction from caster/camera so Fireball ALWAYS fires horizontally along look!
    const frame = extractHorizontalFacing(camera, castOrigin);
    this.forwardXZ = frame.forwardXZ;
    this.facingYaw = frame.facingYaw;
    this.originPos = frame.originPos;
    this.mouthOrigin = frame.mouthPos;
    const impactDist = 17.8;
    const impX = this.originPos.x + this.forwardXZ.x * impactDist;
    const impZ = this.originPos.z + this.forwardXZ.z * impactDist;
    this.impactTarget = new THREE.Vector3(impX, getValleyHeight(impX, impZ) + 2.1, impZ);
    this.currentBallPos.copy(this.originPos).addScaledVector(this.forwardXZ, 4.2);
    this.currentBallPos.y = getValleyHeight(this.currentBallPos.x, this.currentBallPos.z) + 2.35;

    // 1. Intense Warm Dynamic Firelights (casts dramatic fiery bounce across dark ground & Torii!)
    this.jetLight = new THREE.PointLight(0xff6b1c, 0, 36);
    this.jetLight.position.copy(this.mouthOrigin);
    this.impactLight = new THREE.PointLight(0xff5210, 0, 56);
    this.impactLight.position.copy(this.impactTarget).add(new THREE.Vector3(0, 1.4, 0.8));
    this.root.add(this.jetLight, this.impactLight);

    // 2. Radial Ground Fire-Wave Carpet
    this.fireWaveMat = createGroundFireWaveMaterial(noise3D);
    this.fireWaveMesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), this.fireWaveMat);
    this.fireWaveMesh.rotation.x = -Math.PI / 2;
    this.fireWaveMesh.position.set(
      this.impactTarget.x,
      getValleyHeight(this.impactTarget.x, this.impactTarget.z) + 0.14,
      this.impactTarget.z
    );
    this.fireWaveMesh.visible = false;
    this.fireWaveMesh.renderOrder = 9;
    this.root.add(this.fireWaveMesh);

    // 3. 450 Physical Ground-Bouncing Long-Streak Sparks (bright white-gold head -> fiery amber tail)
    this.sparkPos = new Float32Array(this.maxSparks * 6);
    this.sparkCol = new Float32Array(this.maxSparks * 6);
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));

    const sparkMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.sparkLines = new THREE.LineSegments(this.sparkGeo, sparkMat);
    this.sparkLines.frustumCulled = false;
    this.sparkLines.renderOrder = 14;
    this.root.add(this.sparkLines);

    this.scene.add(this.root);

    // Phase 0: Brief inhale tension + anime radial speed-lines
    this.cb.onCameraShake?.(0.16, -2.0);
    this.cb.onSpeedLines?.(680);
  }

  /**
   * Computes live spherical Great Fireball state + mouth jet + impact detonation for the GPU 30K-voxel 3D fluid solver!
   */
  public getFluidState(): FluidFireballState | null {
    if (this.disposed || this.age < 0.06 || this.age > 2.2) return null;
    const t = this.age;

    // 1. Mouth breath jet feeds the rapidly inflating Great Fireball (0.06s -> 0.56s)
    let jetStrength = 0;
    if (t >= 0.06 && t < 0.56) {
      jetStrength = t < 0.14 ? (t - 0.06) / 0.08 : t > 0.36 ? Math.max(0, 1 - (t - 0.36) / 0.2) : 1.0;
    }

    // 2. Massive unmistakably round Great Fireball inflates & hurtles HORIZONTALLY along forwardXZ!
    const ballStart = this.originPos.clone().addScaledVector(this.forwardXZ, 4.2);
    ballStart.y = getValleyHeight(ballStart.x, ballStart.z) + 2.35;
    const ballEnd = this.impactTarget.clone();
    ballEnd.y = getValleyHeight(ballEnd.x, ballEnd.z) + 2.35;

    const moveT = THREE.MathUtils.clamp((t - 0.14) / 0.84, 0, 1);
    const easeMove = moveT * moveT * (3 - 2 * moveT);
    this.currentBallPos.lerpVectors(ballStart, ballEnd, easeMove);
    const gy = getValleyHeight(this.currentBallPos.x, this.currentBallPos.z);
    this.currentBallPos.y = Math.max(this.currentBallPos.y, gy + 2.35);

    // Rapid ease-out inflation from r=0.55m -> massive 3.45m (6.9m diameter!) sphere, flaring to 4.5m on impact!
    const growT = THREE.MathUtils.clamp((t - 0.10) / 0.42, 0, 1);
    const baseRadius = THREE.MathUtils.lerp(0.55, 3.45, 1 - Math.pow(1 - growT, 3.0));
    const impactFlare = t >= 0.94 ? Math.min(1, (t - 0.94) / 0.28) * 1.15 : 0;
    this.currentBallRadius = baseRadius + impactFlare;

    // Solid fiery sphere core stays intensely visible through flight + collision, then melts into 3D fluid smoke!
    let ballStrength = 0;
    if (t >= 0.10 && t < 1.72) {
      if (t < 0.22) ballStrength = (t - 0.10) / 0.12;
      else if (t > 1.18) ballStrength = Math.max(0, 1 - (t - 1.18) / 0.54);
      else ballStrength = 1.0;
    }

    // 3. Radial 3D fluid explosion blast wave right when the giant sphere slams into the target (0.94s -> 1.24s)
    let burstStrength = 0;
    if (t >= 0.94 && t < 1.24) {
      burstStrength = Math.sin(((t - 0.94) / 0.3) * Math.PI);
    }

    return {
      jetStrength,
      originPos: this.originPos,
      facingYaw: this.facingYaw,
      ballWorldPos: this.currentBallPos,
      ballWorldRadius: this.currentBallRadius,
      ballStrength,
      burstStrength
    };
  }

  private emitBouncingSparks(
    origin: THREE.Vector3,
    count: number,
    speedMin: number,
    speedMax: number,
    spread: number,
    skimmingRatio = 0.58
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= this.maxSparks) break;
      const isSkimmer = Math.random() < skimmingRatio;
      const ang = Math.random() * Math.PI * 2;
      const spd = THREE.MathUtils.lerp(speedMin, speedMax, Math.random());

      let vx: number;
      let vy: number;
      let vz: number;
      if (isSkimmer) {
        // Low-angle horizontal ground skimmers & bouncers racing along forward & sideways!
        vx = Math.cos(ang) * spd * 0.9 + this.forwardXZ.x * spd * 0.45;
        vz = Math.sin(ang) * spd * 0.9 + this.forwardXZ.z * spd * 0.45;
        vy = THREE.MathUtils.lerp(-2.2, 3.2, Math.random());
      } else {
        // Sweeping horizontal-forward arcs rather than straight-up fountain
        const elev = THREE.MathUtils.lerp(0.15, 0.65, Math.random());
        vx = Math.cos(ang) * Math.cos(elev) * spd + this.forwardXZ.x * spd * 0.35;
        vz = Math.sin(ang) * Math.cos(elev) * spd + this.forwardXZ.z * spd * 0.35;
        vy = Math.sin(elev) * spd * 0.85;
      }

      this.sparks.push({
        pos: origin.clone().add(
          new THREE.Vector3(
            (Math.random() - 0.5) * spread,
            (Math.random() - 0.3) * spread * 0.55,
            (Math.random() - 0.5) * spread
          )
        ),
        vel: new THREE.Vector3(vx, vy, vz),
        age: 0,
        maxAge: 0.75 + Math.random() * 1.45,
        bounces: 0,
        restitution: 0.38 + Math.random() * 0.34,
        tailLen: 0.032 + Math.random() * 0.028
      });
    }
  }

  private updateBouncingSparks(dt: number): void {
    let pIdx = 0;
    let cIdx = 0;

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        this.sparks.splice(i, 1);
        continue;
      }

      // Gravity + slight swirling fluid turbulence
      s.vel.y -= 13.5 * dt;
      s.vel.x += Math.sin(this.age * 9 + i) * 1.8 * dt;
      s.vel.multiplyScalar(Math.max(0, 1 - 0.55 * dt));
      s.pos.addScaledVector(s.vel, dt);

      // Physical ground bounce off valley terrain!
      const groundY = getValleyHeight(s.pos.x, s.pos.z) + 0.06;
      if (s.pos.y < groundY) {
        s.pos.y = groundY;
        if (s.vel.y < -0.5) {
          s.vel.y = Math.abs(s.vel.y) * s.restitution;
          s.vel.x *= 0.78;
          s.vel.z *= 0.78;
          s.bounces++;
        } else {
          // Skidding embers racing across the dirt floor
          s.vel.y = 0;
          s.vel.x *= 0.92;
          s.vel.z *= 0.92;
        }
      }

      const lifeT = s.age / s.maxAge;
      const fade = 1 - lifeT * lifeT;
      const tail = s.tailLen;

      // Head vertex (blazing HDR white-gold)
      this.sparkPos[pIdx++] = s.pos.x;
      this.sparkPos[pIdx++] = s.pos.y;
      this.sparkPos[pIdx++] = s.pos.z;
      this.sparkCol[cIdx++] = 2.6 * fade;
      this.sparkCol[cIdx++] = (1.75 - lifeT * 0.6) * fade;
      this.sparkCol[cIdx++] = (0.78 - lifeT * 0.55) * fade;

      // Tail vertex (fiery crimson-orange motion streak)
      this.sparkPos[pIdx++] = s.pos.x - s.vel.x * tail;
      this.sparkPos[pIdx++] = Math.max(groundY, s.pos.y - s.vel.y * tail);
      this.sparkPos[pIdx++] = s.pos.z - s.vel.z * tail;
      this.sparkCol[cIdx++] = 1.45 * fade;
      this.sparkCol[cIdx++] = 0.28 * fade;
      this.sparkCol[cIdx++] = 0.03 * fade;
    }

    this.sparkGeo.setDrawRange(0, pIdx / 3);
    (this.sparkGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  public update(dt: number): boolean {
    if (this.disposed) return false;
    this.age += dt;
    const t = this.age;

    this.fireWaveMat.uniforms.uTime.value = t;
    this.flipbooks.update(dt);
    this.updateBouncingSparks(dt);

    // Phase 1: Ignition (0.08s) — real 3D fluid jet blasts out of the mouth nozzle!
    if (t >= 0.08 && !this.jetIgnited) {
      this.jetIgnited = true;
      this.cb.onFlash?.('fire');
      this.cb.onCameraShake?.(0.42, 4.8);
      this.emitBouncingSparks(
        this.mouthOrigin.clone().addScaledVector(this.forwardXZ, 1.4),
        35,
        12,
        24,
        0.9,
        0.35
      );
    }

    // Dynamic fiery light riding directly inside the moving Great Fireball sphere -> sweeping orange glow over the floor!
    if (t >= 0.08 && t < 1.85) {
      this.jetLight.position.copy(this.currentBallPos);
      const jFade = t > 1.2 ? Math.max(0, 1 - (t - 1.2) / 0.65) : 1;
      this.jetLight.intensity = 46 * jFade * (0.85 + Math.sin(t * 52) * 0.15);

      // Shed peeling glowing embers off the rolling giant fireball during flight!
      if (t >= 0.22 && t < 0.96 && Math.random() < 0.65) {
        this.emitBouncingSparks(this.currentBallPos, 4, 4.5, 11.5, this.currentBallRadius * 1.1, 0.45);
      }
    } else {
      this.jetLight.intensity = 0;
    }

    // Phase 2: Massive Great Fireball Slams Directly Into Center Training Post (~0.94s) -> Violent Splash & Bounce!
    if (!this.impactHit && t >= 0.94) {
      this.impactHit = true;
      this.waveStarted = true;
      this.fireWaveMesh.visible = true;
      this.cb.onSakugaFlash?.(65);
      this.cb.onHitStop?.(0.055);
      this.cb.onCameraShake?.(0.95, 6.8);
      this.cb.onHeatShockwave?.(this.impactTarget, 0.026);

      this.targets.applyJutsuImpact(this.impactTarget, 13.0, 'fire', 6.8);
      this.targets.spawnGroundDecal(this.impactTarget, 'fire', 8.0);

      // Massive burst of physical ground-bouncing long-streak sparks (RepinSky signature!)
      this.emitBouncingSparks(this.impactTarget, 220, 10.0, 27.0, 2.8, 0.65);

      // Accent 64-frame Navier-Stokes Fire Flipbook licks sweeping HORIZONTALLY outward around the detonation rim!
      for (let k = 0; k < 6; k++) {
        const ka = (k / 6) * Math.PI * 2 + Math.random() * 0.4;
        const sideSign = Math.cos(ka) >= 0 ? -1 : 1;
        this.flipbooks.spawn({
          kind: 'fire',
          pos: this.impactTarget.clone().add(new THREE.Vector3(Math.cos(ka) * 2.4, 0.55, Math.sin(ka) * 2.4)),
          vel: new THREE.Vector3(Math.cos(ka) * 6.5, 0.4, Math.sin(ka) * 6.5),
          startScale: 3.6,
          endScale: 7.4,
          maxAge: 0.95 + Math.random() * 0.3,
          startFrame: 6,
          endFrame: 50,
          rotation: sideSign * (Math.PI * 0.42 + (Math.random() - 0.5) * 0.35),
          lift: 0.45,
          opacity: 0.72,
          hdrBoost: 1.45,
          renderOrder: 13
        });
      }
    }

    // Continuous fiery spray & ground-bouncing sparks during the detonation bloom (0.94s -> 1.65s)
    if (t >= 0.94 && t <= 1.65) {
      this.sparkStreamTimer += dt;
      if (this.sparkStreamTimer >= 0.05) {
        this.sparkStreamTimer = 0;
        this.emitBouncingSparks(this.impactTarget, 16, 7.5, 22.0, 2.5, 0.7);
        this.gpuParticles.emit({
          origin: this.impactTarget,
          count: 8,
          kind: 'ember',
          speedMin: 4.5,
          speedMax: 15.0,
          sizeMin: 0.12,
          sizeMax: 0.3,
          lifeMin: 0.6,
          lifeMax: 1.5,
          gravity: -6.0,
          spread: 3.0
        });
      }

      if (!this.secondWaveHit && t >= 1.22) {
        this.secondWaveHit = true;
        this.targets.applyJutsuImpact(this.impactTarget, 14.0, 'fire', 4.5);
        this.cb.onCameraShake?.(0.55, 3.2);
      }

      this.flareTimer += dt;
      if (this.flareTimer >= 0.16) {
        this.flareTimer = 0;
        const a = Math.random() * Math.PI * 2;
        const sideSign = Math.cos(a) >= 0 ? -1 : 1;
        this.flipbooks.spawn({
          kind: 'fire',
          pos: this.impactTarget.clone().add(new THREE.Vector3(Math.cos(a) * 2.6, 0.8 + Math.random() * 0.9, Math.sin(a) * 2.2)),
          vel: new THREE.Vector3(Math.cos(a) * 4.5, 0.35, Math.sin(a) * 4.5),
          startScale: 2.8,
          endScale: 5.8,
          maxAge: 0.8,
          startFrame: 10,
          endFrame: 50,
          rotation: sideSign * (Math.PI * 0.45 + (Math.random() - 0.5) * 0.3),
          lift: 0.4,
          opacity: 0.58,
          hdrBoost: 1.38,
          renderOrder: 13
        });
      }
    }

    // Impact bounce light flooding the dark arena ground in rich flickering fiery orange!
    if (t >= 0.88 && t < 3.6) {
      const iRise = Math.min(1, (t - 0.88) / 0.14);
      const iFall = t > 1.55 ? Math.max(0, 1 - (t - 1.55) / 2.05) : 1;
      const flicker = 0.86 + Math.sin(t * 44) * 0.14;
      this.impactLight.intensity = 66 * iRise * iFall * iFall * flicker;
    } else {
      this.impactLight.intensity = 0;
    }

    // Thermal heat shimmer tracking the moving fireball & lingering over the scorched crater
    if (t >= 0.16 && t < 3.2) {
      const hPow = t < 1.55 ? 0.012 : THREE.MathUtils.lerp(0.011, 0.002, (t - 1.55) / 1.65);
      this.cb.onHeatPulse?.(this.currentBallPos, 0.32, hPow);
    }

    // Update radial ground fire-wave blanket
    if (this.waveStarted) {
      this.waveAge += dt;
      const wt = Math.min(1, this.waveAge / 1.0);
      this.fireWaveMat.uniforms.uProgress.value = 1 - Math.pow(1 - wt, 2.4);
      this.fireWaveMat.uniforms.uOpacity.value = 1 - wt * wt;
      if (wt >= 1) this.fireWaveMesh.visible = false;
    }

    if (this.age >= this.maxAge) {
      this.dispose();
      return false;
    }
    return true;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.root);
    this.fireWaveMesh.geometry.dispose();
    this.fireWaveMat.dispose();
    this.sparkGeo.dispose();
    (this.sparkLines.material as THREE.Material).dispose();
    this.flipbooks.dispose();
  }
}
