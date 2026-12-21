import * as THREE from 'three';
import { getValleyHeight } from './ValleyWorld';
import {
  createClothTargetTexture,
  createRockTexture,
  createScorchDecalTex,
  createWaterRippleDecalTex,
  createWoodTexture
} from '../vfx/ProceduralTextures';
import type { JutsuElement } from '../types';

interface TrainingTarget {
  id: string;
  pivot: THREE.Group;
  baseMat: THREE.MeshStandardMaterial;
  baseColor: number;
  worldPos: THREE.Vector3;
  tiltX: number;
  tiltZ: number;
  velX: number;
  velZ: number;
  scorch: number;
  wet: number;
  hitRadius: number;
}

interface GroundDecal {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

export class TrainingTargets {
  private targets: TrainingTarget[] = [];
  private decals: GroundDecal[] = [];
  private group = new THREE.Group();
  private scene: THREE.Scene;

  private woodTex: THREE.CanvasTexture;
  private clothTex: THREE.CanvasTexture;
  private rockTex: THREE.CanvasTexture;
  private scorchTex: THREE.CanvasTexture;
  private waterRippleTex: THREE.CanvasTexture;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.woodTex = createWoodTexture();
    this.clothTex = createClothTargetTexture();
    this.rockTex = createRockTexture();
    this.scorchTex = createScorchDecalTex();
    this.waterRippleTex = createWaterRippleDecalTex();

    const postSpecs: Array<[string, number, number]> = [
      ['post_left', -5.2, -5.5],
      ['post_center', 0, -7.8],
      ['post_right', 5.2, -5.5]
    ];

    for (const [id, x, z] of postSpecs) {
      const target = this.createTrainingPost(id, x, z);
      this.targets.push(target);
      this.group.add(target.pivot);
    }

    const boulderSpecs: Array<[string, number, number]> = [
      ['boulder_left', -9.2, -12.8],
      ['boulder_right', 9.0, -12.2]
    ];
    for (const [id, x, z] of boulderSpecs) {
      const target = this.createTargetBoulder(id, x, z);
      this.targets.push(target);
      this.group.add(target.pivot);
    }

    scene.add(this.group);
  }

  private createTrainingPost(id: string, x: number, z: number): TrainingTarget {
    const y = getValleyHeight(x, z);
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);

