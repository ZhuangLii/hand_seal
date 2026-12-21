import * as THREE from 'three';

const FAST_NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm2(vec2 p) {
  float v = 0.55 * noise2(p);
  v += 0.30 * noise2(p * 2.05 + vec2(7.3, 4.1));
  v += 0.15 * noise2(p * 4.12 + vec2(1.9, 9.2));
  return v;
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

// Fast 3-octave 3D FBM (~2x faster than 4-octave)
float fbm3(vec3 p) {
  float v = 0.56 * noise3(p);
  v += 0.29 * noise3(p * 2.05 + vec3(13.1, 7.7, 5.3));
  v += 0.15 * noise3(p * 4.1 + vec3(3.7, 11.3, 8.9));
  return v;
}
`;

/**
 * Fast painterly anime sky dome using cheap 2D FBM clouds (~10x faster than 3D FBM per sky pixel).
 */
export function createAnimeSkyMaterial(sunDir: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uNightMix: { value: 1.0 } // 1.0 = Moonlit Dusk (cinematic blue-vs-orange fire contrast), 0.0 = Golden Day
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = normalize(wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform float uNightMix;
      varying vec3 vDir;
      ${FAST_NOISE_GLSL}
      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Day palette
        vec3 dZenith = vec3(0.11, 0.34, 0.72);
        vec3 dMid    = vec3(0.35, 0.64, 0.90);
        vec3 dHoriz  = vec3(0.98, 0.84, 0.66);
        vec3 dayCol = mix(dHoriz, dMid, smoothstep(0.0, 0.24, h));
        dayCol = mix(dayCol, dZenith, smoothstep(0.22, 0.82, h));

        // Moonlit Konoha Dusk palette (deep indigo-sapphire night sky for dramatic fire contrast)
        vec3 nZenith = vec3(0.015, 0.035, 0.11);
        vec3 nMid    = vec3(0.045, 0.11, 0.25);
        vec3 nHoriz  = vec3(0.09, 0.20, 0.36);
        vec3 nightCol = mix(nHoriz, nMid, smoothstep(0.0, 0.26, h));
        nightCol = mix(nightCol, nZenith, smoothstep(0.24, 0.85, h));

        vec3 col = mix(dayCol, nightCol, uNightMix);

        float orbDot = max(dot(dir, normalize(uSunDir)), 0.0);
        vec3 dayOrb = vec3(1.0, 0.72, 0.42) * pow(orbDot, 7.0) * 0.32
                    + vec3(1.3, 1.08, 0.78) * pow(orbDot, 48.0) * 0.55
                    + vec3(1.8, 1.55, 1.15) * smoothstep(0.997, 0.9995, orbDot);
        vec3 moonOrb = vec3(0.18, 0.38, 0.78) * pow(orbDot, 8.0) * 0.42
                     + vec3(0.55, 0.78, 1.15) * pow(orbDot, 64.0) * 0.65
                     + vec3(1.55, 1.72, 1.95) * smoothstep(0.9965, 0.9988, orbDot);
        col += mix(dayOrb, moonOrb, uNightMix);

        if (dir.y > 0.03) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18);
          float c = fbm2(cloudUv * 0.78 + vec2(uTime * 0.012, uTime * 0.004));
          float density = smoothstep(0.47, 0.76, c);
          float horizonFade = smoothstep(0.03, 0.22, dir.y) * smoothstep(0.92, 0.45, dir.y);
          density *= horizonFade;

          float lit = smoothstep(0.38, 0.75, c + orbDot * 0.28);
          vec3 dayCloud = mix(vec3(0.58, 0.66, 0.79), vec3(1.04, 0.97, 0.88), lit)
                        + vec3(0.3, 0.18, 0.07) * pow(orbDot, 5.0);
          vec3 nightCloud = mix(vec3(0.04, 0.08, 0.18), vec3(0.18, 0.34, 0.58), lit)
                          + vec3(0.22, 0.38, 0.68) * pow(orbDot, 6.0);
          col = mix(col, mix(dayCloud, nightCloud, uNightMix), density * mix(0.88, 0.72, uNightMix));
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

export function createVolumetricFireMaterial(opacity = 1.0, displacement = 0.28): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uDisp: { value: displacement }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uDisp;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${FAST_NOISE_GLSL}
      void main() {
        vLocal = position;
        float n = noise3(position * 2.2 + vec3(0.0, -uTime * 4.2, uTime * 2.5));
        vec3 displaced = position + normal * ((n - 0.44) * uDisp);
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${FAST_NOISE_GLSL}
      void main() {
        float turb = fbm3(vLocal * 2.7 + vec3(uTime * 1.8, -uTime * 5.2, uTime * 2.4));
        float fresnel = pow(1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir))), 1.45);
        float heat = clamp(turb * 1.42 + (1.0 - fresnel) * 0.36 - 0.2, 0.0, 1.35);

        vec3 emberRed = vec3(0.72, 0.05, 0.01);
        vec3 flameOrange = vec3(1.48, 0.42, 0.04);
        vec3 hotGold = vec3(1.95, 1.38, 0.48);

        vec3 col = mix(emberRed, flameOrange, smoothstep(0.16, 0.62, heat));
        col = mix(col, hotGold, smoothstep(0.68, 1.12, heat));

        float alpha = smoothstep(0.18, 0.56, heat) * (1.0 - fresnel * 0.42) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

export function createFlameStreamMaterial(opacity = 0.95): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${FAST_NOISE_GLSL}
      void main() {
        vUv = uv;
        float ripple = noise2(vec2(uv.x * 9.0 - uTime * 7.2, uv.y * 5.0));
        vec3 pos = position + normal * ((ripple - 0.46) * 0.22);
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${FAST_NOISE_GLSL}
      void main() {
        float n = fbm2(vec2(vUv.x * 12.0 - uTime * 9.0, vUv.y * 6.0));
        float edgeFade = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float rim = 1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir)));
        float heat = clamp(n * 1.45 - rim * 0.3 + 0.12, 0.0, 1.3);

        vec3 c1 = vec3(0.82, 0.08, 0.01);
        vec3 c2 = vec3(1.52, 0.48, 0.06);
        vec3 c3 = vec3(2.05, 1.48, 0.56);
        vec3 col = mix(c1, c2, smoothstep(0.18, 0.64, heat));
        col = mix(col, c3, smoothstep(0.68, 1.12, heat));

        float alpha = smoothstep(0.2, 0.56, heat) * edgeFade * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

export function createFluidWaterMaterial(opacity = 0.92, scrollSpeed = 7.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uSpeed: { value: scrollSpeed }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${FAST_NOISE_GLSL}
      void main() {
        vUv = uv;
        float w = noise2(vec2(uv.x * 8.0 - uTime * uSpeed, uv.y * 5.0));
        vec3 pos = position + normal * ((w - 0.5) * 0.18);
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uSpeed;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${FAST_NOISE_GLSL}
      void main() {
        float c1 = fbm2(vec2(vUv.x * 14.0 - uTime * uSpeed, vUv.y * 7.0));
        float c2 = noise2(vec2(vUv.x * 22.0 - uTime * uSpeed * 1.35, vUv.y * 10.0 + 3.1));
        float foam = smoothstep(0.56, 0.84, c1 * 0.64 + c2 * 0.52);
        float fresnel = pow(1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir))), 1.8);

        vec3 abyssBlue = vec3(0.02, 0.20, 0.54);
        vec3 jadeCyan = vec3(0.08, 0.62, 0.96);
        vec3 seafoam = vec3(1.18, 1.36, 1.48);

        vec3 col = mix(abyssBlue, jadeCyan, 0.38 + c1 * 0.52 + fresnel * 0.42);
        col = mix(col, seafoam, foam * 0.78 + fresnel * 0.32);

        float alpha = clamp((0.62 + foam * 0.3 + fresnel * 0.2) * uOpacity, 0.0, 0.95);
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

export function createWaterfallMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      ${FAST_NOISE_GLSL}
      void main() {
        float flow = fbm2(vec2(vUv.x * 13.0, vUv.y * 4.2 + uTime * 2.8));
        float streaks = noise2(vec2(vUv.x * 28.0, vUv.y * 3.0 + uTime * 4.6));
        float edgeMask = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
        float bottomFoam = smoothstep(0.28, 0.0, vUv.y);
        float topEdge = smoothstep(1.0, 0.88, vUv.y);

        float foam = smoothstep(0.45, 0.76, flow * 0.55 + streaks * 0.65) + bottomFoam * 0.72;
        vec3 col = mix(vec3(0.14, 0.54, 0.82), vec3(1.06, 1.16, 1.24), clamp(foam, 0.0, 1.0));
        float alpha = edgeMask * topEdge * clamp(0.5 + foam * 0.42, 0.0, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

export function createGodRayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float beam = sin(vUv.x * 16.0 + uTime * 0.35) * 0.3 + 0.7;
        float horiz = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
        float vert = smoothstep(0.0, 0.32, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
        float alpha = beam * horiz * vert * 0.085;
        gl_FragColor = vec4(1.0, 0.92, 0.74, alpha);
      }
    `
  });
}
