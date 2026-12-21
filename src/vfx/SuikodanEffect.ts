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
 * Upgraded Water Style: Water Shark Bomb Jutsu (水遁 · 水鲛弹之术):
 * - Massive sculpted Great White Water Shark (`scale 1.55`) with articulated snapping jaws, 10 crystalline
 *   teeth, glowing icy-cyan eyes, broad swept pectoral/dorsal fins, and dynamically thrashing crescent tail fin!
 * - High-contrast Abyssal Sapphire + 3D Voronoi Caustic + White Seafoam Fresnel shading
 * - Launches horizontally along caster facing direction (`forwardXZ`) with a predatory 3/4 weaving arc,
 *   trailing a tapered hydro wake & twin helical foam ribbons
 * - Detonates in a towering 11m erupting water geyser column, radial foam tidal carpet, 480 bouncing water
 *   droplet streaks, billowing Navier-Stokes sea-mist, and screen-space hydro-pressure shockwave!
 */
export class SuikodanEffect {
  private scene: THREE.Scene;
  private targets: TrainingTargets;
  private gpuParticles: GpuParticleSystem;
  private cb: FireJutsuCallbacks;
  private atmosphere: 'night' | 'day';

  private root = new THREE.Group();
  private forwardXZ: THREE.Vector3;
  private rightXZ: THREE.Vector3;
  private impactPos: THREE.Vector3;
  private curve: THREE.CatmullRomCurve3;

  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  // Hero Sculpted Water Shark + Articulated Jaw + Thrashing Tail Fin
  private sharkGroup = new THREE.Group();
  private jawPivot = new THREE.Group();
  private tailPivot = new THREE.Group();
  private sharkMat: THREE.ShaderMaterial;

  // Tapered hydro wake + dual helical slipstream ribbons
  private wakeGeo: THREE.BufferGeometry;
  private wakeMat: THREE.ShaderMaterial;
  private wakeTotalDraw = 0;
  private ribbonGeos: THREE.BufferGeometry[] = [];
  private ribbonMat: THREE.ShaderMaterial;
  private ribbonTotalDraw = 0;

  // Towering erupting geyser column + radial tidal foam surge carpet
  private geyserMesh: THREE.Mesh;
  private geyserMat: THREE.ShaderMaterial;
  private waveMesh: THREE.Mesh;
  private waveMat: THREE.ShaderMaterial;
  private splashAge = -1;

  // Dynamic aqua lighting
  private sharkLight: THREE.PointLight;
  private impactLight: THREE.PointLight;

  private flipbooks: FlipbookBillowLayer;
  private spray: BouncingWaterSpraySystem;

  private age = 0;
  private readonly maxAge = 3.4;
  private readonly flightDur = 0.92;
  private splashed = false;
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

    // Build predatory horizontal flight curve with subtle 3/4 side sweep so the shark's jaws & fins shine clearly!
    const waypoints: Array<[number, number, number]> = [
      [2.6, 0.0, 1.9],
      [6.2, -1.5, 2.5],
      [10.8, 1.4, 2.7],
      [15.2, 0.6, 2.2],
      [18.8, 0.0, 1.55]
    ];
    const pts = waypoints.map(([dist, side, hAbove]) => {
      const p = frame.originPos
        .clone()
        .addScaledVector(this.forwardXZ, dist)
        .addScaledVector(this.rightXZ, side);
      p.y = getValleyHeight(p.x, p.z) + hAbove;
      return p;
    });
    this.curve = new THREE.CatmullRomCurve3(pts);
    this.impactPos = this.curve.getPointAt(1.0);

    // 1. Hero Sculpted Great White Water Shark
    this.sharkMat = createHydroSurfaceMaterial(noise3D, 0.96);
    this.mats.push(this.sharkMat);
    this.buildSculptedWaterShark();
    this.sharkGroup.scale.setScalar(0.5);
    this.root.add(this.sharkGroup);

    // 2. Tapered hydro slipstream wake + twin helical foam vortex ribbons
    this.wakeMat = createHydroTorrentMaterial(noise3D, { isRibbon: false, speed: 6.0, opacity: 0.72 });
    this.ribbonMat = createHydroTorrentMaterial(noise3D, { isRibbon: true, speed: 8.5, opacity: 0.84 });
    this.mats.push(this.wakeMat, this.ribbonMat);

