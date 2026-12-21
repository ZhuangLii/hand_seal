import * as THREE from 'three';
import { getValleyHeight } from '../world/ValleyWorld';
import { TrainingTargets } from '../world/TrainingTargets';
import { createChakraArrayTexture } from './ProceduralTextures';
import { GpuParticleSystem } from './GpuParticleSystem';
import { GokakyuEffect } from './GokakyuEffect';
import { HosenkaEffect } from './HosenkaEffect';
import { RyukaEffect } from './RyukaEffect';
import { MizurappaEffect } from './MizurappaEffect';
import { SuikodanEffect } from './SuikodanEffect';
import { SuiryudanEffect } from './SuiryudanEffect';
import { extractHorizontalFacing, type HorizontalFacingFrame } from './BouncingSparks';
import { FluidVolume3D, type FluidFireballState } from './FluidVolume3D';
import { getSharedVolumeNoise3D } from './VolumeNoise3D';
import { preloadFlipbookTextures } from './FlipbookBillows';
import type { JutsuDefinition, JutsuElement } from '../types';

interface ExpandingElement {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  spinSpeed: number;
  baseOpacity: number;
}

interface UpdatableEffect {
  update: (dt: number) => boolean;
}

export class JutsuVfxSystem {
  private scene: THREE.Scene;
  private targets: TrainingTargets;
  private gpuParticles: GpuParticleSystem;

  private fireArrayTex: THREE.CanvasTexture;
  private waterArrayTex: THREE.CanvasTexture;

  private expanding: ExpandingElement[] = [];
  private gokakyus: GokakyuEffect[] = [];
  private ryukas: RyukaEffect[] = [];
  private effects: UpdatableEffect[] = [];
  private fluidVolume: FluidVolume3D;
  private latestFluidOwner: 'gokakyu' | 'ryuka' = 'gokakyu';
  private atmosphere: 'night' | 'day' = 'night';

  public onCameraShake?: (intensity: number, fovBoost: number) => void;
  public onHitStop?: (durationSec: number) => void;
  public onFlash?: (element: JutsuElement) => void;
  public onSakugaFlash?: (durMs?: number) => void;
  public onSpeedLines?: (durMs?: number) => void;
  public onHeatPulse?: (worldPos: THREE.Vector3, radiusUv: number, strength: number) => void;
  public onHeatShockwave?: (worldPos: THREE.Vector3, strength?: number) => void;

  constructor(scene: THREE.Scene, targets: TrainingTargets) {
    this.scene = scene;
    this.targets = targets;
    this.gpuParticles = new GpuParticleSystem(scene);
    this.fireArrayTex = createChakraArrayTexture('fire');
    this.waterArrayTex = createChakraArrayTexture('water');
    // Pre-warm shared 3D pyro/hydro noise, GPU 30K-voxel fluid solver, & Navier-Stokes flipbooks at startup
    getSharedVolumeNoise3D();
    preloadFlipbookTextures();
    this.fluidVolume = new FluidVolume3D(scene);
  }

  public setAtmosphere(mode: 'night' | 'day'): void {
    this.atmosphere = mode;
    this.fluidVolume.setAmbientSmokeColor(mode === 'night' ? 0x2c66d4 : 0x5c6472);
  }

  private getCallbacks() {
    return {
      onCameraShake: this.onCameraShake,
      onHitStop: this.onHitStop,
      onFlash: this.onFlash,
      onSakugaFlash: this.onSakugaFlash,
      onSpeedLines: this.onSpeedLines,
      onHeatPulse: this.onHeatPulse,
      onHeatShockwave: this.onHeatShockwave
    };
  }

