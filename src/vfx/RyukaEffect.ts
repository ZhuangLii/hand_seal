import * as THREE from 'three';
import { getValleyHeight } from '../world/ValleyWorld';
import { TrainingTargets } from '../world/TrainingTargets';
import { GpuParticleSystem } from './GpuParticleSystem';
import { getSharedVolumeNoise3D } from './VolumeNoise3D';
import { FlipbookBillowLayer } from './FlipbookBillows';
import type { FluidFireballState } from './FluidVolume3D';
import {
  BouncingSparkSystem,
  extractHorizontalFacing,
  type FireJutsuCallbacks,
  type HorizontalFacingFrame
} from './BouncingSparks';

/**
 * High-contrast Volcanic Flame-Scale Shader for the sculpted Eastern Fire Dragon head, claws, and dorsal spines.
 * Uses pure analytic vertex displacement (100% bulletproof across all WebGL2 drivers) + hardware 3D noise
 * in the fragment shader: dark charred crimson body mass + glowing lava veins + blazing HDR gold Fresnel fire rim
 * so the dragon's horns, jaws, fangs, eyes, and silhouette pop razor-sharp against the moonlit sky!
 */
function createDragonScaleSkinMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uNoise3D: { value: noise3D },
      uTime: { value: 0 },
      uOpacity: { value: 1.0 }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vLocal = position;
        float ripple = sin(position.z * 3.8 + uTime * 11.0) * cos(position.x * 4.2 - uTime * 7.0);
        vec3 displaced = position + normal * (ripple * 0.025);
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler3D uNoise3D;
      uniform float uTime;
      uniform float uOpacity;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(vViewDir);
        float ndotv = abs(dot(N, V));
        float fresnel = pow(1.0 - ndotv, 1.85);

        // Flowing 3D pyroclastic magma veins & fire scales streaming rearward (-Z)
        vec3 uvw = vLocal * 0.55 + vec3(0.0, -uTime * 0.14, uTime * 2.1);
        vec4 w = texture(uNoise3D, uvw * 0.65);
        vec4 n = texture(uNoise3D, uvw + (w.rgb - 0.5) * 0.28);

        // Scale-like cracked magma ridges + hot blazing edges & snout
        float scalePattern = smoothstep(0.36, 0.72, n.b * 0.65 + n.r * 0.35);
        float snoutHeat = smoothstep(-0.8, 1.8, vLocal.z) * 0.26;
        float heat = clamp(scalePattern * 0.72 + fresnel * 0.95 + snoutHeat - 0.12, 0.0, 1.45);

        vec3 obsidian = vec3(0.16, 0.025, 0.015);
        vec3 crimson  = vec3(0.95, 0.14, 0.02);
        vec3 molten   = vec3(1.75, 0.56, 0.06);
        vec3 fireGold = vec3(2.45, 1.82, 0.68);

        vec3 col = mix(obsidian, crimson, smoothstep(0.08, 0.38, heat));
        col = mix(col, molten, smoothstep(0.36, 0.76, heat));
        col = mix(col, fireGold, smoothstep(0.76, 1.20, heat));

        gl_FragColor = vec4(col, uOpacity);
      }
    `
  });
}

/**
 * Volumetric 3D-Raymarched Swept Flame Mane Collar positioned strictly BEHIND the dragon's skull/cheeks
 * so it wreaths the neck in real 3D roaring fire WITHOUT ever obstructing the dragon's face or eyes!
 */
function createDragonManeVolumeMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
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

      vec3 blackbody(float t) {
        vec3 c1 = vec3(0.88, 0.08, 0.01);
        vec3 c2 = vec3(1.62, 0.50, 0.05);
        vec3 c3 = vec3(2.20, 1.48, 0.36);
        vec3 c4 = vec3(2.55, 2.25, 1.45);
        vec3 c = mix(c1, c2, smoothstep(0.12, 0.42, t));
        c = mix(c, c3, smoothstep(0.42, 0.78, t));
        return mix(c, c4, smoothstep(0.78, 1.25, t));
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
          // Swept blazing mane halo ringing the neck & streaming rearward (-Z)
          vec3 q = p - vec3(0.0, 0.04, 0.12);
          float backT = clamp(-q.z / 0.62, 0.0, 1.0);
          vec3 shaped = q;
          shaped.z *= (q.z >= 0.0 ? 1.65 : 0.46);
          shaped.xy *= mix(0.95, 1.65, backT);
          float r = length(shaped) / 0.38;
          // Hollow cylinder core so the sculpted neck/horns show cleanly through the fiery collar
          float collarRing = smoothstep(0.10, 0.28, length(p.xy));

          if (r < 1.32) {
            vec3 adv = vec3(0.0, -uTime * 0.08, uTime * 2.5);
            vec4 warp = texture(uNoise3D, p * 1.15 + adv * 0.5);
            vec4 n = texture(uNoise3D, (p + (warp.rgb - 0.5) * 0.28) * 1.6 + adv);
            float billow = n.r * 0.52 + n.b * 0.48;

            float env = 1.0 - smoothstep(0.28, 1.14, r + (0.48 - billow) * 0.58);
            float temp = env * (0.85 + n.g * 0.85) * (1.0 - backT * 0.48) * collarRing * uIntensity;
            if (temp > 0.08) {
              vec3 col = blackbody(temp) * smoothstep(0.14, 0.48, temp) * 1.85;
              float stepAlpha = 1.0 - exp(-temp * 1.9 * stepLen * 3.0);
              accum += trans * col * stepAlpha;
              trans *= (1.0 - stepAlpha);
              if (trans < 0.04) break;
            }
          }
          t += stepLen;
        }

        float alpha = clamp(1.0 - trans, 0.0, 0.86);
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(accum, alpha);
      }
    `
  });
}

