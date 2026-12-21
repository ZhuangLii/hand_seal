import * as THREE from 'three';
import {
  createAnimeSkyMaterial,
  createGodRayMaterial,
  createWaterfallMaterial
} from '../vfx/ElementShaders';
import {
  createPineFoliageTexture,
  createRockTexture,
  createSakuraFoliageTexture,
  createSoftSmokeTex,
  createWoodTexture
} from '../vfx/ProceduralTextures';

export function getValleyHeight(x: number, z: number): number {
  const riverCenterZ = -18 + Math.sin(x * 0.08) * 2.4;
  const riverDist = Math.abs(z - riverCenterZ);
  const riverCarve = Math.exp(-(riverDist * riverDist) / 14) * -1.45;
  const overlook = Math.exp(-((x * 0.05) ** 2 + ((z - 13) * 0.09) ** 2)) * 1.1;
  const rimDist = Math.hypot(x * 0.78, z + 6);
  const rim = Math.max(0, (rimDist - 28) * 0.24);
  const undulation = Math.sin(x * 0.07) * Math.cos(z * 0.06) * 0.45;
  return Math.max(-1.6, overlook + rim + undulation + riverCarve);
}

export interface ValleyWorldSystem {
  group: THREE.Group;
  riverSurfaceY: number;
  sunDir: THREE.Vector3;
  setAtmosphere: (mode: 'night' | 'day') => void;
  update: (elapsed: number, dt: number) => void;
}

function makeCraggyCliffGeometry(radius: number, height: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(radius * 0.58, radius * 1.24, height, 28, 18);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const angle = Math.atan2(vz, vx);
    const hNorm = (vy + height * 0.5) / height;
    // Layered sedimentary terrace ledges + sharp crags
    const terrace = Math.sin(hNorm * Math.PI * 6.0 + seed) * 0.09;
    const n1 = Math.sin(angle * 3.0 + vy * 0.35 + seed) * 0.22;
    const n2 = Math.cos(angle * 7.0 - vy * 0.65 + seed * 1.7) * 0.12;
    const n3 = Math.sin(angle * 11.0 + vy * 1.1) * 0.05;
    const scale = 1.0 + n1 + n2 + n3 + terrace;
    pos.setX(i, vx * scale);
    pos.setZ(i, vz * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildDistantMountainRing(
  innerR: number,
  maxH: number,
  colorHex: number,
  opacity: number,
  seed: number
): THREE.Mesh {
  const segs = 96;
  const geo = new THREE.CylinderGeometry(innerR, innerR * 1.08, maxH, segs, 6, true);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vy = pos.getY(i);
    const vx = pos.getX(i);
    const vz = pos.getZ(i);
    const ang = Math.atan2(vz, vx);
    const topFactor = (vy + maxH * 0.5) / maxH;
    // Dramatic mountain silhouette ridge peaks
    const ridge =
      0.52 +
      Math.sin(ang * 5 + seed) * 0.24 +
      Math.cos(ang * 11 - seed * 1.4) * 0.14 +
      Math.sin(ang * 21 + seed * 2.1) * 0.07;
    pos.setY(i, topFactor * maxH * Math.max(0.18, ridge) - 3.5);
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    side: THREE.BackSide,
    depthWrite: false
  });
  return new THREE.Mesh(geo, mat);
}

