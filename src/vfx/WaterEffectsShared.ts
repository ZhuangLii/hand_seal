import * as THREE from 'three';
import { getValleyHeight } from '../world/ValleyWorld';

/**
 * High-contrast Sculpted Water Surface Shader (for Water Shark, Water Dragon Head, Claws, and Dorsal Wave Fins).
 * Combines deep abyssal sapphire core mass, hardware 3D-noise Voronoi caustics, crisp moonlit specular sheen,
 * and blazing white-aqua Fresnel seafoam rims — pure analytic vertex wave (100% WebGL2 driver safe!).
 */
export function createHydroSurfaceMaterial(
  noise3D: THREE.Data3DTexture,
  opacity = 0.96
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uNoise3D: { value: noise3D },
      uTime: { value: 0 },
      uOpacity: { value: opacity }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vLocal = position;
        float wave = sin(position.z * 4.5 + uTime * 11.0) * cos(position.x * 4.2 - uTime * 7.5);
        vec3 displaced = position + normal * (wave * 0.028);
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
        float fresnel = pow(1.0 - ndotv, 1.75);

        // Stream 3D turbulent water & Voronoi caustic webs rearward (-Z in local space)
        vec3 uvw = vLocal * 0.56 + vec3(0.0, -uTime * 0.25, uTime * 2.25);
        vec4 w = texture(uNoise3D, uvw * 0.62);
        vec4 n = texture(uNoise3D, uvw + (w.rgb - 0.5) * 0.30);

        float caustics = smoothstep(0.42, 0.84, n.b * 0.65 + n.g * 0.45);
        float foam = smoothstep(0.62, 0.90, n.r * 0.55 + n.g * 0.55 + fresnel * 0.42);

        // Crisp moonlit/sunlit wet water specular glint
        vec3 lightDir = normalize(vec3(0.45, 0.72, -0.52));
        vec3 H = normalize(lightDir + V);
        float spec = pow(max(0.0, abs(dot(N, H))), 44.0);

        vec3 abyss   = vec3(0.015, 0.12, 0.34);
        vec3 azure   = vec3(0.05, 0.48, 0.88);
        vec3 aquaSSS = vec3(0.18, 0.96, 1.32);
        vec3 seafoam = vec3(1.55, 1.88, 2.08);

        vec3 col = mix(abyss, azure, 0.28 + n.r * 0.45 + fresnel * 0.45);
        col = mix(col, aquaSSS, clamp(caustics * 0.72 + fresnel * 0.68, 0.0, 1.0));
        col = mix(col, seafoam, clamp(foam * 0.82 + spec * 0.95, 0.0, 1.0));

        gl_FragColor = vec4(col, uOpacity);
      }
    `
  });
}

/**
 * Hardware 3D-Noise Hydro Torrent & Helical Spray Ribbon Shader (for Mizurappa jet, Shark wake, Water Dragon body).
 * Supports crisp head/tail draw-range fading, deep translucent sapphire body, glowing cyan caustics, & frothy seafoam!
 */
export function createHydroTorrentMaterial(
  noise3D: THREE.Data3DTexture,
  opts?: { isRibbon?: boolean; speed?: number; opacity?: number }
): THREE.ShaderMaterial {
  const isRibbon = opts?.isRibbon ?? false;
  const speed = opts?.speed ?? 4.6;
  const opacity = opts?.opacity ?? (isRibbon ? 0.82 : 0.95);

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: !isRibbon,
    side: THREE.DoubleSide,
    blending: isRibbon ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uNoise3D: { value: noise3D },
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uSpeed: { value: speed },
      uHeadU: { value: 1.0 },
      uTailU: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        float ripple = sin(uv.x * 26.0 - uTime * (uSpeed * 3.2)) * cos(uv.y * 12.566 + uTime * 6.0);
        vec3 pos = position + normal * (ripple * ${isRibbon ? '0.045' : '0.09'});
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
      uniform float uSpeed;
      uniform float uHeadU;
      uniform float uTailU;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        float ang = vUv.y * 6.2831853;
        vec3 p3 = vec3(vUv.x * 5.8 - uTime * uSpeed, cos(ang) * 0.85, sin(ang) * 0.85);
        vec4 warp = texture(uNoise3D, p3 * 0.44);
        vec4 n = texture(uNoise3D, (p3 + (warp.rgb - 0.5) * 0.52) * 0.72);

        vec3 N = normalize(vNormalW);
        vec3 V = normalize(vViewDir);
        float rim = pow(1.0 - abs(dot(N, V)), 1.65);

        float span = max(0.04, uHeadU - uTailU);
        float localU = clamp((vUv.x - uTailU) / span, 0.0, 1.0);

        vec3 lightDir = normalize(vec3(0.45, 0.72, -0.52));
        float spec = pow(max(0.0, abs(dot(N, normalize(lightDir + V)))), 38.0);

        float caustics = smoothstep(0.38, 0.82, n.b * 0.62 + n.g * 0.45);
        float foam = smoothstep(0.56, 0.88, n.r * 0.55 + n.g * 0.52 + rim * 0.45);

        ${
          isRibbon
            ? `
        float tipFade = smoothstep(0.0, 0.18, localU) * smoothstep(1.0, 0.88, localU);
        float ribbonMask = smoothstep(0.28, 0.68, n.r * 0.6 + n.b * 0.6 + rim * 0.25);
        float alpha = ribbonMask * tipFade * uOpacity;
        if (alpha < 0.02) discard;
        vec3 col = mix(vec3(0.06, 0.56, 1.08), vec3(1.55, 1.92, 2.15), clamp(foam * 0.85 + caustics * 0.35, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
        `
            : `
        float edgeFade = smoothstep(0.0, 0.10, localU);
        float ridges = 0.5 + 0.5 * sin(vUv.x * 74.0 - uTime * (uSpeed * 2.8));
        vec3 abyss = vec3(0.015, 0.13, 0.36);
        vec3 ocean = vec3(0.04, 0.48, 0.88);
        vec3 cyan  = vec3(0.18, 0.94, 1.30);
        vec3 foamC = vec3(1.52, 1.86, 2.06);

        vec3 col = mix(abyss, ocean, 0.32 + n.r * 0.45 + ridges * 0.12);
        col = mix(col, cyan, clamp(caustics * 0.68 + rim * 0.72, 0.0, 1.0));
        col = mix(col, foamC, clamp(foam * 0.78 + spec * 0.88, 0.0, 1.0));

        float alpha = clamp((0.76 + foam * 0.22 + rim * 0.18) * edgeFade * uOpacity, 0.0, 0.98);
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(col, alpha);
        `
        }
      }
    `
  });
}

