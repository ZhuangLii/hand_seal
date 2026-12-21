import * as THREE from 'three';
import { getSharedVolumeNoise3D } from './VolumeNoise3D';

/**
 * Real-Time GPU 3D Eulerian Navier-Stokes Volumetric Fire & Smoke Solver (30,720 voxels: 32×24×40)
 * inspired by Unreal Niagara / WebGPU 30K-cell volumetric fluid impact demos, implemented in WebGL2
 * using a 2D Z-slice atlas (256×120 HalfFloat RenderTargets) for locked 60 FPS on Apple Silicon / desktop GPUs.
 *
 * Physics passes per step:
 *   1. Jet injection (collimated flame stream) + thermal buoyancy + 3D vorticity confinement + solid obstacle collision
 *   2. 3D velocity divergence (∇ · v)
 *   3. 3D Jacobi pressure projection (10 iters -> true physical splash/curl around training post & ground!)
 *   4. Pressure gradient subtraction (incompressible flow)
 *   5. Semi-Lagrangian 3D advection of velocity & (temperature, smoke, fuel) + combustion & cooling-into-smoke
 */

const GX = 32;
const GY = 24;
const GZ = 40;
const SLICES_X = 8;
const SLICES_Y = 5; // 8 * 5 = 40 Z-slices
const ATLAS_W = GX * SLICES_X; // 256
const ATLAS_H = GY * SLICES_Y; // 120

const ATLAS_HELPERS_GLSL = /* glsl */ `
const vec3 GRID = vec3(${GX}.0, ${GY}.0, ${GZ}.0);
const float SLICES_X = ${SLICES_X}.0;
const float SLICES_Y = ${SLICES_Y}.0;

// Convert 2D atlas pixel coords -> 3D voxel coords [0..GX, 0..GY, 0..GZ]
vec3 atlasUvToVoxel(vec2 uv) {
  vec2 px = uv * vec2(${ATLAS_W}.0, ${ATLAS_H}.0);
  float sx = floor(px.x / GRID.x);
  float sy = floor(px.y / GRID.y);
  float z = sy * SLICES_X + sx + 0.5;
  float x = mod(px.x, GRID.x);
  float y = mod(px.y, GRID.y);
  return vec3(x, y, z);
}

// Convert continuous 3D voxel coords [0..GRID] -> 2D atlas UV for a specific integer Z slice
vec2 voxelSliceToUv(vec2 xy, float zIdx) {
  float zc = clamp(zIdx, 0.0, GRID.z - 1.0);
  float sx = mod(zc, SLICES_X);
  float sy = floor(zc / SLICES_X);
  // Clamp xy inside slice [0.5 .. GRID-0.5] so bilinear filtering never bleeds across slice borders!
  vec2 cxy = clamp(xy, vec2(0.5), GRID.xy - vec2(0.5));
  return vec2(sx * GRID.x + cxy.x, sy * GRID.y + cxy.y) / vec2(${ATLAS_W}.0, ${ATLAS_H}.0);
}

// True 3D trilinear lookup inside the 2D Z-slice atlas
vec4 sample3D(sampler2D atlas, vec3 vox) {
  vec3 c = clamp(vox, vec3(0.5), GRID - vec3(0.5));
  float zf = c.z - 0.5;
  float z0 = floor(zf);
  float z1 = min(GRID.z - 1.0, z0 + 1.0);
  float fz = fract(zf);
  vec4 s0 = texture2D(atlas, voxelSliceToUv(c.xy, z0));
  vec4 s1 = texture2D(atlas, voxelSliceToUv(c.xy, z1));
  return mix(s0, s1, fz);
}

// Solid obstacle SDF inside voxel space:
// - Ground training floor at y < 1.3 (world y ≈ 0.35m)
// - Center wooden training post cylinder & splash deflector at (16, y < 11.5, z = 10.0 -> world z = -7.4m)
bool isSolid(vec3 vox) {
  if (vox.y < 1.3) return true;
  if (vox.x < 0.8 || vox.x > GRID.x - 0.8 || vox.z < 0.8 || vox.z > GRID.z - 0.8) return true;
  vec2 postDelta = vox.xz - vec2(16.0, 10.0);
  if (length(postDelta) < 2.8 && vox.y < 11.5) return true;
  return false;
}
`;

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export interface FluidFireballState {
  jetStrength: number;
  /** Origin pivot near the player's horizontal position + camera yaw so the 3D fluid shoots along the facing direction */
  originPos: THREE.Vector3;
  facingYaw: number;
  ballWorldPos: THREE.Vector3;
  ballWorldRadius: number;
  ballStrength: number;
  burstStrength: number;
  /** When false (e.g. Dragon Flame wake), injects 3D Navier-Stokes fire/smoke without rendering the round sphere core. */
  renderCoreSphere?: boolean;
}

