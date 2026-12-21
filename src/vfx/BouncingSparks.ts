import * as THREE from 'three';
import { getValleyHeight } from '../world/ValleyWorld';

export interface FireJutsuCallbacks {
  onCameraShake?: (intensity: number, fovBoost: number) => void;
  onHitStop?: (durSec: number) => void;
  onFlash?: (element: 'fire' | 'water') => void;
  onSakugaFlash?: (durMs?: number) => void;
  onSpeedLines?: (durMs?: number) => void;
  onHeatPulse?: (worldPos: THREE.Vector3, radiusUv: number, strength: number) => void;
  onHeatShockwave?: (worldPos: THREE.Vector3, strength?: number) => void;
}

export interface HorizontalFacingFrame {
  originPos: THREE.Vector3;
  mouthPos: THREE.Vector3;
  forwardXZ: THREE.Vector3;
  rightXZ: THREE.Vector3;
  facingYaw: number;
}

/**
 * Extracts a clean horizontal XZ facing frame from the player's camera (or overrides with a
 * third-person character's exact mouth & body origin) so every jutsu launches cleanly along
 * the horizontal facing direction!
 */
export function extractHorizontalFacing(
  camera: THREE.PerspectiveCamera,
  override?: Partial<HorizontalFacingFrame>
): HorizontalFacingFrame {
  const forwardXZ = override?.forwardXZ
    ? override.forwardXZ.clone().setY(0).normalize()
    : new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).setY(0);
  if (forwardXZ.lengthSq() < 1e-4) forwardXZ.set(0, 0, -1);
  forwardXZ.normalize();

  const rightXZ = new THREE.Vector3().crossVectors(forwardXZ, new THREE.Vector3(0, 1, 0)).normalize();
  const facingYaw = override?.facingYaw ?? Math.atan2(-forwardXZ.x, -forwardXZ.z);
  const originPos = override?.originPos ? override.originPos.clone() : camera.position.clone();
  const mouthPos = override?.mouthPos
    ? override.mouthPos.clone()
    : originPos.clone().addScaledVector(forwardXZ, 1.8).add(new THREE.Vector3(0, -0.5, 0));

  return {
    originPos,
    mouthPos,
    forwardXZ,
    rightXZ,
    facingYaw
  };
}

interface BouncingSpark {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  restitution: number;
  tailLen: number;
  steelTint: number; // 0 = fiery gold->crimson ember, 1 = blazing white-silver shuriken steel spark
}

export interface SparkEmitOptions {
  origin: THREE.Vector3;
  count: number;
  speedMin: number;
  speedMax: number;
  spread: number;
  forwardXZ?: THREE.Vector3;
  forwardBias?: number;
  skimmingRatio?: number;
  steelTint?: number;
  lifeMin?: number;
  lifeMax?: number;
}

/**
 * Reusable high-craft physical terrain-bouncing HDR long-streak spark engine (`LineSegments`).
 * Renders blazing white-gold heads trailing into fiery orange-crimson motion streaks (or sharp
 * steel-white clang sparks for hidden shuriken impacts) bouncing & skidding across `getValleyHeight`.
 */
export class BouncingSparkSystem {
  private readonly maxSparks: number;
  private sparks: BouncingSpark[] = [];
  private posArr: Float32Array;
  private colArr: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.LineBasicMaterial;
  private lines: THREE.LineSegments;
  private parent: THREE.Object3D;
  private elapsed = 0;