export function createValleyWorld(scene: THREE.Scene): ValleyWorldSystem {
  const group = new THREE.Group();
  const riverSurfaceY = -0.35;
  const sunDir = new THREE.Vector3(0.45, 0.36, -0.82).normalize();

  const rockTex = createRockTexture();
  const woodTex = createWoodTexture();
  const sakuraCardTex = createSakuraFoliageTexture();
  const pineCardTex = createPineFoliageTexture();
  const mistTex = createSoftSmokeTex();

  // 1. Painterly Sky Dome with Moonlit Dusk / Daylight support
  const fog = new THREE.FogExp2(0x0b1629, 0.0082);
  scene.fog = fog;
  const skyMat = createAnimeSkyMaterial(sunDir);
  group.add(new THREE.Mesh(new THREE.SphereGeometry(240, 36, 24), skyMat));

  // Distant atmospheric misty mountain ranges (水墨远山)
  const farMtn = buildDistantMountainRing(118, 36, 0x162947, 0.72, 1.4);
  const midMtn = buildDistantMountainRing(84, 26, 0x10203a, 0.88, 4.1);
  group.add(farMtn, midMtn);

  // Lights (default: Moonlit Konoha Dusk — cool sapphire moonlight + warm lanterns for dramatic fire bounce!)
  const hemiLight = new THREE.HemisphereLight(0x3a6cc4, 0x101824, 0.56);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0x88b8ff, 0.95);
  sunLight.position.copy(sunDir).multiplyScalar(72);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 155;
  const d = 38;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  group.add(sunLight);

  // Cool blue rim light on the left flank (illuminates rising fluid smoke & waterfall mist like UE5!)
  const rimLight = new THREE.DirectionalLight(0x3884ff, 0.75);
  rimLight.position.set(-28, 16, 26);
  group.add(rimLight);

  // Soft warm lantern point lights near foreground clearing + cool blue waterfall bounce light
  const lanternLightL = new THREE.PointLight(0xff9e3d, 5.5, 16);
  lanternLightL.position.set(-7.8, getValleyHeight(-7.8, 2.6) + 2.0, 2.6);
  const lanternLightR = new THREE.PointLight(0xff9e3d, 5.5, 16);
  lanternLightR.position.set(7.8, getValleyHeight(7.8, 2.6) + 2.0, 2.6);
  const riverBlueGlow = new THREE.PointLight(0x2878ff, 14, 38);
  riverBlueGlow.position.set(-4.0, 3.8, -16.5);
  group.add(lanternLightL, lanternLightR, riverBlueGlow);

  // 2. Terrain with World-Space Procedural Micro-Detail Splatting Shader
  const tSize = 150;
  const tSeg = 96;
  const tGeo = new THREE.PlaneGeometry(tSize, tSize, tSeg, tSeg);
  tGeo.rotateX(-Math.PI / 2);
  const pos = tGeo.attributes.position;
  const cols = new Float32Array(pos.count * 3);

  const cGrassA = new THREE.Color(0x366d2c);
  const cGrassB = new THREE.Color(0x5c9b3d);
  const cArenaDirt = new THREE.Color(0xb19066);
  const cArenaCore = new THREE.Color(0x967750);
  const cRiverBed = new THREE.Color(0x28414c);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getValleyHeight(x, z);
    pos.setY(i, y);

    const n = Math.sin(x * 0.16 + z * 0.12) * 0.5 + 0.5;
    tmp.copy(cGrassA).lerp(cGrassB, n);

    const arenaDist = Math.hypot(x * 0.85, (z + 2) * 1.05);
    const arenaMask = 1 - THREE.MathUtils.smoothstep(arenaDist, 6.2, 11.4);
    tmp.lerp(cArenaDirt, arenaMask * 0.88);
    if (arenaDist < 6.0) {
      tmp.lerp(cArenaCore, (1 - arenaDist / 6.0) * 0.34);
    }

    if (y < riverSurfaceY + 0.18) {
      const bedMask = THREE.MathUtils.clamp((riverSurfaceY + 0.24 - y) * 1.6, 0, 1);
      tmp.lerp(cRiverBed, bedMask);
    }

    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  tGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  tGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.68, // Damp evening earth catches rich warm fireball specular reflections!
    metalness: 0.06
  });
  // Inject world-space fine grain, pebble speckles & subtle training-ring lines right in the shader!
  terrainMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `varying vec3 vTerrainWorld;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader =
      `varying vec3 vTerrainWorld;
       float tHash(vec2 p) {
         return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
       }
       float tNoise(vec2 p) {
         vec2 i = floor(p);
         vec2 f = fract(p);
         f = f * f * (3.0 - 2.0 * f);
         return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x),
                    mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
       }\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float g1 = tNoise(vTerrainWorld.xz * 2.2);
         float g2 = tNoise(vTerrainWorld.xz * 8.5);
         float g3 = tNoise(vTerrainWorld.xz * 22.0);
         float detail = (g1 * 0.5 + g2 * 0.32 + g3 * 0.18 - 0.5) * 0.24;
         diffuseColor.rgb *= (1.0 + detail);
         // Subtle worn dirt chakra training circle etched in the sandy arena
         float ringD = length(vTerrainWorld.xz - vec2(0.0, -3.5));
         float etched = smoothstep(0.16, 0.0, abs(ringD - 5.4)) * 0.14;
         diffuseColor.rgb *= (1.0 - etched);`
      );
  };

  const terrainMesh = new THREE.Mesh(tGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // Stepping Stones leading from foreground to the Torii gate
  const stoneMat = new THREE.MeshStandardMaterial({ map: rockTex, color: 0x8f9499, roughness: 0.88 });
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const sx = THREE.MathUtils.lerp(-2.2, -9.8, t) + Math.sin(t * Math.PI) * -1.4;
    const sz = THREE.MathUtils.lerp(4.2, -9.4, t);
    const sy = getValleyHeight(sx, sz);
    const slab = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 0.14, 7), stoneMat);
    slab.position.set(sx, sy + 0.04, sz);
    slab.rotation.y = i * 0.9;
    slab.scale.set(1.15, 1, 0.82);
    slab.receiveShadow = true;
    group.add(slab);
  }

  // 3. Instanced Wind-Swaying Grass Tufts (1,600 fuller blades — half vertex cost, equally lush)
  const grassCount = 1600;
  const bladeGeo = new THREE.ConeGeometry(0.062, 0.48, 3, 1);
  bladeGeo.translate(0, 0.24, 0);
  const grassUniforms = { uTime: { value: 0 } };
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x6ab43e,
    roughness: 0.82,
    side: THREE.DoubleSide
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.vertexShader =
      `uniform float uTime;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 wp = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float sway = sin(uTime * 2.1 + wp.x * 0.35 + wp.z * 0.28) * 0.14
                    + sin(uTime * 3.9 + wp.x * 0.85) * 0.04;
         float tip = clamp(position.y / 0.44, 0.0, 1.0);
         transformed.x += sway * tip * tip;
         transformed.z += sway * 0.45 * tip * tip;`
      );
  };
  const grassInst = new THREE.InstancedMesh(bladeGeo, grassMat, grassCount);
  grassInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const bColor = new THREE.Color();
  let placed = 0;
  let seed = 4201;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  while (placed < grassCount) {
    const r = 6.5 + Math.pow(rand(), 0.72) * 33;
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r - 1.5;
    const y = getValleyHeight(x, z);
    if (y < riverSurfaceY + 0.18) continue;
    if (Math.hypot(x * 0.85, (z + 2) * 1.05) < 8.4) continue;
    if (Math.hypot(x, z - 11.5) < 6.4) continue;

    dummy.position.set(x, y - 0.03, z);
    dummy.rotation.set((rand() - 0.5) * 0.24, rand() * Math.PI * 2, (rand() - 0.5) * 0.24);
    dummy.scale.set(0.7 + rand() * 0.65, 0.65 + rand() * 1.05, 0.7 + rand() * 0.65);
    dummy.updateMatrix();
    grassInst.setMatrixAt(placed, dummy.matrix);
    bColor.setHSL(0.24 + rand() * 0.05, 0.48 + rand() * 0.16, 0.32 + rand() * 0.16);
    grassInst.setColorAt(placed, bColor);
    placed++;
  }
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  group.add(grassInst);

  // 4. Reflective River with Sun Specular Glints & Plunge Pool Ripples
  const waterUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir }
  };
  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: waterUniforms,
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.z += sin(p.x * 0.75 + uTime * 2.3) * 0.045 + cos(p.y * 1.2 + uTime * 1.7) * 0.035;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        float w1 = sin(vUv.x * 52.0 + uTime * 2.5) * cos(vUv.y * 24.0 - uTime * 1.8);
        float w2 = sin(vUv.x * 92.0 - uTime * 3.4 + vUv.y * 36.0);
        float waveN = w1 * 0.6 + w2 * 0.4;
        float foam = smoothstep(0.64, 0.94, waveN);

        // Expanding concentric ripples from waterfall plunge pool at (0.8, -28.5)
        float wfDist = length(vWorldPos.xz - vec2(0.8, -28.5));
        float wfRipple = sin(wfDist * 2.4 - uTime * 4.5) * exp(-wfDist * 0.12);
        foam += smoothstep(0.28, 0.68, wfRipple) * 0.65;

        vec3 n = normalize(vec3(waveN * 0.12, 1.0, w2 * 0.12));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.2);

        // Sun specular shimmer on ripples
        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(dot(n, halfVec), 0.0), 90.0) * 1.4;

        vec3 deep = vec3(0.04, 0.26, 0.45);
        vec3 shallow = vec3(0.14, 0.56, 0.74);
        vec3 skyRef = vec3(0.75, 0.86, 0.96);

        vec3 col = mix(deep, shallow, 0.42 + waveN * 0.15);
        col = mix(col, skyRef, fresnel * 0.65);
        col += vec3(1.1, 0.95, 0.74) * spec;
        col = mix(col, vec3(0.95, 0.99, 1.0), clamp(foam * 0.5, 0.0, 0.85));

        gl_FragColor = vec4(col, 0.88);
      }
    `
  });
  const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(144, 28, 80, 24), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.set(0, riverSurfaceY, -18);
  group.add(waterMesh);

  // 5. Layered Craggy Cliffs with Mossy Crowns & Riverbank Boulders
  const cliffMat = new THREE.MeshStandardMaterial({
    map: rockTex,
    color: 0x6f7a82,
    roughness: 0.92,
    metalness: 0.04
  });
  const mossCapMat = new THREE.MeshStandardMaterial({ color: 0x457332, roughness: 0.94 });

  const cliffSpecs: Array<[number, number, number, number, number]> = [
    [-24, -29.5, 10.5, 17, 1.2],
    [-11.8, -32.0, 8.6, 19.5, 2.7],
    [13.2, -31.5, 9.0, 20.5, 4.1],
    [25, -28.0, 10.2, 16.5, 5.5]
  ];
  for (const [cx, cz, rad, h, s] of cliffSpecs) {
    const cliff = new THREE.Mesh(makeCraggyCliffGeometry(rad, h, s), cliffMat);
    cliff.position.set(cx, h * 0.42 - 1.2, cz);
    cliff.receiveShadow = true;
    group.add(cliff);

    // Mossy green crown atop each cliff ledge
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.6, rad * 0.72, 1.2, 14), mossCapMat);
    cap.position.set(cx, h * 0.92 - 1.2, cz);
    group.add(cap);
  }

  const rockCoords: Array<[number, number, number, number]> = [
    [-12.2, -13.4, 1.5, 0.5],
    [-7.4, -14.8, 0.95, 1.9],
    [6.6, -14.2, 1.3, 3.3],
    [13.4, -13.8, 1.65, 4.8],
    [-3.1, -15.4, 0.85, 6.1],
    [3.4, -15.1, 0.9, 7.4]
  ];
  for (const [rx, rz, rad, s] of rockCoords) {
    const r = new THREE.Mesh(makeCraggyCliffGeometry(rad, rad * 1.05, s), cliffMat);
    r.position.set(rx, getValleyHeight(rx, rz) + rad * 0.3, rz);
    r.receiveShadow = true;
    group.add(r);
  }

  // 6. Waterfall Curtain + Volumetric God-Rays + Plunge Mist
  const waterfallMat = createWaterfallMaterial();
  const waterfallMain = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 18.5, 1, 1), waterfallMat);
  waterfallMain.position.set(0.8, 7.6, -30.4);
  group.add(waterfallMain);

  const godRayMat = createGodRayMaterial();
  const ray1 = new THREE.Mesh(new THREE.PlaneGeometry(16, 28), godRayMat);
  ray1.position.set(-2.5, 12.5, -24.0);
  ray1.rotation.z = -0.32;
  ray1.visible = false;
  const ray2 = new THREE.Mesh(new THREE.PlaneGeometry(14, 26), godRayMat);
  ray2.position.set(5.5, 12.0, -23.5);
  ray2.rotation.z = -0.28;
  ray2.visible = false;
  group.add(ray1, ray2);

  const mistSprites: Array<{ s: THREE.Sprite; baseX: number; phase: number }> = [];
  for (let i = 0; i < 6; i++) {
    const sm = new THREE.SpriteMaterial({
      map: mistTex,
      color: 0xe6f7ff,
      transparent: true,
      opacity: 0.34,
      depthWrite: false
    });
    const sp = new THREE.Sprite(sm);
    const bx = -2.8 + i * 1.4;
    sp.position.set(bx, 0.55 + (i % 2) * 0.35, -28.4 + (i % 2) * 0.9);
    sp.scale.setScalar(4.4 + (i % 3) * 1.1);
    group.add(sp);
    mistSprites.push({ s: sp, baseX: bx, phase: i * 0.85 });
  }

  // 7. Authentic Curved Myōjin Torii Gate + Shimenawa Rope + Arched Wooden Bridge + Lanterns
  const torii = buildAuthenticTorii(woodTex);
  torii.position.set(-10.8, getValleyHeight(-10.8, -10.5), -10.5);
  torii.rotation.y = 0.38;
  group.add(torii);

  const bridge = buildArchedWoodenBridge(woodTex);
  bridge.position.set(11.6, riverSurfaceY + 0.5, -16.8);
  bridge.rotation.y = -0.34;
  group.add(bridge);

  const lanternCoords: Array<[number, number]> = [
    [-7.8, 2.6],
    [7.8, 2.6],
    [-8.6, -9.2],
    [8.6, -9.2]
  ];
  for (const [lx, lz] of lanternCoords) {
    const lantern = buildDetailedLantern(rockTex);
    lantern.position.set(lx, getValleyHeight(lx, lz), lz);
    group.add(lantern);
  }

  // 8. Batched InstancedMesh Painterly Sakura & Konoha Cedar Trees (2 foliage draw calls total!)
  const windUniforms = { uTime: { value: 0 } };
  const sakuraFoliageMat = new THREE.MeshStandardMaterial({
    map: sakuraCardTex,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    roughness: 0.86
  });
  const pineFoliageMat = new THREE.MeshStandardMaterial({
    map: pineCardTex,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.9
  });
  for (const fm of [sakuraFoliageMat, pineFoliageMat]) {
    fm.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windUniforms.uTime;
      shader.vertexShader =
        `uniform float uTime;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vec4 wPos = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
           transformed.x += sin(uTime * 1.9 + wPos.x * 0.5 + wPos.y * 0.7) * 0.08;
           transformed.z += cos(uTime * 1.5 + wPos.z * 0.5) * 0.06;`
        );
    };
  }

  const sakuraMatrices: THREE.Matrix4[] = [];
  const pineMatrices: THREE.Matrix4[] = [];

  const sakuraTrees: Array<[number, number, number, number]> = [
    [-15.2, 2.2, 1.12, 1],
    [-17.2, -6.4, 0.98, 2],
    [15.4, 1.6, 1.15, 3],
    [-4.8, -26.5, 1.12, 4],
    [9.4, -26.2, 1.02, 5]
  ];
  for (const [tx, tz, sc, s] of sakuraTrees) {
    const ty = getValleyHeight(tx, tz);
    const trunk = buildTreeTrunkAndCollectCards(tx, ty, tz, sc, woodTex, s, 'sakura', sakuraMatrices);
    group.add(trunk);
  }

  const pineTrees: Array<[number, number, number, number]> = [
    [18.5, -7.2, 1.25, 11],
    [-19.5, 9.5, 1.15, 12],
    [19.0, 9.2, 1.2, 13],
    [-16.5, -24.0, 1.3, 14],
    [17.5, -24.5, 1.25, 15],
    [-9.5, -26.8, 1.1, 16]
  ];
  for (const [tx, tz, sc, s] of pineTrees) {
    const ty = getValleyHeight(tx, tz);
    const trunk = buildTreeTrunkAndCollectCards(tx, ty, tz, sc, woodTex, s, 'pine', pineMatrices);
    group.add(trunk);
  }

  const cardGeo = new THREE.PlaneGeometry(2.45, 2.45);
  const sakuraInst = new THREE.InstancedMesh(cardGeo, sakuraFoliageMat, sakuraMatrices.length);
  sakuraMatrices.forEach((m, idx) => sakuraInst.setMatrixAt(idx, m));
  sakuraInst.instanceMatrix.needsUpdate = true;
  group.add(sakuraInst);

  const pineInst = new THREE.InstancedMesh(cardGeo, pineFoliageMat, pineMatrices.length);
  pineMatrices.forEach((m, idx) => pineInst.setMatrixAt(idx, m));
  pineInst.instanceMatrix.needsUpdate = true;
  group.add(pineInst);

  // 9. Delicate Oval Sakura Petals + Floating Golden Sun Motes
  const petalCanvas = document.createElement('canvas');
  petalCanvas.width = 32;
  petalCanvas.height = 32;
  const pCtx = petalCanvas.getContext('2d')!;
  pCtx.translate(16, 16);
  pCtx.rotate(0.45);
  const pg = pCtx.createLinearGradient(-10, 0, 10, 0);
  pg.addColorStop(0, '#ffe4f0');
  pg.addColorStop(1, '#ff9ec8');
  pCtx.fillStyle = pg;
  pCtx.beginPath();
  pCtx.ellipse(0, 0, 11, 5.2, 0, 0, Math.PI * 2);
  pCtx.fill();
  const petalTex = new THREE.CanvasTexture(petalCanvas);

  const petalCount = 150;
  const petalGeo = new THREE.BufferGeometry();
  const petalPos = new Float32Array(petalCount * 3);
  for (let i = 0; i < petalCount; i++) {
    petalPos[i * 3] = (Math.random() - 0.5) * 44;
    petalPos[i * 3 + 1] = 1 + Math.random() * 14;
    petalPos[i * 3 + 2] = -24 + Math.random() * 28;
  }
  petalGeo.setAttribute('position', new THREE.BufferAttribute(petalPos, 3));
  const petalMat = new THREE.PointsMaterial({
    map: petalTex,
    size: 0.25,
    transparent: true,
    alphaTest: 0.1,
    depthWrite: false,
    opacity: 0.9
  });
  group.add(new THREE.Points(petalGeo, petalMat));

  scene.add(group);

  return {
    group,
    riverSurfaceY,
    sunDir,
    setAtmosphere(mode: 'night' | 'day') {
      const isNight = mode === 'night';
      skyMat.uniforms.uNightMix.value = isNight ? 1.0 : 0.0;
      fog.color.setHex(isNight ? 0x0b1629 : 0xd8e0ec);
      fog.density = isNight ? 0.0082 : 0.0052;
      (farMtn.material as THREE.MeshBasicMaterial).color.setHex(isNight ? 0x162947 : 0x6f8eb5);
      (midMtn.material as THREE.MeshBasicMaterial).color.setHex(isNight ? 0x10203a : 0x4b6a88);

      hemiLight.color.setHex(isNight ? 0x3a6cc4 : 0xbcd8ff);
      hemiLight.groundColor.setHex(isNight ? 0x101824 : 0x3b4d2b);
      hemiLight.intensity = isNight ? 0.56 : 0.85;

      sunLight.color.setHex(isNight ? 0x88b8ff : 0xffdfb8);
      sunLight.intensity = isNight ? 0.95 : 2.35;

      rimLight.color.setHex(isNight ? 0x3884ff : 0x88bfff);
      rimLight.intensity = isNight ? 0.75 : 0.45;

      lanternLightL.intensity = isNight ? 5.5 : 0.8;
      lanternLightR.intensity = isNight ? 5.5 : 0.8;
      riverBlueGlow.intensity = isNight ? 14 : 0;

      terrainMat.roughness = isNight ? 0.68 : 0.92;
      ray1.visible = !isNight;
      ray2.visible = !isNight;
    },
    update(elapsed: number, dt: number) {
      skyMat.uniforms.uTime.value = elapsed;
      waterUniforms.uTime.value = elapsed;
      grassUniforms.uTime.value = elapsed;
      waterfallMat.uniforms.uTime.value = elapsed;
      godRayMat.uniforms.uTime.value = elapsed;
      windUniforms.uTime.value = elapsed;

      for (const m of mistSprites) {
        m.s.position.x = m.baseX + Math.sin(elapsed * 0.85 + m.phase) * 0.6;
        m.s.position.y = 0.55 + Math.sin(elapsed * 1.35 + m.phase) * 0.24;
      }

      const pArr = petalGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < petalCount; i++) {
        let x = pArr.getX(i) + Math.sin(elapsed * 1.3 + i) * 0.65 * dt + 0.52 * dt;
        let y = pArr.getY(i) - (0.52 + (i % 4) * 0.12) * dt;
        const z = pArr.getZ(i) + Math.cos(elapsed * 0.95 + i) * 0.35 * dt;
        if (y < 0.2) y = 13.5 + Math.random() * 4;
        if (x > 24) x = -24;
        pArr.setXYZ(i, x, y, z);
      }
      pArr.needsUpdate = true;
    }
  };
}