/**
 * Radial Ground Tidal Foam & Caustic Surge Wave Carpet racing outward across the arena floor!
 */
export function createWaterSurgeWaveMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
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

        vec3 uvw = vec3(cos(ang) * 0.85, sin(ang) * 0.85, r * 1.65 - uTime * 2.2);
        vec4 n = texture(uNoise3D, uvw * 0.85);
        float waveNoise = n.r * 0.52 + n.b * 0.48;

        float crestDist = abs(r - uProgress * 0.92);
        float crest = smoothstep(0.24, 0.0, crestDist + (waveNoise - 0.5) * 0.22);
        float secondRing = smoothstep(0.18, 0.0, abs(r - uProgress * 0.62) + (n.g - 0.5) * 0.18) * 0.7;
        float puddle = smoothstep(uProgress * 0.95, 0.0, r) * (0.28 + n.b * 0.42);

        float fadeEdge = 1.0 - smoothstep(0.75, 1.0, r);
        float foamMask = clamp((crest * 1.25 + secondRing) * fadeEdge, 0.0, 1.35);
        float alpha = clamp((foamMask * 0.92 + puddle * 0.55) * fadeEdge * uOpacity, 0.0, 0.92);
        if (alpha < 0.025) discard;

        vec3 deepWater = vec3(0.03, 0.34, 0.72);
        vec3 cyanGlow  = vec3(0.22, 0.92, 1.28);
        vec3 whiteFoam = vec3(1.55, 1.88, 2.08);

        vec3 col = mix(deepWater, cyanGlow, clamp(puddle + secondRing * 0.7, 0.0, 1.0));
        col = mix(col, whiteFoam, smoothstep(0.28, 0.95, foamMask));

        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