  public triggerJutsu(
    jutsu: JutsuDefinition,
    camera: THREE.PerspectiveCamera,
    castOrigin?: Partial<HorizontalFacingFrame>
  ): void {
    const frame = extractHorizontalFacing(camera, castOrigin);

    // Project a spinning Naruto Fūinjutsu chakra array on the arena floor right along the caster's facing line
    const arrayCenter = frame.originPos.clone().addScaledVector(frame.forwardXZ, 17.5);
    const groundTarget = arrayCenter.clone().setY(getValleyHeight(arrayCenter.x, arrayCenter.z) + 0.09);
    this.spawnChakraArray(groundTarget, jutsu.element, 1.0, 9.8, 1.9);

    const cb = this.getCallbacks();
    switch (jutsu.id) {
      case 'katon_gokakyu':
        this.latestFluidOwner = 'gokakyu';
        this.gokakyus.push(
          new GokakyuEffect(this.scene, this.targets, this.gpuParticles, camera, cb, castOrigin)
        );
        break;
      case 'katon_hosenka':
        this.effects.push(
          new HosenkaEffect(this.scene, this.targets, this.gpuParticles, camera, cb, this.atmosphere, castOrigin)
        );
        break;
      case 'katon_ryuka':
        this.latestFluidOwner = 'ryuka';
        this.ryukas.push(
          new RyukaEffect(this.scene, this.targets, this.gpuParticles, camera, cb, this.atmosphere, castOrigin)
        );
        break;
      case 'suiton_mizurappa':
        this.effects.push(
          new MizurappaEffect(this.scene, this.targets, this.gpuParticles, camera, cb, this.atmosphere, castOrigin)
        );
        break;
      case 'suiton_suikodan':
        this.effects.push(
          new SuikodanEffect(this.scene, this.targets, this.gpuParticles, camera, cb, this.atmosphere, castOrigin)
        );
        break;
      case 'suiton_suiryudan':
        this.effects.push(
          new SuiryudanEffect(this.scene, this.targets, this.gpuParticles, camera, cb, this.atmosphere, castOrigin)
        );
        break;
    }
  }

  private spawnChakraArray(
    pos: THREE.Vector3,
    element: JutsuElement,
    startScale: number,
    endScale: number,
    maxAge: number
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      map: element === 'fire' ? this.fireArrayTex : this.waterArrayTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.expanding.push({
      mesh,
      age: 0,
      maxAge,
      startScale,
      endScale,
      spinSpeed: element === 'fire' ? 0.95 : -0.85,
      baseOpacity: 0.92
    });
  }

  public update(dt: number, renderer: THREE.WebGLRenderer, elapsed: number): void {
    this.gpuParticles.update(dt);

    let gokakyuFluid: FluidFireballState | null = null;
    for (let i = this.gokakyus.length - 1; i >= 0; i--) {
      if (!this.gokakyus[i].update(dt)) {
        this.gokakyus.splice(i, 1);
      } else {
        const st = this.gokakyus[i].getFluidState();
        if (st && !gokakyuFluid) gokakyuFluid = st;
      }
    }

    let ryukaFluid: FluidFireballState | null = null;
    for (let i = this.ryukas.length - 1; i >= 0; i--) {
      if (!this.ryukas[i].update(dt)) {
        this.ryukas.splice(i, 1);
      } else {
        const st = this.ryukas[i].getFluidState();
        if (st && !ryukaFluid) ryukaFluid = st;
      }
    }

    for (let i = this.effects.length - 1; i >= 0; i--) {
      if (!this.effects[i].update(dt)) {
        this.effects.splice(i, 1);
      }
    }

    const activeFluidState =
      this.latestFluidOwner === 'ryuka' ? (ryukaFluid ?? gokakyuFluid) : (gokakyuFluid ?? ryukaFluid);
    this.fluidVolume.step(renderer, dt, elapsed, activeFluidState);

    for (let i = this.expanding.length - 1; i >= 0; i--) {
      const r = this.expanding[i];
      r.age += dt;
      const t = Math.min(1, r.age / r.maxAge);
      const easeOut = 1 - Math.pow(1 - t, 3);
      r.mesh.scale.setScalar(THREE.MathUtils.lerp(r.startScale, r.endScale, easeOut));
      if (r.spinSpeed !== 0) {
        r.mesh.rotation.z += r.spinSpeed * dt;
      }
      const fadeIn = Math.min(1, t * 6);
      const fadeOut = 1 - Math.pow(t, 2);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = r.baseOpacity * fadeIn * fadeOut;

      if (r.age >= r.maxAge) {
        this.scene.remove(r.mesh);
        (r.mesh.material as THREE.MeshBasicMaterial).dispose();
        r.mesh.geometry.dispose();
        this.expanding.splice(i, 1);
      }
    }
  }
}
