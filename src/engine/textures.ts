import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap?: THREE.CanvasTexture;
  dispose: () => void;
}

export interface LeatherGloveTextureSet extends PbrTextureSet {
  armorMap: THREE.CanvasTexture;
  armorNormalMap: THREE.CanvasTexture;
  armorRoughnessMap: THREE.CanvasTexture;
}

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function configureTex(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function heightToNormalCanvas(
  heightData: Float32Array,
  size: number,
  strength: number,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heightData[y * size + xp] - heightData[y * size + xm]) * strength;
      const dy = (heightData[yp * size + x] - heightData[ym * size + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Grazing Fresnel edge-wear enhancement adapted from gunShader.ts
 */
export function enhanceGunMetalMaterial<
  T extends THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial,
>(
  material: T,
  opts: { edgeWear?: number; sheenColor?: number; sheenStrength?: number } = {},
): T {
  const edgeWear = opts.edgeWear ?? 0.44;
  const sheenColor = new THREE.Color(opts.sheenColor ?? 0x9ab2cc);
  const sheenStrength = opts.sheenStrength ?? 0.22;
  if (material instanceof THREE.MeshPhysicalMaterial) {
    material.sheen = Math.max(material.sheen, sheenStrength);
    material.sheenColor.copy(sheenColor);
    material.sheenRoughness = Math.min(0.6, Math.max(0.22, material.roughness + 0.1));
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGunEdgeWear = { value: edgeWear };
    shader.uniforms.uGunEdgeTint = { value: sheenColor };
    shader.fragmentShader =
      `uniform float uGunEdgeWear;\nuniform vec3 uGunEdgeTint;\n` +
      shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `
        vec3 gunViewDir = normalize(vViewPosition);
        float gunRim = pow(1.0 - clamp(abs(dot(normalize(normal), gunViewDir)), 0.0, 1.0), 3.2);
        gl_FragColor.rgb += uGunEdgeTint * (gunRim * uGunEdgeWear * 0.12);
        #include <dithering_fragment>
        `,
      );
  };
  material.customProgramCacheKey = () =>
    `gun_metal_${edgeWear.toFixed(2)}_${sheenColor.getHexString()}`;
  return material;
}

export function createGunmetalTexture(anisotropy: number): PbrTextureSet {
  const size = 256;
  const rand = makePrng(198401);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const height = new Float32Array(size * size);

  cCtx.fillStyle = '#2c3138';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#5c5c5c';
  rCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const streak = (rand() - 0.5) * 14;
    const baseR = 46 + streak;
    const baseG = 50 + streak;
    const baseB = 57 + streak;
    cCtx.fillStyle = `rgb(${Math.round(baseR)},${Math.round(baseG)},${Math.round(baseB)})`;
    cCtx.fillRect(0, y, size, 1);

    const roughVal = Math.round(78 + (rand() - 0.5) * 32);
    rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
    rCtx.fillRect(0, y, size, 1);
    for (let x = 0; x < size; x++) {
      height[y * size + x] = 0.5 + streak * 0.008 + (rand() - 0.5) * 0.06;
    }
  }
  // Fine brushed scratches
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 12 + rand() * 44;
    cCtx.strokeStyle = rand() > 0.5 ? 'rgba(175,190,208,0.14)' : 'rgba(12,15,18,0.18)';
    cCtx.lineWidth = 0.7;
    cCtx.beginPath();
    cCtx.moveTo(x, y);
    cCtx.lineTo(x + len, y + (rand() - 0.5) * 2.5);
    cCtx.stroke();
  }

  const normalC = heightToNormalCanvas(height, size, 1.8);
  const map = configureTex(colorC, anisotropy, true, 1, 1);
  const normalMap = configureTex(normalC, anisotropy, false, 1, 1);
  const roughnessMap = configureTex(roughC, anisotropy, false, 1, 1);
  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createRustedRussianSteelTextures(anisotropy: number): PbrTextureSet {
  const size = 256;
  const rand = makePrng(774122);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const metalC = document.createElement('canvas');
  metalC.width = size;
  metalC.height = size;
  const mCtx = metalC.getContext('2d')!;
  const height = new Float32Array(size * size);

  cCtx.fillStyle = '#333840';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#6e6e6e';
  rCtx.fillRect(0, 0, size, size);
  mCtx.fillStyle = '#d8d8d8';
  mCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < size * size; i++) {
    height[i] = 0.5 + (rand() - 0.5) * 0.14;
  }

  // Oil patina & oxidized Soviet steel mottling
  for (let i = 0; i < 95; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 24;
    const isRust = rand() < 0.34;
    const grad = cCtx.createRadialGradient(x, y, 1, x, y, r);
    if (isRust) {
      grad.addColorStop(0, 'rgba(98,48,26,0.52)');
      grad.addColorStop(1, 'rgba(98,48,26,0)');
    } else {
      grad.addColorStop(0, 'rgba(20,24,29,0.45)');
      grad.addColorStop(1, 'rgba(20,24,29,0)');
    }
    cCtx.fillStyle = grad;
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    if (isRust) {
      rCtx.fillStyle = 'rgba(220,220,220,0.45)';
      rCtx.beginPath();
      rCtx.arc(x, y, r * 0.8, 0, Math.PI * 2);
      rCtx.fill();
      mCtx.fillStyle = 'rgba(40,40,40,0.5)';
      mCtx.beginPath();
      mCtx.arc(x, y, r * 0.75, 0, Math.PI * 2);
      mCtx.fill();
    }
  }

  const normalC = heightToNormalCanvas(height, size, 2.4);
  const map = configureTex(colorC, anisotropy, true, 1, 1);
  const normalMap = configureTex(normalC, anisotropy, false, 1, 1);
  const roughnessMap = configureTex(roughC, anisotropy, false, 1, 1);
  const metalnessMap = configureTex(metalC, anisotropy, false, 1, 1);
  return {
    map,
    normalMap,
    roughnessMap,
    metalnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      metalnessMap.dispose();
    },
  };
}