function buildAuthenticTorii(woodTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const redMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0xbf261d, roughness: 0.48 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e1f24, roughness: 0.68 });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xcbb27d, roughness: 0.92 });
  const paperMat = new THREE.MeshStandardMaterial({ color: 0xfaf7f0, roughness: 0.75, side: THREE.DoubleSide });

  // Slightly inward-leaning cylindrical pillars (authentic Myōjin style)
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 5.4, 18), redMat);
    p.position.set(s * 1.98, 2.7, 0);
    p.rotation.z = s * 0.035;
    p.castShadow = true;
    g.add(p);

    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.44, 0.62, 16), darkMat);
    ped.position.set(s * 2.06, 0.31, 0);
    g.add(ped);
  }

  // Tie beam (Nuki) with projecting wooden wedges (Kusabi)
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.26, 0.24), redMat);
  nuki.position.set(0, 4.18, 0);
  nuki.castShadow = true;
  g.add(nuki);

  // Curved upturned Kasagi top beam + dark tiled cap using CatmullRomCurve3
  const kasagiCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-3.35, 5.42, 0),
    new THREE.Vector3(-1.8, 5.15, 0),
    new THREE.Vector3(0, 5.08, 0),
    new THREE.Vector3(1.8, 5.15, 0),
    new THREE.Vector3(3.35, 5.42, 0)
  ]);
  const kasagiGeo = new THREE.TubeGeometry(kasagiCurve, 28, 0.22, 10, false);
  const kasagi = new THREE.Mesh(kasagiGeo, redMat);
  kasagi.scale.set(1, 0.85, 1.35);
  kasagi.castShadow = true;
  g.add(kasagi);

  const capCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-3.45, 5.62, 0),
    new THREE.Vector3(-1.8, 5.34, 0),
    new THREE.Vector3(0, 5.27, 0),
    new THREE.Vector3(1.8, 5.34, 0),
    new THREE.Vector3(3.45, 5.62, 0)
  ]);
  const cap = new THREE.Mesh(new THREE.TubeGeometry(capCurve, 28, 0.14, 8, false), darkMat);
  cap.scale.set(1, 0.72, 1.9);
  g.add(cap);

  // Center plaque (Gakuzuka)
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.88, 0.22), darkMat);
  plaque.position.set(0, 4.65, 0);
  g.add(plaque);

  // Shimenawa sacred rope + 4 white Shide paper streamers
  const ropeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.85, 4.02, 0.16),
    new THREE.Vector3(-0.9, 3.82, 0.16),
    new THREE.Vector3(0, 3.74, 0.16),
    new THREE.Vector3(0.9, 3.82, 0.16),
    new THREE.Vector3(1.85, 4.02, 0.16)
  ]);
  const rope = new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 20, 0.085, 8, false), ropeMat);
  g.add(rope);

  for (const sx of [-1.05, -0.36, 0.36, 1.05]) {
    const shide = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.42), paperMat);
    shide.position.set(sx, 3.56, 0.18);
    shide.rotation.z = Math.sin(sx * 3) * 0.15;
    g.add(shide);
  }

  return g;
}

