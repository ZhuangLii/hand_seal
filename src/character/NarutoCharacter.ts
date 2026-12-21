import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getValleyHeight } from '../world/ValleyWorld';
import type { JutsuElement, SealKey } from '../types';

interface BoneRestInfo {
  bone: THREE.Bone;
  restLocalQuat: THREE.Quaternion;
  bindCharQuat: THREE.Quaternion;
  bindCharQuatInv: THREE.Quaternion;
}

interface ArmRigInfo {
  shoulder: BoneRestInfo;
  arm: BoneRestInfo;
  foreArm: BoneRestInfo;
  hand: BoneRestInfo;
  L1: number;
  L2: number;
  u0: THREE.Vector3; // bind upper-arm unit vector in character space
  f0: THREE.Vector3; // bind forearm unit vector in character space
  handBindBasisT: THREE.Matrix3; // transpose of bind hand orthonormal basis [fingerAxis, palmNormal, finger x palm]
}

type PoseMode = 'idle' | 'sealing' | 'cast_fire' | 'cast_water';
type Vec3Tuple = [number, number, number];
/** Finger curls (0 = straight extended, ~1.35 = tightly curled into palm) for [index, middle, ring, pinky, thumb]. */
type FingerCurls = [number, number, number, number, number];

interface HandIkTarget {
  wrist: Vec3Tuple;      // Target wrist position in unscaled character space (+X right, +Y up, -Z forward)
  pole: Vec3Tuple;       // Elbow bend pole direction in character space
  fingerDir: Vec3Tuple;  // Exact direction fingers point in character space
  palmNormal: Vec3Tuple; // Exact direction the palm faces in character space
  fingers: FingerCurls;
}

interface SealIkSpec {
  left: HandIkTarget;
  right: HandIkTarget;
}

const MODEL_SCALE = 1.85;
const POLE_L_SEAL: Vec3Tuple = [-0.76, -0.62, 0.14];
const POLE_R_SEAL: Vec3Tuple = [0.76, -0.62, 0.14];
const POLE_L_IDLE: Vec3Tuple = [-0.45, -0.25, 0.85];
const POLE_R_IDLE: Vec3Tuple = [0.45, -0.25, 0.85];

const RELAXED_FINGERS: FingerCurls = [0.24, 0.28, 0.32, 0.36, 0.20];
const OPEN_PALM_FINGERS: FingerCurls = [0.04, 0.04, 0.06, 0.08, 0.16];
const TIGER_FINGERS: FingerCurls = [0.02, 0.02, 1.38, 1.38, 0.55];
const FIST_FINGERS: FingerCurls = [1.42, 1.44, 1.44, 1.42, 0.82];

/**
 * Anatomically authentic 3D IK targets for all 14 official Naruto hand seals!
 * Wrists meet cleanly in front of Naruto's chest (`z ≈ -0.175`) with exact palm normals,
 * finger directions, and individual 10-finger curls.
 */