  constructor(parent: THREE.Object3D, maxSparks = 480, renderOrder = 14) {
    this.parent = parent;
    this.maxSparks = maxSparks;
    this.posArr = new Float32Array(maxSparks * 6);
    this.colArr = new Float32Array(maxSparks * 6);

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.colArr, 3));
    this.geo.setDrawRange(0, 0);

    this.mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.lines = new THREE.LineSegments(this.geo, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = renderOrder;
    parent.add(this.lines);
  }

  public emit(opts: SparkEmitOptions): void {
    const skimmingRatio = opts.skimmingRatio ?? 0.6;
    const fwdBias = opts.forwardBias ?? 0.42;
    const fwd = opts.forwardXZ;
    const steelTint = opts.steelTint ?? 0;
    const lifeMin = opts.lifeMin ?? 0.65;
    const lifeMax = opts.lifeMax ?? 1.95;

    for (let i = 0; i < opts.count; i++) {
      if (this.sparks.length >= this.maxSparks) break;
      const isSkimmer = Math.random() < skimmingRatio;
      const ang = Math.random() * Math.PI * 2;
      const spd = THREE.MathUtils.lerp(opts.speedMin, opts.speedMax, Math.random());

      let vx: number;
      let vy: number;
      let vz: number;
      if (isSkimmer) {
        vx = Math.cos(ang) * spd * 0.92 + (fwd ? fwd.x * spd * fwdBias : 0);
        vz = Math.sin(ang) * spd * 0.92 + (fwd ? fwd.z * spd * fwdBias : 0);
        vy = THREE.MathUtils.lerp(-2.2, 3.1, Math.random());
      } else {
        const elev = THREE.MathUtils.lerp(0.14, 0.68, Math.random());
        vx = Math.cos(ang) * Math.cos(elev) * spd + (fwd ? fwd.x * spd * fwdBias * 0.8 : 0);
        vz = Math.sin(ang) * Math.cos(elev) * spd + (fwd ? fwd.z * spd * fwdBias * 0.8 : 0);
        vy = Math.sin(elev) * spd * 0.85;
      }

      this.sparks.push({
        pos: opts.origin.clone().add(
          new THREE.Vector3(
            (Math.random() - 0.5) * opts.spread,
            (Math.random() - 0.3) * opts.spread * 0.55,
            (Math.random() - 0.5) * opts.spread
          )
        ),
        vel: new THREE.Vector3(vx, vy, vz),
        age: 0,
        maxAge: THREE.MathUtils.lerp(lifeMin, lifeMax, Math.random()),
        restitution: 0.4 + Math.random() * 0.34,
        tailLen: steelTint > 0.5 ? 0.024 + Math.random() * 0.022 : 0.032 + Math.random() * 0.03,
        steelTint
      });
    }
  }

  public update(dt: number): void {
    this.elapsed += dt;
    let pIdx = 0;
    let cIdx = 0;

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        this.sparks.splice(i, 1);
        continue;
      }

      // Gravity + swirling turbulent air drift
      s.vel.y -= 13.8 * dt;
      s.vel.x += Math.sin(this.elapsed * 9.5 + i * 1.7) * 1.7 * dt;
      s.vel.multiplyScalar(Math.max(0, 1 - 0.52 * dt));
      s.pos.addScaledVector(s.vel, dt);

      // Physical ground bounce & dirt skidding
      const groundY = getValleyHeight(s.pos.x, s.pos.z) + 0.06;
      if (s.pos.y < groundY) {
        s.pos.y = groundY;
        if (s.vel.y < -0.5) {
          s.vel.y = Math.abs(s.vel.y) * s.restitution;
          s.vel.x *= 0.8;
          s.vel.z *= 0.8;
        } else {
          s.vel.y = 0;
          s.vel.x *= 0.92;
          s.vel.z *= 0.92;
        }
      }

      const lifeT = s.age / s.maxAge;
      const fade = 1 - lifeT * lifeT;
      const tail = s.tailLen;

      // Head vertex (HDR white-gold for fire; blinding white-cyan-gold for shuriken steel clangs)
      this.posArr[pIdx++] = s.pos.x;
      this.posArr[pIdx++] = s.pos.y;
      this.posArr[pIdx++] = s.pos.z;
      if (s.steelTint > 0.5) {
        this.colArr[cIdx++] = 2.75 * fade;
        this.colArr[cIdx++] = 2.45 * fade;
        this.colArr[cIdx++] = (1.95 - lifeT * 0.8) * fade;
      } else {
        this.colArr[cIdx++] = 2.65 * fade;
        this.colArr[cIdx++] = (1.78 - lifeT * 0.62) * fade;
        this.colArr[cIdx++] = (0.78 - lifeT * 0.56) * fade;
      }

      // Tail vertex (fiery crimson-amber motion streak)
      this.posArr[pIdx++] = s.pos.x - s.vel.x * tail;
      this.posArr[pIdx++] = Math.max(groundY, s.pos.y - s.vel.y * tail);
      this.posArr[pIdx++] = s.pos.z - s.vel.z * tail;
      if (s.steelTint > 0.5) {
        this.colArr[cIdx++] = 1.6 * fade;
        this.colArr[cIdx++] = 0.95 * fade;
        this.colArr[cIdx++] = 0.35 * fade;
      } else {
        this.colArr[cIdx++] = 1.48 * fade;
        this.colArr[cIdx++] = 0.28 * fade;
        this.colArr[cIdx++] = 0.03 * fade;
      }
    }

    this.geo.setDrawRange(0, pIdx / 3);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  public dispose(): void {
    this.parent.remove(this.lines);
    this.geo.dispose();
    this.mat.dispose();
    this.sparks = [];
  }
}
