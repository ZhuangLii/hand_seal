import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

export function createWoodTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#7e522e';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 420; i++) {
    const x = Math.random() * 512;
    const w = 1 + Math.random() * 4.5;
    ctx.fillStyle = Math.random() > 0.48 ? 'rgba(38, 20, 8, 0.24)' : 'rgba(176, 126, 76, 0.16)';
    ctx.fillRect(x, 0, w, 512);
  }
  // Knots & fine horizontal fibers
  for (let i = 0; i < 8; i++) {
    const kx = Math.random() * 512;
    const ky = Math.random() * 512;
    const grad = ctx.createRadialGradient(kx, ky, 2, kx, ky, 18);
    grad.addColorStop(0, 'rgba(34, 18, 8, 0.55)');
    grad.addColorStop(1, 'rgba(34, 18, 8, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(kx, ky, 10, 22, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let y = 0; y < 512; y += 8) {
    ctx.fillStyle = 'rgba(28, 15, 6, 0.06)';
    ctx.fillRect(0, y, 512, 1.5);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createRockTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#535b63';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 1400; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const rw = 5 + Math.random() * 34;
    const rh = 3 + Math.random() * 18;
    const v = 54 + Math.floor(Math.random() * 68);
    ctx.fillStyle = `rgba(${v}, ${v + 5}, ${v + 10}, 0.28)`;
    ctx.fillRect(x, y, rw, rh);
  }
  // Moss flecks on rock
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 4 + Math.random() * 16;
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, 'rgba(64, 96, 48, 0.24)');
    g.addColorStop(1, 'rgba(64, 96, 48, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Deep fissure strata
  ctx.strokeStyle = 'rgba(20, 24, 28, 0.45)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 28; i++) {
    ctx.beginPath();
    let y = Math.random() * 512;
    ctx.moveTo(0, y);
    for (let x = 32; x <= 512; x += 32) {
      y += (Math.random() - 0.5) * 18;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createClothTargetTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#ede3cf';
  ctx.fillRect(0, 0, 512, 256);

  // Fine woven linen + weathered dirt edges
  ctx.fillStyle = 'rgba(155, 138, 112, 0.22)';
  for (let y = 0; y < 256; y += 5) ctx.fillRect(0, y, 512, 1.5);
  for (let x = 0; x < 512; x += 5) ctx.fillRect(x, 0, 1.5, 256);

  const edgeTop = ctx.createLinearGradient(0, 0, 0, 28);
  edgeTop.addColorStop(0, 'rgba(72, 54, 34, 0.38)');
  edgeTop.addColorStop(1, 'rgba(72, 54, 34, 0)');
  ctx.fillStyle = edgeTop;
  ctx.fillRect(0, 0, 512, 28);

  const edgeBot = ctx.createLinearGradient(0, 228, 0, 256);
  edgeBot.addColorStop(0, 'rgba(72, 54, 34, 0)');
  edgeBot.addColorStop(1, 'rgba(72, 54, 34, 0.38)');
  ctx.fillStyle = edgeBot;
  ctx.fillRect(0, 228, 512, 28);

  // Hand-painted crimson shinobi target rings
  ctx.strokeStyle = '#b9221a';
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.arc(256, 128, 70, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(256, 128, 30, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#b9221a';
  ctx.beginPath();
  ctx.arc(256, 128, 9, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Painted painterly sakura blossom foliage cluster card (transparent alpha) for layered anime trees!
 */
export function createSakuraFoliageTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);

  const palettes = ['#ffd2e6', '#ffb7d8', '#f795c2', '#ffe9f3', '#e87aad'];
  for (let i = 0; i < 65; i++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.pow(Math.random(), 0.65) * 86;
    const x = 128 + Math.cos(angle) * dist;
    const y = 128 + Math.sin(angle) * dist;
    const sz = 10 + Math.random() * 14;
    const col = palettes[i % palettes.length];

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.random() * Math.PI * 2);
    // 5-petal blossom cluster
    ctx.fillStyle = col;
    for (let p = 0; p < 5; p++) {
      ctx.rotate((Math.PI * 2) / 5);
      ctx.beginPath();
      ctx.ellipse(sz * 0.45, 0, sz * 0.55, sz * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffe29a';
    ctx.beginPath();
    ctx.arc(0, 0, sz * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Painted Konoha Japanese Cedar / Pine foliage cluster card.
 */
export function createPineFoliageTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);

  const greens = ['#26522d', '#336b36', '#428540', '#1d4023', '#529948'];
  for (let i = 0; i < 85; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.pow(Math.random(), 0.65) * 90;
    const x = 128 + Math.cos(a) * d;
    const y = 128 + Math.sin(a) * d;
    const len = 16 + Math.random() * 20;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a + (Math.random() - 0.5) * 0.9);
    ctx.fillStyle = greens[i % greens.length];
    ctx.beginPath();
    ctx.ellipse(0, 0, len, len * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Rich Naruto-style Fūinjutsu (封印术式) ground summoning circle texture.
 */
export function createChakraArrayTexture(element: 'fire' | 'water'): THREE.CanvasTexture {
  const s = 512;
  const [c, ctx] = makeCanvas(s, s);
  const cx = s / 2;
  const primary = element === 'fire' ? '#ff7c30' : '#3ed6ff';
  const bright = element === 'fire' ? '#fff0c4' : '#e0faff';

  ctx.clearRect(0, 0, s, s);
  ctx.save();
  ctx.translate(cx, cx);

  // Soft glow base
  const g = ctx.createRadialGradient(0, 0, 20, 0, 0, 240);
  g.addColorStop(0, element === 'fire' ? 'rgba(255,140,40,0.34)' : 'rgba(50,210,255,0.34)');
  g.addColorStop(0.65, element === 'fire' ? 'rgba(255,60,10,0.12)' : 'rgba(15,120,255,0.12)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 240, 0, Math.PI * 2);
  ctx.fill();

  // Concentric calligraphy rings
  ctx.strokeStyle = primary;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, 224, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = bright;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, 210, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([18, 12]);
  ctx.strokeStyle = primary;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 162, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 12 zodiac seal glyphs around the perimeter ring
  const seals = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
  ctx.font = 'bold 26px "Songti SC", "Kaiti SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = bright;
  ctx.shadowColor = primary;
  ctx.shadowBlur = 10;

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.save();
    ctx.rotate(a);
    ctx.translate(0, -186);
    ctx.fillText(seals[i], 0, 0);
    ctx.restore();
  }

  // Inner geometric hexagram / seal spokes
  ctx.strokeStyle = primary;
  ctx.lineWidth = 3;
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let i = 0; i <= 3; i++) {
      const a = (i / 3) * Math.PI * 2 + (pass * Math.PI) / 3;
      const x = Math.cos(a) * 140;
      const y = Math.sin(a) * 140;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Center kanji
  ctx.font = 'bold 92px "Songti SC", "Kaiti SC", serif';
  ctx.fillStyle = bright;
  ctx.fillText(element === 'fire' ? '火' : '水', 0, 4);

  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function createScorchDecalTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  const g = ctx.createRadialGradient(256, 256, 18, 256, 256, 240);
  g.addColorStop(0, 'rgba(12, 8, 6, 0.94)');
  g.addColorStop(0.38, 'rgba(34, 18, 10, 0.78)');
  g.addColorStop(0.62, 'rgba(180, 56, 12, 0.28)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  // Radial blast fracture lines
  ctx.strokeStyle = 'rgba(255, 110, 28, 0.42)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.random() * 0.2;
    ctx.beginPath();
    ctx.moveTo(256 + Math.cos(a) * 28, 256 + Math.sin(a) * 28);
    ctx.lineTo(256 + Math.cos(a) * (120 + Math.random() * 80), 256 + Math.sin(a) * (120 + Math.random() * 80));
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function createWaterRippleDecalTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  const g = ctx.createRadialGradient(256, 256, 20, 256, 256, 240);
  g.addColorStop(0, 'rgba(14, 76, 124, 0.55)');
  g.addColorStop(0.55, 'rgba(32, 138, 198, 0.38)');
  g.addColorStop(0.85, 'rgba(180, 238, 255, 0.24)');
  g.addColorStop(1, 'rgba(20, 110, 200, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = 'rgba(220, 248, 255, 0.45)';
  ctx.lineWidth = 4;
  for (const r of [90, 148, 200]) {
    ctx.beginPath();
    ctx.arc(256, 256, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function createSoftSmokeTex(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  for (let i = 0; i < 12; i++) {
    const ox = 64 + (Math.random() - 0.5) * 32;
    const oy = 64 + (Math.random() - 0.5) * 32;
    const r = 20 + Math.random() * 28;
    const g = ctx.createRadialGradient(ox, oy, 2, ox, oy, r);
    g.addColorStop(0, 'rgba(235,244,252,0.28)');
    g.addColorStop(0.6, 'rgba(195,212,226,0.12)');
    g.addColorStop(1, 'rgba(170,190,210,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}