/**
 * Muscular Volcanic Flame Serpent Body & Helical Fire Vortex Ribbon Shader.
 * Solid depth-writing dragon torso (high-contrast charred scales + incandescent molten spine + blazing Fresnel rim)
 * paired with additive swirling flame aura ribbons! Zero vertex sampler3D for 100% WebGL2 driver reliability.
 */
function createDragonBodyMaterial(
  noise3D: THREE.Data3DTexture,
  isRibbon = false
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: !isRibbon,
    side: THREE.DoubleSide,
    blending: isRibbon ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uNoise3D: { value: noise3D },
      uTime: { value: 0 },
      uOpacity: { value: isRibbon ? 0.78 : 0.98 },
      uHeadU: { value: 0 },
      uTailU: { value: 0 }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        float wave = sin(uv.x * 28.0 - uTime * 14.0) * cos(uv.y * 12.566 + uTime * 5.0);
        vec3 pos = position + normal * (wave * ${isRibbon ? '0.04' : '0.075'});
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler3D uNoise3D;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uHeadU;
      uniform float uTailU;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        float ang = vUv.y * 6.2831853;
        vec3 p3 = vec3(vUv.x * 6.0 - uTime * 3.2, cos(ang) * 0.8, sin(ang) * 0.8);
        vec4 warp = texture(uNoise3D, p3 * 0.45);
        vec4 n = texture(uNoise3D, (p3 + (warp.rgb - 0.5) * 0.48) * 0.7);
        float turb = n.r * 0.52 + n.b * 0.48;

        float span = max(0.04, uHeadU - uTailU);
        float localU = clamp((vUv.x - uTailU) / span, 0.0, 1.0);
        float rim = pow(1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir))), 1.65);

        ${
          isRibbon
            ? `
        float tipFade = smoothstep(0.0, 0.20, localU) * smoothstep(1.0, 0.90, localU);
        float heat = clamp(turb * 1.45 + localU * 0.25 - 0.16, 0.0, 1.35);
        float alpha = smoothstep(0.24, 0.62, heat) * tipFade * uOpacity;
        if (alpha < 0.02) discard;
        vec3 col = mix(vec3(0.95, 0.14, 0.02), vec3(1.85, 0.72, 0.10), smoothstep(0.18, 0.68, heat));
        col = mix(col, vec3(2.45, 1.98, 0.92), smoothstep(0.72, 1.18, heat));
        gl_FragColor = vec4(col, alpha);
        `
            : `
        // Solid dramatic volcanic dragon-scale torso with blazing molten spine & fiery Fresnel edge!
        float tailFade = smoothstep(0.0, 0.16, localU);
        // Subtle glowing dragon belly plates / dorsal magma bands along circumference
        float scaleRings = 0.5 + 0.5 * sin(vUv.x * 85.0 - uTime * 10.0);
        float heat = clamp(turb * 0.78 + scaleRings * 0.18 + rim * 1.05 + localU * 0.22 - 0.14, 0.0, 1.45);

        vec3 obsidian = vec3(0.18, 0.03, 0.015);
        vec3 crimson  = vec3(0.96, 0.14, 0.02);
        vec3 orange   = vec3(1.72, 0.54, 0.06);
        vec3 gold     = vec3(2.45, 1.80, 0.66);

        vec3 col = mix(obsidian, crimson, smoothstep(0.08, 0.40, heat));
        col = mix(col, orange, smoothstep(0.38, 0.78, heat));
        col = mix(col, gold, smoothstep(0.78, 1.22, heat));

        float alpha = tailFade * uOpacity;
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(col, alpha);
        `
        }
      }
    `
  });
}

function createDragonGroundWaveMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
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
        vec4 n = texture(uNoise3D, vec3(cos(ang) * 0.85, sin(ang) * 0.85, r * 1.6 - uTime * 2.4) * 0.85);
        float fn = n.r * 0.58 + n.g * 0.42;
        float ring = smoothstep(0.30, 0.0, abs(r - uProgress * 0.92) + (fn - 0.5) * 0.24);
        float intensity = clamp(ring * 1.3, 0.0, 1.35) * (1.0 - smoothstep(0.74, 1.0, r));
        if (intensity < 0.03) discard;
        vec3 col = mix(vec3(0.95, 0.14, 0.02), vec3(1.65, 0.62, 0.10), smoothstep(0.15, 0.65, intensity));
        col = mix(col, vec3(2.25, 1.85, 0.92), smoothstep(0.75, 1.15, intensity));
        gl_FragColor = vec4(col * intensity * uOpacity, clamp(intensity * uOpacity, 0.0, 0.92));
      }
    `
  });
}

function createTaperedDragonTube(
  curve: THREE.CatmullRomCurve3,
  tubularSegments: number,
  maxRadius: number,
  radialSegments: number
): THREE.BufferGeometry {
  const geo = new THREE.TubeGeometry(curve, tubularSegments, 1.0, radialSegments, false);
  const pos = geo.attributes.position;
  const ringVerts = radialSegments + 1;
  const frames = curve.computeFrenetFrames(tubularSegments, false);

  for (let i = 0; i <= tubularSegments; i++) {
    const u = i / tubularSegments;
    const center = curve.getPointAt(u);
    const radius = maxRadius * (0.28 + 0.72 * Math.sin(Math.pow(u, 0.65) * Math.PI * 0.9));
    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let j = 0; j < ringVerts; j++) {
      const idx = i * ringVerts + j;
      const v = (j / radialSegments) * Math.PI * 2;
      const cos = Math.cos(v) * radius;
      const sin = Math.sin(v) * radius;
      pos.setXYZ(
        idx,
        center.x + N.x * cos + B.x * sin,
        center.y + N.y * cos + B.y * sin,
        center.z + N.z * cos + B.z * sin
      );
    }
  }
  geo.computeVertexNormals();
  return geo;
}

