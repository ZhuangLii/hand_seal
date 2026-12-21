import * as THREE from 'three';
import { getValleyHeight } from '../world/ValleyWorld';
import { TrainingTargets } from '../world/TrainingTargets';
import { GpuParticleSystem } from './GpuParticleSystem';
import { getSharedVolumeNoise3D } from './VolumeNoise3D';
import { FlipbookBillowLayer } from './FlipbookBillows';
import {
  BouncingSparkSystem,
  extractHorizontalFacing,
  type FireJutsuCallbacks,
  type HorizontalFacingFrame
} from './BouncingSparks';

/**
 * 3D Volumetric Raymarched Comet Fireball Shader (18 steps, hardware Data3DTexture).
 * Oriented in local box space [-0.5..0.5]^3 where +Z is flight direction and -Z is the
 * roaring horizontal aerodynamic flame wake — zero primitive sphere silhouettes!
 */
function createVolumetricCometMaterial(noise3D: THREE.Data3DTexture, seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uNoise3D: { value: noise3D },
      uInvModel: { value: new THREE.Matrix4() },
      uTime: { value: 0 },
      uSeed: { value: seed },
      uHeat: { value: 1.0 }
    },
    vertexShader: /* glsl */ `
      uniform mat4 uInvModel;
      varying vec3 vLocalPos;
      varying vec3 vLocalCam;
      void main() {
        vLocalPos = position;
        vLocalCam = (uInvModel * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler3D uNoise3D;
      uniform float uTime;
      uniform float uSeed;
      uniform float uHeat;
      varying vec3 vLocalPos;
      varying vec3 vLocalCam;

      float ign(vec2 p) {
        return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
      }

      vec3 blackbodyFire(float t) {
        vec3 crimson = vec3(0.84, 0.07, 0.01);
        vec3 orange  = vec3(1.56, 0.46, 0.04);
        vec3 gold    = vec3(2.05, 1.32, 0.28);
        vec3 core    = vec3(2.55, 2.24, 1.48);
        vec3 c = mix(crimson, orange, smoothstep(0.10, 0.40, t));
        c = mix(c, gold, smoothstep(0.40, 0.78, t));
        c = mix(c, core, smoothstep(0.78, 1.24, t));
        return c;
      }

      void main() {
        vec3 ro = vLocalCam;
        vec3 rd = normalize(vLocalPos - vLocalCam);
        vec3 invD = 1.0 / (rd + vec3(1e-6));

        vec3 t0s = (vec3(-0.5) - ro) * invD;
        vec3 t1s = (vec3( 0.5) - ro) * invD;
        vec3 tMin = min(t0s, t1s);
        vec3 tMax = max(t0s, t1s);
        float tNear = max(0.0, max(tMin.x, max(tMin.y, tMin.z)));
        float tFar = min(tMax.x, min(tMax.y, tMax.z));
        if (tFar <= tNear) discard;

        const int STEPS = 18;
        float stepLen = (tFar - tNear) / float(STEPS);
        float t = tNear + stepLen * ign(gl_FragCoord.xy);

        vec3 accum = vec3(0.0);
        float trans = 1.0;

        for (int i = 0; i < STEPS; i++) {
          vec3 p = ro + rd * t; // [-0.5 .. 0.5], +Z = forward nose, -Z = sweeping rear comet tail

          // Shape: tight spherical plasma nose at z = +0.20 stretching rearward into tapered horizontal flame tail
          vec3 q = p - vec3(0.0, 0.0, 0.20);
          float tailFactor = clamp(-q.z / 0.68, 0.0, 1.0);
          vec3 shaped = q;
          if (q.z >= 0.0) {
            shaped.z *= 1.55;
            shaped.xy *= 1.15;
          } else {
            // Swept aerodynamic teardrop tail along -Z
            shaped.z *= 0.42;
            float taper = mix(1.05, 1.85, tailFactor * tailFactor);
            shaped.xy *= taper;
          }
          float r = length(shaped) / 0.34;

          if (r < 1.38) {
            // Advect 3D pyroclastic curls strictly REARWARD (-Z) along flight axis!
            vec3 adv = vec3(uSeed * 0.37, uSeed * 0.19, uTime * 2.35);
            vec4 warp = texture(uNoise3D, p * 1.15 + adv * 0.55);
            vec4 n = texture(uNoise3D, (p + (warp.rgb - 0.5) * 0.26) * 1.65 + adv);
            float billow = n.r * 0.54 + n.b * 0.46;

            float tailCool = 1.0 - tailFactor * 0.58;
            float env = 1.0 - smoothstep(0.32, 1.16, r + (0.48 - billow) * 0.58);
            float coreMask = (1.0 - smoothstep(0.0, 0.85, r)) * (0.76 + n.g * 0.55);

            float temp = (coreMask * 1.58 + env * 0.86) * tailCool * uHeat;
            float rimSmoke = smoothstep(0.55, 1.12, r) * env * (0.35 + tailFactor * 0.55);

            float density = temp * 1.9 + rimSmoke * 1.6;
            if (density > 0.03) {
              float fireVis = smoothstep(0.14, 0.48, temp);
              vec3 emit = blackbodyFire(temp) * fireVis * 2.35;
              vec3 smokeCol = vec3(0.10, 0.05, 0.07) + vec3(0.55, 0.16, 0.03) * temp * 0.5;
              vec3 stepCol = emit + smokeCol * rimSmoke;

              float stepAlpha = 1.0 - exp(-(temp * 2.6 + rimSmoke * 2.2) * stepLen * 3.8);
              accum += trans * stepCol * stepAlpha;
              trans *= (1.0 - stepAlpha);
              if (trans < 0.015) break;
            }
          }
          t += stepLen;
        }

        float alpha = clamp(1.0 - trans, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(accum, alpha);
      }
    `
  });
}

