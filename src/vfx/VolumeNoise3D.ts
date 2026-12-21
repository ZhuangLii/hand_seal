import * as THREE from 'three';

let cachedNoise3D: THREE.Data3DTexture | null = null;

function hash3(x: number, y: number, z: number, period: number, seed: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const pz = ((z % period) + period) % period;
  let n = (px * 374761393 + py * 668265263 + pz * 2147483647 + seed * 1274126177) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileableValueNoise3D(
  x: number,
  y: number,
  z: number,
  period: number,
  seed: number
): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix, iy, iz, period, seed);
  const c100 = hash3(ix + 1, iy, iz, period, seed);
  const c010 = hash3(ix, iy + 1, iz, period, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, period, seed);
  const c001 = hash3(ix, iy, iz + 1, period, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, period, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, period, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, period, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;

  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

/**
 * Seamless tileable 3D inverted-Worley (cellular billow) noise for puffy pyroclastic clouds & fire curls.
 */
function tileableWorley3D(x: number, y: number, z: number, cells: number, seed: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cz = Math.floor(z);
  let minD2 = 9.0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nz = cz + dz;
        const px = nx + hash3(nx, ny, nz, cells, seed);
        const py = ny + hash3(nx, ny, nz, cells, seed + 17);
        const pz = nz + hash3(nx, ny, nz, cells, seed + 37);
        const rx = px - x;
        const ry = py - y;
        const rz = pz - z;
        const d2 = rx * rx + ry * ry + rz * rz;
        if (d2 < minD2) minD2 = d2;
      }
    }
  }
  return Math.max(0, 1 - Math.sqrt(minD2));
}

/**
 * Generates a hardware-interpolated tileable 48×48×48 RGBA 3D noise volume (~18ms once):
 * - R: multi-octave smooth pyroclastic FBM
 * - G: high-frequency turbulent wisps
 * - B: inverted Worley billowing cauliflower cells
 * - A: secondary offset FBM for 3D domain warping
 */
export function getSharedVolumeNoise3D(): THREE.Data3DTexture {
  if (cachedNoise3D) return cachedNoise3D;

  const size = 48;
  const data = new Uint8Array(size * size * size * 4);
  let ptr = 0;

  for (let z = 0; z < size; z++) {
    const nz = z / size;
    for (let y = 0; y < size; y++) {
      const ny = y / size;
      for (let x = 0; x < size; x++) {
        const nx = x / size;

        // R: 3-octave tileable FBM
        const f1 = tileableValueNoise3D(nx * 4, ny * 4, nz * 4, 4, 11);
        const f2 = tileableValueNoise3D(nx * 8, ny * 8, nz * 8, 8, 29);
        const f3 = tileableValueNoise3D(nx * 16, ny * 16, nz * 16, 16, 53);
        const fbm = f1 * 0.56 + f2 * 0.30 + f3 * 0.14;

        // G: fine high-frequency wisps
        const g1 = tileableValueNoise3D(nx * 8, ny * 8, nz * 8, 8, 71);
        const g2 = tileableValueNoise3D(nx * 16, ny * 16, nz * 16, 16, 97);
        const fine = g1 * 0.55 + g2 * 0.45;

        // B: Worley pyroclastic billows (two scales blended)
        const w1 = tileableWorley3D(nx * 4, ny * 4, nz * 4, 4, 131);
        const w2 = tileableWorley3D(nx * 8, ny * 8, nz * 8, 8, 173);
        const worley = Math.min(1, w1 * 0.68 + w2 * 0.42);

        // A: offset smooth warp channel
        const warp =
          tileableValueNoise3D(nx * 4, ny * 4, nz * 4, 4, 211) * 0.65 +
          tileableValueNoise3D(nx * 8, ny * 8, nz * 8, 8, 241) * 0.35;

        data[ptr++] = Math.min(255, Math.max(0, Math.floor(fbm * 255)));
        data[ptr++] = Math.min(255, Math.max(0, Math.floor(fine * 255)));
        data[ptr++] = Math.min(255, Math.max(0, Math.floor(worley * 255)));
        data[ptr++] = Math.min(255, Math.max(0, Math.floor(warp * 255)));
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;

  cachedNoise3D = tex;
  return tex;
}