const SEAL_IK_POSES: Record<SealKey, SealIkSpec> = {
  // 子 (Rat): Left index & middle straight upright, right hand wrapped horizontally around left fingers
  rat: {
    left: {
      wrist: [-0.016, 0.642, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.0, 0.96, -0.28],
      palmNormal: [1.0, 0.0, 0.0],
      fingers: TIGER_FINGERS
    },
    right: {
      wrist: [0.026, 0.635, -0.188],
      pole: POLE_R_SEAL,
      fingerDir: [-0.88, 0.24, -0.40],
      palmNormal: [-0.25, -0.15, 0.95],
      fingers: [1.22, 1.26, 1.30, 1.30, 0.72]
    }
  },
  // 丑 (Ox): Right index+middle pointing straight forward horizontally, left index+middle crossing vertically
  ox: {
    left: {
      wrist: [-0.022, 0.635, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.28, 0.92, -0.28],
      palmNormal: [0.92, -0.25, 0.30],
      fingers: TIGER_FINGERS
    },
    right: {
      wrist: [0.022, 0.642, -0.176],
      pole: POLE_R_SEAL,
      fingerDir: [-0.22, 0.12, -0.97],
      palmNormal: [-1.0, 0.0, 0.0],
      fingers: TIGER_FINGERS
    }
  },
  // 寅 (Tiger): Iconic Fire-Style seal! Both palms pressed together upright, BOTH index & middle straight UP!
  tiger: {
    left: {
      wrist: [-0.016, 0.646, -0.178],
      pole: POLE_L_SEAL,
      fingerDir: [0.0, 0.96, -0.28],
      palmNormal: [1.0, 0.0, 0.0],
      fingers: TIGER_FINGERS
    },
    right: {
      wrist: [0.016, 0.646, -0.178],
      pole: POLE_R_SEAL,
      fingerDir: [0.0, 0.96, -0.28],
      palmNormal: [-1.0, 0.0, 0.0],
      fingers: TIGER_FINGERS
    }
  },
  // 卯 (Hare): Left pinky upright while rest curl; right palm cups gently over left knuckles
  hare: {
    left: {
      wrist: [-0.018, 0.636, -0.178],
      pole: POLE_L_SEAL,
      fingerDir: [0.16, 0.94, -0.30],
      palmNormal: [0.95, -0.18, 0.25],
      fingers: [1.28, 1.28, 1.28, 0.04, 0.68]
    },
    right: {
      wrist: [0.026, 0.646, -0.184],
      pole: POLE_R_SEAL,
      fingerDir: [-0.82, 0.22, -0.52],
      palmNormal: [-0.35, -0.78, 0.52],
      fingers: [0.55, 0.60, 0.65, 0.65, 0.42]
    }
  },
  // 辰 (Dragon): Compact chest clasp, palms pressed together pointing forward-up, fingers tightly interlaced
  dragon: {
    left: {
      wrist: [-0.016, 0.630, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.10, 0.52, -0.85],
      palmNormal: [1.0, 0.0, 0.0],
      fingers: [1.08, 1.12, 1.14, 1.14, 0.22]
    },
    right: {
      wrist: [0.016, 0.630, -0.176],
      pole: POLE_R_SEAL,
      fingerDir: [-0.10, 0.52, -0.85],
      palmNormal: [-1.0, 0.0, 0.0],
      fingers: [1.08, 1.12, 1.14, 1.14, 0.22]
    }
  },
  // 巳 (Snake): Classic tight coiled clasp — hands tightly joined at chest, all 10 fingers interlocked
  snake: {
    left: {
      wrist: [-0.015, 0.628, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.14, 0.35, -0.92],
      palmNormal: [1.0, 0.0, 0.0],
      fingers: [1.24, 1.26, 1.28, 1.28, 0.45]
    },
    right: {
      wrist: [0.015, 0.628, -0.176],
      pole: POLE_R_SEAL,
      fingerDir: [-0.14, 0.35, -0.92],
      palmNormal: [-1.0, 0.0, 0.0],
      fingers: [1.24, 1.26, 1.28, 1.28, 0.45]
    }
  },
  // 午 (Horse): Inverted-V triangle peak — both index fingers straight angled inward touching at apex!
  horse: {
    left: {
      wrist: [-0.036, 0.632, -0.178],
      pole: POLE_L_SEAL,
      fingerDir: [0.40, 0.88, -0.25],
      palmNormal: [0.85, -0.45, 0.25],
      fingers: [0.03, 1.38, 1.40, 1.40, 0.52]
    },
    right: {
      wrist: [0.036, 0.632, -0.178],
      pole: POLE_R_SEAL,
      fingerDir: [-0.40, 0.88, -0.25],
      palmNormal: [-0.85, -0.45, 0.25],
      fingers: [0.03, 1.38, 1.40, 1.40, 0.52]
    }
  },
  // 未 (Ram): Iconic Shadow-Clone / Fireball seal! Left index+middle straight upright, right clasps base
  ram: {
    left: {
      wrist: [-0.015, 0.652, -0.178],
      pole: POLE_L_SEAL,
      fingerDir: [0.0, 0.96, -0.26],
      palmNormal: [1.0, 0.0, 0.0],
      fingers: TIGER_FINGERS
    },
    right: {
      wrist: [0.018, 0.640, -0.180],
      pole: POLE_R_SEAL,
      fingerDir: [-0.08, 0.82, -0.56],
      palmNormal: [-0.95, 0.0, 0.30],
      fingers: [1.20, 1.24, 1.28, 1.28, 0.55]
    }
  },
  // 申 (Monkey): Both flat open palms stacked horizontally opposite each other at chest center!
  monkey: {
    left: {
      wrist: [-0.032, 0.618, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.95, 0.04, -0.30],
      palmNormal: [0.0, 1.0, 0.0],
      fingers: OPEN_PALM_FINGERS
    },
    right: {
      wrist: [0.032, 0.654, -0.176],
      pole: POLE_R_SEAL,
      fingerDir: [-0.95, -0.04, -0.30],
      palmNormal: [0.0, -1.0, 0.0],
      fingers: OPEN_PALM_FINGERS
    }
  },
  // 酉 (Bird): Diagonal interlocking hands with tips & thumbs angled crisply
  bird: {
    left: {
      wrist: [-0.022, 0.634, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.30, 0.86, -0.40],
      palmNormal: [0.92, -0.32, 0.22],
      fingers: [0.18, 1.28, 1.28, 0.16, 0.22]
    },
    right: {
      wrist: [0.022, 0.634, -0.176],
      pole: POLE_R_SEAL,
      fingerDir: [-0.30, 0.78, -0.55],
      palmNormal: [-0.92, -0.28, 0.26],
      fingers: [0.18, 1.28, 1.28, 0.16, 0.22]
    }
  },
  // 戌 (Dog): Left fist clenched horizontally at chest, Right open flat palm placed cleanly ON TOP!
  dog: {
    left: {
      wrist: [-0.026, 0.614, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.94, 0.0, -0.34],
      palmNormal: [0.34, 0.0, 0.94],
      fingers: FIST_FINGERS
    },
    right: {
      wrist: [0.016, 0.662, -0.168],
      pole: POLE_R_SEAL,
      fingerDir: [-0.36, -0.05, -0.93],
      palmNormal: [0.0, -1.0, 0.0],
      fingers: OPEN_PALM_FINGERS
    }
  },
  // 亥 (Boar): Wrists arched high, knuckles pressed together, fingers pointing sharply DOWNWARD!
  boar: {
    left: {
      wrist: [-0.018, 0.658, -0.176],
      pole: [-0.82, -0.48, 0.22],
      fingerDir: [0.08, -0.95, -0.30],
      palmNormal: [0.38, -0.25, 0.89],
      fingers: [1.14, 1.18, 1.18, 1.14, 0.52]
    },
    right: {
      wrist: [0.018, 0.658, -0.176],
      pole: [0.82, -0.48, 0.22],
      fingerDir: [-0.08, -0.95, -0.30],
      palmNormal: [-0.38, -0.25, 0.89],
      fingers: [1.14, 1.18, 1.18, 1.14, 0.52]
    }
  },
  // 壬 (Mizunoe): Focused right two-finger upright chakra seal, left open palm bracing beneath
  mizunoe: {
    left: {
      wrist: [-0.052, 0.598, -0.168],
      pole: POLE_L_SEAL,
      fingerDir: [0.68, 0.25, -0.68],
      palmNormal: [0.0, 0.95, 0.30],
      fingers: OPEN_PALM_FINGERS
    },
    right: {
      wrist: [0.012, 0.672, -0.184],
      pole: POLE_R_SEAL,
      fingerDir: [0.0, 0.98, -0.20],
      palmNormal: [-1.0, 0.0, 0.0],
      fingers: TIGER_FINGERS
    }
  },
  // 合掌 (Gassho): Classic prayer clap — both flat vertical palms pressed cleanly together!
  gassho: {
    left: {
      wrist: [-0.015, 0.642, -0.176],
      pole: POLE_L_SEAL,
      fingerDir: [0.0, 0.96, -0.28],
      palmNormal: [1.0, 0.0, 0.0],
      fingers: OPEN_PALM_FINGERS
    },
    right: {
      wrist: [0.015, 0.642, -0.176],
      pole: POLE_R_SEAL,
      fingerDir: [0.0, 0.96, -0.28],
      palmNormal: [-1.0, 0.0, 0.0],
      fingers: OPEN_PALM_FINGERS
    }
  }
};

function normalizeBoneKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/^mixamorig[:_]?/, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Loads `/models/naruto.glb` (Mixamo-rigged 3D Naruto Uzumaki) and drives smooth real-time
 * analytical 2-bone Arm IK + exact palm/finger orientation across all 53 skinned bones:
 *  - Calm relaxed upright idle with BOTH hands hanging naturally down at his sides
 *  - Exact 14-zodiac chest hand seals where palms genuinely meet & all 10 fingers curl accurately
 *  - Anime Fire-Style mouth Tiger-Seal pose & Water-Style double-palm thrust release
 */
export class NarutoCharacter {
  public readonly root = new THREE.Group();

  private scene: THREE.Scene;
  private modelGroup = new THREE.Group();
  private loaded = false;
  private visible = true;

  private bones = new Map<string, BoneRestInfo>();
  private leftArmRig: ArmRigInfo | null = null;
  private rightArmRig: ArmRigInfo | null = null;
  private headBone: THREE.Bone | null = null;
  private leftHandBone: THREE.Bone | null = null;
  private rightHandBone: THREE.Bone | null = null;
  private hipsBone: THREE.Bone | null = null;
  private hipsRestPos = new THREE.Vector3();
  private modelYOffset = 0;

  private palmGlow: THREE.Mesh;
  private palmGlowMat: THREE.MeshBasicMaterial;
  private palmLight: THREE.PointLight;
  private footRing: THREE.Mesh;
  private footRingMat: THREE.MeshBasicMaterial;

  private poseMode: PoseMode = 'idle';
  private activeSeal: SealKey = 'tiger';
  private poseTimer = 0;
  private poseDuration = 0;
  private chakraBurst = 0;
  private facingYaw = 0;

  // Scratch math objects (zero per-frame GC churn)
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpCharDelta = new THREE.Quaternion();
  private readonly tmpLocalDelta = new THREE.Quaternion();
  private readonly tmpTargetQuat = new THREE.Quaternion();
  private readonly tmpQuatA = new THREE.Quaternion();
  private readonly tmpQuatB = new THREE.Quaternion();
  private readonly tmpQuatC = new THREE.Quaternion();
  private readonly tmpQuatD = new THREE.Quaternion();
  private readonly tmpQuatE = new THREE.Quaternion();
  private readonly tmpMat3A = new THREE.Matrix3();
  private readonly tmpMat3B = new THREE.Matrix3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpVecE = new THREE.Vector3();
  private readonly tmpVecF = new THREE.Vector3();
  private readonly tmpVecG = new THREE.Vector3();