/**
 * Builds a sharp 4-point anime shinobi shuriken (with authentic circular finger-hole & beveled razor edges)
 * concealed inside Phoenix Flower fireballs (火遁 · 凤仙花爪红!).
 */
function createShurikenGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const outerR = 0.34;
  const innerR = 0.105;
  for (let i = 0; i < 4; i++) {
    const aTip = (i / 4) * Math.PI * 2;
    const aMid = aTip + Math.PI / 4;
    const aCurve = aTip + Math.PI / 9;
    const tx = Math.cos(aTip) * outerR;
    const ty = Math.sin(aTip) * outerR;
    const cx = Math.cos(aCurve) * (outerR * 0.56);
    const cy = Math.sin(aCurve) * (outerR * 0.56);
    const mx = Math.cos(aMid) * innerR;
    const my = Math.sin(aMid) * innerR;
    if (i === 0) shape.moveTo(tx, ty);
    else shape.lineTo(tx, ty);
    shape.quadraticCurveTo(cx, cy, mx, my);
  }
  shape.closePath();

  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.055, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.012,
    bevelSegments: 2
  });
  geo.center();
  // Lay flat in XZ plane so spinning around Y slices horizontally!
  geo.rotateX(Math.PI / 2);
  return geo;
}

interface PhoenixProjectile {
  volMesh: THREE.Mesh;
  volMat: THREE.ShaderMaterial;
  shurikenGroup?: THREE.Group;
  shurikenRing?: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  lateralArc: number;
  verticalArc: number;
  delay: number;
  dur: number;
  launched: boolean;
  hit: boolean;
  hitAge: number;
  hasShuriken: boolean;
  stuckPos?: THREE.Vector3;
  stuckQuat?: THREE.Quaternion;
  emitAccum: number;
}

/**
 * Upgraded Phoenix Flower Jutsu (火遁 · 凤仙花之术 / 凤仙花爪红):
 * - 12 rapid-fire 3D-raymarched volumetric comet fireballs blasting HORIZONTALLY along player facing direction
 * - Concealed spinning 4-point metallic shinobi shuriken inside alternating fireballs that embed & spark on impact
 * - Multi-point 64-frame Navier-Stokes Fire & Moonlit-Smoke Flipbook explosions sweeping horizontally
 * - 460 physical terrain-bouncing HDR fire + steel-clang long-streak sparks
 * - 3 dynamic leaping firelights + individual scorch craters + HeatDistortionPass thermal pulses
 */
export class HosenkaEffect {
  private scene: THREE.Scene;
  private targets: TrainingTargets;
  private gpuParticles: GpuParticleSystem;
  private cb: FireJutsuCallbacks;
  private atmosphere: 'night' | 'day';