interface DorsalFinAnchor {
  mesh: THREE.Mesh;
  u: number;
}

interface DragonClawAnchor {
  group: THREE.Group;
  offsetBehindHead: number;
  side: number;
}

/**
 * Upgraded Dragon Flame Jutsu (火遁 · 龙火之术):
 * - Massive, unmistakable sculpted Eastern Fire Dragon charging HORIZONTALLY along player facing direction
 *   in a sweeping 3/4 S-coil so its roaring face, jaws, fangs, golden slit eyes, forked horns, glowing
 *   whiskers, dorsal flame spine fins, and 4 clawed dragon legs read with crystal-clear anime drama!
 * - Real-time 30,720-voxel GPU Navier-Stokes fluid wake (`FluidVolume3D`, renderCoreSphere: false) trails
 *   BEHIND the dragon so fire & moonlit-blue smoke curl around the arena WITHOUT ever hiding the dragon!
 */
export class RyukaEffect {
  private scene: THREE.Scene;
  private targets: TrainingTargets;
  private gpuParticles: GpuParticleSystem;
  private cb: FireJutsuCallbacks;
  private atmosphere: 'night' | 'day';

  private root = new THREE.Group();
  private originPos: THREE.Vector3;
  private forwardXZ: THREE.Vector3;
  private rightXZ: THREE.Vector3;
  private facingYaw: number;

  private curve: THREE.CatmullRomCurve3;
  private primaryImpactPos: THREE.Vector3;
  private farImpactPos: THREE.Vector3;
  private fluidWakePos = new THREE.Vector3();

  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  // Phase 0: Twin horizontal glowing ninja-wire guide filaments
  private wireMeshes: THREE.Mesh[] = [];
  private wireTotalDraw = 0;
  private wireMat: THREE.MeshBasicMaterial;

  // Hero Sculpted Eastern Fire Dragon Head + Jaw + Rear Flame Mane Collar
  private dragonHead = new THREE.Group();
  private jawPivot = new THREE.Group();
  private headSkinMat: THREE.ShaderMaterial;
  private maneMesh: THREE.Mesh;
  private maneMat: THREE.ShaderMaterial;

  // Muscular Tapered Serpent Body + 22 Dorsal Flame Spine Fins + 4 Dragon Claws + Dual Helical Ribbons
  private bodyGeo: THREE.BufferGeometry;
  private bodyMat: THREE.ShaderMaterial;
  private bodyTotalDraw = 0;
  private dorsalFins: DorsalFinAnchor[] = [];
  private dragonClaws: DragonClawAnchor[] = [];
  private ribbonGeos: THREE.BufferGeometry[] = [];
  private ribbonMat: THREE.ShaderMaterial;
  private ribbonTotalDraw = 0;

  // Radial Ground Fire Wave
  private groundWaveMesh: THREE.Mesh;
  private groundWaveMat: THREE.ShaderMaterial;
  private waveStarted = false;
  private waveAge = 0;

  // Lights, Flipbooks & Physical Bouncing Sparks
  private headLight: THREE.PointLight;
  private impactLight: THREE.PointLight;
  private flipbooks: FlipbookBillowLayer;
  private sparks: BouncingSparkSystem;

  private age = 0;
  private readonly maxAge = 4.6;
  private readonly dragonStart = 0.08;
  private readonly dragonDur = 1.95; // Dramatic, readable anime speed so every coil & roar reads clearly!
  private primaryHitDone = false;
  private farHitDone = false;
  private nextTrenchIdx = 0;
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
    this.originPos = frame.originPos;
    this.forwardXZ = frame.forwardXZ;
    this.rightXZ = frame.rightXZ;
    this.facingYaw = frame.facingYaw;

    const noise3D = getSharedVolumeNoise3D();
    this.flipbooks = new FlipbookBillowLayer(this.root);
    this.sparks = new BouncingSparkSystem(this.root, 480, 14);

    // Wide dramatic HORIZONTAL S-coil path along caster forwardXZ:
    // Sweeps boldly across the foreground in 3/4 side profile before slashing straight through the training posts!
    const mouthOrigin = frame.mouthPos;

    // Hand-crafted horizontal S-sweep waypoints (dist ahead, lateral offset along rightXZ, height above ground)
    const waypoints: Array<[number, number, number]> = [
      [2.4, 0.0, 2.5],
      [5.5, -3.6, 2.8],
      [9.4, -4.6, 3.2],   // Full 3/4 side-profile showcase on left!
      [12.5, 0.2, 3.3],   // Sweeping boldly across center in crisp profile!
      [15.4, 4.9, 3.0],   // Dramatic coil swinging right!
      [18.2, 2.2, 2.45],  // Turning fiercely inward toward center training post!
      [20.4, -0.6, 2.25], // Direct piercing smash through target line!
      [23.8, -3.8, 2.6],  // Sweeping follow-through past left flank
      [27.6, -1.2, 2.7],
      [31.8, 2.4, 2.8]
    ];

    const ctrlPts: THREE.Vector3[] = waypoints.map(([dist, side, hAbove]) => {
      const pt = this.originPos
        .clone()
        .addScaledVector(this.forwardXZ, dist)
        .addScaledVector(this.rightXZ, side);
      pt.y = getValleyHeight(pt.x, pt.z) + hAbove;
      return pt;
    });
    this.curve = new THREE.CatmullRomCurve3(ctrlPts);
    this.primaryImpactPos = this.curve.getPointAt(0.64);
    this.farImpactPos = this.curve.getPointAt(0.84);
    this.fluidWakePos.copy(mouthOrigin);

