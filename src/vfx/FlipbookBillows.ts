import * as THREE from 'three';

let fireSheetTex: THREE.Texture | null = null;
let smokeSheetTex: THREE.Texture | null = null;

export function preloadFlipbookTextures(): { fire: THREE.Texture; smoke: THREE.Texture } {
  const loader = new THREE.TextureLoader();
  if (!fireSheetTex) {
    fireSheetTex = loader.load('/vfx/fire_flipbook.png');
    fireSheetTex.colorSpace = THREE.SRGBColorSpace;
    fireSheetTex.minFilter = THREE.LinearMipmapLinearFilter;
    fireSheetTex.magFilter = THREE.LinearFilter;
    fireSheetTex.wrapS = THREE.ClampToEdgeWrapping;
    fireSheetTex.wrapT = THREE.ClampToEdgeWrapping;
  }
  if (!smokeSheetTex) {
    smokeSheetTex = loader.load('/vfx/smoke_flipbook.png');
    smokeSheetTex.colorSpace = THREE.SRGBColorSpace;
    smokeSheetTex.minFilter = THREE.LinearMipmapLinearFilter;
    smokeSheetTex.magFilter = THREE.LinearFilter;
    smokeSheetTex.wrapS = THREE.ClampToEdgeWrapping;
    smokeSheetTex.wrapT = THREE.ClampToEdgeWrapping;
  }
  return { fire: fireSheetTex, smoke: smokeSheetTex };
}

/**
 * Creates a smooth Sub-UV cross-fading 8x8 (64-frame) billboard ShaderMaterial.
 * Rotates quad cleanly in camera-aligned view space so every billow faces the player seamlessly.
 */
function createFlipbookBillboardMaterial(
  sheet: THREE.Texture,
  hdrBoost: number,
  additive: boolean,
  tint?: THREE.Color
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uSheet: { value: sheet },
      uFrame: { value: 0 },
      uOpacity: { value: 1.0 },
      uRotation: { value: 0.0 },
      uHdrBoost: { value: hdrBoost },
      uFlipX: { value: 1.0 },
      uTint: { value: tint ? tint.clone() : new THREE.Color(1, 1, 1) }
    },
    vertexShader: /* glsl */ `
      uniform float uRotation;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        // Camera-facing billboard with smooth Z rotation in view space
        float c = cos(uRotation);
        float s = sin(uRotation);
        vec2 rotated = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        // Preserve mesh scale from modelMatrix columns
        float sx = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
        float sy = length(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]));
        mvCenter.xy += rotated * vec2(sx, sy);
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSheet;
      uniform float uFrame;
      uniform float uOpacity;
      uniform float uHdrBoost;
      uniform float uFlipX;
      uniform vec3 uTint;
      varying vec2 vUv;

      vec2 cellUv(float idx, vec2 localUv) {
        float col = mod(idx, 8.0);
        float row = floor(idx / 8.0);
        // Flipbook PNG row 0 is at the top (v = 1 - (row+1)/8 .. 1 - row/8)
        vec2 u = localUv;
        if (uFlipX < 0.0) u.x = 1.0 - u.x;
        // Inset slightly by 0.008 to guarantee zero neighbor-cell UV bleeding
        u = clamp(u, 0.008, 0.992);
        return vec2((col + u.x) / 8.0, 1.0 - (row + 1.0 - u.y) / 8.0);
      }

      void main() {
        float f = clamp(uFrame, 0.0, 62.999);
        float f0 = floor(f);
        float f1 = min(63.0, f0 + 1.0);
        float blend = fract(f);

        vec4 c0 = texture2D(uSheet, cellUv(f0, vUv));
        vec4 c1 = texture2D(uSheet, cellUv(f1, vUv));
        vec4 col = mix(c0, c1, blend);

        float a = col.a * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col.rgb * uTint * uHdrBoost, a);
      }
    `
  });
}