/**
 * Erupting Churning Water Geyser / Splash Crown Cylinder Shader (for Shark Bomb & Water Dragon impacts!).
 */
export function createHydroSplashColumnMaterial(noise3D: THREE.Data3DTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uNoise3D: { value: noise3D },
      uTime: { value: 0 },
      uOpacity: { value: 1.0 }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        // Flare outward at the erupting top crown like a real high-velocity splash column
        float flare = pow(uv.y, 1.65) * 0.75 + sin(uv.x * 18.84 + uTime * 8.0) * 0.12 * uv.y;
        vec3 pos = position + vec3(normal.x * flare, 0.0, normal.z * flare);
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
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        float ang = vUv.x * 6.2831853;
        vec3 p3 = vec3(cos(ang) * 0.9, vUv.y * 2.6 - uTime * 3.4, sin(ang) * 0.9);
        vec4 n = texture(uNoise3D, p3 * 0.72);
        float streak = n.r * 0.55 + n.b * 0.45;

        float topErode = smoothstep(1.0, 0.45, vUv.y + (0.48 - streak) * 0.55);
        float baseFade = smoothstep(0.0, 0.14, vUv.y);
        float rim = pow(1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir))), 1.4);

        float alpha = topErode * baseFade * smoothstep(0.24, 0.64, streak + rim * 0.35) * uOpacity;
        if (alpha < 0.025) discard;

        vec3 col = mix(vec3(0.04, 0.45, 0.88), vec3(0.35, 1.02, 1.38), streak);
        col = mix(col, vec3(1.62, 1.92, 2.12), smoothstep(0.52, 0.85, streak + vUv.y * 0.35 + rim * 0.25));
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