    this.wakeGeo = createTaperedHydroTube(this.curve, 64, 0.92, 16, (u) => 0.35 + Math.sin(u * Math.PI) * 0.62);
    this.wakeTotalDraw = this.wakeGeo.index ? this.wakeGeo.index.count : 0;
    this.wakeGeo.setDrawRange(0, 0);
    this.geos.push(this.wakeGeo);
    const wakeMesh = new THREE.Mesh(this.wakeGeo, this.wakeMat);
    wakeMesh.frustumCulled = false;
    wakeMesh.renderOrder = 10;
    this.root.add(wakeMesh);

    const frames = this.curve.computeFrenetFrames(52, false);
    for (const phase of [0, Math.PI]) {
      const rPts: THREE.Vector3[] = [];
      const dirSign = phase === 0 ? 1 : -1;
      for (let i = 0; i <= 52; i++) {
        const u = i / 52;
        const c = this.curve.getPointAt(u);
        const ang = u * Math.PI * 9 * dirSign + phase;
        const rad = 1.05 + Math.sin(u * Math.PI) * 0.55;
        rPts.push(
          c
            .clone()
            .addScaledVector(frames.normals[i], Math.cos(ang) * rad)
            .addScaledVector(frames.binormals[i], Math.sin(ang) * rad)
        );
      }
      const rGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rPts), 72, 0.16, 8, false);
      this.ribbonTotalDraw = rGeo.index ? rGeo.index.count : 0;
      rGeo.setDrawRange(0, 0);
      this.geos.push(rGeo);
      this.ribbonGeos.push(rGeo);
      const rMesh = new THREE.Mesh(rGeo, this.ribbonMat);
      rMesh.frustumCulled = false;
      rMesh.renderOrder = 12;
      this.root.add(rMesh);
    }

    // 3. Towering Erupting Water Geyser Column (11m tall splash crown!)
    this.geyserMat = createHydroSplashColumnMaterial(noise3D);
    this.mats.push(this.geyserMat);
    const geyserGeo = new THREE.CylinderGeometry(1.45, 2.45, 11.0, 28, 12, true);
    geyserGeo.translate(0, 5.5, 0);
    this.geos.push(geyserGeo);
    this.geyserMesh = new THREE.Mesh(geyserGeo, this.geyserMat);
    this.geyserMesh.position.set(
      this.impactPos.x,
      getValleyHeight(this.impactPos.x, this.impactPos.z) - 0.1,
      this.impactPos.z
    );
    this.geyserMesh.visible = false;
    this.geyserMesh.renderOrder = 12;
    this.root.add(this.geyserMesh);

    // 4. Radial Ground Tidal Foam Surge Carpet
    this.waveMat = createWaterSurgeWaveMaterial(noise3D);
    this.mats.push(this.waveMat);
    const waveGeo = new THREE.PlaneGeometry(22, 22);
    this.geos.push(waveGeo);
    this.waveMesh = new THREE.Mesh(waveGeo, this.waveMat);
    this.waveMesh.rotation.x = -Math.PI / 2;
    this.waveMesh.position.set(
      this.impactPos.x,
      getValleyHeight(this.impactPos.x, this.impactPos.z) + 0.14,
      this.impactPos.z
    );
    this.waveMesh.visible = false;
    this.waveMesh.renderOrder = 9;
    this.root.add(this.waveMesh);

    // 5. Dynamic Aqua Lighting
    this.sharkLight = new THREE.PointLight(0x28c8ff, 34, 34);
    this.sharkLight.position.copy(pts[0]);
    this.impactLight = new THREE.PointLight(0x20b4ff, 0, 48);
    this.impactLight.position.copy(this.impactPos).add(new THREE.Vector3(0, 2.2, 0));
    this.root.add(this.sharkLight, this.impactLight);

    this.scene.add(this.root);

    this.cb.onSpeedLines?.(660);
    this.cb.onFlash?.('water');
    this.cb.onCameraShake?.(0.38, 3.2);
  }

  private buildSculptedWaterShark(): void {
    const toothMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 2.2, 2.4) });
    const eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.5, 2.9) });
    const throatMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 1.85, 2.45),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.mats.push(toothMat, eyeMat, throatMat);

    // Muscular hydrodynamic torpedo torso (+Z = pointed shark nose)
    const bodyProfile: THREE.Vector2[] = [
      new THREE.Vector2(0.01, 2.75),
      new THREE.Vector2(0.42, 2.25),
      new THREE.Vector2(0.84, 1.35),
      new THREE.Vector2(1.04, 0.35),
      new THREE.Vector2(0.95, -0.65),
      new THREE.Vector2(0.58, -1.65),
      new THREE.Vector2(0.24, -2.55)
    ];
    const bodyGeo = new THREE.LatheGeometry(bodyProfile, 24);
    bodyGeo.rotateX(Math.PI / 2);
    this.geos.push(bodyGeo);
    const body = new THREE.Mesh(bodyGeo, this.sharkMat);
    body.scale.set(0.84, 1.0, 1.0);
    body.position.set(0, 0.1, 0);
    body.renderOrder = 10;
    this.sharkGroup.add(body);

    // Articulated wide-open snapping lower shark jaw
    const jawProfile: THREE.Vector2[] = [
      new THREE.Vector2(0.01, 1.65),
      new THREE.Vector2(0.38, 1.25),
      new THREE.Vector2(0.64, 0.55),
      new THREE.Vector2(0.54, -0.35)
    ];
    const jawGeo = new THREE.LatheGeometry(jawProfile, 16);
    jawGeo.rotateX(Math.PI / 2);
    this.geos.push(jawGeo);
    const jaw = new THREE.Mesh(jawGeo, this.sharkMat);
    jaw.scale.set(0.82, 0.44, 1.0);
    jaw.position.set(0, -0.14, 0.65);

    this.jawPivot.position.set(0, -0.32, 0.65);
    this.jawPivot.rotation.x = 0.36;
    this.jawPivot.add(jaw);
    this.sharkGroup.add(this.jawPivot);

    // Glowing aqua-cyan chakra core inside the gaping jaws
    const throatGeo = new THREE.SphereGeometry(0.45, 12, 10);
    this.geos.push(throatGeo);
    const throat = new THREE.Mesh(throatGeo, throatMat);
    throat.scale.set(0.9, 0.7, 1.3);
    throat.position.set(0, -0.14, 1.25);
    this.sharkGroup.add(throat);

    // 10 razor-sharp glistening crystalline teeth (upper & lower rows!)
    const toothGeo = new THREE.ConeGeometry(0.068, 0.34, 5);
    this.geos.push(toothGeo);
    for (const s of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const zOff = 1.98 - k * 0.34;
        const xOff = s * (0.24 + k * 0.12);
        const ut = new THREE.Mesh(toothGeo, toothMat);
        ut.position.set(xOff, -0.18, zOff);
        ut.rotation.x = Math.PI;
        this.sharkGroup.add(ut);
      }
      for (let k = 0; k < 2; k++) {
        const lt = new THREE.Mesh(toothGeo, toothMat);
        lt.scale.setScalar(0.85);
        lt.position.set(s * (0.22 + k * 0.14), 0.04, 1.38 - k * 0.32);
        this.jawPivot.add(lt);
      }
    }

    // Tall swept dorsal fin (classic menacing Great White silhouette!)
    const dorsalShape = new THREE.Shape();
    dorsalShape.moveTo(0, 0);
    dorsalShape.quadraticCurveTo(0.42, 1.25, -0.52, 1.95);
    dorsalShape.quadraticCurveTo(-0.38, 0.92, -1.08, 0);
    dorsalShape.closePath();
    const dorsalGeo = new THREE.ExtrudeGeometry(dorsalShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelSize: 0.04,
      bevelThickness: 0.04
    });
    dorsalGeo.center();
    dorsalGeo.rotateY(Math.PI / 2);
    this.geos.push(dorsalGeo);
    const dorsal = new THREE.Mesh(dorsalGeo, this.sharkMat);
    dorsal.position.set(0, 1.42, 0.05);
    this.sharkGroup.add(dorsal);

    // Broad swept pectoral wings + smaller rear pelvic fins
    for (const s of [-1, 1]) {
      const pec = new THREE.Mesh(dorsalGeo, this.sharkMat);
      pec.scale.set(0.95, 1.05, 1.05);
      pec.position.set(s * 1.15, -0.25, 0.42);
      pec.rotation.set(0.18, 0, s * -1.32);
      this.sharkGroup.add(pec);

      const pel = new THREE.Mesh(dorsalGeo, this.sharkMat);
      pel.scale.set(0.45, 0.48, 0.52);
      pel.position.set(s * 0.52, -0.35, -1.18);
      pel.rotation.set(0.15, 0, s * -1.4);
      this.sharkGroup.add(pel);
    }

    // Animated crescent caudal tail fin mounted on tailPivot (thrashes dynamically in flight!)
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0);
    tailShape.quadraticCurveTo(-0.22, 1.1, -1.15, 1.95);
    tailShape.quadraticCurveTo(-0.52, 0.62, -0.45, 0);
    tailShape.quadraticCurveTo(-0.52, -0.52, -0.95, -1.38);
    tailShape.quadraticCurveTo(-0.22, -0.72, 0, 0);
    const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelSize: 0.03,
      bevelThickness: 0.03
    });
    tailGeo.center();
    tailGeo.rotateY(Math.PI / 2);
    this.geos.push(tailGeo);
    const tail = new THREE.Mesh(tailGeo, this.sharkMat);
    tail.position.set(0, 0.15, -0.45);
    this.tailPivot.position.set(0, 0.05, -2.42);
    this.tailPivot.add(tail);
    this.sharkGroup.add(this.tailPivot);

    // Glowing predatory icy-cyan shark eyes
    const eyeGeo = new THREE.SphereGeometry(0.14, 10, 8);
    this.geos.push(eyeGeo);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.scale.set(0.7, 0.52, 1.45);
      eye.position.set(s * 0.55, 0.34, 1.65);
      this.sharkGroup.add(eye);
    }
  }

  private getMistTint(): THREE.Color {
    return this.atmosphere === 'night'
      ? new THREE.Color(0.56, 0.94, 1.30)
      : new THREE.Color(0.86, 0.96, 1.05);
  }

  public update(dt: number): boolean {
    if (this.disposed) return false;
    this.age += dt;
    const t = this.age;

    this.sharkMat.uniforms.uTime.value = t;
    this.wakeMat.uniforms.uTime.value = t;
    this.ribbonMat.uniforms.uTime.value = t * 1.2;
    this.geyserMat.uniforms.uTime.value = t;
    this.waveMat.uniforms.uTime.value = t;

    this.flipbooks.update(dt);
    this.spray.update(dt);

    if (t <= this.flightDur) {
      const u = Math.min(1, t / this.flightDur);
      // Fast ease-in-out lunge
      const pos = this.curve.getPointAt(u);
      const ahead = this.curve.getPointAt(Math.min(1, u + 0.025));
      this.sharkGroup.position.copy(pos);
      this.sharkGroup.lookAt(ahead);

      // Swell rapidly from vortex birth (0.55x) -> massive 1.55x Great White Shark!
      const grow = Math.min(1, t / 0.18);
      this.sharkGroup.scale.setScalar(THREE.MathUtils.lerp(0.55, 1.55, 1 - Math.pow(1 - grow, 3)));

      // Dynamic predatory tail thrash + biting jaw opening wide just before slamming target!
      this.tailPivot.rotation.y = Math.sin(t * 24) * 0.38;
      this.jawPivot.rotation.x = 0.28 + Math.sin(u * Math.PI) * 0.34 + (u > 0.72 ? (u - 0.72) * 0.8 : 0);

      // Update hydro slipstream wake & twin helical ribbons
      const tailU = Math.max(0, u - 0.45);
      const startW = Math.floor((tailU * this.wakeTotalDraw) / 3) * 3;
      const countW = Math.max(0, Math.floor(((u - tailU) * this.wakeTotalDraw) / 3) * 3);
      this.wakeGeo.setDrawRange(startW, countW);
      this.wakeMat.uniforms.uHeadU.value = u;
      this.wakeMat.uniforms.uTailU.value = tailU;

      const startR = Math.floor((tailU * this.ribbonTotalDraw) / 3) * 3;
      const countR = Math.max(0, Math.floor(((u - tailU) * this.ribbonTotalDraw) / 3) * 3);
      for (const rg of this.ribbonGeos) rg.setDrawRange(startR, countR);
      this.ribbonMat.uniforms.uHeadU.value = u;
      this.ribbonMat.uniforms.uTailU.value = tailU;

      this.sharkLight.position.copy(pos);
      this.sharkLight.intensity = 42 * (0.88 + Math.sin(t * 44) * 0.12);
      this.cb.onHeatPulse?.(pos, 0.18, 0.008);

      // Shed sparkling water spray streaks & sea-mist off the shark's thrashing tail & fins
      this.trailTimer += dt;
      if (this.trailTimer >= 0.036) {
        this.trailTimer = 0;
        this.spray.emit({
          origin: pos,
          count: 10,
          speedMin: 6.0,
          speedMax: 15.5,
          spread: 1.2,
          forwardXZ: this.forwardXZ,
          forwardBias: 0.25,
          upwardBias: 0.35,
          foamRatio: 0.46,
          lifeMin: 0.38,
          lifeMax: 0.9
        });
        this.gpuParticles.emit({
          origin: pos,
          count: 10,
          kind: 'water',
          speedMin: 2.5,
          speedMax: 9.0,
          sizeMin: 0.18,
          sizeMax: 0.52,
          lifeMin: 0.35,
          lifeMax: 0.85,
          gravity: -11.0,
          spread: 1.1
        });
      }
    } else {
      const postT = t - this.flightDur;
      const wakeFade = Math.max(0, 1 - postT / 0.45);
      this.wakeMat.uniforms.uOpacity.value = 0.72 * wakeFade;
      this.ribbonMat.uniforms.uOpacity.value = 0.84 * wakeFade;
      this.sharkLight.intensity = Math.max(0, this.sharkLight.intensity - dt * 110);

      if (!this.splashed) {
        this.splashed = true;
        this.sharkGroup.visible = false;
        this.splashAge = 0;
        this.geyserMesh.visible = true;
        this.waveMesh.visible = true;

        this.cb.onSakugaFlash?.(62);
        this.cb.onHitStop?.(0.055);
        this.cb.onCameraShake?.(0.88, 6.0);
        this.cb.onFlash?.('water');
        this.cb.onHeatShockwave?.(this.impactPos, 0.025);

        this.targets.applyJutsuImpact(this.impactPos, 11.5, 'water', 7.2);
        this.targets.spawnGroundDecal(this.impactPos, 'water', 8.0);

        // Colossal 260-streak splashing geyser fountain!
        this.spray.emit({
          origin: this.impactPos,
          count: 260,
          speedMin: 9.0,
          speedMax: 27.0,
          spread: 2.2,
          forwardXZ: this.forwardXZ,
          forwardBias: 0.28,
          upwardBias: 1.15,
          foamRatio: 0.54,
          lifeMin: 0.65,
          lifeMax: 1.7
        });
        this.gpuParticles.emit({
          origin: this.impactPos,
          count: 150,
          kind: 'water',
          speedMin: 6.5,
          speedMax: 22.0,
          sizeMin: 0.22,
          sizeMax: 0.68,
          lifeMin: 0.55,
          lifeMax: 1.45,
          gravity: -15.5,
          spread: 2.0,
          dirBias: new THREE.Vector3(0, 1.25, 0)
        });

        // Billowing moonlit sea-mist splash plumes!
        const tint = this.getMistTint();
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2 + Math.random() * 0.4;
          const isTop = k < 2;
          this.flipbooks.spawn({
            kind: 'smoke',
            pos: this.impactPos.clone().add(
              new THREE.Vector3(
                Math.cos(ang) * (isTop ? 0.6 : 1.8),
                isTop ? 3.5 : 0.65,
                Math.sin(ang) * (isTop ? 0.6 : 1.8)
              )
            ),
            vel: new THREE.Vector3(
              Math.cos(ang) * (isTop ? 1.8 : 5.2),
              isTop ? 4.8 : 1.8,
              Math.sin(ang) * (isTop ? 1.8 : 5.2)
            ),
            startScale: isTop ? 3.2 : 2.5,
            endScale: isTop ? 7.2 : 6.4,
            maxAge: 1.35 + Math.random() * 0.4,
            startFrame: 6,
            endFrame: 56,
            lift: 0.7,
            drag: 1.15,
            opacity: 0.58,
            hdrBoost: 1.18,
            tint,
            renderOrder: 13
          });
        }
      }
    }

    // Animate towering geyser splash column, tidal wave carpet, & impact aqua bounce light
    if (this.splashAge >= 0) {
      this.splashAge += dt;
      const gt = Math.min(1, this.splashAge / 1.18);
      const shootUp = Math.min(1, this.splashAge / 0.16);
      const easeUp = 1 - Math.pow(1 - shootUp, 3);
      const widen = 0.65 + gt * 0.72;
      this.geyserMesh.scale.set(widen, Math.max(0.05, easeUp * (1 - gt * 0.18)), widen);
      this.geyserMesh.rotation.y += dt * 3.8;
      this.geyserMat.uniforms.uOpacity.value = gt > 0.35 ? Math.max(0, 1 - (gt - 0.35) / 0.65) : 1.0;
      if (gt >= 1) this.geyserMesh.visible = false;

      const wt = Math.min(1, this.splashAge / 1.15);
      this.waveMat.uniforms.uProgress.value = 1 - Math.pow(1 - wt, 2.3);
      this.waveMat.uniforms.uOpacity.value = 1 - wt * wt;
      if (wt >= 1) this.waveMesh.visible = false;

      const lFade = Math.max(0, 1 - this.splashAge / 1.65);
      this.impactLight.intensity = 56 * lFade * lFade * (0.88 + Math.sin(t * 42) * 0.12);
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
