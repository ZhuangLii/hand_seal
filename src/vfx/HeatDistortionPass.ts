import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export interface HeatHazeUniforms {
  tDiffuse: { value: THREE.Texture | null };
  uTime: { value: number };
  uAspect: { value: number };
  uCenter: { value: THREE.Vector2 };
  uRadius: { value: number };
  uStrength: { value: number };
  uShockCenter: { value: THREE.Vector2 };
  uShockRadius: { value: number };
  uShockStrength: { value: number };
}

export class HeatDistortionController {
  public readonly pass: ShaderPass;
  private uniforms: HeatHazeUniforms;

  private activeStrength = 0;
  private targetCenter = new THREE.Vector2(0.5, 0.5);
  private targetRadius = 0.25;

  private shockCenter = new THREE.Vector2(0.5, 0.5);
  private shockAge = 99;
  private shockDur = 0.55;
  private shockMaxStrength = 0;

  constructor(aspect: number) {
    const shader = {
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uAspect: { value: aspect },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uRadius: { value: 0.25 },
        uStrength: { value: 0.0 },
        uShockCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uShockRadius: { value: 0.0 },
        uShockStrength: { value: 0.0 }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uTime;
        uniform float uAspect;
        uniform vec2 uCenter;
        uniform float uRadius;
        uniform float uStrength;
        uniform vec2 uShockCenter;
        uniform float uShockRadius;
        uniform float uShockStrength;
        varying vec2 vUv;

        void main() {
          if (uStrength < 0.0005 && uShockStrength < 0.0005) {
            gl_FragColor = texture2D(tDiffuse, vUv);
            return;
          }

          vec2 uv = vUv;
          vec2 totalOffset = vec2(0.0);
          float chromaAmt = 0.0;

          // 1. Rising thermal air-shimmer plume (centered on fireball & rising upward above crater)
          if (uStrength >= 0.0005) {
            vec2 delta = vUv - uCenter;
            // Stretch distortion envelope upward (+Y) to mimic rising superheated air column
            delta.x *= uAspect;
            if (delta.y > 0.0) delta.y *= 0.62;
            float dist = length(delta);
            float mask = smoothstep(uRadius * 1.45, 0.0, dist);
            mask = mask * mask;

            // Multi-frequency rising heat waves
            float wx = sin(vUv.y * 44.0 - uTime * 15.0 + vUv.x * 16.0) * 0.65
                     + cos(vUv.y * 78.0 - uTime * 23.0 - vUv.x * 24.0) * 0.35;
            float wy = cos(vUv.x * 38.0 + vUv.y * 28.0 - uTime * 17.0) * 0.55;
            totalOffset += vec2(wx, wy * 0.65) * uStrength * mask;
          }

          // 2. Expanding impact air-pressure shockwave ring + subtle anime chromatic aberration
          if (uShockStrength >= 0.0005) {
            vec2 sd = vUv - uShockCenter;
            sd.x *= uAspect;
            float sDist = length(sd);
            float ringBand = smoothstep(0.095, 0.0, abs(sDist - uShockRadius));
            vec2 radialDir = normalize(sd + vec2(1e-5));
            radialDir.x /= uAspect;
            totalOffset += radialDir * ringBand * uShockStrength;
            chromaAmt = ringBand * uShockStrength * 0.65;
          }

          vec2 sampleUv = clamp(uv + totalOffset, 0.002, 0.998);
          if (chromaAmt > 0.0004) {
            float r = texture2D(tDiffuse, clamp(sampleUv + vec2(chromaAmt, 0.0), 0.002, 0.998)).r;
            float g = texture2D(tDiffuse, sampleUv).g;
            float b = texture2D(tDiffuse, clamp(sampleUv - vec2(chromaAmt, 0.0), 0.002, 0.998)).b;
            gl_FragColor = vec4(r, g, b, 1.0);
          } else {
            gl_FragColor = texture2D(tDiffuse, sampleUv);
          }
        }
      `
    };

    this.pass = new ShaderPass(shader);
    this.uniforms = this.pass.uniforms as unknown as HeatHazeUniforms;
  }

  public setAspect(aspect: number): void {
    this.uniforms.uAspect.value = aspect;
  }

  /** Called continuously while a Fire jutsu or hot scorch crater is active. */
  public pulseHeat(worldPos: THREE.Vector3, camera: THREE.PerspectiveCamera, radiusUv: number, strength: number): void {
    const projected = worldPos.clone().project(camera);
    if (projected.z > 1.0) return;
    this.targetCenter.set(projected.x * 0.5 + 0.5, projected.y * 0.5 + 0.5);
    this.targetRadius = Math.max(this.targetRadius, radiusUv);
    this.activeStrength = Math.max(this.activeStrength, strength);
  }

  /** Fires a crisp radial air-pressure shockwave distortion ring at impact! */
  public triggerShockwave(worldPos: THREE.Vector3, camera: THREE.PerspectiveCamera, strength = 0.026): void {
    const projected = worldPos.clone().project(camera);
    this.shockCenter.set(projected.x * 0.5 + 0.5, projected.y * 0.5 + 0.5);
    this.shockAge = 0;
    this.shockMaxStrength = strength;
  }

  public update(elapsed: number, dt: number): void {
    this.uniforms.uTime.value = elapsed;

    // Smoothly decay thermal shimmer so hot air keeps shimmering for ~2s above the scorched crater
    this.activeStrength = Math.max(0, this.activeStrength - dt * 0.0065);
    this.targetRadius = THREE.MathUtils.lerp(this.targetRadius, 0.22, dt * 1.4);

    this.uniforms.uCenter.value.lerp(this.targetCenter, Math.min(1, dt * 14));
    this.uniforms.uRadius.value = this.targetRadius;
    this.uniforms.uStrength.value = this.activeStrength;

    if (this.shockAge < this.shockDur) {
      this.shockAge += dt;
      const t = Math.min(1, this.shockAge / this.shockDur);
      const easeOut = 1 - Math.pow(1 - t, 2.5);
      this.uniforms.uShockCenter.value.copy(this.shockCenter);
      this.uniforms.uShockRadius.value = easeOut * 0.92;
      this.uniforms.uShockStrength.value = this.shockMaxStrength * (1 - t) * (1 - t);
    } else {
      this.uniforms.uShockStrength.value = 0;
    }
  }
}