export function createTaperedHydroTube(
  curve: THREE.CatmullRomCurve3,
  tubularSegments: number,
  maxRadius: number,
  radialSegments: number,
  radiusProfile?: (u: number) => number
): THREE.BufferGeometry {
  const geo = new THREE.TubeGeometry(curve, tubularSegments, 1.0, radialSegments, false);
  const pos = geo.attributes.position;
  const ringVerts = radialSegments + 1;
  const frames = curve.computeFrenetFrames(tubularSegments, false);

  for (let i = 0; i <= tubularSegments; i++) {
    const u = i / tubularSegments;
    const center = curve.getPointAt(u);
    const radius = radiusProfile
      ? radiusProfile(u)
      : maxRadius * (0.28 + 0.72 * Math.sin(Math.pow(u, 0.65) * Math.PI * 0.9));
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

interface WaterDropletStreak {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  restitution: number;
  tailLen: number;
  isFoam: number; // 0 = sparkling sapphire-cyan droplet, 1 = bright seafoam spray streak
}

export interface WaterSprayEmitOptions {
  origin: THREE.Vector3;
  count: number;
  speedMin: number;
  speedMax: number;
  spread: number;
  forwardXZ?: THREE.Vector3;
  forwardBias?: number;
  upwardBias?: number;
  foamRatio?: number;
  lifeMin?: number;
  lifeMax?: number;
}

/**
 * Physical Terrain-Splashing Water Droplet & Seafoam Streak Engine (`LineSegments`, 480 capacity).
 * Renders glistening silver-white droplet heads trailing into translucent sapphire-cyan motion arcs
 * that physically splash, bounce, and skid across `getValleyHeight(x, z)`!
 */
export class BouncingWaterSpraySystem {
  private readonly maxDrops: number;
  private drops: WaterDropletStreak[] = [];
  private posArr: Float32Array;
  private colArr: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.LineBasicMaterial;
  private lines: THREE.LineSegments;
  private parent: THREE.Object3D;

  constructor(parent: THREE.Object3D, maxDrops = 480, renderOrder = 14) {
    this.parent = parent;
    this.maxDrops = maxDrops;
    this.posArr = new Float32Array(maxDrops * 6);
    this.colArr = new Float32Array(maxDrops * 6);

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.colArr, 3));
    this.geo.setDrawRange(0, 0);

    this.mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.lines = new THREE.LineSegments(this.geo, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = renderOrder;
    parent.add(this.lines);
  }

  public emit(opts: WaterSprayEmitOptions): void {
    const fwd = opts.forwardXZ;
    const fwdBias = opts.forwardBias ?? 0.35;
    const upBias = opts.upwardBias ?? 0.45;
    const foamRatio = opts.foamRatio ?? 0.42;
    const lifeMin = opts.lifeMin ?? 0.48;
    const lifeMax = opts.lifeMax ?? 1.35;

    for (let i = 0; i < opts.count; i++) {
      if (this.drops.length >= this.maxDrops) break;
      const ang = Math.random() * Math.PI * 2;
      const elev = THREE.MathUtils.lerp(-0.1, 0.95, Math.random());
      const spd = THREE.MathUtils.lerp(opts.speedMin, opts.speedMax, Math.random());

      const vx = Math.cos(ang) * Math.cos(elev) * spd + (fwd ? fwd.x * spd * fwdBias : 0);
      const vz = Math.sin(ang) * Math.cos(elev) * spd + (fwd ? fwd.z * spd * fwdBias : 0);
      const vy = (Math.sin(elev) + upBias * Math.random()) * spd * 0.85;

      this.drops.push({
        pos: opts.origin.clone().add(
          new THREE.Vector3(
            (Math.random() - 0.5) * opts.spread,
            (Math.random() - 0.35) * opts.spread * 0.65,
            (Math.random() - 0.5) * opts.spread
          )
        ),
        vel: new THREE.Vector3(vx, vy, vz),
        age: 0,
        maxAge: THREE.MathUtils.lerp(lifeMin, lifeMax, Math.random()),
        restitution: 0.24 + Math.random() * 0.28,
        tailLen: 0.026 + Math.random() * 0.026,
        isFoam: Math.random() < foamRatio ? 1 : 0
      });
    }
  }

  public update(dt: number): void {
    let pIdx = 0;
    let cIdx = 0;

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      if (d.age >= d.maxAge) {
        this.drops.splice(i, 1);
        continue;
      }

      // Crisp aquatic gravity + light air drag
      d.vel.y -= 17.5 * dt;
      d.vel.multiplyScalar(Math.max(0, 1 - 0.55 * dt));
      d.pos.addScaledVector(d.vel, dt);

      // Physical splash/bounce off canyon terrain!
      const groundY = getValleyHeight(d.pos.x, d.pos.z) + 0.06;
      if (d.pos.y < groundY) {
        d.pos.y = groundY;
        if (d.vel.y < -0.7) {
          // Splash outward horizontally on impact with dirt!
          d.vel.y = Math.abs(d.vel.y) * d.restitution;
          d.vel.x *= 1.12;
          d.vel.z *= 1.12;
        } else {
          d.vel.y = 0;
          d.vel.x *= 0.88;
          d.vel.z *= 0.88;
        }
      }

      const lifeT = d.age / d.maxAge;
      const fade = (1 - lifeT * lifeT) * 0.92;
      const tail = d.tailLen;

      // Head vertex (glistening moonlit diamond-white / bright aqua)
      this.posArr[pIdx++] = d.pos.x;
      this.posArr[pIdx++] = d.pos.y;
      this.posArr[pIdx++] = d.pos.z;
      if (d.isFoam > 0.5) {
        this.colArr[cIdx++] = 1.65 * fade;
        this.colArr[cIdx++] = 1.95 * fade;
        this.colArr[cIdx++] = 2.25 * fade;
      } else {
        this.colArr[cIdx++] = 0.72 * fade;
        this.colArr[cIdx++] = 1.58 * fade;
        this.colArr[cIdx++] = 2.15 * fade;
      }

      // Tail vertex (deep translucent sapphire-cyan motion streak)
      this.posArr[pIdx++] = d.pos.x - d.vel.x * tail;
      this.posArr[pIdx++] = Math.max(groundY, d.pos.y - d.vel.y * tail);
      this.posArr[pIdx++] = d.pos.z - d.vel.z * tail;
      this.colArr[cIdx++] = 0.08 * fade;
      this.colArr[cIdx++] = 0.56 * fade;
      this.colArr[cIdx++] = 1.25 * fade;
    }

    this.geo.setDrawRange(0, pIdx / 3);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  public dispose(): void {
    this.parent.remove(this.lines);
    this.geo.dispose();
    this.mat.dispose();
    this.drops = [];
  }
}