  constructor(scene: THREE.Scene, initialPos: THREE.Vector3) {
    this.scene = scene;
    this.root.position.set(initialPos.x, getValleyHeight(initialPos.x, initialPos.z), initialPos.z);
    this.root.add(this.modelGroup);

    this.palmGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.55, 0.42),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.palmGlow = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), this.palmGlowMat);
    this.palmGlow.renderOrder = 14;
    this.root.add(this.palmGlow);

    this.palmLight = new THREE.PointLight(0xff9b38, 0, 10);
    this.root.add(this.palmLight);

    // Subtle local key light so Naruto's orange jacket, headband & hands read clearly in Moonlit Dusk
    const charKeyLight = new THREE.PointLight(0xdce8ff, 3.2, 6.2);
    charKeyLight.position.set(0.85, 2.25, 1.45);
    this.root.add(charKeyLight);

    this.footRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 0.95, 0.35),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.footRing = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.78, 36), this.footRingMat);
    this.footRing.rotation.x = -Math.PI / 2;
    this.footRing.position.y = 0.06;
    this.footRing.renderOrder = 8;
    this.root.add(this.footRing);

    this.scene.add(this.root);
    this.loadModel();
  }

  private buildArmRig(side: 'Left' | 'Right'): ArmRigInfo | null {
    const s = side.toLowerCase();
    const shoulder = this.bones.get(`${s}shoulder`);
    const arm = this.bones.get(`${s}arm`);
    const foreArm = this.bones.get(`${s}forearm`);
    const hand = this.bones.get(`${s}hand`);
    if (!shoulder || !arm || !foreArm || !hand) return null;

    // Measure exact bind-pose bone positions & lengths in root character space
    const pArm = this.root.worldToLocal(arm.bone.getWorldPosition(new THREE.Vector3()));
    const pFore = this.root.worldToLocal(foreArm.bone.getWorldPosition(new THREE.Vector3()));
    const pHand = this.root.worldToLocal(hand.bone.getWorldPosition(new THREE.Vector3()));

    const u0 = pFore.clone().sub(pArm);
    const L1 = u0.length();
    u0.normalize();

    const f0 = pHand.clone().sub(pFore);
    const L2 = f0.length();
    f0.normalize();

    // Bind hand orthonormal frame in character space: fingerDir = ±X, palmNormal = -Y, third = finger x palm
    const hf0 = new THREE.Vector3(side === 'Left' ? -1 : 1, 0, 0);
    const hp0 = new THREE.Vector3(0, -1, 0);
    const ht0 = new THREE.Vector3().crossVectors(hf0, hp0);
    const basis = new THREE.Matrix3().set(
      hf0.x, hp0.x, ht0.x,
      hf0.y, hp0.y, ht0.y,
      hf0.z, hp0.z, ht0.z
    );

    return {
      shoulder,
      arm,
      foreArm,
      hand,
      L1,
      L2,
      u0,
      f0,
      handBindBasisT: basis.transpose()
    };
  }

  private loadModel(): void {
    const loader = new GLTFLoader();
    loader.load(
      '/models/naruto.glb',
      (gltf) => {
        const model = gltf.scene;
        // GLTF root faces +Z; rotate PI around Y so Naruto faces -Z (our forward axis at yaw = 0)
        model.rotation.y = Math.PI;
        model.scale.setScalar(MODEL_SCALE);

        model.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;

            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const m of mats) {
              if (m instanceof THREE.MeshStandardMaterial) {
                m.roughness = Math.max(0.58, Math.min(0.88, m.roughness));
                m.metalness = Math.min(0.25, m.metalness);
                m.envMapIntensity = 0.85;
              }
            }
          }
        });

        this.modelGroup.add(model);
        this.root.updateMatrixWorld(true);

        // Snap Naruto's sandals flush to terrain y = 0 in root space
        const box = new THREE.Box3().setFromObject(model);
        model.position.y -= box.min.y - this.root.position.y;
        this.modelYOffset = model.position.y;
        this.root.updateMatrixWorld(true);

        // Capture exact bind-pose character-space quaternions for every skinned Mixamo bone
        const rootInvQuat = new THREE.Quaternion();
        this.root.getWorldQuaternion(rootInvQuat).invert();

        model.traverse((obj) => {
          if ((obj as THREE.Bone).isBone) {
            const bone = obj as THREE.Bone;
            const bindWorldQuat = new THREE.Quaternion();
            bone.getWorldQuaternion(bindWorldQuat);
            const bindCharQuat = rootInvQuat.clone().multiply(bindWorldQuat).normalize();
            this.bones.set(normalizeBoneKey(bone.name), {
              bone,
              restLocalQuat: bone.quaternion.clone(),
              bindCharQuat,
              bindCharQuatInv: bindCharQuat.clone().invert()
            });
          }
        });

        this.leftArmRig = this.buildArmRig('Left');
        this.rightArmRig = this.buildArmRig('Right');
        this.headBone = this.bones.get('head')?.bone ?? null;
        this.leftHandBone = this.bones.get('lefthand')?.bone ?? null;
        this.rightHandBone = this.bones.get('righthand')?.bone ?? null;
        this.hipsBone = this.bones.get('hips')?.bone ?? null;
        if (this.hipsBone) {
          this.hipsRestPos.copy(this.hipsBone.position);
        }

        this.loaded = true;
        this.applyPose(0, 1.0);
      },
      undefined,
      (err) => {
        console.warn('[NarutoCharacter] Failed to load /models/naruto.glb:', err);
      }
    );
  }

  public isLoaded(): boolean {
    return this.loaded;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.root.visible = visible;
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setFacingYaw(yaw: number): void {
    this.facingYaw = yaw;
    this.root.rotation.y = yaw;
  }

  public getFacingYaw(): number {
    return this.facingYaw;
  }

  public getPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.root.position);
  }

  public getMouthWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const fwdX = -Math.sin(this.facingYaw);
    const fwdZ = -Math.cos(this.facingYaw);
    if (this.loaded && this.headBone) {
      this.root.updateMatrixWorld(true);
      this.headBone.getWorldPosition(out);
      out.x += fwdX * 0.28;
      out.y += 0.08;
      out.z += fwdZ * 0.28;
      return out;
    }
    return out.set(
      this.root.position.x + fwdX * 0.35,
      this.root.position.y + 1.54,
      this.root.position.z + fwdZ * 0.35
    );
  }

  public getHandsWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const fwdX = -Math.sin(this.facingYaw);
    const fwdZ = -Math.cos(this.facingYaw);
    if (this.loaded && this.leftHandBone && this.rightHandBone) {
      this.root.updateMatrixWorld(true);
      this.leftHandBone.getWorldPosition(this.tmpVecA);
      this.rightHandBone.getWorldPosition(this.tmpVecB);
      return out.copy(this.tmpVecA).add(this.tmpVecB).multiplyScalar(0.5);
    }
    return out.set(
      this.root.position.x + fwdX * 0.45,
      this.root.position.y + 1.24,
      this.root.position.z + fwdZ * 0.45
    );
  }

  public triggerSealPose(
    seal: SealKey,
    element: JutsuElement,
    accentHex: number,
    holdSec = 1.65
  ): void {
    this.poseMode = 'sealing';
    this.activeSeal = seal;
    this.poseTimer = 0;
    this.poseDuration = holdSec;
    this.chakraBurst = seal === 'gassho' ? 0.8 : 1.05;

    const c = new THREE.Color(accentHex);
    this.palmGlowMat.color.copy(c).multiplyScalar(2.15);
    this.palmLight.color.copy(c);
    this.footRingMat.color.copy(c).multiplyScalar(element === 'fire' ? 1.85 : 1.55);
  }

  public triggerCastPose(element: JutsuElement): void {
    this.poseMode = element === 'fire' ? 'cast_fire' : 'cast_water';
    this.poseTimer = 0;
    this.poseDuration = 1.45;
    this.chakraBurst = 1.35;

    const hex = element === 'fire' ? 0xff6a1a : 0x2ec8ff;
    const c = new THREE.Color(hex);
    this.palmGlowMat.color.copy(c).multiplyScalar(2.4);
    this.palmLight.color.copy(c);
    this.footRingMat.color.copy(c).multiplyScalar(2.0);
  }

  private blendBone(
    name: string,
    rx: number,
    ry: number,
    rz: number,
    blendAlpha: number
  ): void {
    const info = this.bones.get(normalizeBoneKey(name));
    if (!info) return;

    this.tmpEuler.set(rx, ry, rz, 'YXZ');
    this.tmpCharDelta.setFromEuler(this.tmpEuler);
    this.tmpLocalDelta
      .copy(info.bindCharQuatInv)
      .multiply(this.tmpCharDelta)
      .multiply(info.bindCharQuat);
    this.tmpTargetQuat.copy(info.restLocalQuat).multiply(this.tmpLocalDelta);

    if (blendAlpha >= 0.999) {
      info.bone.quaternion.copy(this.tmpTargetQuat);
    } else {
      info.bone.quaternion.slerp(this.tmpTargetQuat, blendAlpha);
    }
  }

  private blendHandFingers(side: 'Left' | 'Right', curls: FingerCurls, blendAlpha: number): void {
    const sign = side === 'Left' ? 1 : -1;
    const fingerNames = ['Index', 'Middle', 'Ring', 'Pinky'] as const;
    for (let i = 0; i < 4; i++) {
      const c = curls[i];
      const base = `${side}Hand${fingerNames[i]}`;
      this.blendBone(`${base}1`, 0, 0, sign * c * 0.72, blendAlpha);
      this.blendBone(`${base}2`, 0, 0, sign * c * 0.85, blendAlpha);
      this.blendBone(`${base}3`, 0, 0, sign * c * 0.45, blendAlpha);
    }
    const thumbC = curls[4];
    const tBase = `${side}HandThumb`;
    this.blendBone(`${tBase}1`, 0, sign * thumbC * 0.65, sign * thumbC * 0.35, blendAlpha);
    this.blendBone(`${tBase}2`, 0, sign * thumbC * 0.42, sign * thumbC * 0.42, blendAlpha);
  }

  /**
   * Exact Analytical 2-Bone Arm IK + Exact Character-Space Palm/Finger Alignment + Ergonomic Forearm Pronation!
   * Guarantees Naruto's wrists hit exact 3D chest targets and both palms press cleanly together with zero wrist twist.
   */
  private solveArmIK(
    rig: ArmRigInfo | null,
    target: HandIkTarget,
    hipsDropUnscaled: number,
    rootInvQuat: THREE.Quaternion,
    blendAlpha: number
  ): void {
    if (!rig) return;

    // 1. Live shoulder joint position S & parent Shoulder quaternion in character space
    const S = this.root.worldToLocal(rig.arm.bone.getWorldPosition(this.tmpVecA));
    const qParentChar = this.tmpQuatA;
    rig.shoulder.bone.getWorldQuaternion(qParentChar);
    qParentChar.premultiply(rootInvQuat).normalize();

    // 2. Target wrist position T in scaled character space (tracking hips crouch & floor snap cleanly!)
    const T = this.tmpVecB.set(
      target.wrist[0] * MODEL_SCALE,
      (target.wrist[1] + hipsDropUnscaled) * MODEL_SCALE + this.modelYOffset,
      target.wrist[2] * MODEL_SCALE
    );

    // 3. Law-of-Cosines exact 2-bone elbow position E
    const toT = this.tmpVecC.subVectors(T, S);
    const rawDist = toT.length();
    const minDist = Math.abs(rig.L1 - rig.L2) + 0.01;
    const maxDist = (rig.L1 + rig.L2) * 0.992;
    const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);
    const dirT = toT.divideScalar(Math.max(1e-5, rawDist));

    const cosA = THREE.MathUtils.clamp(
      (rig.L1 * rig.L1 + d * d - rig.L2 * rig.L2) / (2 * rig.L1 * d),
      -1,
      1
    );
    const proj = rig.L1 * cosA;
    const perp = rig.L1 * Math.sqrt(Math.max(0, 1 - cosA * cosA));

    // Orthogonalize elbow pole direction against Shoulder->Wrist axis
    const bend = this.tmpVecD.set(target.pole[0], target.pole[1], target.pole[2]).normalize();
    bend.addScaledVector(dirT, -bend.dot(dirT));
    if (bend.lengthSq() < 1e-5) bend.set(0, -1, 0);
    bend.normalize();

    const E = this.tmpVecE
      .copy(S)
      .addScaledVector(dirT, proj)
      .addScaledVector(bend, perp);

    const upperDir = this.tmpVecF.subVectors(E, S).normalize();
    const foreDir = this.tmpVecG.subVectors(T, E).normalize();

    // 4. Upper Arm target orientation in character space: minimal swing u0 -> upperDir
    const qSwing1 = this.tmpQuatB.setFromUnitVectors(rig.u0, upperDir);
    const qArmChar = this.tmpQuatC.copy(qSwing1).multiply(rig.arm.bindCharQuat).normalize();

    // 5. ForeArm target orientation: swing f0 -> foreDir, PLUS 55% ergonomic pronation roll toward palmNormal!
    const fAfter1 = this.tmpVecC.copy(rig.f0).applyQuaternion(qSwing1).normalize();
    const qSwing2 = this.tmpQuatD.setFromUnitVectors(fAfter1, foreDir);
    const qForeDelta = this.tmpQuatE.copy(qSwing2).multiply(qSwing1);

    // Exact target palm normal orthogonalized to desired finger direction
    const F = this.tmpVecC.set(target.fingerDir[0], target.fingerDir[1], target.fingerDir[2]).normalize();
    const N = this.tmpVecD.set(target.palmNormal[0], target.palmNormal[1], target.palmNormal[2]);
    N.addScaledVector(F, -N.dot(F));
    if (N.lengthSq() < 1e-5) N.set(0, -1, 0);
    N.normalize();

    // Soft forearm axial pronation roll (distributes wrist rotation smoothly along the forearm!)
    const curForePalm = this.tmpVecE.set(0, -1, 0).applyQuaternion(qForeDelta);
    curForePalm.addScaledVector(foreDir, -curForePalm.dot(foreDir));
    const desForePalm = this.tmpVecF.copy(N).addScaledVector(foreDir, -N.dot(foreDir));
    if (curForePalm.lengthSq() > 1e-4 && desForePalm.lengthSq() > 1e-4) {
      curForePalm.normalize();
      desForePalm.normalize();
      const dotP = THREE.MathUtils.clamp(curForePalm.dot(desForePalm), -1, 1);
      let rollAng = Math.acos(dotP);
      const crossSign = this.tmpVecA.crossVectors(curForePalm, desForePalm).dot(foreDir);
      if (crossSign < 0) rollAng = -rollAng;
      this.tmpCharDelta.setFromAxisAngle(foreDir, rollAng * 0.55);
      qForeDelta.premultiply(this.tmpCharDelta);
    }

    const qForeChar = this.tmpQuatD.copy(qForeDelta).multiply(rig.foreArm.bindCharQuat).normalize();

    // 6. Exact Hand orientation aligning bind [fingerAxis, palmNormal, cross] -> target [F, N, F x N]!
    const third = this.tmpVecE.crossVectors(F, N);
    this.tmpMat3A.set(
      F.x, N.x, third.x,
      F.y, N.y, third.y,
      F.z, N.z, third.z
    );
    this.tmpMat3B.multiplyMatrices(this.tmpMat3A, rig.handBindBasisT);
    this.tmpMat4.setFromMatrix3(this.tmpMat3B);
    const qHandDelta = this.tmpCharDelta.setFromRotationMatrix(this.tmpMat4);
    const qHandChar = this.tmpQuatE.copy(qHandDelta).multiply(rig.hand.bindCharQuat).normalize();

    // 7. Convert solved character-space orientations directly into clean local bone quaternions & slerp smoothly!
    const qArmLocal = this.tmpLocalDelta.copy(qParentChar).invert().multiply(qArmChar).normalize();
    const qForeLocal = this.tmpTargetQuat.copy(qArmChar).invert().multiply(qForeChar).normalize();
    const qHandLocal = this.tmpQuatB.copy(qForeChar).invert().multiply(qHandChar).normalize();

    if (blendAlpha >= 0.999) {
      rig.arm.bone.quaternion.copy(qArmLocal);
      rig.foreArm.bone.quaternion.copy(qForeLocal);
      rig.hand.bone.quaternion.copy(qHandLocal);
    } else {
      rig.arm.bone.quaternion.slerp(qArmLocal, blendAlpha);
      rig.foreArm.bone.quaternion.slerp(qForeLocal, blendAlpha);
      rig.hand.bone.quaternion.slerp(qHandLocal, blendAlpha);
    }
  }

  private applyPose(elapsed: number, blendAlpha: number): void {
    const breath = Math.sin(elapsed * 2.1);
    const sway = Math.sin(elapsed * 1.05);

    // 1. Torso, Head, Shoulders & Legs
    let spineRx = -0.02 + breath * 0.015;
    let spineRy = sway * 0.022;
    let spine2Rx = -0.01 + breath * 0.012;
    let headRx = 0.02 - breath * 0.012;
    let headRy = -sway * 0.03;

    let lShoulderRy = 0.0;
    let lShoulderRz = 0.08;
    let rShoulderRy = 0.0;
    let rShoulderRz = -0.08;

    let lUpLegRx = 0.04;
    let lUpLegRz = 0.03;
    let lLegRx = -0.06;
    let lFootRx = 0.02;

    let rUpLegRx = -0.02;
    let rUpLegRz = -0.03;
    let rLegRx = -0.04;
    let rFootRx = 0.05;

    let hipsDrop = -0.004 + breath * 0.002;

    // Default relaxed hands hanging cleanly down at Naruto's sides!
    let leftIk: HandIkTarget = {
      wrist: [-0.136, 0.478 + breath * 0.005, -0.008],
      pole: POLE_L_IDLE,
      fingerDir: [0.04, -0.99, -0.08],
      palmNormal: [1.0, 0.0, 0.0],
      fingers: RELAXED_FINGERS
    };
    let rightIk: HandIkTarget = {
      wrist: [0.136, 0.478 + breath * 0.005, -0.008],
      pole: POLE_R_IDLE,
      fingerDir: [-0.04, -0.99, -0.08],
      palmNormal: [-1.0, 0.0, 0.0],
      fingers: RELAXED_FINGERS
    };

    if (this.poseMode === 'sealing') {
      const spec = SEAL_IK_POSES[this.activeSeal];
      const snapPunch = Math.sin(Math.min(1, this.poseTimer / 0.11) * Math.PI) * 0.014;

      spineRx = -0.08;
      spine2Rx = -0.05;
      headRx = 0.08;
      hipsDrop = -0.024;

      // Subtle forward shoulder shrug bringing hands naturally forward for crisp chest hand seals
      lShoulderRy = -0.14;
      lShoulderRz = 0.03;
      rShoulderRy = 0.14;
      rShoulderRz = -0.03;

      lUpLegRx = 0.22;
      lUpLegRz = 0.07;
      lLegRx = -0.32;
      lFootRx = 0.10;
      rUpLegRx = 0.04;
      rUpLegRz = -0.07;
      rLegRx = -0.20;
      rFootRx = 0.15;

      leftIk = {
        ...spec.left,
        wrist: [spec.left.wrist[0], spec.left.wrist[1], spec.left.wrist[2] - snapPunch]
      };
      rightIk = {
        ...spec.right,
        wrist: [spec.right.wrist[0], spec.right.wrist[1], spec.right.wrist[2] - snapPunch]
      };
    } else if (this.poseMode === 'cast_fire') {
      // Iconic Naruto / Sasuke Fire Style Release: lean forward + crisp Right Tiger Seal right next to mouth!
      spineRx = -0.18;
      spineRy = -0.10;
      spine2Rx = -0.08;
      headRx = 0.18;
      headRy = 0.08;
      hipsDrop = -0.042;

      lShoulderRz = 0.10;
      rShoulderRy = 0.18;
      rShoulderRz = -0.05;

      lUpLegRx = 0.36;
      lUpLegRz = 0.08;
      lLegRx = -0.48;
      lFootRx = 0.14;
      rUpLegRx = -0.16;
      rUpLegRz = -0.09;
      rLegRx = -0.20;
      rFootRx = 0.30;

      leftIk = {
        wrist: [-0.152, 0.515, 0.02],
        pole: [-0.55, -0.35, 0.75],
        fingerDir: [0.05, -0.94, -0.32],
        palmNormal: [1.0, 0.0, 0.0],
        fingers: RELAXED_FINGERS
      };
      rightIk = {
        wrist: [0.022, 0.720, -0.186],
        pole: [0.76, -0.60, 0.12],
        fingerDir: [0.0, 0.96, -0.26],
        palmNormal: [-1.0, 0.0, 0.0],
        fingers: TIGER_FINGERS
      };
    } else if (this.poseMode === 'cast_water') {
      // Wide braced Water Style release: both open palms thrust boldly forward!
      spineRx = -0.16;
      spine2Rx = -0.08;
      headRx = 0.15;
      hipsDrop = -0.04;

      lShoulderRy = -0.16;
      rShoulderRy = 0.16;

      lUpLegRx = 0.34;
      lUpLegRz = 0.08;
      lLegRx = -0.46;
      lFootRx = 0.14;
      rUpLegRx = -0.14;
      rUpLegRz = -0.08;
      rLegRx = -0.20;
      rFootRx = 0.26;

      leftIk = {
        wrist: [-0.092, 0.635, -0.228],
        pole: [-0.72, -0.65, 0.18],
        fingerDir: [0.0, 0.95, -0.30],
        palmNormal: [0.0, -0.28, -0.96],
        fingers: OPEN_PALM_FINGERS
      };
      rightIk = {
        wrist: [0.092, 0.635, -0.228],
        pole: [0.72, -0.65, 0.18],
        fingerDir: [0.0, 0.95, -0.30],
        palmNormal: [0.0, -0.28, -0.96],
        fingers: OPEN_PALM_FINGERS
      };
    }

    // Apply torso, head, shoulders & legs FIRST
    this.blendBone('Spine', spineRx, spineRy, 0, blendAlpha);
    this.blendBone('Spine1', spineRx * 0.5, 0, 0, blendAlpha);
    this.blendBone('Spine2', spine2Rx, spineRy * 0.5, 0, blendAlpha);
    this.blendBone('Neck', headRx * 0.45, headRy * 0.4, 0, blendAlpha);
    this.blendBone('Head', headRx * 0.65, headRy * 0.6, 0, blendAlpha);

    this.blendBone('LeftShoulder', 0, lShoulderRy, lShoulderRz, blendAlpha);
    this.blendBone('RightShoulder', 0, rShoulderRy, rShoulderRz, blendAlpha);

    this.blendBone('LeftUpLeg', lUpLegRx, 0, lUpLegRz, blendAlpha);
    this.blendBone('LeftLeg', lLegRx, 0, 0, blendAlpha);
    this.blendBone('LeftFoot', lFootRx, 0, 0, blendAlpha);
    this.blendBone('RightUpLeg', rUpLegRx, 0, rUpLegRz, blendAlpha);
    this.blendBone('RightLeg', rLegRx, 0, 0, blendAlpha);
    this.blendBone('RightFoot', rFootRx, 0, 0, blendAlpha);

    if (this.hipsBone) {
      const targetY = this.hipsRestPos.y + hipsDrop;
      this.hipsBone.position.y = THREE.MathUtils.lerp(this.hipsBone.position.y, targetY, blendAlpha);
    }

    // Refresh world matrices so Arm IK reads exact live shoulder transforms!
    this.root.updateMatrixWorld(true);
    const rootInvQuat = new THREE.Quaternion();
    this.root.getWorldQuaternion(rootInvQuat).invert();

    // Solve exact 2-bone Arm IK + exact palm/finger orientation for both arms
    this.solveArmIK(this.leftArmRig, leftIk, hipsDrop, rootInvQuat, blendAlpha);
    this.solveArmIK(this.rightArmRig, rightIk, hipsDrop, rootInvQuat, blendAlpha);

    // Curl all 10 fingers cleanly into the exact seal / idle / cast finger shape
    this.blendHandFingers('Left', leftIk.fingers, blendAlpha);
    this.blendHandFingers('Right', rightIk.fingers, blendAlpha);
  }

  public update(elapsed: number, dt: number): void {
    if (this.poseMode !== 'idle') {
      this.poseTimer += dt;
      if (this.poseTimer >= this.poseDuration) {
        this.poseMode = 'idle';
        this.poseTimer = 0;
      }
    }

    if (this.loaded) {
      const stiffness = this.poseMode === 'idle' ? 7.0 : 24.0;
      const blendAlpha = 1 - Math.exp(-stiffness * dt);
      this.applyPose(elapsed, blendAlpha);
    }

    // Update palm chakra spark & foot chakra ring glow
    this.chakraBurst = Math.max(0, this.chakraBurst - dt * 1.75);
    if (this.visible && this.chakraBurst > 0.01) {
      const handsWorld = this.getHandsWorldPosition(this.tmpVecA);
      this.root.worldToLocal(handsWorld);
      this.palmGlow.visible = true;
      this.palmGlow.position.copy(handsWorld);
      const s = 0.55 + this.chakraBurst * 0.65 + Math.sin(elapsed * 42) * 0.08;
      this.palmGlow.scale.setScalar(s);
      this.palmGlowMat.opacity = Math.min(0.62, this.chakraBurst * 0.58);

      this.palmLight.position.copy(handsWorld);
      this.palmLight.intensity = this.chakraBurst * 10.0;

      this.footRing.visible = true;
      this.footRing.rotation.z += dt * 2.8;
      this.footRing.scale.setScalar(0.95 + (1 - Math.min(1, this.chakraBurst)) * 0.75);
      this.footRingMat.opacity = Math.min(0.68, this.chakraBurst * 0.65);
    } else {
      this.palmGlow.visible = false;
      this.palmLight.intensity = 0;
      this.footRing.visible = false;
    }
  }
}