export function createSovietBakeliteTextures(anisotropy: number): PbrTextureSet {
  const size = 256;
  const rand = makePrng(51908);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const height = new Float32Array(size * size);

  cCtx.fillStyle = '#5c2618';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#787878';
  rCtx.fillRect(0, 0, size, size);

  // Phenolic bakelite marbling + diamond checkering
  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 34;
    const g = cCtx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, rand() > 0.5 ? 'rgba(130,52,24,0.38)' : 'rgba(34,12,8,0.42)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    cCtx.fillStyle = g;
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d1 = Math.sin((x + y) * 0.55);
      const d2 = Math.sin((x - y) * 0.55);
      height[y * size + x] = 0.5 + d1 * d2 * 0.25;
    }
  }

  const normalC = heightToNormalCanvas(height, size, 2.2);
  const map = configureTex(colorC, anisotropy, true, 1, 1);
  const normalMap = configureTex(normalC, anisotropy, false, 1, 1);
  const roughnessMap = configureTex(roughC, anisotropy, false, 1, 1);
  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createBlackLeatherGloveTextures(anisotropy: number): LeatherGloveTextureSet {
  const size = 256;
  const rand = makePrng(30219);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const height = new Float32Array(size * size);

  cCtx.fillStyle = '#181b20';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#b4b4b4';
  rCtx.fillRect(0, 0, size, size);

  // Pebbled full-grain leather cells
  for (let i = 0; i < 1400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 1.6 + rand() * 2.4;
    const shade = 20 + Math.round(rand() * 22);
    cCtx.fillStyle = `rgb(${shade},${shade + 2},${shade + 5})`;
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    const ix = Math.floor(x) % size;
    const iy = Math.floor(y) % size;
    height[iy * size + ix] = 0.72 + rand() * 0.25;
  }

  // Carbon-kevlar hard-knuckle weave
  const armorC = document.createElement('canvas');
  armorC.width = 128;
  armorC.height = 128;
  const aCtx = armorC.getContext('2d')!;
  const aRoughC = document.createElement('canvas');
  aRoughC.width = 128;
  aRoughC.height = 128;
  const arCtx = aRoughC.getContext('2d')!;
  const aHeight = new Float32Array(128 * 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const cell = ((x >> 2) + (y >> 2)) & 1;
      const v = cell ? 34 : 21;
      aCtx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      aCtx.fillRect(x, y, 1, 1);
      const rv = cell ? 135 : 170;
      arCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      arCtx.fillRect(x, y, 1, 1);
      aHeight[y * 128 + x] = cell ? 0.65 : 0.35;
    }
  }

  const normalC = heightToNormalCanvas(height, size, 2.2);
  const armorNormC = heightToNormalCanvas(aHeight, 128, 2.0);
  const map = configureTex(colorC, anisotropy, true, 2, 2);
  const normalMap = configureTex(normalC, anisotropy, false, 2, 2);
  const roughnessMap = configureTex(roughC, anisotropy, false, 2, 2);
  const armorMap = configureTex(armorC, anisotropy, true, 3, 3);
  const armorNormalMap = configureTex(armorNormC, anisotropy, false, 3, 3);
  const armorRoughnessMap = configureTex(aRoughC, anisotropy, false, 3, 3);

  return {
    map,
    normalMap,
    roughnessMap,
    armorMap,
    armorNormalMap,
    armorRoughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      armorMap.dispose();
      armorNormalMap.dispose();
      armorRoughnessMap.dispose();
    },
  };
}

