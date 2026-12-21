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
  createHydroTorrentMaterial,
  createTaperedHydroTube,
  createWaterSurgeWaveMaterial
} from './WaterEffectsShared';

/**
 * 16-step 3D Volumetric Raymarched Churning Splash & Seafoam Cloud (hardware Data3DTexture)
 * boiling outward where the pressurized Water Trumpet torrent hammers the arena!
 */
function createHydroSplashVolumeMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uNoise3D: { value: noise3D },
      uInvModel: { value: new THREE.Matrix4() },
      uTime: { value: 0 },
      uIntensity: { value: 0.0 }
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
        if (uIntensity < 0.01) discard;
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

        const int STEPS = 16;
        float stepLen = (tFar - tNear) / float(STEPS);
        float t = tNear + stepLen * ign(gl_FragCoord.xy);

        vec3 accum = vec3(0.0);
        float trans = 1.0;

        for (int i = 0; i < STEPS; i++) {
          vec3 p = ro + rd * t;
          // Broad flaring splash dome sweeping outward & slightly up
          vec3 q = p - vec3(0.0, -0.10, 0.0);
          q.y *= 1.15;
          float r = length(q) / 0.44;
          if (r < 1.25) {
            vec3 adv = vec3(0.0, -uTime * 1.15, -uTime * 0.85);
            vec4 w = texture(uNoise3D, p * 1.2 + adv * 0.55);
            vec4 n = texture(uNoise3D, (p + (w.rgb - 0.5) * 0.34) * 1.85 + adv);
            float billow = n.r * 0.52 + n.b * 0.48;

            float env = 1.0 - smoothstep(0.28, 1.14, r + (0.48 - billow) * 0.55);
            float dens = env * (0.7 + n.g * 0.8) * uIntensity;
            if (dens > 0.04) {
              float topMask = clamp(p.y + 0.55, 0.0, 1.0);
              vec3 deepAqua = vec3(0.04, 0.36, 0.72);
              vec3 brightCyan = vec3(0.32, 0.96, 1.32);
              vec3 foam = vec3(1.52, 1.84, 2.05);

              vec3 col = mix(deepAqua, brightCyan, clamp(topMask * 0.7 + n.b * 0.4, 0.0, 1.0));
              col = mix(col, foam, smoothstep(0.45, 0.92, billow + topMask * 0.35));

              float stepA = 1.0 - exp(-dens * 2.6 * stepLen * 3.2);
              accum += trans * col * stepA;
              trans *= (1.0 - stepA);
              if (trans < 0.025) break;
            }
          }
          t += stepLen;
        }

        float alpha = clamp(1.0 - trans, 0.0, 0.92);
        if (alpha < 0.012) discard;
        gl_FragColor = vec4(accum, alpha);
      }
    `
  });
}

/**
 * Upgraded Water Style: Violent Water Wave (水遁 · 水乱波之术):
 * - High-pressure expanding horizontal hydro-cannon blasting straight out of Naruto's mouth along forwardXZ
 * - 3 counter-rotating helical foam vortex ribbons whipping violently around the torrent
 * - Real 3D-raymarched churning splash & seafoam dome boiling at the target impact line
 * - Dual expanding ground tidal surge carpets + 480 physical bouncing water droplet streaks + Navier-Stokes sea-mist
 * - Dual shimmering electric-aqua dynamic PointLights + screen-space hydro-pressure shockwave
 */
export class MizurappaEffect {
  private scene: THREE.Scene;
  private targets: TrainingTargets;
  private gpuParticles: GpuParticleSystem;
  private cb: FireJutsuCallbacks;
  private atmosphere: 'night' | 'day';

  private root = new THREE.Group();
  private forwardXZ: THREE.Vector3;
  private rightXZ: THREE.Vector3;
  private mouthPos: THREE.Vector3;
  private impactPos: THREE.Vector3;

  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  private coreGeo: THREE.BufferGeometry;
  private coreMat: THREE.ShaderMaterial;
  private coreTotalDraw = 0;

  private ribbonGeos: THREE.BufferGeometry[] = [];
  private ribbonMat: THREE.ShaderMaterial;
  private ribbonTotalDraw = 0;

  // Pressurized mouth collar ring
  private collarMesh: THREE.Mesh;
  private collarMat: THREE.MeshBasicMaterial;

  // 3D Raymarched volumetric churning splash dome at impact
  private splashBox: THREE.Mesh;
  private splashMat: THREE.ShaderMaterial;

  // Dual staggered ground tidal surge waves
  private waveMeshes: [THREE.Mesh, THREE.Mesh];
  private waveMats: [THREE.ShaderMaterial, THREE.ShaderMaterial];
  private waveAges: [number, number] = [-1, -1];

  // Shimmering aqua dynamic lights
  private mouthLight: THREE.PointLight;
  private impactLight: THREE.PointLight;

  private flipbooks: FlipbookBillowLayer;
  private spray: BouncingWaterSpraySystem;

  private age = 0;
  private readonly maxAge = 2.9;
  private readonly blastDur = 1.38;
  private firstHit = false;
  private secondHit = false;
  private streamTimer = 0;
  private mistTimer = 0;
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
    this.mouthPos = frame.mouthPos;

    const impactDist = 17.6;
    const ix = frame.originPos.x + this.forwardXZ.x * impactDist;
    const iz = frame.originPos.z + this.forwardXZ.z * impactDist;
    this.impactPos = new THREE.Vector3(ix, getValleyHeight(ix, iz) + 1.55, iz);

    const endDist = 23.5;
    const ex = frame.originPos.x + this.forwardXZ.x * endDist;
    const ez = frame.originPos.z + this.forwardXZ.z * endDist;
    const endPos = new THREE.Vector3(ex, getValleyHeight(ex, ez) + 1.45, ez);

    const noise3D = getSharedVolumeNoise3D();
    this.flipbooks = new FlipbookBillowLayer(this.root);
    this.spray = new BouncingWaterSpraySystem(this.root, 480, 14);

    // 1. Expanding pressurized horizontal hydro-cannon core (compact 0.24m mouth -> flaring 1.85m crashing wall!)
    const streamPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      const p = new THREE.Vector3().lerpVectors(this.mouthPos, endPos, u);
      const gy = getValleyHeight(p.x, p.z);
      p.y = Math.max(p.y + Math.sin(u * Math.PI) * 0.25, gy + 0.85);
      streamPts.push(p);
    }
    const mainCurve = new THREE.CatmullRomCurve3(streamPts);

    this.coreMat = createHydroTorrentMaterial(noise3D, { isRibbon: false, speed: 6.4, opacity: 0.96 });
    this.ribbonMat = createHydroTorrentMaterial(noise3D, { isRibbon: true, speed: 8.2, opacity: 0.86 });
    this.mats.push(this.coreMat, this.ribbonMat);

    this.coreGeo = createTaperedHydroTube(mainCurve, 64, 1.0, 20, (u) => {
      // Narrow pressurized jet at Naruto's mouth -> surging trumpet flare!
      return 0.24 + Math.pow(u, 0.85) * 1.58;
    });
    this.coreTotalDraw = this.coreGeo.index ? this.coreGeo.index.count : 0;
    this.coreGeo.setDrawRange(0, 0);
    this.geos.push(this.coreGeo);

    const coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    coreMesh.frustumCulled = false;
    coreMesh.renderOrder = 10;
    this.root.add(coreMesh);

    // 2. Three counter-rotating helical foam vortex ribbons wrapping violently around the water cannon
    const frames = mainCurve.computeFrenetFrames(56, false);
    for (let rIdx = 0; rIdx < 3; rIdx++) {
      const phase = (rIdx / 3) * Math.PI * 2;
      const dirSign = rIdx % 2 === 0 ? 1 : -1;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 56; i++) {
        const u = i / 56;
        const c = mainCurve.getPointAt(u);
        const ang = u * Math.PI * 10 * dirSign + phase;
        const rad = 0.34 + Math.pow(u, 0.9) * 1.95;
        pts.push(
          c
            .clone()
            .addScaledVector(frames.normals[i], Math.cos(ang) * rad)
            .addScaledVector(frames.binormals[i], Math.sin(ang) * rad)
        );
      }
      const rGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 72, 0.19, 8, false);
      this.ribbonTotalDraw = rGeo.index ? rGeo.index.count : 0;
      rGeo.setDrawRange(0, 0);
      this.geos.push(rGeo);
      this.ribbonGeos.push(rGeo);

      const rMesh = new THREE.Mesh(rGeo, this.ribbonMat);
      rMesh.frustumCulled = false;
      rMesh.renderOrder = 12;
      this.root.add(rMesh);
    }

    // 3. Swirling pressurized mouth splash collar ring
    const collarGeo = new THREE.RingGeometry(0.24, 0.62, 28);
    this.geos.push(collarGeo);
    this.collarMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.65, 1.55, 2.05),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.mats.push(this.collarMat);
    this.collarMesh = new THREE.Mesh(collarGeo, this.collarMat);
    this.collarMesh.position.copy(this.mouthPos).addScaledVector(this.forwardXZ, 0.38);
    this.collarMesh.lookAt(this.impactPos);
    this.collarMesh.renderOrder = 13;
    this.root.add(this.collarMesh);

    // 4. 3D Volumetric Raymarched Churning Splash Dome at Impact Line
    this.splashMat = createHydroSplashVolumeMaterial(noise3D);
    this.mats.push(this.splashMat);
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.geos.push(boxGeo);
    this.splashBox = new THREE.Mesh(boxGeo, this.splashMat);
    this.splashBox.position.copy(this.impactPos).add(new THREE.Vector3(0, 0.85, 0));
    this.splashBox.scale.set(7.6, 5.4, 7.6);
    this.splashBox.visible = false;
    this.splashBox.renderOrder = 11;
    this.root.add(this.splashBox);

    // 5. Dual staggered radial ground tidal surge carpets
    const waveGeo = new THREE.PlaneGeometry(19, 19);
    this.geos.push(waveGeo);
    const wm0 = createWaterSurgeWaveMaterial(noise3D);
    const wm1 = createWaterSurgeWaveMaterial(noise3D);
    this.mats.push(wm0, wm1);
    const m0 = new THREE.Mesh(waveGeo, wm0);
    const m1 = new THREE.Mesh(waveGeo, wm1);
    const gy = getValleyHeight(this.impactPos.x, this.impactPos.z) + 0.14;
    for (const m of [m0, m1]) {
      m.rotation.x = -Math.PI / 2;
      m.position.set(this.impactPos.x, gy, this.impactPos.z);
      m.visible = false;
      m.renderOrder = 9;
      this.root.add(m);
    }
    this.waveMeshes = [m0, m1];
    this.waveMats = [wm0, wm1];

    // 6. Dynamic shimmering electric-aqua lights
    this.mouthLight = new THREE.PointLight(0x38d0ff, 26, 26);
    this.mouthLight.position.copy(this.mouthPos).addScaledVector(this.forwardXZ, 1.5);
    this.impactLight = new THREE.PointLight(0x1ea8ff, 0, 44);
    this.impactLight.position.copy(this.impactPos).add(new THREE.Vector3(0, 1.6, 0));
    this.root.add(this.mouthLight, this.impactLight);

    this.scene.add(this.root);

    this.cb.onSpeedLines?.(620);
    this.cb.onFlash?.('water');
    this.cb.onCameraShake?.(0.42, 3.6);
  }

  private getMistTint(): THREE.Color {
    return this.atmosphere === 'night'
      ? new THREE.Color(0.58, 0.94, 1.28)
      : new THREE.Color(0.86, 0.96, 1.05);
  }

  public update(dt: number): boolean {
    if (this.disposed) return false;
    this.age += dt;
    const t = this.age;

    this.coreMat.uniforms.uTime.value = t;
    this.ribbonMat.uniforms.uTime.value = t * 1.15;
    this.splashMat.uniforms.uTime.value = t;
    this.waveMats[0].uniforms.uTime.value = t;
    this.waveMats[1].uniforms.uTime.value = t;

    this.flipbooks.update(dt);
    this.spray.update(dt);

    // Rapid forward shoot-out (0 -> 0.22s), sustained roaring blast (0.22s -> 1.12s), tail whip-off (1.12s -> 1.48s)
    const headU = Math.min(1, t / 0.22);
    const tailU = t > 1.05 ? Math.min(1, (t - 1.05) / 0.36) : 0;
    const fade = t > 1.08 ? Math.max(0, 1 - (t - 1.08) / 0.42) : 1;

    const startCore = Math.floor((tailU * this.coreTotalDraw) / 3) * 3;
    const countCore = Math.max(0, Math.floor(((headU - tailU) * this.coreTotalDraw) / 3) * 3);
    this.coreGeo.setDrawRange(startCore, countCore);

    const startRib = Math.floor((tailU * this.ribbonTotalDraw) / 3) * 3;
    const countRib = Math.max(0, Math.floor(((headU - tailU) * this.ribbonTotalDraw) / 3) * 3);
    for (const rg of this.ribbonGeos) {
      rg.setDrawRange(startRib, countRib);
    }

    this.coreMat.uniforms.uHeadU.value = headU;
    this.coreMat.uniforms.uTailU.value = tailU;
    this.coreMat.uniforms.uOpacity.value = 0.96 * fade;
    this.ribbonMat.uniforms.uHeadU.value = headU;
    this.ribbonMat.uniforms.uTailU.value = tailU;
    this.ribbonMat.uniforms.uOpacity.value = 0.86 * fade;

    // Collar pulse & mouth aqua glow
    if (t < 1.18) {
      this.collarMesh.visible = true;
      this.collarMesh.rotation.z += dt * 14;
      const cPulse = 0.85 + Math.sin(t * 40) * 0.18;
      this.collarMesh.scale.setScalar(cPulse);
      this.collarMat.opacity = 0.82 * (t > 0.92 ? Math.max(0, 1 - (t - 0.92) / 0.26) : 1);
      this.mouthLight.intensity = 28 * fade * (0.85 + Math.sin(t * 48) * 0.15);
    } else {
      this.collarMesh.visible = false;
      this.mouthLight.intensity = 0;
    }

    // Stage 1 Impact when hydro jet slams into the target posts (~0.17s)
    if (!this.firstHit && t >= 0.17) {
      this.firstHit = true;
      this.waveAges[0] = 0;
      this.waveMeshes[0].visible = true;
      this.splashBox.visible = true;

      this.cb.onSakugaFlash?.(50);
      this.cb.onHitStop?.(0.042);
      this.cb.onCameraShake?.(0.75, 5.2);
      this.cb.onHeatShockwave?.(this.impactPos, 0.022);

      this.targets.applyJutsuImpact(this.impactPos, 10.5, 'water', 6.4);
      this.targets.spawnGroundDecal(this.impactPos, 'water', 7.2);

      this.spray.emit({
        origin: this.impactPos,
        count: 185,
        speedMin: 8.5,
        speedMax: 24.0,
        spread: 1.9,
        forwardXZ: this.forwardXZ,
        forwardBias: 0.42,
        upwardBias: 0.55,
        foamRatio: 0.52,
        lifeMin: 0.55,
        lifeMax: 1.35
      });

      const tint = this.getMistTint();
      for (let k = 0; k < 5; k++) {
        const ang = (k / 5) * Math.PI * 2 + Math.random() * 0.5;
        this.flipbooks.spawn({
          kind: 'smoke',
          pos: this.impactPos.clone().add(new THREE.Vector3(Math.cos(ang) * 1.4, 0.5, Math.sin(ang) * 1.4)),
          vel: new THREE.Vector3(Math.cos(ang) * 4.5, 1.6, Math.sin(ang) * 4.5),
          startScale: 2.6,
          endScale: 6.4,
          maxAge: 1.15 + Math.random() * 0.35,
          startFrame: 6,
          endFrame: 54,
          lift: 0.65,
          drag: 1.15,
          opacity: 0.56,
          hdrBoost: 1.15,
          tint,
          renderOrder: 12
        });
      }
    }

    // Stage 2 Sustained Hydro Push & Second Surge Wave (~0.62s)
    if (!this.secondHit && t >= 0.62) {
      this.secondHit = true;
      this.waveAges[1] = 0;
      this.waveMeshes[1].visible = true;
      this.cb.onCameraShake?.(0.45, 2.8);
      this.cb.onHeatShockwave?.(this.impactPos, 0.016);
      this.targets.applyJutsuImpact(this.impactPos, 11.5, 'water', 4.6);

      this.spray.emit({
        origin: this.impactPos,
        count: 120,
        speedMin: 7.0,
        speedMax: 20.0,
        spread: 2.2,
        forwardXZ: this.forwardXZ,
        forwardBias: 0.35,
        upwardBias: 0.62,
        foamRatio: 0.55
      });
    }

    // Continuous pressurized spray, volumetric boiling dome, & sea-mist during blast (0.17s -> 1.35s)
    if (t >= 0.17 && t <= this.blastDur) {
      this.splashBox.updateMatrixWorld();
      this.splashMat.uniforms.uInvModel.value.copy(this.splashBox.matrixWorld).invert();
      const sRise = Math.min(1, (t - 0.17) / 0.14);
      const sFall = t > 1.0 ? Math.max(0, 1 - (t - 1.0) / 0.38) : 1;
      this.splashMat.uniforms.uIntensity.value = sRise * sFall * 1.05;
      const sScale = 0.72 + sRise * 0.38;
      this.splashBox.scale.set(7.6 * sScale, 5.4 * sScale, 7.6 * sScale);

      this.impactLight.intensity = 44 * sRise * sFall * (0.85 + Math.sin(t * 44) * 0.15);
      this.cb.onHeatPulse?.(this.impactPos, 0.24, 0.008 * sFall);

      this.streamTimer += dt;
      if (this.streamTimer >= 0.04) {
        this.streamTimer = 0;
        this.spray.emit({
          origin: this.impactPos,
          count: 14,
          speedMin: 6.5,
          speedMax: 18.0,
          spread: 2.0,
          forwardXZ: this.forwardXZ,
          forwardBias: 0.25,
          upwardBias: 0.55,
          foamRatio: 0.48,
          lifeMin: 0.45,
          lifeMax: 1.05
        });
        this.gpuParticles.emit({
          origin: this.impactPos,
          count: 12,
          kind: 'water',
          speedMin: 5.0,
          speedMax: 15.0,
          sizeMin: 0.2,
          sizeMax: 0.55,
          lifeMin: 0.4,
          lifeMax: 0.9,
          gravity: -13.0,
          spread: 1.8,
          dirBias: new THREE.Vector3(0, 0.75, 0)
        });
      }

      this.mistTimer += dt;
      if (this.mistTimer >= 0.18) {
        this.mistTimer = 0;
        const side = (Math.random() - 0.5) * 4.2;
        this.flipbooks.spawn({
          kind: 'smoke',
          pos: this.impactPos.clone().addScaledVector(this.rightXZ, side).add(new THREE.Vector3(0, 0.65, 0)),
          vel: this.rightXZ.clone().multiplyScalar(side * 1.4).add(new THREE.Vector3(0, 1.35, 0)),
          startScale: 2.2,
          endScale: 5.6,
          maxAge: 1.05,
          startFrame: 8,
          endFrame: 56,
          lift: 0.75,
          drag: 1.05,
          opacity: 0.48,
          hdrBoost: 1.12,
          tint: this.getMistTint(),
          renderOrder: 12
        });
      }
    } else if (t > this.blastDur) {
      this.splashBox.visible = false;
      this.impactLight.intensity = Math.max(0, this.impactLight.intensity - dt * 55);
    }

    // Update dual ground tidal surge carpets
    for (let i = 0; i < 2; i++) {
      if (this.waveAges[i] >= 0) {
        this.waveAges[i] += dt;
        const wt = Math.min(1, this.waveAges[i] / 1.05);
        this.waveMats[i].uniforms.uProgress.value = 1 - Math.pow(1 - wt, 2.3);
        this.waveMats[i].uniforms.uOpacity.value = 1 - wt * wt;
        if (wt >= 1) {
          this.waveMeshes[i].visible = false;
          this.waveAges[i] = -1;
        }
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