    const woodMat = new THREE.MeshStandardMaterial({
      map: this.woodTex,
      color: 0xa67c52,
      roughness: 0.85
    });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.47, 3.15, 16), woodMat);
    post.position.y = 1.57;
    post.castShadow = true;
    post.receiveShadow = true;
    pivot.add(post);

    const bandMat = new THREE.MeshStandardMaterial({
      map: this.clothTex,
      roughness: 0.78
    });
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.88, 20), bandMat);
    band.position.y = 1.98;
    band.rotation.y = -Math.PI * 0.5;
    band.castShadow = true;
    pivot.add(band);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.41, 0.41, 0.05, 16),
      new THREE.MeshStandardMaterial({ color: 0xd9b384, roughness: 0.84 })
    );
    cap.position.y = 3.16;
    pivot.add(cap);

    return {
      id,
      pivot,
      baseMat: woodMat,
      baseColor: 0xa67c52,
      worldPos: new THREE.Vector3(x, y + 1.65, z),
      tiltX: 0,
      tiltZ: 0,
      velX: 0,
      velZ: 0,
      scorch: 0,
      wet: 0,
      hitRadius: 1.5
    };
  }

  private createTargetBoulder(id: string, x: number, z: number): TrainingTarget {
    const y = getValleyHeight(x, z);
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);

    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.rockTex,
      color: 0x858c94,
      roughness: 0.9
    });
    const geo = new THREE.IcosahedronGeometry(1.45, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n = 1 + Math.sin(vx * 2.4 + vy * 1.9) * 0.14 + Math.cos(vz * 2.8) * 0.1;
      pos.setXYZ(i, vx * n, vy * n, vz * n);
    }
    geo.computeVertexNormals();
    const rock = new THREE.Mesh(geo, stoneMat);
    rock.position.y = 1.25;
    rock.scale.set(1.05, 1.3, 0.95);
    rock.castShadow = true;
    rock.receiveShadow = true;
    pivot.add(rock);

    return {
      id,
      pivot,
      baseMat: stoneMat,
      baseColor: 0x858c94,
      worldPos: new THREE.Vector3(x, y + 1.3, z),
      tiltX: 0,
      tiltZ: 0,
      velX: 0,
      velZ: 0,
      scorch: 0,
      wet: 0,
      hitRadius: 2.1
    };
  }

  public getPrimaryTargetPoint(): THREE.Vector3 {
    return this.targets[1]?.worldPos.clone() ?? new THREE.Vector3(0, 1.5, -7.8);
  }

  public getAllTargetPoints(): THREE.Vector3[] {
    return this.targets.map((t) => t.worldPos.clone());
  }

  public spawnGroundDecal(pos: THREE.Vector3, element: JutsuElement, radius: number): void {
    const gy = getValleyHeight(pos.x, pos.z) + 0.06;
    const mat = new THREE.MeshBasicMaterial({
      map: element === 'fire' ? this.scorchTex : this.waterRippleTex,
      transparent: true,
      opacity: element === 'fire' ? 0.85 : 0.72,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = Math.random() * Math.PI * 2;
    mesh.position.set(pos.x, gy, pos.z);
    this.scene.add(mesh);
    this.decals.push({ mesh, age: 0, maxAge: element === 'fire' ? 10 : 7 });
  }

  public applyJutsuImpact(
    impactPos: THREE.Vector3,
    radius: number,
    element: JutsuElement,
    impulseStrength: number
  ): THREE.Vector3[] {
    const hitPoints: THREE.Vector3[] = [];
    for (const t of this.targets) {
      const dist = t.worldPos.distanceTo(impactPos);
      if (dist <= radius + t.hitRadius) {
        const falloff = 1 - Math.min(1, dist / (radius + t.hitRadius));
        const dir = new THREE.Vector3().subVectors(t.worldPos, impactPos);
        if (dir.lengthSq() < 0.01) dir.set(0, 0, -1);
        dir.y = 0;
        dir.normalize();

        const push = impulseStrength * (0.45 + falloff * 0.75);
        t.velX += -dir.z * push;
        t.velZ += dir.x * push;

        if (element === 'fire') {
          t.scorch = Math.min(1, t.scorch + 0.58 + falloff * 0.42);
          t.wet = Math.max(0, t.wet - 0.5);
        } else {
          t.wet = Math.min(1, t.wet + 0.65 + falloff * 0.35);
          t.scorch = Math.max(0, t.scorch - 0.45);
        }
        hitPoints.push(t.worldPos.clone());
      }
    }
    return hitPoints;
  }

  public resetAll(): void {
    for (const t of this.targets) {
      t.tiltX = 0;
      t.tiltZ = 0;
      t.velX = 0;
      t.velZ = 0;
      t.scorch = 0;
      t.wet = 0;
      t.pivot.rotation.set(0, 0, 0);
      t.baseMat.color.setHex(t.baseColor);
      t.baseMat.roughness = 0.86;
      t.baseMat.emissive.setHex(0x000000);
      t.baseMat.emissiveIntensity = 0;
    }
    for (const d of this.decals) {
      this.scene.remove(d.mesh);
      (d.mesh.material as THREE.MeshBasicMaterial).dispose();
      d.mesh.geometry.dispose();
    }
    this.decals = [];
  }

  public update(dt: number): void {
    const tmpColor = new THREE.Color();
    for (const t of this.targets) {
      const springK = 14.0;
      const damp = 4.2;
      t.velX += (-springK * t.tiltX - damp * t.velX) * dt;
      t.velZ += (-springK * t.tiltZ - damp * t.velZ) * dt;
      t.tiltX = THREE.MathUtils.clamp(t.tiltX + t.velX * dt, -0.75, 0.75);
      t.tiltZ = THREE.MathUtils.clamp(t.tiltZ + t.velZ * dt, -0.75, 0.75);
      t.pivot.rotation.set(t.tiltX, 0, t.tiltZ);

      tmpColor.setHex(t.baseColor);
      if (t.scorch > 0) {
        tmpColor.lerp(new THREE.Color(0x211612), t.scorch * 0.82);
        t.baseMat.emissive.setHex(0xff5412);
        t.baseMat.emissiveIntensity = t.scorch * 0.35;
      } else if (t.wet > 0) {
        tmpColor.lerp(new THREE.Color(0x296894), t.wet * 0.45);
        t.baseMat.emissive.setHex(0x1f88cc);
        t.baseMat.emissiveIntensity = t.wet * 0.12;
      } else {
        t.baseMat.emissiveIntensity = 0;
      }
      t.baseMat.color.copy(tmpColor);
      t.baseMat.roughness = THREE.MathUtils.clamp(0.86 - t.wet * 0.62 + t.scorch * 0.1, 0.18, 0.96);
    }

    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.age += dt;
      if (d.age > d.maxAge - 2.5) {
        const fade = Math.max(0, (d.maxAge - d.age) / 2.5);
        (d.mesh.material as THREE.MeshBasicMaterial).opacity = fade * 0.8;
      }
      if (d.age >= d.maxAge) {
        this.scene.remove(d.mesh);
        (d.mesh.material as THREE.MeshBasicMaterial).dispose();
        d.mesh.geometry.dispose();
        this.decals.splice(i, 1);
      }
    }
  }
}
