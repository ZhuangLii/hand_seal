import * as THREE from 'three';

/**
 * High-density GPU-rendered particle system (2,400 capacity) with two render passes:
 * - Additive pass: glowing embers, fire tongues, chakra sparks, bright highlights
 * - Translucent pass: crisp water droplets, churning mist, dark billowing smoke
 */
export interface ParticleEmitConfig {
  origin: THREE.Vector3;
  count: number;
  kind: 'flame' | 'ember' | 'water' | 'foam' | 'smoke' | 'chakra';
  speedMin: number;
  speedMax: number;
  sizeMin: number;
  sizeMax: number;
  lifeMin: number;
  lifeMax: number;
  gravity: number;
  drag?: number;
  spread?: number;
  dirBias?: THREE.Vector3;
  colorHex?: number;
}

class ParticleBucket {
  public readonly points: THREE.Points;
  private readonly max: number;
  private cursor = 0;

  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private meta: Float32Array; // [age, maxAge, startSize, endSize]
  private phys: Float32Array; // [gravity, drag, baseAlpha, softness]

  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private sizeAttr: THREE.BufferAttribute;
  private alphaAttr: THREE.BufferAttribute;
  private sizes: Float32Array;
  private alphas: Float32Array;

  constructor(max: number, additive: boolean) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.meta = new Float32Array(max * 4);
    this.phys = new Float32Array(max * 4);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.colAttr = new THREE.BufferAttribute(this.col, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);

    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aColor', this.colAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 1.5) }
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = max(0.0, aSize * uPixelRatio * (340.0 / max(1.0, -mvPos.z)));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float r2 = dot(uv, uv) * 4.0;
          if (r2 > 1.0) discard;
          float core = exp(-r2 * 3.4);
          float edge = smoothstep(1.0, 0.15, r2);
          float a = mix(edge * 0.72, core, 0.45) * vAlpha;
          vec3 col = vColor * (1.0 + core * 0.55);
          gl_FragColor = vec4(col, a);
        }
      `
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  public spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    maxAge: number,
    startSize: number,
    endSize: number,
    gravity: number,
    drag: number,
    baseAlpha: number
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;

    const i3 = i * 3;
    const i4 = i * 4;
    this.pos[i3] = x;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z;

    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;

    this.col[i3] = r;
    this.col[i3 + 1] = g;
    this.col[i3 + 2] = b;

    this.meta[i4] = 0.0001;
    this.meta[i4 + 1] = maxAge;
    this.meta[i4 + 2] = startSize;
    this.meta[i4 + 3] = endSize;

    this.phys[i4] = gravity;
    this.phys[i4 + 1] = drag;
    this.phys[i4 + 2] = baseAlpha;

    this.sizes[i] = startSize;
    this.alphas[i] = baseAlpha;
  }

  public update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.max; i++) {
      const i4 = i * 4;
      const age = this.meta[i4];
      if (age <= 0) continue;

      const maxAge = this.meta[i4 + 1];
      const nextAge = age + dt;
      if (nextAge >= maxAge) {
        this.meta[i4] = 0;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        dirty = true;
        continue;
      }

      this.meta[i4] = nextAge;
      const t = nextAge / maxAge;
      const i3 = i * 3;
      const grav = this.phys[i4];
      const drag = Math.max(0, 1 - this.phys[i4 + 1] * dt);

      this.vel[i3] *= drag;
      this.vel[i3 + 1] = (this.vel[i3 + 1] + grav * dt) * drag;
      this.vel[i3 + 2] *= drag;

      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;

      this.sizes[i] = THREE.MathUtils.lerp(this.meta[i4 + 2], this.meta[i4 + 3], t);
      const fadeIn = Math.min(1, t * 8);
      const fadeOut = 1 - t * t;
      this.alphas[i] = this.phys[i4 + 2] * fadeIn * fadeOut;
      dirty = true;
    }

    if (dirty) {
      this.posAttr.needsUpdate = true;
      this.colAttr.needsUpdate = true;
      this.sizeAttr.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }
}

export class GpuParticleSystem {
  private additive: ParticleBucket;
  private translucent: ParticleBucket;
  private tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.additive = new ParticleBucket(900, true);
    this.translucent = new ParticleBucket(900, false);
    scene.add(this.additive.points, this.translucent.points);
  }

  public emit(cfg: ParticleEmitConfig): void {
    const spread = cfg.spread ?? 0.6;
    const drag = cfg.drag ?? 1.1;
    const isAdd = cfg.kind === 'flame' || cfg.kind === 'ember' || cfg.kind === 'chakra';
    const bucket = isAdd ? this.additive : this.translucent;

    for (let i = 0; i < cfg.count; i++) {
      const dx = Math.random() - 0.5;
      const dy = Math.random() - 0.5;
      const dz = Math.random() - 0.5;
      const dir = new THREE.Vector3(dx, dy, dz);
      if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0);
      dir.normalize();
      if (cfg.dirBias) dir.add(cfg.dirBias).normalize();

      const speed = THREE.MathUtils.lerp(cfg.speedMin, cfg.speedMax, Math.random());
      const startSize = THREE.MathUtils.lerp(cfg.sizeMin, cfg.sizeMax, Math.random());
      const endSize =
        cfg.kind === 'smoke'
          ? startSize * 2.5
          : cfg.kind === 'foam'
            ? startSize * 1.45
            : startSize * 0.14;
      const life = THREE.MathUtils.lerp(cfg.lifeMin, cfg.lifeMax, Math.random());

      let r = 1;
      let g = 1;
      let b = 1;
      let alpha = 0.85;

      if (cfg.colorHex !== undefined) {
        this.tmpColor.setHex(cfg.colorHex);
        r = this.tmpColor.r;
        g = this.tmpColor.g;
        b = this.tmpColor.b;
      } else if (cfg.kind === 'flame') {
        const hot = Math.random();
        r = THREE.MathUtils.lerp(1.15, 1.45, hot);
        g = THREE.MathUtils.lerp(0.28, 0.88, hot);
        b = THREE.MathUtils.lerp(0.03, 0.24, hot);
        alpha = 0.72;
      } else if (cfg.kind === 'ember') {
        r = 1.65;
        g = 0.85 + Math.random() * 0.45;
        b = 0.18;
        alpha = 0.95;
      } else if (cfg.kind === 'water') {
        const w = Math.random();
        r = THREE.MathUtils.lerp(0.16, 0.65, w);
        g = THREE.MathUtils.lerp(0.68, 0.95, w);
        b = THREE.MathUtils.lerp(0.95, 1.0, w);
        alpha = 0.82;
      } else if (cfg.kind === 'foam') {
        r = 0.86;
        g = 0.96;
        b = 1.0;
        alpha = 0.56;
      } else if (cfg.kind === 'smoke') {
        const s = 0.14 + Math.random() * 0.12;
        r = s;
        g = s * 0.96;
        b = s * 0.94;
        alpha = 0.48;
      } else {
        r = 1.2;
        g = 0.95;
        b = 0.55;
        alpha = 0.9;
      }

      bucket.spawn(
        cfg.origin.x + (Math.random() - 0.5) * spread,
        cfg.origin.y + (Math.random() - 0.5) * spread,
        cfg.origin.z + (Math.random() - 0.5) * spread,
        dir.x * speed,
        dir.y * speed,
        dir.z * speed,
        r,
        g,
        b,
        life,
        startSize,
        endSize,
        cfg.gravity,
        drag,
        alpha
      );
    }
  }

  public update(dt: number): void {
    this.additive.update(dt);
    this.translucent.update(dt);
  }
}
