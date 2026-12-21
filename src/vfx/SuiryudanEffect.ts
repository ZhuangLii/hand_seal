import * as THREE from 'three';
import { getValleyHeight } from '../world/ValleyWorld';
import { TrainingTargets } from '../world/TrainingTargets';
import { GpuParticleSystem } from './GpuParticleSystem';
import { getSharedVolumeNoise3D } from './VolumeNoise3D';
import { FlipbookBillowLayer } from './FlipbookBillows';
import {
  extractHorizontalFacing,
  type FireJutsuCallbacks,
  type HorizontalFacingFrame
} from './BouncingSparks';
import {
  BouncingWaterSpraySystem,
  createHydroSplashColumnMaterial,
  createHydroSurfaceMaterial,
  createHydroTorrentMaterial,
  createTaperedHydroTube,
  createWaterSurgeWaveMaterial
} from './WaterEffectsShared';

/**
 * 14-step 3D-Raymarched Volumetric Seafoam Spray Mane Collar positioned strictly BEHIND the Water Dragon's skull,
 * wreathing its neck in swirling luminous water spray without ever blocking its jaws or icy-cyan eyes!
 */
function createWaterManeVolumeMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uNoise3D: { value: noise3D },
      uInvModel: { value: new THREE.Matrix4() },
      uTime: { value: 0 },
      uIntensity: { value: 1.0 }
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
      uniform float uIntensity;
      varying vec3 vLocalPos;
      varying vec3 vLocalCam;

      float ign(vec2 p) {
        return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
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

        const int STEPS = 14;
        float stepLen = (tFar - tNear) / float(STEPS);
        float t = tNear + stepLen * ign(gl_FragCoord.xy);

        vec3 accum = vec3(0.0);
        float trans = 1.0;

        for (int i = 0; i < STEPS; i++) {
          vec3 p = ro + rd * t;
          vec3 q = p - vec3(0.0, 0.04, 0.12);
          float backT = clamp(-q.z / 0.62, 0.0, 1.0);
          vec3 shaped = q;
          shaped.z *= (q.z >= 0.0 ? 1.65 : 0.46);
          shaped.xy *= mix(0.95, 1.65, backT);
          float r = length(shaped) / 0.38;
          float collarRing = smoothstep(0.12, 0.30, length(p.xy));

          if (r < 1.30) {
            vec3 adv = vec3(0.0, -uTime * 0.12, uTime * 2.45);
            vec4 warp = texture(uNoise3D, p * 1.15 + adv * 0.5);
            vec4 n = texture(uNoise3D, (p + (warp.rgb - 0.5) * 0.30) * 1.65 + adv);
            float billow = n.r * 0.52 + n.b * 0.48;

            float env = 1.0 - smoothstep(0.28, 1.14, r + (0.48 - billow) * 0.58);
            float dens = env * (0.85 + n.g * 0.85) * (1.0 - backT * 0.46) * collarRing * uIntensity;
            if (dens > 0.07) {
              vec3 col = mix(vec3(0.06, 0.52, 1.02), vec3(1.52, 1.90, 2.15), smoothstep(0.25, 0.85, billow + n.g * 0.35));
              float stepA = 1.0 - exp(-dens * 1.85 * stepLen * 2.9);
              accum += trans * col * stepA;
              trans *= (1.0 - stepA);
              if (trans < 0.04) break;
            }
          }
          t += stepLen;
        }

        float alpha = clamp(1.0 - trans, 0.0, 0.84);
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(accum, alpha);
      }
    `
  });
}

interface DorsalWaveFin {
  mesh: THREE.Mesh;
  u: number;
}

interface WaterClawAnchor {
  group: THREE.Group;
  offsetBehindHead: number;
}

/**
 * Upgraded Water Style: Water Dragon Jutsu (水遁 · 水龙弹之术):
 * - Phase 0: Churning whirlpool & eruption geyser bursts forth along the facing corridor
 * - Phase 1: Massive sculpted Eastern Water Dragon (`head scale 1.92`) rises majestically skyward out of
 *   the whirlpool, coils in a sweeping 3/4 sky-arch displaying its roaring jaws, 6 crystal fangs, glowing
 *   icy-cyan slit eyes, forked translucent antler horns, flowing aqua whiskers, 24 wave-crest dorsal fins,
 *   4 clawed legs, volumetric 3D seafoam mane collar & twin helical spray ribbons!
 * - Phase 2: Ferocious diving tidal tsunami crash — towering 13m splash crown column, twin 24m radial foam
 *   surge carpets, 480 physical bouncing water droplets, billowing Navier-Stokes moonlit sea-mist, and
 *   double refractive hydro-pressure shockwaves!
 */
export class SuiryudanEffect {
  private scene: THREE.Scene;
  private targets: TrainingTargets;
  private gpuParticles: GpuParticleSystem;
  private cb: FireJutsuCallbacks;
  private atmosphere: 'night' | 'day';

  private root = new THREE.Group();
  private forwardXZ: THREE.Vector3;
  private rightXZ: THREE.Vector3;
  private vortexOrigin: THREE.Vector3;
  private impactPos: THREE.Vector3;
  private curve: THREE.CatmullRomCurve3;

  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  // Phase 0: Whirlpool birth vortex & eruption splash column
  private birthWaveMesh: THREE.Mesh;
  private birthWaveMat: THREE.ShaderMaterial;
  private birthColumnMesh: THREE.Mesh;
  private birthColumnMat: THREE.ShaderMaterial;

  // Hero Eastern Water Dragon Head + Jaw + Rear Volumetric Seafoam Mane
  private dragonHead = new THREE.Group();
  private jawPivot = new THREE.Group();
  private headSkinMat: THREE.ShaderMaterial;
  private maneMesh: THREE.Mesh;
  private maneMat: THREE.ShaderMaterial;

  // Muscular Tapered Water Serpent Body + 24 Wave-Crest Dorsal Fins + 4 Claws + Dual Helical Ribbons
  private bodyGeo: THREE.BufferGeometry;
  private bodyMat: THREE.ShaderMaterial;
  private bodyTotalDraw = 0;
  private dorsalFins: DorsalWaveFin[] = [];
  private claws: WaterClawAnchor[] = [];
  private ribbonGeos: THREE.BufferGeometry[] = [];
  private ribbonMat: THREE.ShaderMaterial;
  private ribbonTotalDraw = 0;

  // Phase 2: Towering Tidal Crash Crown + Twin Staggered Radial Foam Carpets
  private crashCrownMesh: THREE.Mesh;
  private crashCrownMat: THREE.ShaderMaterial;
  private crashWaveMeshes: [THREE.Mesh, THREE.Mesh];
  private crashWaveMats: [THREE.ShaderMaterial, THREE.ShaderMaterial];
  private crashWaveAges: [number, number] = [-1, -1];
  private crashAge = -1;

  // Dynamic Electric-Aqua Lighting
  private headLight: THREE.PointLight;
  private crashLight: THREE.PointLight;

  private flipbooks: FlipbookBillowLayer;
  private spray: BouncingWaterSpraySystem;

  private age = 0;
  private readonly maxAge = 4.6;
  private readonly dragonStart = 0.14;
  private readonly dragonDur = 1.78;
  private crashed = false;
  private secondWaveFired = false;
  private trailTimer = 0;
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
    this.forwardXZ = frame.forwardXZ;
    this.rightXZ = frame.rightXZ;

    const noise3D = getSharedVolumeNoise3D();
    this.flipbooks = new FlipbookBillowLayer(this.root);
    this.spray = new BouncingWaterSpraySystem(this.root, 480, 14);

    // Facing-aligned anime Water Dragon trajectory:
    // Erupts from churning whirlpool ahead-left -> coils majestically high in 3/4 sky-profile -> dives onto targets!
    const waypoints: Array<[number, number, number]> = [
      [13.5, -5.2, -0.4],  // Churning birth whirlpool!
      [12.8, -5.8, 3.8],   // Erupts skyward out of the vortex!
      [11.4, -3.4, 7.6],   // Sweeping high left-to-center 3/4 profile showcase!
      [12.2, 2.2, 9.2],    // Majestic apex coil across the moonlit sky!
      [14.6, 5.2, 7.8],    // Dramatic coil banking right!
      [16.8, 3.0, 5.2],    // Turning fiercely downward toward the center training line!
      [18.2, 0.2, 1.45]    // Colossal diving tidal crash onto target center!
    ];
    const ctrlPts = waypoints.map(([dist, side, hAbove]) => {
      const pt = frame.originPos
        .clone()
        .addScaledVector(this.forwardXZ, dist)
        .addScaledVector(this.rightXZ, side);
      pt.y = getValleyHeight(pt.x, pt.z) + hAbove;
      return pt;
    });
    this.curve = new THREE.CatmullRomCurve3(ctrlPts);
    this.vortexOrigin = ctrlPts[0].clone().setY(getValleyHeight(ctrlPts[0].x, ctrlPts[0].z) + 0.12);
    this.impactPos = ctrlPts[ctrlPts.length - 1].clone();

    // 1. Phase 0: Whirlpool Birth Surge & Eruption Splash Column
    this.birthWaveMat = createWaterSurgeWaveMaterial(noise3D);
    this.birthColumnMat = createHydroSplashColumnMaterial(noise3D);
    this.mats.push(this.birthWaveMat, this.birthColumnMat);

    const birthWaveGeo = new THREE.PlaneGeometry(14, 14);
    this.geos.push(birthWaveGeo);
    this.birthWaveMesh = new THREE.Mesh(birthWaveGeo, this.birthWaveMat);
    this.birthWaveMesh.rotation.x = -Math.PI / 2;
    this.birthWaveMesh.position.copy(this.vortexOrigin);
    this.birthWaveMesh.renderOrder = 9;
    this.root.add(this.birthWaveMesh);

    const birthColGeo = new THREE.CylinderGeometry(1.15, 2.1, 7.5, 24, 10, true);
    birthColGeo.translate(0, 3.75, 0);
    this.geos.push(birthColGeo);
    this.birthColumnMesh = new THREE.Mesh(birthColGeo, this.birthColumnMat);
    this.birthColumnMesh.position.set(this.vortexOrigin.x, this.vortexOrigin.y - 0.3, this.vortexOrigin.z);
    this.birthColumnMesh.renderOrder = 11;
    this.root.add(this.birthColumnMesh);

    // 2. Hero Sculpted Water Dragon Body + 24 Wave-Crest Dorsal Fins + 4 Claws + Dual Helical Ribbons
    this.headSkinMat = createHydroSurfaceMaterial(noise3D, 0.96);
    this.bodyMat = createHydroTorrentMaterial(noise3D, { isRibbon: false, speed: 5.2, opacity: 0.96 });
    this.ribbonMat = createHydroTorrentMaterial(noise3D, { isRibbon: true, speed: 8.4, opacity: 0.84 });
    this.maneMat = createWaterManeVolumeMaterial(noise3D);
    this.mats.push(this.headSkinMat, this.bodyMat, this.ribbonMat, this.maneMat);

    this.bodyGeo = createTaperedHydroTube(this.curve, 112, 1.32, 18);
    this.bodyTotalDraw = this.bodyGeo.index ? this.bodyGeo.index.count : 0;
    this.bodyGeo.setDrawRange(0, 0);
    this.geos.push(this.bodyGeo);
    const bodyMesh = new THREE.Mesh(this.bodyGeo, this.bodyMat);
    bodyMesh.frustumCulled = false;
    bodyMesh.renderOrder = 10;
    this.root.add(bodyMesh);

    // 24 Swept Translucent Luminous Wave-Crest Dorsal Fins along the Water Dragon's spine!
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.quadraticCurveTo(0.28, 1.05, -0.62, 1.48);
    finShape.quadraticCurveTo(-0.32, 0.62, -1.02, 0);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelSize: 0.03,
      bevelThickness: 0.03
    });
    finGeo.center();
    finGeo.rotateY(Math.PI / 2);
    this.geos.push(finGeo);

    const aquaGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.62, 1.82, 2.35),
      transparent: true,
      opacity: 0.92
    });
    this.mats.push(aquaGlowMat);

    const finCount = 24;
    for (let i = 0; i < finCount; i++) {
      const u = 0.06 + (i / (finCount - 1)) * 0.88;
      const p = this.curve.getPointAt(u);
      const ahead = this.curve.getPointAt(Math.min(1, u + 0.015));
      const fin = new THREE.Mesh(finGeo, aquaGlowMat);
      fin.position.copy(p).add(new THREE.Vector3(0, 1.06, 0));
      fin.lookAt(ahead.clone().add(new THREE.Vector3(0, 1.06, 0)));
      const s = 0.72 + Math.sin(u * Math.PI) * 0.56;
      fin.scale.set(s, s * 1.15, s * 1.12);
      fin.visible = false;
      fin.frustumCulled = false;
      fin.renderOrder = 10;
      this.root.add(fin);
      this.dorsalFins.push({ mesh: fin, u });
    }

    // 4 Sculpted Water Dragon Claws with Gleaming Ice-White Talons
    this.buildWaterDragonClaws(aquaGlowMat);

    // Dual counter-rotating helical spray ribbons swirling gracefully along the dragon's coil
    const frames = this.curve.computeFrenetFrames(72, false);
    for (const phase of [0, Math.PI]) {
      const rPts: THREE.Vector3[] = [];
      const dirSign = phase === 0 ? 1 : -1;
      for (let i = 0; i <= 72; i++) {
        const u = i / 72;
        const c = this.curve.getPointAt(u);
        const ang = u * Math.PI * 11 * dirSign + phase;
        const rad = 1.48 + Math.sin(u * Math.PI) * 0.54;
        rPts.push(
          c
            .clone()
            .addScaledVector(frames.normals[i], Math.cos(ang) * rad)
            .addScaledVector(frames.binormals[i], Math.sin(ang) * rad)
        );
      }
      const rGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rPts), 96, 0.18, 8, false);
      this.ribbonTotalDraw = rGeo.index ? rGeo.index.count : 0;
      rGeo.setDrawRange(0, 0);
      this.geos.push(rGeo);
      this.ribbonGeos.push(rGeo);
      const rMesh = new THREE.Mesh(rGeo, this.ribbonMat);
      rMesh.frustumCulled = false;
      rMesh.renderOrder = 12;
      this.root.add(rMesh);
    }

    // 3. Massive Sculpted Eastern Water Dragon Head + Rear 3D Volumetric Seafoam Mane Collar
    this.buildWaterDragonHead(aquaGlowMat);

    const maneGeo = new THREE.BoxGeometry(1, 1, 1);
    this.geos.push(maneGeo);
    this.maneMesh = new THREE.Mesh(maneGeo, this.maneMat);
    this.maneMesh.scale.set(3.2, 2.9, 4.2);
    this.maneMesh.position.set(0, 0.12, -1.75);
    this.maneMesh.frustumCulled = false;
    this.maneMesh.renderOrder = 11;
    this.dragonHead.add(this.maneMesh);

    this.dragonHead.scale.setScalar(1.92);
    this.dragonHead.visible = false;
    this.root.add(this.dragonHead);

    // 4. Phase 2: Towering 13m Tidal Splash Crown + Twin 24m Radial Tidal Foam Carpets
    this.crashCrownMat = createHydroSplashColumnMaterial(noise3D);
    this.mats.push(this.crashCrownMat);
    const crownGeo = new THREE.CylinderGeometry(1.85, 3.1, 13.0, 30, 12, true);
    crownGeo.translate(0, 6.5, 0);
    this.geos.push(crownGeo);
    this.crashCrownMesh = new THREE.Mesh(crownGeo, this.crashCrownMat);
    this.crashCrownMesh.position.set(
      this.impactPos.x,
      getValleyHeight(this.impactPos.x, this.impactPos.z) - 0.15,
      this.impactPos.z
    );
    this.crashCrownMesh.visible = false;
    this.crashCrownMesh.renderOrder = 12;
    this.root.add(this.crashCrownMesh);

    const crashWaveGeo = new THREE.PlaneGeometry(25, 25);
    this.geos.push(crashWaveGeo);
    const cw0 = createWaterSurgeWaveMaterial(noise3D);
    const cw1 = createWaterSurgeWaveMaterial(noise3D);
    this.mats.push(cw0, cw1);
    const cm0 = new THREE.Mesh(crashWaveGeo, cw0);
    const cm1 = new THREE.Mesh(crashWaveGeo, cw1);
    const igy = getValleyHeight(this.impactPos.x, this.impactPos.z) + 0.16;
    for (const cm of [cm0, cm1]) {
      cm.rotation.x = -Math.PI / 2;
      cm.position.set(this.impactPos.x, igy, this.impactPos.z);
      cm.visible = false;
      cm.renderOrder = 9;
      this.root.add(cm);
    }
    this.crashWaveMeshes = [cm0, cm1];
    this.crashWaveMats = [cw0, cw1];

    // 5. Dynamic Electric-Aqua Lighting
    this.headLight = new THREE.PointLight(0x28ccff, 0, 52);
    this.headLight.position.copy(this.vortexOrigin);
    this.crashLight = new THREE.PointLight(0x18a8ff, 0, 60);
    this.crashLight.position.copy(this.impactPos).add(new THREE.Vector3(0, 2.4, 0));
    this.root.add(this.headLight, this.crashLight);

    this.scene.add(this.root);

    // Opening whirlpool burst & anime speed lines
    this.cb.onSpeedLines?.(760);
    this.cb.onFlash?.('water');
    this.cb.onCameraShake?.(0.45, 3.2);
    this.spray.emit({
      origin: this.vortexOrigin,
      count: 95,
      speedMin: 7.0,
      speedMax: 19.0,
      spread: 2.4,
      upwardBias: 1.25,
      foamRatio: 0.52
    });
  }

  private buildWaterDragonClaws(talonMat: THREE.Material): void {
    const legGeo = new THREE.CylinderGeometry(0.24, 0.16, 1.45, 8);
    const talonGeo = new THREE.ConeGeometry(0.085, 0.56, 6);
    this.geos.push(legGeo, talonGeo);

    const specs: Array<[number, number]> = [
      [0.10, -1],
      [0.10, 1],
      [0.26, -1],
      [0.26, 1]
    ];
    for (const [offsetBehindHead, side] of specs) {
      const g = new THREE.Group();
      const arm = new THREE.Mesh(legGeo, this.headSkinMat);
      arm.position.set(side * 1.15, -0.58, 0.15);
      arm.rotation.set(0.55, 0, side * 0.55);
      g.add(arm);

      for (const tIdx of [-1, 0, 1]) {
        const talon = new THREE.Mesh(talonGeo, talonMat);
        talon.position.set(side * 1.42 + tIdx * 0.14, -1.16, 0.58 + (tIdx === 0 ? 0.12 : 0));
        talon.rotation.set(1.25, tIdx * 0.25, 0);
        g.add(talon);
      }

      g.visible = false;
      this.root.add(g);
      this.claws.push({ group: g, offsetBehindHead });
    }
  }

  private buildWaterDragonHead(aquaGlowMat: THREE.Material): void {
    const eyeGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.6, 3.0) });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x031128 });
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.85, 2.2, 2.85),
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const fangMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 2.35, 2.55) });
    this.mats.push(eyeGlowMat, pupilMat, coreMat, fangMat);

    // Sculpted upper cranium & swept dragon snout (+Z = forward nose)
    const upperProfile = [
      new THREE.Vector2(0.01, 2.45),
      new THREE.Vector2(0.38, 2.15),
      new THREE.Vector2(0.56, 1.48),
      new THREE.Vector2(0.86, 0.72),
      new THREE.Vector2(1.08, 0.0),
      new THREE.Vector2(0.96, -0.78),
      new THREE.Vector2(0.66, -1.35)
    ];
    const upperGeo = new THREE.LatheGeometry(upperProfile, 20);
    upperGeo.rotateX(Math.PI / 2);
    this.geos.push(upperGeo);
    const upper = new THREE.Mesh(upperGeo, this.headSkinMat);
    upper.scale.set(1.08, 0.74, 1.0);
    upper.position.set(0, 0.24, 0.22);
    upper.renderOrder = 10;
    this.dragonHead.add(upper);

    // Swept dorsal snout crest
    const ridgeGeo = new THREE.BoxGeometry(0.42, 0.24, 1.55);
    this.geos.push(ridgeGeo);
    const ridge = new THREE.Mesh(ridgeGeo, this.headSkinMat);
    ridge.position.set(0, 0.62, 1.15);
    ridge.rotation.x = 0.14;
    this.dragonHead.add(ridge);

    // Articulated roaring lower jaw
    const jawProfile = [
      new THREE.Vector2(0.01, 1.98),
      new THREE.Vector2(0.32, 1.62),
      new THREE.Vector2(0.56, 0.88),
      new THREE.Vector2(0.72, 0.0),
      new THREE.Vector2(0.48, -0.68)
    ];
    const jawGeo = new THREE.LatheGeometry(jawProfile, 16);
    jawGeo.rotateX(Math.PI / 2);
    this.geos.push(jawGeo);
    const jaw = new THREE.Mesh(jawGeo, this.headSkinMat);
    jaw.scale.set(0.9, 0.48, 1.0);
    jaw.position.set(0, -0.14, 0.52);
    jaw.renderOrder = 10;

    this.jawPivot.position.set(0, -0.22, -0.26);
    this.jawPivot.rotation.x = 0.4;
    this.jawPivot.add(jaw);
    this.dragonHead.add(this.jawPivot);

    // Luminous aqua hydro-chakra breath core inside open jaws
    const throatGeo = new THREE.SphereGeometry(0.56, 14, 12);
    this.geos.push(throatGeo);
    const throat = new THREE.Mesh(throatGeo, coreMat);
    throat.scale.set(0.95, 0.78, 1.55);
    throat.position.set(0, -0.06, 0.75);
    throat.renderOrder = 11;
    this.dragonHead.add(throat);

    // 6 crystal-white fangs
    const fangGeo = new THREE.ConeGeometry(0.085, 0.52, 7);
    this.geos.push(fangGeo);
    for (const s of [-1, 1]) {
      const f1 = new THREE.Mesh(fangGeo, fangMat);
      f1.position.set(s * 0.34, -0.08, 1.68);
      f1.rotation.x = Math.PI;
      this.dragonHead.add(f1);

      const f2 = new THREE.Mesh(fangGeo, fangMat);
      f2.scale.setScalar(0.76);
      f2.position.set(s * 0.46, -0.06, 1.15);
      f2.rotation.x = Math.PI;
      this.dragonHead.add(f2);

      const lf = new THREE.Mesh(fangGeo, fangMat);
      lf.scale.setScalar(0.85);
      lf.position.set(s * 0.28, 0.04, 1.68);
      this.jawPivot.add(lf);
    }

    const eyeGeo = new THREE.SphereGeometry(0.21, 12, 10);
    const pupilGeo = new THREE.SphereGeometry(0.11, 8, 8);
    this.geos.push(eyeGeo, pupilGeo);

    for (const s of [-1, 1]) {
      // Swept glowing forked crystal-aqua antler horns
      const mainHornCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.46, 0.52, -0.05),
        new THREE.Vector3(s * 0.94, 1.12, -1.08),
        new THREE.Vector3(s * 1.24, 1.54, -2.25),
        new THREE.Vector3(s * 0.92, 1.88, -3.28)
      ]);
      const mainHornGeo = new THREE.TubeGeometry(mainHornCurve, 20, 0.14, 8, false);
      this.geos.push(mainHornGeo);
      this.dragonHead.add(new THREE.Mesh(mainHornGeo, aquaGlowMat));

      const tineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.90, 1.08, -1.05),
        new THREE.Vector3(s * 1.44, 1.62, -1.62),
        new THREE.Vector3(s * 1.62, 2.02, -2.15)
      ]);
      const tineGeo = new THREE.TubeGeometry(tineCurve, 12, 0.085, 7, false);
      this.geos.push(tineGeo);
      this.dragonHead.add(new THREE.Mesh(tineGeo, aquaGlowMat));

      // Swept hydro cheek fin crest
      const cheekCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.72, 0.08, 0.35),
        new THREE.Vector3(s * 1.28, 0.16, -0.58),
        new THREE.Vector3(s * 1.48, 0.38, -1.55)
      ]);
      const cheekGeo = new THREE.TubeGeometry(cheekCurve, 12, 0.09, 7, false);
      this.geos.push(cheekGeo);
      this.dragonHead.add(new THREE.Mesh(cheekGeo, this.headSkinMat));

      // Long flowing luminous aqua dragon whiskers (龙须)
      const whiskerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.44, 0.06, 1.82),
        new THREE.Vector3(s * 1.38, -0.18, 0.92),
        new THREE.Vector3(s * 1.82, 0.32, -0.55),
        new THREE.Vector3(s * 1.42, -0.20, -2.05),
        new THREE.Vector3(s * 2.05, 0.28, -3.55)
      ]);
      const whiskerGeo = new THREE.TubeGeometry(whiskerCurve, 24, 0.072, 7, false);
      this.geos.push(whiskerGeo);
      this.dragonHead.add(new THREE.Mesh(whiskerGeo, aquaGlowMat));

      // Piercing glowing icy-cyan dragon eyes with dark vertical slit pupils
      const eye = new THREE.Mesh(eyeGeo, eyeGlowMat);
      eye.scale.set(0.68, 0.50, 1.52);
      eye.position.set(s * 0.68, 0.42, 0.80);
      eye.rotation.y = s * 0.32;
      this.dragonHead.add(eye);

      const pupil = new THREE.Mesh(pupilGeo, pupilMat);
      pupil.scale.set(0.45, 0.92, 0.55);
      pupil.position.set(s * 0.76, 0.43, 0.86);
      this.dragonHead.add(pupil);
    }
  }

  private getMistTint(): THREE.Color {
    return this.atmosphere === 'night'
      ? new THREE.Color(0.56, 0.94, 1.32)
      : new THREE.Color(0.86, 0.96, 1.05);
  }

  public update(dt: number): boolean {
    if (this.disposed) return false;
    this.age += dt;
    const t = this.age;

    this.birthWaveMat.uniforms.uTime.value = t;
    this.birthColumnMat.uniforms.uTime.value = t;
    this.headSkinMat.uniforms.uTime.value = t;
    this.maneMat.uniforms.uTime.value = t;
    this.bodyMat.uniforms.uTime.value = t;
    this.ribbonMat.uniforms.uTime.value = t * 1.15;
    this.crashCrownMat.uniforms.uTime.value = t;
    this.crashWaveMats[0].uniforms.uTime.value = t;
    this.crashWaveMats[1].uniforms.uTime.value = t;

    this.flipbooks.update(dt);
    this.spray.update(dt);

    // Phase 0: Whirlpool Birth Vortex & Eruption Column (0.0s -> 1.15s)
    if (t < 1.15) {
      const bt = t / 1.15;
      this.birthWaveMat.uniforms.uProgress.value = 1 - Math.pow(1 - bt, 2.2);
      this.birthWaveMat.uniforms.uOpacity.value = 1 - bt * bt;
      this.birthWaveMesh.rotation.z -= dt * 3.2;

      const colRise = Math.min(1, t / 0.22);
      this.birthColumnMesh.scale.set(0.85 + bt * 0.45, colRise, 0.85 + bt * 0.45);
      this.birthColumnMesh.rotation.y -= dt * 4.5;
      this.birthColumnMat.uniforms.uOpacity.value = t > 0.55 ? Math.max(0, 1 - (t - 0.55) / 0.6) : 0.92;
    } else if (this.birthWaveMesh.visible) {
      this.birthWaveMesh.visible = false;
      this.birthColumnMesh.visible = false;
    }

    // Phase 1: Majestic Eastern Water Dragon Soars, Coils, and Dives onto the Target Line!
    const dLocal = t - this.dragonStart;
    if (dLocal >= 0) {
      const headU = Math.min(1, dLocal / this.dragonDur);
      const tailU = Math.max(0, (dLocal - this.dragonDur * 0.52) / this.dragonDur);

      const startBody = Math.floor((tailU * this.bodyTotalDraw) / 3) * 3;
      const countBody = Math.max(0, Math.floor(((headU - tailU) * this.bodyTotalDraw) / 3) * 3);
      this.bodyGeo.setDrawRange(startBody, countBody);

      const startRib = Math.floor((tailU * this.ribbonTotalDraw) / 3) * 3;
      const countRib = Math.max(0, Math.floor(((headU - tailU) * this.ribbonTotalDraw) / 3) * 3);
      for (const rg of this.ribbonGeos) rg.setDrawRange(startRib, countRib);

      this.bodyMat.uniforms.uHeadU.value = headU;
      this.bodyMat.uniforms.uTailU.value = tailU;
      this.ribbonMat.uniforms.uHeadU.value = headU;
      this.ribbonMat.uniforms.uTailU.value = tailU;

      const bodyFade =
        dLocal > this.dragonDur * 1.18
          ? Math.max(0, 1 - (dLocal - this.dragonDur * 1.18) / 0.42)
          : 1;
      this.bodyMat.uniforms.uOpacity.value = 0.96 * bodyFade;
      this.ribbonMat.uniforms.uOpacity.value = 0.84 * bodyFade;

      // Dorsal wave-crest fins
      for (const fin of this.dorsalFins) {
        fin.mesh.visible = fin.u >= tailU + 0.02 && fin.u <= headU - 0.03 && bodyFade > 0.05;
      }

      // 4 Sculpted Water Dragon Claws riding smoothly along active torso
      for (const claw of this.claws) {
        const cu = headU - claw.offsetBehindHead;
        if (cu > tailU + 0.02 && cu > 0.03 && cu < 0.96 && headU < 0.98) {
          claw.group.visible = true;
          const cp = this.curve.getPointAt(cu);
          const cahead = this.curve.getPointAt(Math.min(1, cu + 0.02));
          claw.group.position.copy(cp);
          claw.group.lookAt(cahead);
        } else {
          claw.group.visible = false;
        }
      }

      if (headU < 0.985) {
        this.dragonHead.visible = true;
        const headPos = this.curve.getPointAt(headU);
        const ahead = this.curve.getPointAt(Math.min(1, headU + 0.02));
        this.dragonHead.position.copy(headPos);
        this.dragonHead.lookAt(ahead);

        // Articulated roaring jaw opens fierce & wide during the final dive!
        this.jawPivot.rotation.x = 0.34 + Math.sin(headU * Math.PI) * 0.32 + (headU > 0.65 ? (headU - 0.65) * 0.55 : 0);

        this.dragonHead.updateMatrixWorld(true);
        this.maneMat.uniforms.uInvModel.value.copy(this.maneMesh.matrixWorld).invert();
        this.headLight.position.copy(headPos);
        this.headLight.intensity = 58 * (0.88 + Math.sin(t * 48) * 0.12);

        // Shed sparkling cascading water droplets & sea-mist behind the coiling dragon!
        this.trailTimer += dt;
        if (this.trailTimer >= 0.04) {
          this.trailTimer = 0;
          const wakePt = this.curve.getPointAt(Math.max(0.02, headU - 0.1));
          this.spray.emit({
            origin: wakePt,
            count: 9,
            speedMin: 4.5,
            speedMax: 13.5,
            spread: 1.6,
            upwardBias: 0.2,
            foamRatio: 0.46,
            lifeMin: 0.5,
            lifeMax: 1.25
          });
          this.gpuParticles.emit({
            origin: wakePt,
            count: 8,
            kind: 'water',
            speedMin: 2.5,
            speedMax: 8.5,
            sizeMin: 0.2,
            sizeMax: 0.55,
            lifeMin: 0.4,
            lifeMax: 0.95,
            gravity: -10.5,
            spread: 1.3
          });
        }
      } else {
        this.dragonHead.visible = false;
        this.headLight.intensity = Math.max(0, this.headLight.intensity - dt * 120);
      }

      // Phase 2: Colossal Diving Tidal Tsunami Crash!
      if (!this.crashed && headU >= 0.94) {
        this.crashed = true;
        this.crashAge = 0;
        this.crashCrownMesh.visible = true;
        this.crashWaveAges[0] = 0;
        this.crashWaveMeshes[0].visible = true;

        this.cb.onSakugaFlash?.(72);
        this.cb.onHitStop?.(0.065);
        this.cb.onCameraShake?.(1.0, 7.2);
        this.cb.onFlash?.('water');
        this.cb.onHeatShockwave?.(this.impactPos, 0.028);

        this.targets.applyJutsuImpact(this.impactPos, 14.0, 'water', 8.2);
        this.targets.spawnGroundDecal(this.impactPos, 'water', 9.2);

        // Massive 320-streak cascading tsunami burst!
        this.spray.emit({
          origin: this.impactPos,
          count: 320,
          speedMin: 9.5,
          speedMax: 29.0,
          spread: 2.6,
          forwardXZ: this.forwardXZ,
          forwardBias: 0.2,
          upwardBias: 1.2,
          foamRatio: 0.56,
          lifeMin: 0.7,
          lifeMax: 1.9
        });
        this.gpuParticles.emit({
          origin: this.impactPos,
          count: 200,
          kind: 'water',
          speedMin: 7.0,
          speedMax: 24.0,
          sizeMin: 0.24,
          sizeMax: 0.78,
          lifeMin: 0.55,
          lifeMax: 1.55,
          gravity: -15.5,
          spread: 2.4,
          dirBias: new THREE.Vector3(0, 1.3, 0)
        });

        // 10 billowing moonlit Navier-Stokes sea-mist plumes rolling outward from the tidal crash!
        const tint = this.getMistTint();
        for (let k = 0; k < 10; k++) {
          const ang = (k / 10) * Math.PI * 2 + Math.random() * 0.3;
          const isCrown = k < 3;
          this.flipbooks.spawn({
            kind: 'smoke',
            pos: this.impactPos.clone().add(
              new THREE.Vector3(
                Math.cos(ang) * (isCrown ? 1.0 : 2.3),
                isCrown ? 4.4 : 0.75,
                Math.sin(ang) * (isCrown ? 1.0 : 2.3)
              )
            ),
            vel: new THREE.Vector3(
              Math.cos(ang) * (isCrown ? 2.2 : 6.4),
              isCrown ? 5.2 : 2.1,
              Math.sin(ang) * (isCrown ? 2.2 : 6.4)
            ),
            startScale: isCrown ? 3.6 : 2.8,
            endScale: isCrown ? 8.2 : 7.4,
            maxAge: 1.55 + Math.random() * 0.45,
            startFrame: 6,
            endFrame: 58,
            lift: 0.75,
            drag: 1.1,
            opacity: 0.6,
            hdrBoost: 1.2,
            tint,
            renderOrder: 13
          });
        }
      }
    }

    // Animate towering tidal crash splash crown, second shockwave, twin radial foam waves & aqua flood light
    if (this.crashAge >= 0) {
      this.crashAge += dt;

      if (!this.secondWaveFired && this.crashAge >= 0.32) {
        this.secondWaveFired = true;
        this.crashWaveAges[1] = 0;
        this.crashWaveMeshes[1].visible = true;
        this.cb.onHeatShockwave?.(this.impactPos, 0.018);
        this.cb.onCameraShake?.(0.5, 3.0);
        this.targets.applyJutsuImpact(this.impactPos, 15.0, 'water', 4.8);
      }

      const ct = Math.min(1, this.crashAge / 1.35);
      const shootUp = Math.min(1, this.crashAge / 0.18);
      const easeUp = 1 - Math.pow(1 - shootUp, 3);
      const widen = 0.7 + ct * 0.85;
      this.crashCrownMesh.scale.set(widen, Math.max(0.05, easeUp * (1 - ct * 0.16)), widen);
      this.crashCrownMesh.rotation.y += dt * 3.4;
      this.crashCrownMat.uniforms.uOpacity.value = ct > 0.32 ? Math.max(0, 1 - (ct - 0.32) / 0.68) : 1.0;
      if (ct >= 1) this.crashCrownMesh.visible = false;

      for (let i = 0; i < 2; i++) {
        if (this.crashWaveAges[i] >= 0) {
          this.crashWaveAges[i] += dt;
          const wt = Math.min(1, this.crashWaveAges[i] / 1.25);
          this.crashWaveMats[i].uniforms.uProgress.value = 1 - Math.pow(1 - wt, 2.3);
          this.crashWaveMats[i].uniforms.uOpacity.value = 1 - wt * wt;
          if (wt >= 1) {
            this.crashWaveMeshes[i].visible = false;
            this.crashWaveAges[i] = -1;
          }
        }
      }

      const lFade = Math.max(0, 1 - this.crashAge / 1.9);
      this.crashLight.intensity = 66 * lFade * lFade * (0.86 + Math.sin(t * 40) * 0.14);
      if (this.crashAge < 1.2) {
        this.cb.onHeatPulse?.(this.impactPos, 0.28, 0.009 * lFade);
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
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos = [];
    this.mats = [];
    this.flipbooks.dispose();
    this.spray.dispose();
  }
}