interface ActiveFlipbookBillow {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startFrame: number;
  endFrame: number;
  startScale: number;
  endScale: number;
  rot: number;
  spin: number;
  drag: number;
  lift: number;
  baseOpacity: number;
}

export class FlipbookBillowLayer {
  private group = new THREE.Group();
  private sharedGeo = new THREE.PlaneGeometry(1, 1);
  private fireTex: THREE.Texture;
  private smokeTex: THREE.Texture;
  private items: ActiveFlipbookBillow[] = [];

  constructor(parent: THREE.Object3D) {
    const sheets = preloadFlipbookTextures();
    this.fireTex = sheets.fire;
    this.smokeTex = sheets.smoke;
    parent.add(this.group);
  }

  public spawn(opts: {
    kind: 'fire' | 'smoke';
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    startScale: number;
    endScale: number;
    maxAge: number;
    startFrame?: number;
    endFrame?: number;
    rotation?: number;
    spin?: number;
    drag?: number;
    lift?: number;
    opacity?: number;
    hdrBoost?: number;
    additive?: boolean;
    tint?: THREE.Color;
    renderOrder?: number;
  }): void {
    if (this.items.length >= 48) return;
    const isFire = opts.kind === 'fire';
    const mat = createFlipbookBillboardMaterial(
      isFire ? this.fireTex : this.smokeTex,
      opts.hdrBoost ?? (isFire ? 1.55 : 1.0),
      opts.additive ?? false,
      opts.tint
    );
    mat.uniforms.uFlipX.value = Math.random() < 0.5 ? 1.0 : -1.0;

    const mesh = new THREE.Mesh(this.sharedGeo, mat);
    mesh.position.copy(opts.pos);
    mesh.scale.setScalar(opts.startScale);
    mesh.renderOrder = opts.renderOrder ?? (isFire ? 13 : 12);
    this.group.add(mesh);

    this.items.push({
      mesh,
      mat,
      vel: opts.vel.clone(),
      age: 0,
      maxAge: opts.maxAge,
      startFrame: opts.startFrame ?? 0,
      endFrame: opts.endFrame ?? 54,
      startScale: opts.startScale,
      endScale: opts.endScale,
      rot: opts.rotation ?? (Math.random() - 0.5) * 0.7,
      spin: opts.spin ?? (Math.random() - 0.5) * 0.5,
      drag: opts.drag ?? 1.2,
      lift: opts.lift ?? (isFire ? 2.4 : 1.8),
      baseOpacity: opts.opacity ?? (isFire ? 0.94 : 0.88)
    });
  }

  public update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.age += dt;
      const t = Math.min(1, it.age / it.maxAge);

      it.vel.multiplyScalar(Math.max(0, 1 - it.drag * dt));
      it.vel.y += it.lift * dt;
      it.mesh.position.addScaledVector(it.vel, dt);

      const easeOut = 1 - (1 - t) * (1 - t);
      it.mesh.scale.setScalar(THREE.MathUtils.lerp(it.startScale, it.endScale, easeOut));

      it.rot += it.spin * dt;
      it.mat.uniforms.uRotation.value = it.rot;
      it.mat.uniforms.uFrame.value = THREE.MathUtils.lerp(it.startFrame, it.endFrame, t);

      const fadeIn = Math.min(1, t * 7.5);
      const fadeOut = t > 0.72 ? Math.max(0, 1 - (t - 0.72) / 0.28) : 1;
      it.mat.uniforms.uOpacity.value = it.baseOpacity * fadeIn * fadeOut;

      if (it.age >= it.maxAge) {
        this.group.remove(it.mesh);
        it.mat.dispose();
        this.items.splice(i, 1);
      }
    }
  }

  public dispose(): void {
    for (const it of this.items) {
      this.group.remove(it.mesh);
      it.mat.dispose();
    }
    this.items = [];
    this.sharedGeo.dispose();
  }
}