    // 1. Phase 0: Twin horizontal glowing ninja-wire chakra guide filaments snapping straight forward
    this.wireMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.45, 1.4, 0.35),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.mats.push(this.wireMat);
    for (const side of [-0.46, 0.46]) {
      const wStart = mouthOrigin.clone().addScaledVector(this.rightXZ, side);
      const wEnd = this.originPos
        .clone()
        .addScaledVector(this.forwardXZ, 25.5)
        .addScaledVector(this.rightXZ, side * 1.4);
      wEnd.y = getValleyHeight(wEnd.x, wEnd.z) + 2.1;
      const wGeo = new THREE.TubeGeometry(new THREE.LineCurve3(wStart, wEnd), 24, 0.036, 6, false);
      this.wireTotalDraw = wGeo.index ? wGeo.index.count : 0;
      wGeo.setDrawRange(0, 0);
      this.geos.push(wGeo);
      const wMesh = new THREE.Mesh(wGeo, this.wireMat);
      wMesh.frustumCulled = false;
      wMesh.renderOrder = 13;
      this.wireMeshes.push(wMesh);
      this.root.add(wMesh);
    }

    // 2. Hero Sculpted Volcanic Dragon Body + 22 Glowing Dorsal Flame Spines + 4 Dragon Claws + Helical Ribbons
    this.headSkinMat = createDragonScaleSkinMaterial(noise3D);
    this.bodyMat = createDragonBodyMaterial(noise3D, false);
    this.ribbonMat = createDragonBodyMaterial(noise3D, true);
    this.maneMat = createDragonManeVolumeMaterial(noise3D);
    this.mats.push(this.headSkinMat, this.bodyMat, this.ribbonMat, this.maneMat);

    this.bodyGeo = createTaperedDragonTube(this.curve, 110, 1.28, 18);
    this.bodyTotalDraw = this.bodyGeo.index ? this.bodyGeo.index.count : 0;
    this.bodyGeo.setDrawRange(0, 0);
    this.geos.push(this.bodyGeo);
    const bodyMesh = new THREE.Mesh(this.bodyGeo, this.bodyMat);
    bodyMesh.frustumCulled = false;
    bodyMesh.renderOrder = 10;
    this.root.add(bodyMesh);

    // 22 Swept Glowing Dorsal Dragon Spine Fins along the back of the serpent body!
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.quadraticCurveTo(0.22, 0.95, -0.58, 1.38);
    finShape.quadraticCurveTo(-0.32, 0.55, -0.95, 0);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelSize: 0.03,
      bevelThickness: 0.03
    });
    finGeo.center();
    finGeo.rotateY(Math.PI / 2); // align fin along +Z forward direction
    this.geos.push(finGeo);

    const finGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.32, 0.24),
      transparent: true,
      opacity: 0.95
    });
    this.mats.push(finGlowMat);

    const finCount = 22;
    for (let i = 0; i < finCount; i++) {
      const u = 0.06 + (i / (finCount - 1)) * 0.88;
      const p = this.curve.getPointAt(u);
      const ahead = this.curve.getPointAt(Math.min(1, u + 0.015));
      const fin = new THREE.Mesh(finGeo, finGlowMat);
      fin.position.copy(p).add(new THREE.Vector3(0, 1.08, 0));
      fin.lookAt(ahead.clone().add(new THREE.Vector3(0, 1.08, 0)));
      const s = 0.72 + Math.sin(u * Math.PI) * 0.58;
      fin.scale.set(s, s * 1.15, s * 1.1);
      fin.visible = false;
      fin.frustumCulled = false;
      fin.renderOrder = 10;
      this.root.add(fin);
      this.dorsalFins.push({ mesh: fin, u });
    }

    // 4 Stylized Sculpted Eastern Dragon Legs with Glowing Golden Talons tucked dynamically in flight!
    this.buildDragonClaws(finGlowMat);

    // Dual slender counter-rotating flame vortex ribbons accenting the dragon's coil
    const frames = this.curve.computeFrenetFrames(72, false);
    for (const phase of [0, Math.PI]) {
      const rPts: THREE.Vector3[] = [];
      const dirSign = phase === 0 ? 1 : -1;
      for (let i = 0; i <= 72; i++) {
        const u = i / 72;
        const c = this.curve.getPointAt(u);
        const ang = u * Math.PI * 11 * dirSign + phase;
        const rad = 1.48 + Math.sin(u * Math.PI) * 0.52;
        const p = c
          .clone()
          .addScaledVector(frames.normals[i], Math.cos(ang) * rad)
          .addScaledVector(frames.binormals[i], Math.sin(ang) * rad);
        rPts.push(p);
      }
      const rGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rPts), 96, 0.17, 8, false);
      this.ribbonTotalDraw = rGeo.index ? rGeo.index.count : 0;
      rGeo.setDrawRange(0, 0);
      this.geos.push(rGeo);
      this.ribbonGeos.push(rGeo);
      const rMesh = new THREE.Mesh(rGeo, this.ribbonMat);
      rMesh.frustumCulled = false;
      rMesh.renderOrder = 12;
      this.root.add(rMesh);
    }

    // 3. Massive Fiercely Sculpted Eastern Fire Dragon Head + Rear Neck Flame Mane Collar
    this.buildFireDragonHead();

    const maneGeo = new THREE.BoxGeometry(1, 1, 1);
    this.geos.push(maneGeo);
    this.maneMesh = new THREE.Mesh(maneGeo, this.maneMat);
    // Positioned cleanly BEHIND the skull/cheeks (-1.75) so the dragon's face, eyes & jaws are 100% unobstructed!
    this.maneMesh.scale.set(3.2, 2.9, 4.2);
    this.maneMesh.position.set(0, 0.12, -1.75);
    this.maneMesh.frustumCulled = false;
    this.maneMesh.renderOrder = 11;
    this.dragonHead.add(this.maneMesh);

    this.dragonHead.scale.setScalar(1.88);
    this.dragonHead.visible = false;
    this.root.add(this.dragonHead);

    // 4. Radial Ground Fire-Wave Carpet at Primary Target Piercing Point
    this.groundWaveMat = createDragonGroundWaveMaterial(noise3D);
    this.mats.push(this.groundWaveMat);
    const waveGeo = new THREE.PlaneGeometry(19, 19);
    this.geos.push(waveGeo);
    this.groundWaveMesh = new THREE.Mesh(waveGeo, this.groundWaveMat);
    this.groundWaveMesh.rotation.x = -Math.PI / 2;
    this.groundWaveMesh.position.set(
      this.primaryImpactPos.x,
      getValleyHeight(this.primaryImpactPos.x, this.primaryImpactPos.z) + 0.14,
      this.primaryImpactPos.z
    );
    this.groundWaveMesh.visible = false;
    this.groundWaveMesh.renderOrder = 9;
    this.root.add(this.groundWaveMesh);

    // 5. Dual Intense Flickering Dynamic Firelights
    this.headLight = new THREE.PointLight(0xff6618, 0, 52);
    this.headLight.position.copy(mouthOrigin);
    this.impactLight = new THREE.PointLight(0xff4c10, 0, 56);
    this.impactLight.position.copy(this.primaryImpactPos).add(new THREE.Vector3(0, 1.4, 0));
    this.root.add(this.headLight, this.impactLight);

    this.scene.add(this.root);

    this.cb.onSpeedLines?.(720);
    this.cb.onFlash?.('fire');
    this.cb.onCameraShake?.(0.32, -1.6);
  }

  private buildDragonClaws(talonMat: THREE.Material): void {
    const legGeo = new THREE.CylinderGeometry(0.24, 0.16, 1.45, 8);
    const talonGeo = new THREE.ConeGeometry(0.085, 0.56, 6);
    this.geos.push(legGeo, talonGeo);

    const specs: Array<[number, number]> = [
      [0.09, -1],
      [0.09, 1],
      [0.24, -1],
      [0.24, 1]
    ];

    for (const [offsetBehindHead, side] of specs) {
      const g = new THREE.Group();
      const arm = new THREE.Mesh(legGeo, this.headSkinMat);
      arm.position.set(side * 1.15, -0.58, 0.15);
      arm.rotation.set(0.55, 0, side * 0.55);
      g.add(arm);

      // 3 fierce blazing golden talons per claw
      for (const tIdx of [-1, 0, 1]) {
        const talon = new THREE.Mesh(talonGeo, talonMat);
        talon.position.set(side * 1.42 + tIdx * 0.14, -1.16, 0.58 + (tIdx === 0 ? 0.12 : 0));
        talon.rotation.set(1.25, tIdx * 0.25, 0);
        g.add(talon);
      }

      g.visible = false;
      this.root.add(g);
      this.dragonClaws.push({ group: g, offsetBehindHead, side });
    }
  }

  private buildFireDragonHead(): void {
    const eyeGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.9, 2.25, 0.48) });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x160300 });
    const hornGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.55, 1.55, 0.36) });
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.8, 2.4, 1.5),
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const fangMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.3, 1.65) });
    this.mats.push(eyeGlowMat, pupilMat, hornGlowMat, coreMat, fangMat);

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

    // Fierce flared snout ridge & nostril crests
    const ridgeGeo = new THREE.BoxGeometry(0.42, 0.24, 1.55);
    this.geos.push(ridgeGeo);
    const ridge = new THREE.Mesh(ridgeGeo, this.headSkinMat);
    ridge.position.set(0, 0.62, 1.15);
    ridge.rotation.x = 0.14;
    this.dragonHead.add(ridge);

    // Articulated roaring lower jaw mounted on jawPivot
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
    jaw.scale.set(0.90, 0.48, 1.0);
    jaw.position.set(0, -0.14, 0.52);
    jaw.renderOrder = 10;

    this.jawPivot.position.set(0, -0.22, -0.26);
    this.jawPivot.rotation.x = 0.42;
    this.jawPivot.add(jaw);
    this.dragonHead.add(this.jawPivot);

    // Blinding incandescent white-gold plasma breath core glowing deep inside the open jaws
    const throatGeo = new THREE.SphereGeometry(0.56, 14, 12);
    this.geos.push(throatGeo);
    const throat = new THREE.Mesh(throatGeo, coreMat);
    throat.scale.set(0.95, 0.78, 1.55);
    throat.position.set(0, -0.06, 0.75);
    throat.renderOrder = 11;
    this.dragonHead.add(throat);

    // 6 sharp luminous white-gold fangs framing the roaring upper & lower jaws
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

    // Blazing HDR golden dragon eyes with dark vertical slit pupils, forked antler horns (龙角), & flowing golden whiskers (龙须)
    const eyeGeo = new THREE.SphereGeometry(0.21, 12, 10);
    const pupilGeo = new THREE.SphereGeometry(0.11, 8, 8);
    this.geos.push(eyeGeo, pupilGeo);

    for (const s of [-1, 1]) {
      // Swept glowing forked antler horn
      const mainHornCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.46, 0.52, -0.05),
        new THREE.Vector3(s * 0.94, 1.12, -1.08),
        new THREE.Vector3(s * 1.24, 1.54, -2.25),
        new THREE.Vector3(s * 0.92, 1.88, -3.28)
      ]);
      const mainHornGeo = new THREE.TubeGeometry(mainHornCurve, 20, 0.14, 8, false);
      this.geos.push(mainHornGeo);
      this.dragonHead.add(new THREE.Mesh(mainHornGeo, hornGlowMat));

      const tineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.90, 1.08, -1.05),
        new THREE.Vector3(s * 1.44, 1.62, -1.62),
        new THREE.Vector3(s * 1.62, 2.02, -2.15)
      ]);
      const tineGeo = new THREE.TubeGeometry(tineCurve, 12, 0.085, 7, false);
      this.geos.push(tineGeo);
      this.dragonHead.add(new THREE.Mesh(tineGeo, hornGlowMat));

      // Swept fiery cheek crest
      const cheekCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.72, 0.08, 0.35),
        new THREE.Vector3(s * 1.28, 0.16, -0.58),
        new THREE.Vector3(s * 1.48, 0.38, -1.55)
      ]);
      const cheekGeo = new THREE.TubeGeometry(cheekCurve, 12, 0.09, 7, false);
      this.geos.push(cheekGeo);
      this.dragonHead.add(new THREE.Mesh(cheekGeo, this.headSkinMat));

      // Long streaming glowing golden dragon whiskers (龙须)
      const whiskerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.44, 0.06, 1.82),
        new THREE.Vector3(s * 1.38, -0.18, 0.92),
        new THREE.Vector3(s * 1.82, 0.32, -0.55),
        new THREE.Vector3(s * 1.42, -0.20, -2.05),
        new THREE.Vector3(s * 2.05, 0.28, -3.55)
      ]);
      const whiskerGeo = new THREE.TubeGeometry(whiskerCurve, 24, 0.072, 7, false);
      this.geos.push(whiskerGeo);
      this.dragonHead.add(new THREE.Mesh(whiskerGeo, hornGlowMat));

      // Glowing golden eye + sharp vertical dragon slit pupil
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

  /**
   * Injects real-time 30K-voxel GPU Navier-Stokes fluid fire & moonlit-blue smoke strictly BEHIND the dragon
   * (`tailWakePos`, `jetStrength: 0`, `renderCoreSphere: false`) so the swirling 3D fluid wake trails
   * majestically off the dragon's coils and bursts on impact WITHOUT ever obscuring the hero dragon!
   */
  public getFluidState(): FluidFireballState | null {
    if (this.disposed || this.age < 0.28 || this.age > 2.3) return null;
    const t = this.age;

    let ballStrength = 0;
    const dragonLocal = t - this.dragonStart;
    const wakeU = Math.max(0, dragonLocal / this.dragonDur - 0.18);
    if (wakeU > 0.02 && wakeU < 0.72) {
      ballStrength = wakeU < 0.1 ? (wakeU / 0.1) * 0.72 : wakeU > 0.56 ? Math.max(0, 1 - (wakeU - 0.56) / 0.16) * 0.72 : 0.72;
    }

    let burstStrength = 0;
    const hitTime = this.dragonStart + this.dragonDur * 0.62;
    if (t >= hitTime && t < hitTime + 0.32) {
      burstStrength = Math.sin(((t - hitTime) / 0.32) * Math.PI) * 1.0;
    }

    return {
      jetStrength: 0, // Zero camera-blocking fog in front of the player!
      originPos: this.originPos,
      facingYaw: this.facingYaw,
      ballWorldPos: this.fluidWakePos,
      ballWorldRadius: 1.55,
      ballStrength,
      burstStrength,
      renderCoreSphere: false
    };
  }

  public update(dt: number): boolean {
    if (this.disposed) return false;
    this.age += dt;
    const t = this.age;

    this.headSkinMat.uniforms.uTime.value = t;
    this.maneMat.uniforms.uTime.value = t;
    this.bodyMat.uniforms.uTime.value = t;
    this.ribbonMat.uniforms.uTime.value = t;
    this.groundWaveMat.uniforms.uTime.value = t;

    this.flipbooks.update(dt);
    this.sparks.update(dt);

    // Phase 0: Twin horizontal glowing ninja-wire chakra guide filaments snapping straight forward
    if (t < 0.45) {
      const wireProg = Math.min(1, t / 0.13);
      const drawCount = Math.floor((wireProg * this.wireTotalDraw) / 3) * 3;
      for (const wm of this.wireMeshes) {
        (wm.geometry as THREE.BufferGeometry).setDrawRange(0, drawCount);
      }
      this.wireMat.opacity = t > 0.18 ? Math.max(0, 1 - (t - 0.18) / 0.27) : 0.95;
    } else if (this.wireMeshes[0]?.visible) {
      for (const wm of this.wireMeshes) wm.visible = false;
    }

    // Phase 1: Massive Sculpted Eastern Fire Dragon sweeps boldly in 3/4 horizontal S-coil & smashes targets!
    const dragonLocal = t - this.dragonStart;
    if (dragonLocal >= 0) {
      const headU = Math.min(1, dragonLocal / this.dragonDur);
      // Long 46% body length trails behind the roaring dragon head so the full sinuous dragon coil is clearly visible!
      const tailU = Math.max(0, (dragonLocal - this.dragonDur * 0.46) / this.dragonDur);

      const startBody = Math.floor((tailU * this.bodyTotalDraw) / 3) * 3;
      const countBody = Math.max(0, Math.floor(((headU - tailU) * this.bodyTotalDraw) / 3) * 3);
      this.bodyGeo.setDrawRange(startBody, countBody);

      const startRib = Math.floor((tailU * this.ribbonTotalDraw) / 3) * 3;
      const countRib = Math.max(0, Math.floor(((headU - tailU) * this.ribbonTotalDraw) / 3) * 3);
      for (const rg of this.ribbonGeos) {
        rg.setDrawRange(startRib, countRib);
      }

      this.bodyMat.uniforms.uHeadU.value = headU;
      this.bodyMat.uniforms.uTailU.value = tailU;
      this.ribbonMat.uniforms.uHeadU.value = headU;
      this.ribbonMat.uniforms.uTailU.value = tailU;

      const bodyFade =
        dragonLocal > this.dragonDur * 1.32
          ? Math.max(0, 1 - (dragonLocal - this.dragonDur * 1.32) / 0.35)
          : 1;
      this.bodyMat.uniforms.uOpacity.value = 0.98 * bodyFade;
      this.ribbonMat.uniforms.uOpacity.value = 0.78 * bodyFade;

      // Reveal glowing dorsal flame spine fins along the active dragon torso segment
      for (const fin of this.dorsalFins) {
        fin.mesh.visible = fin.u >= tailU + 0.02 && fin.u <= headU - 0.03 && bodyFade > 0.05;
      }

      // Ride 4 sculpted flaming dragon claws dynamically along the dragon's active body!
      for (const claw of this.dragonClaws) {
        const cu = headU - claw.offsetBehindHead;
        if (cu > tailU + 0.02 && cu > 0.02 && cu < 0.96 && headU < 0.98) {
          claw.group.visible = true;
          const cp = this.curve.getPointAt(cu);
          const cahead = this.curve.getPointAt(Math.min(1, cu + 0.02));
          claw.group.position.copy(cp);
          claw.group.lookAt(cahead);
        } else {
          claw.group.visible = false;
        }
      }

      // Position trailing 3D fluid wake cleanly BEHIND the dragon's neck so fluid never hides the head!
      const wakeU = THREE.MathUtils.clamp(headU - 0.18, 0.02, 0.96);
      this.fluidWakePos.copy(this.curve.getPointAt(wakeU));

      if (headU < 0.985) {
        this.dragonHead.visible = true;
        const headPos = this.curve.getPointAt(headU);
        const ahead = this.curve.getPointAt(Math.min(1, headU + 0.022));
        this.dragonHead.position.copy(headPos);
        this.dragonHead.lookAt(ahead);

        // Articulated jaw opens fierce & wide as the Fire Dragon roars across the gorge!
        this.jawPivot.rotation.x = 0.34 + Math.sin(headU * Math.PI) * 0.34 + Math.sin(t * 24) * 0.06;

        this.dragonHead.updateMatrixWorld(true);
        this.maneMat.uniforms.uInvModel.value.copy(this.maneMesh.matrixWorld).invert();
        const headFade = headU > 0.88 ? Math.max(0, 1 - (headU - 0.88) / 0.105) : 1;
        this.headSkinMat.uniforms.uOpacity.value = headFade;
        this.maneMat.uniforms.uIntensity.value = headFade;

        // Intense moving dragon-head firelight illuminating the gorge cliffs, posts & river as it coils past!
        this.headLight.position.copy(headPos);
        this.headLight.intensity = 65 * headFade * (0.88 + Math.sin(t * 52) * 0.12);

        // Continuous scorched-earth trench decals dropped beneath the dragon's low-skimming path!
        const trenchSteps = [0.24, 0.42, 0.60, 0.74, 0.88];
        if (this.nextTrenchIdx < trenchSteps.length && headU >= trenchSteps[this.nextTrenchIdx]) {
          this.nextTrenchIdx++;
          this.targets.spawnGroundDecal(headPos, 'fire', 3.5);
        }

        // Shed bouncing sparks & trailing low ground flame licks BEHIND the dragon (never over its face!)
        this.trailTimer += dt;
        if (this.trailTimer >= 0.045) {
          this.trailTimer = 0;
          const tailSparkOrigin = this.curve.getPointAt(Math.max(0.01, headU - 0.08));
          this.sparks.emit({
            origin: tailSparkOrigin,
            count: 8,
            speedMin: 8.0,
            speedMax: 20.0,
            spread: 1.5,
            forwardXZ: this.forwardXZ,
            forwardBias: 0.35,
            skimmingRatio: 0.74,
            lifeMin: 0.55,
            lifeMax: 1.4
          });
          this.gpuParticles.emit({
            origin: tailSparkOrigin,
            count: 6,
            kind: 'ember',
            speedMin: 3.5,
            speedMax: 12.0,
            sizeMin: 0.12,
            sizeMax: 0.28,
            lifeMin: 0.45,
            lifeMax: 1.15,
            gravity: -6.0,
            spread: 1.4
          });

          // Ground-skimming horizontal Navier-Stokes fire lick strictly BEHIND the dragon body
          if (headU > 0.16 && Math.random() < 0.65) {
            const flank = Math.random() < 0.5 ? -1 : 1;
            const wakePt = this.curve.getPointAt(Math.max(0.02, headU - 0.15));
            const gY = getValleyHeight(wakePt.x, wakePt.z);
            this.flipbooks.spawn({
              kind: 'fire',
              pos: new THREE.Vector3(wakePt.x, gY + 0.65, wakePt.z).addScaledVector(this.rightXZ, flank * 1.1),
              vel: this.forwardXZ
                .clone()
                .multiplyScalar(4.0)
                .addScaledVector(this.rightXZ, flank * 3.5)
                .add(new THREE.Vector3(0, 0.25, 0)),
              startScale: 1.8,
              endScale: 4.1,
              maxAge: 0.56,
              startFrame: 6,
              endFrame: 46,
              rotation: -flank * (Math.PI * 0.45 + (Math.random() - 0.5) * 0.25),
              lift: 0.32,
              drag: 1.45,
              opacity: 0.62,
              hdrBoost: 1.42,
              renderOrder: 12
            });
          }
        }

        // Subtle heat shimmer behind the dragon
        this.cb.onHeatPulse?.(this.fluidWakePos, 0.22, 0.01);

        // Stage 1 Piercing Impact: Giant Fire Dragon slams directly through the center training post line!
        if (!this.primaryHitDone && headU >= 0.62) {
          this.primaryHitDone = true;
          this.waveStarted = true;
          this.groundWaveMesh.visible = true;
          this.cb.onSakugaFlash?.(58);
          this.cb.onHitStop?.(0.055);
          this.cb.onCameraShake?.(0.95, 6.4);
          this.cb.onHeatShockwave?.(this.primaryImpactPos, 0.025);

          this.targets.applyJutsuImpact(this.primaryImpactPos, 12.0, 'fire', 7.0);
          this.targets.spawnGroundDecal(this.primaryImpactPos, 'fire', 7.2);

          // Massive ground-bouncing spark tsunami!
          this.sparks.emit({
            origin: this.primaryImpactPos,
            count: 200,
            speedMin: 11.0,
            speedMax: 28.0,
            spread: 2.2,
            forwardXZ: this.forwardXZ,
            forwardBias: 0.58,
            skimmingRatio: 0.74,
            lifeMin: 0.75,
            lifeMax: 1.95
          });

          for (let k = 0; k < 6; k++) {
            const side = k % 2 === 0 ? -1 : 1;
            const fwdPush = 4.0 + (k % 3) * 2.4;
            this.flipbooks.spawn({
              kind: 'fire',
              pos: this.primaryImpactPos
                .clone()
                .addScaledVector(this.rightXZ, side * (1.6 + Math.random() * 1.4))
                .add(new THREE.Vector3(0, 0.25, 0)),
              vel: this.forwardXZ
                .clone()
                .multiplyScalar(fwdPush)
                .addScaledVector(this.rightXZ, side * (5.8 + Math.random() * 3.5))
                .add(new THREE.Vector3(0, 0.4, 0)),
              startScale: 2.8,
              endScale: 6.4,
              maxAge: 0.85,
              startFrame: 6,
              endFrame: 50,
              rotation: -side * (Math.PI * 0.46 + (Math.random() - 0.5) * 0.28),
              lift: 0.38,
              drag: 1.35,
              opacity: 0.74,
              hdrBoost: 1.46,
              renderOrder: 12
            });
          }
        }

        // Stage 2 Sweeping Far-Line Blast!
        if (!this.farHitDone && headU >= 0.84) {
          this.farHitDone = true;
          this.cb.onCameraShake?.(0.55, 3.4);
          this.targets.applyJutsuImpact(this.farImpactPos, 13.0, 'fire', 5.2);
          this.targets.spawnGroundDecal(this.farImpactPos, 'fire', 6.0);

          this.sparks.emit({
            origin: this.farImpactPos,
            count: 110,
            speedMin: 9.0,
            speedMax: 24.0,
            spread: 2.4,
            forwardXZ: this.forwardXZ,
            forwardBias: 0.48,
            skimmingRatio: 0.68,
            lifeMin: 0.65,
            lifeMax: 1.65
          });

          const smokeTint =
            this.atmosphere === 'night'
              ? new THREE.Color(0.42, 0.66, 1.08)
              : new THREE.Color(0.75, 0.78, 0.84);
          for (let k = 0; k < 3; k++) {
            const side = (k - 1) * 2.5;
            this.flipbooks.spawn({
              kind: 'smoke',
              pos: this.farImpactPos.clone().addScaledVector(this.rightXZ, side).add(new THREE.Vector3(0, 1.0, 0)),
              vel: this.forwardXZ.clone().multiplyScalar(2.4).add(new THREE.Vector3(0, 1.1, 0)),
              startScale: 3.0,
              endScale: 7.0,
              maxAge: 1.75,
              startFrame: 10,
              endFrame: 58,
              lift: 0.82,
              drag: 0.9,
              opacity: 0.46,
              hdrBoost: 1.0,
              tint: smokeTint,
              renderOrder: 11
            });
          }
        }
      } else {
        this.dragonHead.visible = false;
        this.headLight.intensity = Math.max(0, this.headLight.intensity - dt * 120);
      }
    }

    // Lingering orange glow across the scorched trench
    if (this.primaryHitDone && t < 3.9) {
      const elapsedHit = t - (this.dragonStart + this.dragonDur * 0.62);
      const rise = Math.min(1, elapsedHit / 0.12);
      const fall = elapsedHit > 0.65 ? Math.max(0, 1 - (elapsedHit - 0.65) / 2.0) : 1;
      const flicker = 0.86 + Math.sin(t * 46) * 0.14;
      this.impactLight.intensity = 56 * rise * fall * fall * flicker;
    } else {
      this.impactLight.intensity = 0;
    }

    if (this.waveStarted) {
      this.waveAge += dt;
      const wt = Math.min(1, this.waveAge / 0.95);
      this.groundWaveMat.uniforms.uProgress.value = 1 - Math.pow(1 - wt, 2.3);
      this.groundWaveMat.uniforms.uOpacity.value = 1 - wt * wt;
      if (wt >= 1) this.groundWaveMesh.visible = false;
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
    this.sparks.dispose();
  }
}
