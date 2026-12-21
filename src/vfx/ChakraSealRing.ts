import * as THREE from 'three';

interface ActiveSealStamp {
  group: THREE.Group;
  ringMesh: THREE.Mesh;
  kanjiMesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

export class ChakraSealRing {
  private scene: THREE.Scene;
  private textureCache = new Map<string, THREE.CanvasTexture>();
  private stamps: ActiveSealStamp[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private getSealTexture(kanji: string, colorHex: number): THREE.CanvasTexture {
    const key = `${kanji}_${colorHex}`;
    const cached = this.textureCache.get(key);
    if (cached) return cached;

    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const col = '#' + colorHex.toString(16).padStart(6, '0');

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2, size / 2);

    const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, 118);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    grad.addColorStop(0.5, `${col}38`);
    grad.addColorStop(1, `${col}00`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 118, 0, Math.PI * 2);
    ctx.fill();

    // Fūinjutsu-style dual geometric ring
    ctx.strokeStyle = col;
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, 102, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff5d6';
    ctx.beginPath();
    ctx.arc(0, 0, 86, 0, Math.PI * 2);
    ctx.stroke();

    // 4 cardinal seal ticks
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 86, Math.sin(a) * 86);
      ctx.lineTo(Math.cos(a) * 98, Math.sin(a) * 98);
      ctx.stroke();
    }

    ctx.font = `bold ${kanji.length > 1 ? 62 : 92}px "Songti SC", "Kaiti SC", "Noto Serif JP", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = col;
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#fffaf0';
    ctx.fillText(kanji, 0, 4);
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    this.textureCache.set(key, tex);
    return tex;
  }

  public spawnStamp(
    camera: THREE.PerspectiveCamera,
    kanji: string,
    colorHex: number,
    scale = 0.88,
    worldPos?: THREE.Vector3
  ): void {
    const pos = worldPos
      ? worldPos.clone()
      : camera.position
          .clone()
          .addScaledVector(new THREE.Vector3(0, -0.22, -1).normalize().applyQuaternion(camera.quaternion), 3.1);

    const group = new THREE.Group();
    group.position.copy(pos);
    group.quaternion.copy(camera.quaternion);

    const tex = this.getSealTexture(kanji, colorHex);
    const kanjiMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(scale, scale),
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      })
    );

    const ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(scale * 0.47, scale * 0.52, 36),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      })
    );

    group.add(kanjiMesh, ringMesh);
    this.scene.add(group);

    this.stamps.push({
      group,
      ringMesh,
      kanjiMesh,
      age: 0,
      maxAge: 0.58
    });
  }

  public update(dt: number): void {
    for (let i = this.stamps.length - 1; i >= 0; i--) {
      const s = this.stamps[i];
      s.age += dt;
      const t = Math.min(1, s.age / s.maxAge);

      const pop = t < 0.2 ? THREE.MathUtils.lerp(0.5, 1.12, t / 0.2) : THREE.MathUtils.lerp(1.12, 1.28, (t - 0.2) / 0.8);
      s.group.scale.setScalar(pop);
      s.ringMesh.rotation.z += dt * 4.0;

      const alpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      (s.kanjiMesh.material as THREE.MeshBasicMaterial).opacity = alpha * 0.9;
      (s.ringMesh.material as THREE.MeshBasicMaterial).opacity = alpha * 0.78;

      if (s.age >= s.maxAge) {
        this.scene.remove(s.group);
        (s.kanjiMesh.material as THREE.MeshBasicMaterial).dispose();
        (s.ringMesh.material as THREE.MeshBasicMaterial).dispose();
        s.kanjiMesh.geometry.dispose();
        s.ringMesh.geometry.dispose();
        this.stamps.splice(i, 1);
      }
    }
  }
}