export function createBlackLeatherJacketTextures(anisotropy: number): PbrTextureSet {
  const size = 256;
  const rand = makePrng(90441);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const height = new Float32Array(size * size);

  cCtx.fillStyle = '#15181d';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c4c4c4';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < size * size; i++) {
    height[i] = 0.5 + (rand() - 0.5) * 0.14;
  }

  // Heavy leather creases & dust wear
  for (let i = 0; i < 42; i++) {
    const y = rand() * size;
    cCtx.strokeStyle = rand() > 0.5 ? 'rgba(54,60,70,0.22)' : 'rgba(6,8,10,0.34)';
    cCtx.lineWidth = 1.4 + rand() * 2.2;
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.quadraticCurveTo(size * 0.5, y + (rand() - 0.5) * 26, size, y + (rand() - 0.5) * 14);
    cCtx.stroke();
  }

  const normalC = heightToNormalCanvas(height, size, 1.9);
  const map = configureTex(colorC, anisotropy, true, 2, 2);
  const normalMap = configureTex(normalC, anisotropy, false, 2, 2);
  const roughnessMap = configureTex(roughC, anisotropy, false, 2, 2);
  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createConcreteTextures(anisotropy: number, darkWet = false): PbrTextureSet {
  const size = 512;
  const rand = makePrng(darkWet ? 11882 : 66104);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const height = new Float32Array(size * size);

  cCtx.fillStyle = darkWet ? '#30363c' : '#4a5057';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = darkWet ? '#9c9c9c' : '#d2d2d2';
  rCtx.fillRect(0, 0, size, size);

  // Grime patches & damp oil slicks
  for (let i = 0; i < 140; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 16 + rand() * 68;
    const wet = darkWet && rand() < 0.35;
    const g = cCtx.createRadialGradient(x, y, 2, x, y, r);
    if (wet) {
      g.addColorStop(0, 'rgba(18,22,26,0.45)');
      g.addColorStop(1, 'rgba(18,22,26,0)');
    } else if (rand() > 0.5) {
      g.addColorStop(0, 'rgba(92,98,104,0.18)');
      g.addColorStop(1, 'rgba(92,98,104,0)');
    } else {
      g.addColorStop(0, 'rgba(26,30,34,0.28)');
      g.addColorStop(1, 'rgba(26,30,34,0)');
    }
    cCtx.fillStyle = g;
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    if (wet) {
      const rg = rCtx.createRadialGradient(x, y, 2, x, y, r * 0.85);
      rg.addColorStop(0, 'rgba(42,42,42,0.85)');
      rg.addColorStop(1, 'rgba(155,155,155,0)');
      rCtx.fillStyle = rg;
      rCtx.beginPath();
      rCtx.arc(x, y, r * 0.85, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  // Expansion seams
  cCtx.strokeStyle = 'rgba(14,17,20,0.58)';
  cCtx.lineWidth = 3;
  cCtx.strokeRect(2, 2, size - 4, size - 4);
  cCtx.beginPath();
  cCtx.moveTo(size * 0.5, 0);
  cCtx.lineTo(size * 0.5, size);
  cCtx.moveTo(0, size * 0.5);
  cCtx.lineTo(size, size * 0.5);
  cCtx.stroke();

  // Surface aggregate micro-noise
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const seam =
        x < 4 || y < 4 || Math.abs(x - size * 0.5) < 2 || Math.abs(y - size * 0.5) < 2 ? -0.35 : 0;
      height[y * size + x] = 0.5 + seam + (rand() - 0.5) * 0.16;
    }
  }

  // Cracks
  for (let i = 0; i < 12; i++) {
    let cx = rand() * size;
    let cy = rand() * size;
    cCtx.strokeStyle = 'rgba(18,20,22,0.42)';
    cCtx.lineWidth = 1.2;
    cCtx.beginPath();
    cCtx.moveTo(cx, cy);
    for (let s = 0; s < 6; s++) {
      cx += (rand() - 0.5) * 42;
      cy += (rand() - 0.5) * 42;
      cCtx.lineTo(cx, cy);
    }
    cCtx.stroke();
  }

  const normalC = heightToNormalCanvas(height, size, 2.2);
  const map = configureTex(colorC, anisotropy, true, 1, 1);
  const normalMap = configureTex(normalC, anisotropy, false, 1, 1);
  const roughnessMap = configureTex(roughC, anisotropy, false, 1, 1);
  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createBrickTextures(anisotropy: number): PbrTextureSet {
  const size = 512;
  const rand = makePrng(40981);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const height = new Float32Array(size * size);

  // Mortar background
  cCtx.fillStyle = '#33363a';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#e0e0e0';
  rCtx.fillRect(0, 0, size, size);

  const rows = 16;
  const cols = 8;
  const bh = size / rows;
  const bw = size / cols;
  const mortar = 3;

  for (let row = 0; row < rows; row++) {
    const offset = (row % 2) * (bw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * bw + offset;
      const y = row * bh;
      const v = 56 + Math.round((rand() - 0.5) * 20);
      const r = v + 18 + Math.round((rand() - 0.5) * 14);
      const g = v + 4 + Math.round((rand() - 0.5) * 8);
      const b = v - 2 + Math.round((rand() - 0.5) * 8);
      cCtx.fillStyle = `rgb(${r},${g},${b})`;
      cCtx.fillRect(x + mortar, y + mortar, bw - mortar * 2, bh - mortar * 2);

      const rv = 185 + Math.round((rand() - 0.5) * 30);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(x + mortar, y + mortar, bw - mortar * 2, bh - mortar * 2);
    }
  }

  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / bh);
    const offset = (row % 2) * (bw * 0.5);
    const ly = y - row * bh;
    for (let x = 0; x < size; x++) {
      const lx = ((x - offset) % bw + bw) % bw;
      const isMortar = ly < mortar || ly > bh - mortar || lx < mortar || lx > bw - mortar;
      height[y * size + x] = (isMortar ? 0.22 : 0.72) + (rand() - 0.5) * 0.1;
    }
  }

  // Soot drips from ceiling
  const soot = cCtx.createLinearGradient(0, 0, 0, size * 0.4);
  soot.addColorStop(0, 'rgba(10,12,14,0.45)');
  soot.addColorStop(1, 'rgba(10,12,14,0)');
  cCtx.fillStyle = soot;
  cCtx.fillRect(0, 0, size, size * 0.4);

  const normalC = heightToNormalCanvas(height, size, 2.5);
  const map = configureTex(colorC, anisotropy, true, 1, 1);
  const normalMap = configureTex(normalC, anisotropy, false, 1, 1);
  const roughnessMap = configureTex(roughC, anisotropy, false, 1, 1);
  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createCrateWoodTextures(anisotropy: number): PbrTextureSet {
  const size = 256;
  const rand = makePrng(88213);
  const colorC = document.createElement('canvas');
  colorC.width = size;
  colorC.height = size;
  const cCtx = colorC.getContext('2d')!;
  const roughC = document.createElement('canvas');
  roughC.width = size;
  roughC.height = size;
  const rCtx = roughC.getContext('2d')!;
  const height = new Float32Array(size * size);

  cCtx.fillStyle = '#4c4337';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#cfcfcf';
  rCtx.fillRect(0, 0, size, size);

  // Horizontal planks
  const planks = 6;
  const ph = size / planks;
  for (let p = 0; p < planks; p++) {
    const shade = Math.round((rand() - 0.5) * 16);
    cCtx.fillStyle = `rgb(${74 + shade},${65 + shade},${52 + shade})`;
    cCtx.fillRect(0, p * ph + 2, size, ph - 3);
    cCtx.fillStyle = '#1b1814';
    cCtx.fillRect(0, p * ph, size, 2);
  }

  // Timber frame border & stencil mark
  cCtx.strokeStyle = '#332d25';
  cCtx.lineWidth = 14;
  cCtx.strokeRect(7, 7, size - 14, size - 14);
  cCtx.fillStyle = 'rgba(180,175,155,0.22)';
  cCtx.font = 'bold 24px monospace';
  cCtx.fillText('ГРУЗ-47', 42, 136);

  for (let y = 0; y < size; y++) {
    const seam = y % Math.round(ph) < 2 ? -0.3 : 0;
    for (let x = 0; x < size; x++) {
      height[y * size + x] = 0.55 + seam + Math.sin(y * 0.65) * 0.04 + (rand() - 0.5) * 0.08;
    }
  }

  const normalC = heightToNormalCanvas(height, size, 2.0);
  const map = configureTex(colorC, anisotropy, true, 1, 1);
  const normalMap = configureTex(normalC, anisotropy, false, 1, 1);
  const roughnessMap = configureTex(roughC, anisotropy, false, 1, 1);
  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}