export class FluidVolume3D {
  public readonly volumeMesh: THREE.Mesh;
  public readonly raymarchMat: THREE.ShaderMaterial;

  private simScene = new THREE.Scene();
  private simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private simQuad: THREE.Mesh;

  private velRT: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private fieldRT: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private divRT: THREE.WebGLRenderTarget;
  private pressRT: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];

  private forcesMat: THREE.ShaderMaterial;
  private divMat: THREE.ShaderMaterial;
  private jacobiMat: THREE.ShaderMaterial;
  private projectMat: THREE.ShaderMaterial;
  private advectVelMat: THREE.ShaderMaterial;
  private advectFieldMat: THREE.ShaderMaterial;

  // World-space bounding volume covering the clearing from caster mouth (z=+10.2) past training posts (z=-13.2)
  public readonly boxCenter = new THREE.Vector3(0, 5.4, -1.5);
  public readonly boxSize = new THREE.Vector3(17.5, 11.2, 23.5);

  private activeEnergy = 0;

  constructor(scene: THREE.Scene) {
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false
    };

    this.velRT = [
      new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, rtOpts),
      new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, rtOpts)
    ];
    this.fieldRT = [
      new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, rtOpts),
      new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, rtOpts)
    ];
    this.divRT = new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, rtOpts);
    this.pressRT = [
      new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, rtOpts),
      new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, rtOpts)
    ];

    this.simQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.simScene.add(this.simQuad);

    // Pass 1: Forces (Mouth Jet + Moving Spherical Great Fireball Emitter + Radial Detonation + Buoyancy + Vorticity)
    this.forcesMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: {
        uVel: { value: null },
        uField: { value: null },
        uDt: { value: 0.016 },
        uTime: { value: 0 },
        uJetInject: { value: 0 },
        uBallPos: { value: new THREE.Vector3(16.0, 6.2, 32.0) },
        uBallRadius: { value: 0.0 },
        uBallStrength: { value: 0.0 },
        uBurstStrength: { value: 0.0 },
        uJetAim: { value: new THREE.Vector3(16.0, 6.0, 36.5) },
        uMode: { value: 0 } // 0 = update vel, 1 = update field injection
      },
      fragmentShader: /* glsl */ `
        uniform sampler2D uVel;
        uniform sampler2D uField;
        uniform float uDt;
        uniform float uTime;
        uniform float uJetInject;
        uniform vec3 uBallPos;
        uniform float uBallRadius;
        uniform float uBallStrength;
        uniform float uBurstStrength;
        uniform vec3 uJetAim;
        uniform float uMode;
        varying vec2 vUv;
        ${ATLAS_HELPERS_GLSL}

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        vec3 curlAt(vec3 vox) {
          vec3 vx1 = sample3D(uVel, vox + vec3(1,0,0)).xyz;
          vec3 vx0 = sample3D(uVel, vox - vec3(1,0,0)).xyz;
          vec3 vy1 = sample3D(uVel, vox + vec3(0,1,0)).xyz;
          vec3 vy0 = sample3D(uVel, vox - vec3(0,1,0)).xyz;
          vec3 vz1 = sample3D(uVel, vox + vec3(0,0,1)).xyz;
          vec3 vz0 = sample3D(uVel, vox - vec3(0,0,1)).xyz;
          float dwdy = (vy1.z - vy0.z) * 0.5;
          float dvdz = (vz1.y - vz0.y) * 0.5;
          float dudz = (vz1.x - vz0.x) * 0.5;
          float dwdx = (vx1.z - vx0.z) * 0.5;
          float dvdx = (vx1.y - vx0.y) * 0.5;
          float dudy = (vy1.x - vy0.x) * 0.5;
          return vec3(dwdy - dvdz, dudz - dwdx, dvdx - dudy);
        }

        void main() {
          vec3 vox = atlasUvToVoxel(vUv);

          // 1. Short intense breath jet from caster mouth feeding the growing Fireball
          vec3 dJet = vox - uJetAim;
          float jetDist = length(vec3(dJet.x * 1.25, dJet.y * 1.25, dJet.z * 0.5));
          float jetMask = exp(-(jetDist * jetDist) / 4.2) * uJetInject;

          // 2. Massive Moving Spherical Great Fireball emitter inside the 3D fluid!
          vec3 dBall = vox - uBallPos;
          float bRad = max(0.5, uBallRadius);
          float ballNorm = length(dBall) / bRad;
          float ballMask = smoothstep(1.18, 0.25, ballNorm) * uBallStrength;
          float ballRim = smoothstep(1.35, 0.72, ballNorm) * smoothstep(0.35, 0.85, ballNorm) * uBallStrength;

          // 3. Radial explosion blast wave when the giant fireball impacts the training posts
          float burstMask = exp(-(ballNorm * ballNorm) / 1.4) * uBurstStrength;

          float wobbleX = sin(uTime * 19.0 + vox.z * 0.6) * 0.9;
          float wobbleY = cos(uTime * 16.0 + vox.x * 0.5) * 0.7;

          if (uMode < 0.5) {
            if (isSolid(vox)) {
              gl_FragColor = vec4(0.0);
              return;
            }
            vec3 vel = texture2D(uVel, vUv).xyz;
            vec4 fld = texture2D(uField, vUv);
            float temp = fld.x;
            float smoke = fld.y;

            // Gentle buoyancy only after fire cools into smoke; active fire blasts HORIZONTALLY!
            float smokeLift = max(0.0, smoke - temp * 0.35) * 4.2;
            vel.y += uDt * (temp * 1.8 + smokeLift);

            // 3D Vorticity confinement amplifies swirling pyroclastic curls
            vec3 w = curlAt(vox);
            float wL = length(curlAt(vox - vec3(1,0,0)));
            float wR = length(curlAt(vox + vec3(1,0,0)));
            float wD = length(curlAt(vox - vec3(0,1,0)));
            float wU = length(curlAt(vox + vec3(0,1,0)));
            float wB = length(curlAt(vox - vec3(0,0,1)));
            float wF = length(curlAt(vox + vec3(0,0,1)));
            vec3 eta = vec3(wR - wL, wU - wD, wF - wB) * 0.5;
            vec3 N = eta / (length(eta) + 1e-4);
            vel += cross(N, w) * (4.2 * uDt);

            if (jetMask > 0.005) {
              // Strictly horizontal forward fire stream along facing direction (-Z in rotated local box)
              vec3 jetVel = vec3(wobbleX * 2.4, wobbleY * 1.6, -56.0);
              vel = mix(vel, jetVel, clamp(jetMask * 0.88, 0.0, 0.94));
            }

            // Moving Great Fireball blasts HORIZONTALLY forward (-Z), shedding turbulent side curls!
            if (ballMask > 0.01) {
              vec3 outDir = normalize(dBall + vec3(1e-4));
              vec3 rollVel = vec3(outDir.x * 9.5, outDir.y * 6.5, -44.0 + outDir.z * 6.0);
              vel = mix(vel, rollVel, clamp(ballMask * 0.62, 0.0, 0.78));
            }

            // Detonation radial pressure impulse on impact -> spreads horizontally wide across the clearing!
            if (burstMask > 0.01) {
              vec3 outDir = normalize(vec3(dBall.x * 1.4, dBall.y * 0.75 + 0.15, dBall.z * 1.2 - 0.35) + vec3(1e-4));
              vel += outDir * burstMask * 52.0 * uDt;
            }

            vel = clamp(vel, vec3(-58.0), vec3(58.0));
            gl_FragColor = vec4(vel, 0.0);
          } else {
            if (isSolid(vox)) {
              gl_FragColor = vec4(0.0);
              return;
            }
            vec4 fld = texture2D(uField, vUv);
            float jitter = 0.74 + 0.52 * hash31(floor(vox) + vec3(fract(uTime * 13.0) * 19.0));
            if (jetMask > 0.005) {
              fld.x = max(fld.x, jetMask * 2.4 * jitter);
              fld.z = max(fld.z, jetMask * 1.4 * jitter);
              fld.y = max(fld.y, jetMask * 0.25);
            }
            if (ballMask > 0.01) {
              // Pump dense incandescent heat inside the giant moving sphere + swirling smoke at its rim
              fld.x = max(fld.x, ballMask * 2.75 * jitter);
              fld.z = max(fld.z, ballMask * 1.55 * jitter);
              fld.y = max(fld.y, ballRim * 0.95);
            }
            if (burstMask > 0.01) {
              fld.x = max(fld.x, burstMask * 2.6 * jitter);
              fld.y = max(fld.y, burstMask * 1.35);
            }
            gl_FragColor = fld;
          }
        }
      `
    });

    // Pass 2: 3D Divergence
    this.divMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: { uVel: { value: null } },
      fragmentShader: /* glsl */ `
        uniform sampler2D uVel;
        varying vec2 vUv;
        ${ATLAS_HELPERS_GLSL}
        void main() {
          vec3 vox = atlasUvToVoxel(vUv);
          if (isSolid(vox)) { gl_FragColor = vec4(0.0); return; }
          float vL = isSolid(vox - vec3(1,0,0)) ? 0.0 : sample3D(uVel, vox - vec3(1,0,0)).x;
          float vR = isSolid(vox + vec3(1,0,0)) ? 0.0 : sample3D(uVel, vox + vec3(1,0,0)).x;
          float vD = isSolid(vox - vec3(0,1,0)) ? 0.0 : sample3D(uVel, vox - vec3(0,1,0)).y;
          float vU = isSolid(vox + vec3(0,1,0)) ? 0.0 : sample3D(uVel, vox + vec3(0,1,0)).y;
          float vB = isSolid(vox - vec3(0,0,1)) ? 0.0 : sample3D(uVel, vox - vec3(0,0,1)).z;
          float vF = isSolid(vox + vec3(0,0,1)) ? 0.0 : sample3D(uVel, vox + vec3(0,0,1)).z;
          float div = 0.5 * ((vR - vL) + (vU - vD) + (vF - vB));
          gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
        }
      `
    });

    // Pass 3: 3D Jacobi Pressure Solver
    this.jacobiMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: {
        uPress: { value: null },
        uDiv: { value: null }
      },
      fragmentShader: /* glsl */ `
        uniform sampler2D uPress;
        uniform sampler2D uDiv;
        varying vec2 vUv;
        ${ATLAS_HELPERS_GLSL}
        void main() {
          vec3 vox = atlasUvToVoxel(vUv);
          if (isSolid(vox)) { gl_FragColor = vec4(0.0); return; }
          float pC = texture2D(uPress, vUv).x;
          float pL = isSolid(vox - vec3(1,0,0)) ? pC : sample3D(uPress, vox - vec3(1,0,0)).x;
          float pR = isSolid(vox + vec3(1,0,0)) ? pC : sample3D(uPress, vox + vec3(1,0,0)).x;
          float pD = isSolid(vox - vec3(0,1,0)) ? pC : sample3D(uPress, vox - vec3(0,1,0)).x;
          float pU = isSolid(vox + vec3(0,1,0)) ? pC : sample3D(uPress, vox + vec3(0,1,0)).x;
          float pB = isSolid(vox - vec3(0,0,1)) ? pC : sample3D(uPress, vox - vec3(0,0,1)).x;
          float pF = isSolid(vox + vec3(0,0,1)) ? pC : sample3D(uPress, vox + vec3(0,0,1)).x;
          float div = texture2D(uDiv, vUv).x;
          float p = (pL + pR + pD + pU + pB + pF - div) / 6.0;
          gl_FragColor = vec4(p, 0.0, 0.0, 1.0);
        }
      `
    });

    // Pass 4: Subtract Pressure Gradient -> True Obstacle Deflection & Curling Roll!
    this.projectMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: {
        uVel: { value: null },
        uPress: { value: null }
      },
      fragmentShader: /* glsl */ `
        uniform sampler2D uVel;
        uniform sampler2D uPress;
        varying vec2 vUv;
        ${ATLAS_HELPERS_GLSL}
        void main() {
          vec3 vox = atlasUvToVoxel(vUv);
          if (isSolid(vox)) { gl_FragColor = vec4(0.0); return; }
          float pC = texture2D(uPress, vUv).x;
          float pL = isSolid(vox - vec3(1,0,0)) ? pC : sample3D(uPress, vox - vec3(1,0,0)).x;
          float pR = isSolid(vox + vec3(1,0,0)) ? pC : sample3D(uPress, vox + vec3(1,0,0)).x;
          float pD = isSolid(vox - vec3(0,1,0)) ? pC : sample3D(uPress, vox - vec3(0,1,0)).x;
          float pU = isSolid(vox + vec3(0,1,0)) ? pC : sample3D(uPress, vox + vec3(0,1,0)).x;
          float pB = isSolid(vox - vec3(0,0,1)) ? pC : sample3D(uPress, vox - vec3(0,0,1)).x;
          float pF = isSolid(vox + vec3(0,0,1)) ? pC : sample3D(uPress, vox + vec3(0,0,1)).x;
          vec3 vel = texture2D(uVel, vUv).xyz;
          vel -= 0.5 * vec3(pR - pL, pU - pD, pF - pB);
          gl_FragColor = vec4(vel, 0.0);
        }
      `
    });

    // Pass 5A: Semi-Lagrangian Velocity Advection
    this.advectVelMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: {
        uVel: { value: null },
        uDt: { value: 0.016 }
      },
      fragmentShader: /* glsl */ `
        uniform sampler2D uVel;
        uniform float uDt;
        varying vec2 vUv;
        ${ATLAS_HELPERS_GLSL}
        void main() {
          vec3 vox = atlasUvToVoxel(vUv);
          if (isSolid(vox)) { gl_FragColor = vec4(0.0); return; }
          vec3 vel = texture2D(uVel, vUv).xyz;
          vec3 prev = vox - vel * uDt;
          vec3 adv = sample3D(uVel, prev).xyz * 0.988;
          gl_FragColor = vec4(adv, 0.0);
        }
      `
    });

    // Pass 5B: Semi-Lagrangian Field Advection + Combustion + Cooling-Into-Smoke!
    this.advectFieldMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      uniforms: {
        uVel: { value: null },
        uField: { value: null },
        uDt: { value: 0.016 }
      },
      fragmentShader: /* glsl */ `
        uniform sampler2D uVel;
        uniform sampler2D uField;
        uniform float uDt;
        varying vec2 vUv;
        ${ATLAS_HELPERS_GLSL}
        void main() {
          vec3 vox = atlasUvToVoxel(vUv);
          if (isSolid(vox)) { gl_FragColor = vec4(0.0); return; }
          vec3 vel = texture2D(uVel, vUv).xyz;
          vec3 prev = vox - vel * uDt;
          vec4 fld = sample3D(uField, prev);

          float temp = fld.x;
          float smoke = fld.y;
          float fuel = fld.z;

          // Combustion: fuel ignites into hot fire & generates rolling smoke
          float burn = min(fuel, 1.35 * uDt);
          fuel = max(0.0, fuel - burn);
          temp += burn * 2.8;
          smoke += burn * 1.45;

          // Radiative cooling: hot fire naturally transitions into smoke as it cools!
          float coolRate = pow(0.32, uDt);
          float lostHeat = temp * (1.0 - coolRate);
          temp *= coolRate;
          smoke += lostHeat * 0.36;

          // Gentle smoke dissipation + edge fade so volume never touches bounding box harshly
          smoke *= pow(0.62, uDt);
          vec3 edge = min(vox, GRID - vox);
          float borderFade = smoothstep(0.5, 2.5, min(edge.x, min(edge.y, edge.z)));
          temp *= borderFade;
          smoke *= borderFade;
          fuel *= borderFade;

          gl_FragColor = vec4(max(0.0, temp), clamp(smoke, 0.0, 2.5), max(0.0, fuel), 0.0);
        }
      `
    });

    // ─── UNIFIED 3D VOLUMETRIC RAYMARCHER (Moving Pyroclastic Great Fireball Core + Live 30K 3D Fluid Wake & Dual-Lit Smoke!) ───
    const microNoise3D = getSharedVolumeNoise3D();
    this.raymarchMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        uField: { value: this.fieldRT[0].texture },
        uNoise3D: { value: microNoise3D },
        uInvModel: { value: new THREE.Matrix4() },
        uTime: { value: 0 },
        uAmbientSmokeCol: { value: new THREE.Color(0.16, 0.36, 0.72) },
        uIntensity: { value: 1.0 },
        uBallWorldLocal: { value: new THREE.Vector3(0, 0, 0) }, // sphere center in unit-box [-0.5..0.5]
        uBallRadLocal: { value: new THREE.Vector3(0.001, 0.001, 0.001) }, // ellipsoid radii in unit-box space
        uBallGlow: { value: 0.0 } // 0..1 visibility/intensity of the unmistakable roaring Fireball sphere!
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
        uniform sampler2D uField;
        uniform sampler3D uNoise3D;
        uniform float uTime;
        uniform vec3 uAmbientSmokeCol;
        uniform float uIntensity;
        uniform vec3 uBallWorldLocal;
        uniform vec3 uBallRadLocal;
        uniform float uBallGlow;
        varying vec3 vLocalPos;
        varying vec3 vLocalCam;
        ${ATLAS_HELPERS_GLSL}

        float ign(vec2 p) {
          return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
        }

        vec3 blackbodyFire(float t) {
          vec3 darkRed = vec3(0.78, 0.06, 0.01);
          vec3 orange  = vec3(1.48, 0.44, 0.04);
          vec3 gold    = vec3(1.94, 1.24, 0.24);
          vec3 white   = vec3(2.45, 2.15, 1.32);
          vec3 c = mix(darkRed, orange, smoothstep(0.12, 0.42, t));
          c = mix(c, gold, smoothstep(0.42, 0.78, t));
          c = mix(c, white, smoothstep(0.78, 1.25, t));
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

          const int STEPS = 38;
          float stepLen = (tFar - tNear) / float(STEPS);
          float t = tNear + stepLen * ign(gl_FragCoord.xy);

          vec3 accum = vec3(0.0);
          float transmittance = 1.0;

          for (int i = 0; i < STEPS; i++) {
            vec3 p = ro + rd * t; // [-0.5 .. 0.5]
            vec3 uvw = p + vec3(0.5);
            vec3 vox = uvw * GRID;

            // High-frequency 3D pyroclastic warp streaming HORIZONTALLY backward along flight axis (+Z)
            vec4 micro = texture(uNoise3D, uvw * vec3(2.4, 2.2, 2.8) + vec3(0.0, -uTime * 0.09, -uTime * 1.05));
            vec3 warpedVox = vox + (micro.rgb - 0.5) * 1.4;
            vec4 fld = sample3D(uField, warpedVox);

            float temp = fld.x * (0.64 + micro.g * 0.68);
            float smoke = fld.y * (0.55 + micro.b * 0.78);

            // ─── UNMISTAKABLE ROARING HORIZONTAL SPHERICAL GREAT FIREBALL CORE (fused inside same volume!) ───
            if (uBallGlow > 0.01) {
              vec3 bLocal = (p - uBallWorldLocal) / uBallRadLocal; // unit sphere around fireball!
              // Compress trailing +Z tail slightly so flames sweep horizontally rearward off the round head!
              vec3 shaped = bLocal;
              if (shaped.z > 0.0) shaped.z *= 0.66;
              float br = length(shaped);
              if (br < 1.38) {
                // Strong horizontal backward aerodynamic flame roll (-Z travel -> +Z wake sweep)
                vec3 bAdv = vec3(0.0, -uTime * 0.07, -uTime * 1.25);
                vec4 bWarp = texture(uNoise3D, bLocal * 0.44 + bAdv * 0.6);
                vec4 bTex = texture(uNoise3D, (bLocal + (bWarp.rgb - 0.5) * 0.45) * 0.68 + bAdv);
                float billow = bTex.r * 0.55 + bTex.b * 0.45;
                float sphereEnv = 1.0 - smoothstep(0.45, 1.18, br + (0.48 - billow) * 0.52);
                float sphereCore = (1.0 - smoothstep(0.0, 0.92, br)) * (0.78 + bTex.g * 0.52);

                float ballTemp = (sphereCore * 1.65 + sphereEnv * 0.95) * uBallGlow;
                float ballSmokeRim = smoothstep(0.58, 1.08, br) * sphereEnv * 0.72 * uBallGlow;
                temp = max(temp, ballTemp);
                smoke = max(smoke, ballSmokeRim);
              }
            }

            float density = smoke * 2.15 + temp * 1.65;
            if (density > 0.03) {
              float fireMask = smoothstep(0.16, 0.52, temp);
              vec3 fireEmit = blackbodyFire(temp) * fireMask * 2.4;

              float nearHeat = sample3D(uField, vox + vec3(0.0, -1.5, 2.2)).x;
              vec3 smokeWarmLit = vec3(1.18, 0.36, 0.05) * clamp(nearHeat * 0.85, 0.0, 1.25);
              float topMask = clamp(uvw.y * 1.15 + (1.0 - transmittance) * 0.25, 0.0, 1.0);
              vec3 smokeCoolLit = uAmbientSmokeCol * (0.34 + topMask * 0.72);
              vec3 smokeColor = mix(vec3(0.04, 0.04, 0.06), smokeCoolLit, 0.68) + smokeWarmLit;

              vec3 stepCol = fireEmit + smokeColor * clamp(smoke * 1.35, 0.0, 1.0);

              float sigma = (smoke * 3.8 + temp * 2.1) * uIntensity;
              float stepAlpha = 1.0 - exp(-sigma * stepLen * 2.8);

              accum += transmittance * stepCol * stepAlpha;
              transmittance *= (1.0 - stepAlpha);
              if (transmittance < 0.012) break;
            }
            t += stepLen;
          }

          float alpha = clamp(1.0 - transmittance, 0.0, 1.0);
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(accum, alpha);
        }
      `
    });

    this.volumeMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.raymarchMat);
    this.volumeMesh.position.copy(this.boxCenter);
    this.volumeMesh.scale.copy(this.boxSize);
    this.volumeMesh.renderOrder = 11;
    this.volumeMesh.visible = false;
    scene.add(this.volumeMesh);
  }

  public setAmbientSmokeColor(hex: number): void {
    this.raymarchMat.uniforms.uAmbientSmokeCol.value.setHex(hex);
  }

  public clear(renderer: THREE.WebGLRenderer): void {
    const prev = renderer.getRenderTarget();
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const rt of [this.velRT[0], this.velRT[1], this.fieldRT[0], this.fieldRT[1], this.divRT, this.pressRT[0], this.pressRT[1]]) {
      renderer.setRenderTarget(rt);
      renderer.clear();
    }
    renderer.setRenderTarget(prev);
    renderer.setClearColor(prevClear, prevAlpha);
    this.activeEnergy = 0;
    this.volumeMesh.visible = false;
  }

  private renderPass(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget): void {
    this.simQuad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(this.simScene, this.simCam);
  }

  /**
   * Advances the real-time 30K-voxel 3D Navier-Stokes fluid solver & unified Great Fireball sphere on GPU!
   */
  public step(renderer: THREE.WebGLRenderer, dt: number, elapsed: number, state: FluidFireballState | null): void {
    const hasInput =
      state !== null &&
      (state.jetStrength > 0.01 || state.ballStrength > 0.01 || state.burstStrength > 0.01);
    if (hasInput) {
      this.activeEnergy = 4.8;
    }
    if (this.activeEnergy <= 0) {
      this.volumeMesh.visible = false;
      return;
    }
    this.activeEnergy = Math.max(0, this.activeEnergy - dt);
    this.volumeMesh.visible = true;

    const jetStr = state ? state.jetStrength : 0;
    const ballStr = state ? state.ballStrength : 0;
    const burstStr = state ? state.burstStrength : 0;

    // Align the entire 3D fluid bounding box horizontally along the player's facing yaw!
    if (state && (state.jetStrength > 0.01 || state.ballStrength > 0.01)) {
      const fwdX = -Math.sin(state.facingYaw);
      const fwdZ = -Math.cos(state.facingYaw);
      this.volumeMesh.position.set(
        state.originPos.x + fwdX * 11.2,
        5.4,
        state.originPos.z + fwdZ * 11.2
      );
      this.volumeMesh.rotation.set(0, state.facingYaw, 0);
    }
    this.volumeMesh.updateMatrixWorld();
    const invBoxMat = this.raymarchMat.uniforms.uInvModel.value.copy(this.volumeMesh.matrixWorld).invert();

    // Transform live world-space Great Fireball center cleanly into rotated local unit box [-0.5..0.5] & voxel [0..GRID]
    const localBall = state ? state.ballWorldPos.clone().applyMatrix4(invBoxMat) : new THREE.Vector3();
    const localX = localBall.x;
    const localY = localBall.y;
    const localZ = localBall.z;
    const voxX = (localX + 0.5) * GX;
    const voxY = (localY + 0.5) * GY;
    const voxZ = (localZ + 0.5) * GZ;
    const rWorld = state ? state.ballWorldRadius : 0.01;
    const voxRad = (rWorld / this.boxSize.x) * GX;

    const simDt = Math.min(0.025, Math.max(0.008, dt)) * 1.15;
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 1A. Velocity forces + mouth jet + moving spherical fireball + radial burst + buoyancy + 3D vorticity
    this.forcesMat.uniforms.uVel.value = this.velRT[0].texture;
    this.forcesMat.uniforms.uField.value = this.fieldRT[0].texture;
    this.forcesMat.uniforms.uDt.value = simDt;
    this.forcesMat.uniforms.uTime.value = elapsed;
    this.forcesMat.uniforms.uJetInject.value = jetStr;
    this.forcesMat.uniforms.uBallPos.value.set(voxX, voxY, voxZ);
    this.forcesMat.uniforms.uBallRadius.value = voxRad;
    this.forcesMat.uniforms.uBallStrength.value = ballStr;
    this.forcesMat.uniforms.uBurstStrength.value = burstStr;
    this.forcesMat.uniforms.uMode.value = 0;
    this.renderPass(renderer, this.forcesMat, this.velRT[1]);
    [this.velRT[0], this.velRT[1]] = [this.velRT[1], this.velRT[0]];

    // 1B. Field injection (heat + fuel + smoke)
    if (hasInput) {
      this.forcesMat.uniforms.uVel.value = this.velRT[0].texture;
      this.forcesMat.uniforms.uField.value = this.fieldRT[0].texture;
      this.forcesMat.uniforms.uMode.value = 1;
      this.renderPass(renderer, this.forcesMat, this.fieldRT[1]);
      [this.fieldRT[0], this.fieldRT[1]] = [this.fieldRT[1], this.fieldRT[0]];
    }

    // 2. Divergence
    this.divMat.uniforms.uVel.value = this.velRT[0].texture;
    this.renderPass(renderer, this.divMat, this.divRT);

    // 3. 10 Jacobi pressure iterations
    this.jacobiMat.uniforms.uDiv.value = this.divRT.texture;
    for (let i = 0; i < 10; i++) {
      this.jacobiMat.uniforms.uPress.value = this.pressRT[0].texture;
      this.renderPass(renderer, this.jacobiMat, this.pressRT[1]);
      [this.pressRT[0], this.pressRT[1]] = [this.pressRT[1], this.pressRT[0]];
    }

    // 4. Subtract pressure gradient
    this.projectMat.uniforms.uVel.value = this.velRT[0].texture;
    this.projectMat.uniforms.uPress.value = this.pressRT[0].texture;
    this.renderPass(renderer, this.projectMat, this.velRT[1]);
    [this.velRT[0], this.velRT[1]] = [this.velRT[1], this.velRT[0]];

    // 5A. Advect velocity
    this.advectVelMat.uniforms.uVel.value = this.velRT[0].texture;
    this.advectVelMat.uniforms.uDt.value = simDt;
    this.renderPass(renderer, this.advectVelMat, this.velRT[1]);
    [this.velRT[0], this.velRT[1]] = [this.velRT[1], this.velRT[0]];

    // 5B. Advect temperature, smoke & fuel + burn & cool into smoke
    this.advectFieldMat.uniforms.uVel.value = this.velRT[0].texture;
    this.advectFieldMat.uniforms.uField.value = this.fieldRT[0].texture;
    this.advectFieldMat.uniforms.uDt.value = simDt;
    this.renderPass(renderer, this.advectFieldMat, this.fieldRT[1]);
    [this.fieldRT[0], this.fieldRT[1]] = [this.fieldRT[1], this.fieldRT[0]];

    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;

    // Update unified raymarcher with live 3D fluid texture AND the moving spherical Fireball core!
    this.volumeMesh.updateMatrixWorld();
    this.raymarchMat.uniforms.uField.value = this.fieldRT[0].texture;
    this.raymarchMat.uniforms.uInvModel.value.copy(this.volumeMesh.matrixWorld).invert();
    this.raymarchMat.uniforms.uTime.value = elapsed;
    this.raymarchMat.uniforms.uIntensity.value = Math.min(1, this.activeEnergy * 0.9);
    this.raymarchMat.uniforms.uBallWorldLocal.value.set(localX, localY, localZ);
    // Slightly oblate Naruto Great Fireball sphere proportions in box-normalized coords
    this.raymarchMat.uniforms.uBallRadLocal.value.set(
      (rWorld * 1.08) / this.boxSize.x,
      (rWorld * 0.98) / this.boxSize.y,
      (rWorld * 1.04) / this.boxSize.z
    );
    const showCoreSphere = state?.renderCoreSphere ?? true;
    this.raymarchMat.uniforms.uBallGlow.value = showCoreSphere ? ballStr : 0.0;
  }
}