  private root = new THREE.Group();
  private originPos: THREE.Vector3;
  private forwardXZ: THREE.Vector3;
  private rightXZ: THREE.Vector3;
  private mouthOrigin: THREE.Vector3;

  private sharedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private shurikenGeo: THREE.BufferGeometry;
  private shurikenMat: THREE.MeshStandardMaterial;
  private spinRingGeo: THREE.RingGeometry;
  private spinRingMat: THREE.MeshBasicMaterial;

  private projectiles: PhoenixProjectile[] = [];
  private flipbooks: FlipbookBillowLayer;
  private sparks: BouncingSparkSystem;

  // 3-light dynamic rig: mouth muzzle strobe + 2 leaping flight/impact bounce lights
  private muzzleLight: THREE.PointLight;
  private impactLights: [THREE.PointLight, THREE.PointLight];
  private impactLightAges: [number, number] = [9, 9];
  private nextLightSlot = 0;

  private age = 0;
  private readonly maxAge = 3.2;
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    targets: TrainingTargets,
    gpuParticles: GpuParticleSystem,
    camera: THREE.PerspectiveCamera,
    cb: FireJutsuCallbacks,
    atmosphere: 'night' | 'day',
    castOrigin?: Partial<HorizontalFacingFrame>
  ) {
    this.scene = scene;
    this.targets = targets;
    this.gpuParticles = gpuParticles;
    this.cb = cb;
    this.atmosphere = atmosphere;

    const frame = extractHorizontalFacing(camera, castOrigin);
    this.originPos = frame.originPos;
    this.forwardXZ = frame.forwardXZ;
    this.rightXZ = frame.rightXZ;
    this.mouthOrigin = frame.mouthPos;

    const noise3D = getSharedVolumeNoise3D();
    this.flipbooks = new FlipbookBillowLayer(this.root);
    this.sparks = new BouncingSparkSystem(this.root, 460, 14);

    // Concealed metallic shinobi shuriken assets (red-hot heated rim from riding inside fire!)
    this.shurikenGeo = createShurikenGeometry();
    this.shurikenMat = new THREE.MeshStandardMaterial({
      color: 0x353c48,
      metalness: 0.92,
      roughness: 0.22,
      emissive: new THREE.Color(0xff5512),
      emissiveIntensity: 0.45
    });
    this.spinRingGeo = new THREE.RingGeometry(0.24, 0.38, 24);
    this.spinRingGeo.rotateX(-Math.PI / 2);
    this.spinRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.85, 1.25, 0.65),
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    // Dynamic firelight rig illuminating the moonlit clearing on every volley puff & detonation
    this.muzzleLight = new THREE.PointLight(0xff7824, 0, 22);
    this.muzzleLight.position.copy(this.mouthOrigin);
    this.impactLights = [
      new THREE.PointLight(0xff5a14, 0, 34),
      new THREE.PointLight(0xff6418, 0, 34)
    ];
    this.root.add(this.muzzleLight, this.impactLights[0], this.impactLights[1]);

    // Filter training targets roughly inside the player's front horizontal cone so shots feel smart AND respect facing!
    const allTargets = this.targets.getAllTargetPoints();
    const frontTargets = allTargets.filter((pt) => {
      const d = pt.clone().sub(this.originPos);
      d.y = 0;
      const dist = d.length();
      if (dist < 4 || dist > 30) return false;
      return d.divideScalar(dist).dot(this.forwardXZ) > 0.42;
    });

    // Build 12 rapid-fire Phoenix Flower projectiles fanning horizontally across the facing corridor
    const count = 12;
    // Fan pattern: alternating left, center, right, sweeping horizontally!
    const lateralPattern = [-0.65, 0.05, 0.68, -0.35, 0.38, 0.0, -0.88, 0.85, -0.22, 0.26, -0.52, 0.48];
    for (let i = 0; i < count; i++) {
      const volMat = createVolumetricCometMaterial(noise3D, i * 1.37 + 0.4);
      const volMesh = new THREE.Mesh(this.sharedBoxGeo, volMat);
      // Horizontal comet proportions: compact glowing head + swept rearward volumetric flame tail
      const sizeScale = 0.88 + (i % 3) * 0.14;
      volMesh.scale.set(1.72 * sizeScale, 1.62 * sizeScale, 3.85 * sizeScale);
      volMesh.visible = false;
      volMesh.renderOrder = 12;
      this.root.add(volMesh);

      const hasShuriken = i % 2 === 1;
      let shurikenGroup: THREE.Group | undefined;
      let shurikenRing: THREE.Mesh | undefined;
      if (hasShuriken) {
        shurikenGroup = new THREE.Group();
        const blade = new THREE.Mesh(this.shurikenGeo, this.shurikenMat);
        shurikenRing = new THREE.Mesh(this.spinRingGeo, this.spinRingMat);
        shurikenGroup.add(blade, shurikenRing);
        shurikenGroup.visible = false;
        this.root.add(shurikenGroup);
      }

      // Compute horizontal target destination strictly along facing corridor (homing onto front targets when aimed near them)
      let dest: THREE.Vector3;
      if (frontTargets.length > 0 && i % 2 === 0) {
        const baseTgt = frontTargets[(i / 2) % frontTargets.length];
        dest = baseTgt
          .clone()
          .addScaledVector(this.rightXZ, (Math.random() - 0.5) * 1.5)
          .addScaledVector(this.forwardXZ, (Math.random() - 0.5) * 1.4);
        dest.y = Math.max(getValleyHeight(dest.x, dest.z) + 0.85, baseTgt.y + (Math.random() - 0.4) * 0.7);
      } else {
        const dist = 13.5 + (i % 4) * 2.8 + Math.random() * 2.2;
        const side = lateralPattern[i] * 6.4 + (Math.random() - 0.5) * 1.1;
        dest = this.originPos
          .clone()
          .addScaledVector(this.forwardXZ, dist)
          .addScaledVector(this.rightXZ, side);
        dest.y = getValleyHeight(dest.x, dest.z) + 0.55 + Math.random() * 1.15;
      }

      const startPos = this.mouthOrigin
        .clone()
        .addScaledVector(this.rightXZ, lateralPattern[i] * 0.42)
        .add(new THREE.Vector3(0, (Math.random() - 0.5) * 0.18, 0));

      this.projectiles.push({
        volMesh,
        volMat,
        shurikenGroup,
        shurikenRing,
        from: startPos,
        to: dest,
        lateralArc: lateralPattern[i] * 0.75,
        verticalArc: 0.45 + Math.random() * 0.55, // crisp low horizontal flight, NOT high vertical mortar arcs!
        delay: 0.04 + i * 0.068,
        dur: 0.38 + Math.random() * 0.11,
        launched: false,
        hit: false,
        hitAge: 0,
        hasShuriken,
        emitAccum: 0
      });
    }

    this.scene.add(this.root);
    this.cb.onSpeedLines?.(540);
    this.cb.onFlash?.('fire');
    this.cb.onCameraShake?.(0.28, 2.4);
  }

  private evalFlightPos(p: PhoenixProjectile, t: number, out: THREE.Vector3): THREE.Vector3 {
    out.lerpVectors(p.from, p.to, t);
    const arc = Math.sin(t * Math.PI);
    out.addScaledVector(this.rightXZ, arc * p.lateralArc);
    out.y += arc * p.verticalArc;
    const minY = getValleyHeight(out.x, out.z) + 0.42;
    if (out.y < minY) out.y = minY;
    return out;
  }

  private handleImpact(p: PhoenixProjectile, idx: number): void {
    p.hit = true;
    p.volMesh.visible = false;

    // Embed the spinning shuriken into the ground/post at a dynamic impact angle!
    if (p.shurikenGroup && p.shurikenRing) {
      p.shurikenRing.visible = false;
      p.shurikenGroup.visible = true;
      const gY = getValleyHeight(p.to.x, p.to.z);
      const stickPos = p.to.clone();
      if (stickPos.y > gY + 1.9) stickPos.y = gY + 1.5;
      p.shurikenGroup.position.copy(stickPos);
      // Tilt blade diagonally like a ninja shuriken buried in wood/earth
      p.shurikenGroup.rotation.set(
        (Math.random() - 0.5) * 0.75 + 0.45,
        Math.random() * Math.PI * 2,
        (Math.random() - 0.5) * 0.65
      );
      p.stuckPos = stickPos;
      p.stuckQuat = p.shurikenGroup.quaternion.clone();
    }

    // Leapfrog dynamic orange firelight onto this detonation point
    const slot = this.nextLightSlot;
    this.nextLightSlot = (this.nextLightSlot + 1) % 2;
    this.impactLights[slot].position.copy(p.to).add(new THREE.Vector3(0, 1.0, 0));
    this.impactLightAges[slot] = 0;

    // Staggered kinetic knockback + scorched craters + camera micro-shake
    const isFinisher = idx === this.projectiles.length - 2;
    this.cb.onCameraShake?.(isFinisher ? 0.52 : 0.22, isFinisher ? 3.4 : 1.1);
    if (isFinisher) {
      this.cb.onSakugaFlash?.(48);
      this.cb.onHeatShockwave?.(p.to, 0.018);
    } else if (idx % 2 === 0) {
      this.cb.onHeatPulse?.(p.to, 0.16, 0.009);
    }

    this.targets.applyJutsuImpact(p.to, 4.4, 'fire', 3.4);
    this.targets.spawnGroundDecal(p.to, 'fire', 2.4 + Math.random() * 0.9);

    // Horizontal 64-frame Navier-Stokes Fire Flipbooks splashing outward across the terrain
    for (let k = 0; k < 2; k++) {
      const ang = Math.random() * Math.PI * 2;
      const sideSign = Math.cos(ang) >= 0 ? -1 : 1;
      this.flipbooks.spawn({
        kind: 'fire',
        pos: p.to.clone().add(new THREE.Vector3(Math.cos(ang) * 0.45, 0.25, Math.sin(ang) * 0.45)),
        vel: new THREE.Vector3(
          Math.cos(ang) * 4.2 + this.forwardXZ.x * 3.5,
          0.35,
          Math.sin(ang) * 4.2 + this.forwardXZ.z * 3.5
        ),
        startScale: 1.85,
        endScale: 4.35,
        maxAge: 0.58 + Math.random() * 0.22,
        startFrame: 4,
        endFrame: 48,
        rotation: sideSign * (Math.PI * 0.44 + (Math.random() - 0.5) * 0.35),
        lift: 0.42,
        drag: 1.5,
        opacity: 0.84,
        hdrBoost: 1.52,
        renderOrder: 13
      });
    }

    // Lingering moonlit-blue tinted Navier-Stokes smoke billow
    const smokeTint =
      this.atmosphere === 'night'
        ? new THREE.Color(0.46, 0.68, 1.08)
        : new THREE.Color(0.76, 0.78, 0.82);
    this.flipbooks.spawn({
      kind: 'smoke',
      pos: p.to.clone().add(new THREE.Vector3(0, 0.65, 0)),
      vel: new THREE.Vector3(this.forwardXZ.x * 2.2, 1.05, this.forwardXZ.z * 2.2),
      startScale: 1.8,
      endScale: 4.8,
      maxAge: 1.25 + Math.random() * 0.35,
      startFrame: 8,
      endFrame: 56,
      lift: 0.9,
      drag: 1.0,
      opacity: 0.46,
      hdrBoost: 1.0,
      tint: smokeTint,
      renderOrder: 11
    });

    // Physical ground-bouncing long-streak sparks (fiery embers + sharp steel clang sparks for hidden shuriken!)
    this.sparks.emit({
      origin: p.to,
      count: 28,
      speedMin: 6.5,
      speedMax: 18.5,
      spread: 0.9,
      forwardXZ: this.forwardXZ,
      forwardBias: 0.38,
      skimmingRatio: 0.64,
      lifeMin: 0.55,
      lifeMax: 1.35
    });
    if (p.hasShuriken) {
      this.sparks.emit({
        origin: p.to,
        count: 14,
        speedMin: 10.0,
        speedMax: 24.0,
        spread: 0.45,
        forwardXZ: this.forwardXZ,
        forwardBias: -0.25, // ricochet glint sparks!
        skimmingRatio: 0.45,
        steelTint: 1.0,
        lifeMin: 0.35,
        lifeMax: 0.85
      });
    }

    // Fine GPU embers lingering around each impact crater
    this.gpuParticles.emit({
      origin: p.to,
      count: 14,
      kind: 'ember',
      speedMin: 3.5,
      speedMax: 11.5,
      sizeMin: 0.1,
      sizeMax: 0.25,
      lifeMin: 0.45,
      lifeMax: 1.1,
      gravity: -6.5,
      spread: 1.0
    });
  }

  public update(dt: number): boolean {
    if (this.disposed) return false;
    this.age += dt;
    const t = this.age;

    this.flipbooks.update(dt);
    this.sparks.update(dt);

    let muzzlePulse = 0;
    const curPos = new THREE.Vector3();
    const nextPos = new THREE.Vector3();

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      const localAge = t - p.delay;
      if (localAge < 0) continue;

      if (!p.launched) {
        p.launched = true;
        p.volMesh.visible = true;
        if (p.shurikenGroup) p.shurikenGroup.visible = true;
        muzzlePulse = 1.0;

        // Crisp mouth ignition sparks racing horizontally forward!
        this.sparks.emit({
          origin: p.from,
          count: 8,
          speedMin: 12.0,
          speedMax: 24.0,
          spread: 0.35,
          forwardXZ: this.forwardXZ,
          forwardBias: 0.95,
          skimmingRatio: 0.72,
          lifeMin: 0.28,
          lifeMax: 0.65
        });
      }

      if (!p.hit) {
        const u = Math.min(1, localAge / p.dur);
        this.evalFlightPos(p, u, curPos);
        this.evalFlightPos(p, Math.min(1, u + 0.03), nextPos);

        p.volMesh.position.copy(curPos);
        p.volMesh.lookAt(nextPos);
        p.volMesh.updateMatrixWorld();
        p.volMat.uniforms.uTime.value = t;
        p.volMat.uniforms.uInvModel.value.copy(p.volMesh.matrixWorld).invert();
        p.volMat.uniforms.uHeat.value = 0.92 + Math.sin(t * 36 + i * 2.1) * 0.14;

        // Spinning metallic shinobi shuriken gleaming right at the fiery leading edge!
        if (p.shurikenGroup) {
          const dir = nextPos.clone().sub(curPos).normalize();
          p.shurikenGroup.position.copy(curPos).addScaledVector(dir, 0.52);
          p.shurikenGroup.rotation.set(0.18, t * 28.0 + i * 1.4, Math.sin(t * 14 + i) * 0.22);
        }

        // Shed trailing horizontal sparks along flight path
        p.emitAccum += dt;
        if (p.emitAccum >= 0.045) {
          p.emitAccum = 0;
          this.sparks.emit({
            origin: curPos,
            count: 2,
            speedMin: 3.5,
            speedMax: 9.0,
            spread: 0.42,
            forwardXZ: this.forwardXZ,
            forwardBias: 0.3,
            skimmingRatio: 0.6,
            lifeMin: 0.3,
            lifeMax: 0.7
          });
        }

        if (u >= 1) {
          this.handleImpact(p, i);
        }
      } else if (p.shurikenGroup && p.stuckPos && p.stuckQuat) {
        // Subtle metallic vibration immediately after embedding, then fade out cleanly
        p.hitAge += dt;
        if (p.hitAge < 0.26) {
          const vib = Math.sin(p.hitAge * 95) * (1 - p.hitAge / 0.26) * 0.06;
          p.shurikenGroup.quaternion.copy(p.stuckQuat);
          p.shurikenGroup.rotateX(vib);
        } else if (p.hitAge > 1.65) {
          p.shurikenGroup.visible = false;
        }
      }
    }

    // Mouth muzzle strobe light fades sharply between rapid shots
    if (muzzlePulse > 0) {
      this.muzzleLight.intensity = 34;
    } else {
      this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 155);
    }

    // Update leaping impact firelights
    for (let s = 0; s < 2; s++) {
      this.impactLightAges[s] += dt;
      const la = this.impactLightAges[s];
      if (la < 0.72) {
        const fade = Math.pow(1 - la / 0.72, 1.7);
        const flicker = 0.85 + Math.sin(t * 54 + s * 3.1) * 0.15;
        this.impactLights[s].intensity = 42 * fade * flicker;
      } else {
        this.impactLights[s].intensity = 0;
      }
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
    this.sharedBoxGeo.dispose();
    this.shurikenGeo.dispose();
    this.shurikenMat.dispose();
    this.spinRingGeo.dispose();
    this.spinRingMat.dispose();
    for (const p of this.projectiles) {
      p.volMat.dispose();
    }
    this.flipbooks.dispose();
    this.sparks.dispose();
  }
}