function buildArchedWoodenBridge(woodTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const deckMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x8e623d, roughness: 0.84 });
  const redMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0xc22a22, roughness: 0.52 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xe6b84c, metalness: 0.72, roughness: 0.28 });

  const span = 10.5;
  const planks = 18;
  for (let i = 0; i < planks; i++) {
    const u = i / (planks - 1) - 0.5;
    const z = u * span;
    const y = Math.cos(u * Math.PI) * 1.15;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.52), deckMat);
    plank.position.set(0, y, z);
    plank.rotation.x = Math.sin(u * Math.PI) * 0.34;
    plank.castShadow = true;
    plank.receiveShadow = true;
    g.add(plank);
  }

  for (const side of [-1.22, 1.22]) {
    const railPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10 - 0.5;
      railPts.push(new THREE.Vector3(side, Math.cos(u * Math.PI) * 1.15 + 0.92, u * span));
    }
    const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 24, 0.08, 8, false), redMat);
    g.add(rail);

    for (const u of [-0.5, -0.17, 0.17, 0.5]) {
      const y = Math.cos(u * Math.PI) * 1.15;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.1, 0.14), redMat);
      post.position.set(side, y + 0.52, u * span);
      g.add(post);

      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), goldMat);
      finial.position.set(side, y + 1.12, u * span);
      g.add(finial);
    }
  }

  return g;
}

function buildDetailedLantern(rockTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ map: rockTex, color: 0x91979e, roughness: 0.88 });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.45, 1.05, 0.45) });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.24, 6), stone);
  base.position.y = 0.12;
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.22, 1.25, 10), stone);
  post.position.y = 0.78;
  post.castShadow = true;
  const platform = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.26, 0.18, 6), stone);
  platform.position.y = 1.44;
  const firebox = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.38, 6), glow);
  firebox.position.y = 1.72;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.58, 0.34, 6), stone);
  roof.position.y = 2.08;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), stone);
  tip.position.y = 2.28;

  g.add(base, post, platform, firebox, roof, tip);
  return g;
}

function buildTreeTrunkAndCollectCards(
  tx: number,
  ty: number,
  tz: number,
  scale: number,
  woodTex: THREE.CanvasTexture,
  seed: number,
  kind: 'sakura' | 'pine',
  outMatrices: THREE.Matrix4[]
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(tx, ty, tz);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    color: kind === 'sakura' ? 0x52372a : 0x473326,
    roughness: 0.92
  });

  const leanX = Math.sin(seed * 1.9) * 0.45;
  const leanZ = Math.cos(seed * 2.3) * 0.35;
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.4, 1.8, leanZ * 0.4),
    new THREE.Vector3(leanX, 3.8, leanZ),
    new THREE.Vector3(leanX * 1.2, kind === 'pine' ? 6.4 : 4.8, leanZ * 1.1)
  ]);
  const trunkMesh = new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 8, 0.3, 7, false), trunkMat);
  trunkMesh.castShadow = true;
  g.add(trunkMesh);

  const dummy = new THREE.Object3D();
  const branches = kind === 'sakura' ? 5 : 7;

  for (let i = 0; i < branches; i++) {
    const a = (i / branches) * Math.PI * 2 + seed * 0.7;
    const h = kind === 'sakura' ? 3.8 + (i % 3) * 0.65 : 2.6 + (i / branches) * 4.4;
    const rad = kind === 'sakura' ? 1.55 + (i % 2) * 0.55 : THREE.MathUtils.lerp(2.1, 0.55, i / branches);

    const endX = leanX + Math.cos(a) * rad;
    const endZ = leanZ + Math.sin(a) * rad;

    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, rad * 1.2, 6), trunkMat);
    br.position.set((leanX * 0.7 + endX) * 0.5, h - 0.15, (leanZ * 0.7 + endZ) * 0.5);
    br.lookAt(tx + endX, ty + h + 0.2, tz + endZ);
    br.rotateX(Math.PI / 2);
    g.add(br);

    for (let c = 0; c < 3; c++) {
      const ca = a + c * 1.05;
      dummy.position.set(
        tx + (endX + Math.cos(ca) * 0.45) * scale,
        ty + (h + 0.35 + (c % 2) * 0.35) * scale,
        tz + (endZ + Math.sin(ca) * 0.45) * scale
      );
      dummy.rotation.set(c % 2 === 0 ? 0.35 : -0.35, ca, (c - 1) * 0.25);
      const cs = (kind === 'sakura' ? 1.02 + (c % 2) * 0.35 : 0.9 + (1 - i / branches) * 0.52) * scale;
      dummy.scale.setScalar(cs);
      dummy.updateMatrix();
      outMatrices.push(dummy.matrix.clone());
    }
  }

  for (let c = 0; c < 3; c++) {
    dummy.position.set(
      tx + (leanX + Math.cos(c * 2.1) * 0.4) * scale,
      ty + (kind === 'pine' ? 6.8 : 5.3) * scale,
      tz + (leanZ + Math.sin(c * 2.1) * 0.4) * scale
    );
    dummy.rotation.set(0.3, c * 1.05, 0.15);
    dummy.scale.setScalar((kind === 'sakura' ? 1.2 : 0.9) * scale);
    dummy.updateMatrix();
    outMatrices.push(dummy.matrix.clone());
  }

  g.scale.setScalar(scale);
  return g;
}
