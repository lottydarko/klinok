import * as THREE from 'three';
import {
  createGunmetalTexture,
  createRustedRussianSteelTextures,
  createSovietBakeliteTextures,
  enhanceGunMetalMaterial,
} from './textures';

export interface DuelSwordRig {
  root: THREE.Group;
  bladeGroup: THREE.Group;
  tipAnchor: THREE.Object3D;
  midAnchor: THREE.Object3D;
  guardAnchor: THREE.Object3D;
  setSlashTrail: (intensity: number) => void;
  setBloodOnBlade: (amount01: number) => void;
  dispose: () => void;
}

export interface SovietPistolRig {
  root: THREE.Group;
  slideGroup: THREE.Group;
  magGroup: THREE.Group;
  triggerPivot: THREE.Group;
  muzzleAnchor: THREE.Object3D;
  setSlideOffset: (back01: number) => void;
  setMagDrop: (dropMeters: number) => void;
  setTriggerPull: (pull01: number) => void;
  setMuzzleFlash: (intensity: number) => void;
  updateAmmoLeds: (ammo: number, maxAmmo: number, isReloading: boolean, elapsed: number) => void;
  dispose: () => void;
}

/**
 * Curved shinogi-zukuri beveled tactical sword adapted from sword.ts.
 * Coordinate convention: hilt centered near origin (right hand y ≈ -0.055, left hand y ≈ -0.15),
 * blade extends along +Y to y ≈ 0.80 with razor edge facing forward (-Z) and gentle +Z sori curve.
 */
export function buildDuelSword(maxAnisotropy: number): DuelSwordRig {
  const root = new THREE.Group();
  root.name = 'DuelSword';

  const gunmetal = createGunmetalTexture(maxAnisotropy);
  const steel = createRustedRussianSteelTextures(maxAnisotropy);
  const disposables: Array<{ dispose: () => void }> = [gunmetal, steel];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  // Brushed dark forged carbon-steel spine
  const bladeSpineMat = trackMat(
    enhanceGunMetalMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0xbcc7d4,
        map: gunmetal.map,
        normalMap: gunmetal.normalMap,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: gunmetal.roughnessMap,
        metalness: 0.95,
        roughness: 0.19,
        anisotropy: 0.82,
        clearcoat: 0.35,
        clearcoatRoughness: 0.14,
        envMapIntensity: 1.75,
      }),
      { edgeWear: 0.5, sheenColor: 0xd0e2f5, sheenStrength: 0.25 },
    ),
  );

  // Mirror-honed cutting edge (hamon highlight)
  const bladeEdgeMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xeef5fc,
      metalness: 0.99,
      roughness: 0.08,
      anisotropy: 0.88,
      clearcoat: 0.5,
      clearcoatRoughness: 0.08,
      envMapIntensity: 2.0,
    }),
  );

  // Dark maroon blood sheen overlay near blade edge
  const bloodOverlayMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x3b0509,
      roughness: 0.16,
      metalness: 0.05,
      clearcoat: 0.9,
      transparent: true,
      opacity: 0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  // Matte CNC carbon-steel guard & pommel
  const guardMat = trackMat(
    enhanceGunMetalMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0x181c22,
        map: steel.map,
        normalMap: steel.normalMap,
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughnessMap: steel.roughnessMap,
        metalness: 0.78,
        roughness: 0.36,
        clearcoat: 0.2,
        envMapIntensity: 1.3,
      }),
      { edgeWear: 0.45 },
    ),
  );

  const collarMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x909aa6,
      metalness: 0.92,
      roughness: 0.24,
      anisotropy: 0.65,
    }),
  );

  const wrapMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1d22,
      roughness: 0.86,
      metalness: 0.06,
    }),
  );

  const accentMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xc24812,
      metalness: 0.55,
      roughness: 0.3,
      clearcoat: 0.4,
    }),
  );

  const trailMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xd9ecff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const bladeGroup = new THREE.Group();
  root.add(bladeGroup);

  // 1. Sculpted curved beveled blade (shinogi-zukuri diamond cross-section)
  const segs = 28;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ringPts = 5;

  const edgePositions: number[] = [];
  const edgeIndices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = 0.018 + t * 0.785;
    const curveZ = t * t * 0.044;
    let width = THREE.MathUtils.lerp(0.033, 0.024, t);
    let halfThick = THREE.MathUtils.lerp(0.0046, 0.0025, t);
    if (t > 0.86) {
      const tipT = (t - 0.86) / 0.14;
      const taper = Math.pow(1 - tipT, 0.72);
      width *= Math.max(0.02, taper);
      halfThick *= Math.max(0.05, taper);
    }
    const zSpine = curveZ + width * 0.42;
    const zRidge = curveZ + width * 0.12;
    const zEdge = curveZ - width * 0.58;

    const ring: Array<[number, number, number, number]> = [
      [0, y, zSpine, 0.0],
      [halfThick, y, zRidge, 0.25],
      [0, y, zEdge, 0.5],
      [-halfThick, y, zRidge, 0.75],
      [0, y, zSpine, 1.0],
    ];
    for (let j = 0; j < ringPts; j++) {
      positions.push(ring[j][0], ring[j][1], ring[j][2]);
      uvs.push(ring[j][3], t * 5.0);
    }

    const zEdgeBack = curveZ - width * 0.26;
    const edgeThick = halfThick * 0.56;
    edgePositions.push(edgeThick, y, zEdgeBack);
    edgePositions.push(0, y, zEdge - 0.0005);
    edgePositions.push(-edgeThick, y, zEdgeBack);
  }

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < ringPts - 1; j++) {
      const a = i * ringPts + j;
      const b = (i + 1) * ringPts + j;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const ea = i * 3;
    const eb = (i + 1) * 3;
    edgeIndices.push(ea, eb, ea + 1, eb, eb + 1, ea + 1);
    edgeIndices.push(ea + 1, eb + 1, ea + 2, eb + 1, eb + 2, ea + 2);
  }

  const spineGeo = trackGeo(new THREE.BufferGeometry());
  spineGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  spineGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  spineGeo.setIndex(indices);
  spineGeo.computeVertexNormals();
  const spineMesh = new THREE.Mesh(spineGeo, bladeSpineMat);
  spineMesh.castShadow = true;
  bladeGroup.add(spineMesh);

  const edgeGeo = trackGeo(new THREE.BufferGeometry());
  edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
  edgeGeo.setIndex(edgeIndices);
  edgeGeo.computeVertexNormals();
  const edgeMesh = new THREE.Mesh(edgeGeo, bladeEdgeMat);
  bladeGroup.add(edgeMesh);

  const bloodEdgeMesh = new THREE.Mesh(edgeGeo, bloodOverlayMat);
  bloodEdgeMesh.scale.set(1.06, 1.0, 1.04);
  bladeGroup.add(bloodEdgeMesh);

  // Dynamic steel motion-arc trail ribbon trailing behind blade edge
  const trailGeo = trackGeo(new THREE.PlaneGeometry(0.16, 0.72, 1, 8));
  const trailPos = trailGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < trailPos.count; i++) {
    const ty = (trailPos.getY(i) + 0.36) / 0.72;
    const curveZ = ty * ty * 0.044;
    const tx = trailPos.getX(i);
    // Fan outward behind the blade along +Z (trailing wake of -Z cutting edge)
    trailPos.setXYZ(i, 0, 0.08 + ty * 0.72, curveZ + (tx + 0.08) * 1.15);
  }
  trailGeo.computeVertexNormals();
  const trailMesh = new THREE.Mesh(trailGeo, trailMat);
  trailMesh.visible = false;
  bladeGroup.add(trailMesh);

  // 2. Titanium habaki collar
  const habakiGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.028, 0.038));
  const habaki = new THREE.Mesh(habakiGeo, collarMat);
  habaki.position.set(0, 0.022, 0.0);
  bladeGroup.add(habaki);

  // 3. Sculpted tactical tsuba guard
  const tsubaShape = new THREE.Shape();
  tsubaShape.absellipse(0, 0, 0.036, 0.048, 0, Math.PI * 2, false, 0);
  const tsubaGeo = trackGeo(
    new THREE.ExtrudeGeometry(tsubaShape, {
      depth: 0.008,
      bevelEnabled: true,
      bevelThickness: 0.0018,
      bevelSize: 0.0018,
      bevelSegments: 3,
    }),
  );
  tsubaGeo.rotateX(Math.PI / 2);
  const tsuba = new THREE.Mesh(tsubaGeo, guardMat);
  tsuba.position.set(0, 0.006, 0);
  tsuba.castShadow = true;
  bladeGroup.add(tsuba);

  const guardInlay = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.048, 0.0028, 0.006)),
    accentMat,
  );
  guardInlay.position.set(0, 0.002, -0.032);
  bladeGroup.add(guardInlay);

  // 4. Oval ergonomic wrapped tsuka hilt (y ∈ [-0.25, -0.005])
  const hiltCoreGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.015, 0.242, 16));
  hiltCoreGeo.scale(0.84, 1.0, 1.24);
  const hiltCore = new THREE.Mesh(hiltCoreGeo, wrapMat);
  hiltCore.position.set(0, -0.126, 0.002);
  hiltCore.castShadow = true;
  bladeGroup.add(hiltCore);

  const wrapBandGeo = trackGeo(new THREE.TorusGeometry(0.0156, 0.0025, 6, 14));
  wrapBandGeo.scale(0.82, 1.24, 1.0);
  wrapBandGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < 11; i++) {
    const band = new THREE.Mesh(wrapBandGeo, guardMat);
    band.position.set(0, -0.018 - i * 0.02, 0.002);
    band.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.18;
    bladeGroup.add(band);
  }

  // 5. Pommel cap
  const pommelGeo = trackGeo(new THREE.CylinderGeometry(0.0155, 0.0138, 0.02, 16));
  pommelGeo.scale(0.86, 1.0, 1.26);
  const pommel = new THREE.Mesh(pommelGeo, guardMat);
  pommel.position.set(0, -0.252, 0.003);
  bladeGroup.add(pommel);

  const pommelInlay = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.008, 0.003, 0.026)),
    accentMat,
  );
  pommelInlay.position.set(0, -0.263, 0.003);
  bladeGroup.add(pommelInlay);

  const tipAnchor = new THREE.Object3D();
  tipAnchor.position.set(0, 0.79, 0.02);
  bladeGroup.add(tipAnchor);

  const midAnchor = new THREE.Object3D();
  midAnchor.position.set(0, 0.42, 0.0);
  bladeGroup.add(midAnchor);

  const guardAnchor = new THREE.Object3D();
  guardAnchor.position.set(0, 0.03, -0.015);
  bladeGroup.add(guardAnchor);

  return {
    root,
    bladeGroup,
    tipAnchor,
    midAnchor,
    guardAnchor,
    setSlashTrail(intensity: number) {
      const v = THREE.MathUtils.clamp(intensity, 0, 1);
      if (v <= 0.02) {
        trailMesh.visible = false;
        trailMat.opacity = 0;
        return;
      }
      trailMesh.visible = true;
      trailMat.opacity = v * 0.52;
    },
    setBloodOnBlade(amount01: number) {
      bloodOverlayMat.opacity = THREE.MathUtils.clamp(amount01, 0, 0.85);
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

function createStarburstFlashTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  const halo = ctx.createRadialGradient(half, half, 2, half, half, half * 0.94);
  halo.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  halo.addColorStop(0.2, 'rgba(255,238,200,0.92)');
  halo.addColorStop(0.48, 'rgba(255,165,68,0.52)');
  halo.addColorStop(1.0, 'rgba(255,140,40,0.0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(half, half);
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + (i % 2) * 0.16;
    ctx.save();
    ctx.rotate(angle);
    const pg = ctx.createLinearGradient(0, 0, half * 0.94, 0);
    pg.addColorStop(0.0, 'rgba(255,255,255,0.95)');
    pg.addColorStop(0.45, 'rgba(255,176,78,0.55)');
    pg.addColorStop(1.0, 'rgba(255,140,40,0.0)');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.quadraticCurveTo(half * 0.48, -22, half * 0.95, 0);
    ctx.quadraticCurveTo(half * 0.48, 22, 0, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soviet Makarov-inspired combat pistol adapted from pistol.ts & russianWeapons.ts:
 * blued/oxidized stamped Russian steel slide with open ejection port & stainless chamber hood,
 * rear cocking serrations, arched rear plate with Soviet ammo status LEDs,
 * Soviet bakelite grip panels, removable magazine, and starburst muzzle flash.
 * Barrel points along -Z, grip extends along -Y / +Z.
 */
export function buildSovietPistol(maxAnisotropy: number): SovietPistolRig {
  const root = new THREE.Group();
  root.name = 'SovietPistolPM';

  const steelSet = createRustedRussianSteelTextures(maxAnisotropy);
  const gunmetal = createGunmetalTexture(maxAnisotropy);
  const bakelite = createSovietBakeliteTextures(maxAnisotropy);
  const flashTex = createStarburstFlashTexture(maxAnisotropy);

  const disposables: Array<{ dispose: () => void }> = [steelSet, gunmetal, bakelite, flashTex];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const slideMat = trackMat(
    enhanceGunMetalMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0xc2cbd4,
        map: steelSet.map,
        normalMap: steelSet.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: steelSet.roughnessMap,
        metalnessMap: steelSet.metalnessMap,
        metalness: 0.9,
        roughness: 0.82,
        clearcoat: 0.14,
        envMapIntensity: 1.4,
      }),
      { edgeWear: 0.56, sheenColor: 0x9ab2cc, sheenStrength: 0.25 },
    ),
  );

  const frameMat = trackMat(
    enhanceGunMetalMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0x262b32,
        map: gunmetal.map,
        normalMap: gunmetal.normalMap,
        roughnessMap: gunmetal.roughnessMap,
        metalness: 0.82,
        roughness: 0.44,
        envMapIntensity: 1.25,
      }),
      { edgeWear: 0.42 },
    ),
  );

  const barrelSteelMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xcbd4de,
      metalness: 0.96,
      roughness: 0.18,
      anisotropy: 0.75,
      envMapIntensity: 1.65,
    }),
  );

  const bakeliteMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: bakelite.map,
      normalMap: bakelite.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: bakelite.roughnessMap,
      roughness: 0.62,
      metalness: 0.04,
      clearcoat: 0.34,
      clearcoatRoughness: 0.38,
    }),
  );

  const sightDotMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8ffe0,
      emissive: new THREE.Color(0x4ade80),
      emissiveIntensity: 1.3,
      roughness: 0.25,
    }),
  );

  const ledMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x90ffb8,
      emissive: new THREE.Color(0x22ff6a),
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
  );

  const slideW = 0.025;
  const slideH = 0.024;
  const bevel = 0.004;

  // Contoured arched slide profile
  const slideShape = new THREE.Shape();
  slideShape.moveTo(-slideW / 2, 0);
  slideShape.lineTo(slideW / 2, 0);
  slideShape.lineTo(slideW / 2, slideH - bevel);
  slideShape.quadraticCurveTo(slideW / 2, slideH, slideW / 2 - bevel, slideH);
  slideShape.lineTo(-slideW / 2 + bevel, slideH);
  slideShape.quadraticCurveTo(-slideW / 2, slideH, -slideW / 2, slideH - bevel);
  slideShape.closePath();

  const slideGroup = new THREE.Group();
  slideGroup.position.set(0, 0.011, 0);
  root.add(slideGroup);

  // Rear slide segment
  const rearSlideGeo = trackGeo(
    new THREE.ExtrudeGeometry(slideShape, {
      depth: 0.056,
      bevelEnabled: true,
      bevelThickness: 0.002,
      bevelSize: 0.001,
      bevelSegments: 3,
      curveSegments: 10,
    }),
  );
  rearSlideGeo.translate(0, 0, -0.006);
  const rearSlide = new THREE.Mesh(rearSlideGeo, slideMat);
  rearSlide.castShadow = true;
  slideGroup.add(rearSlide);

  // Front slide segment (leaving real open ejection window z ∈ [-0.044, -0.006])
  const frontSlideGeo = trackGeo(
    new THREE.ExtrudeGeometry(slideShape, {
      depth: 0.078,
      bevelEnabled: true,
      bevelThickness: 0.0016,
      bevelSize: 0.0009,
      bevelSegments: 3,
      curveSegments: 10,
    }),
  );
  frontSlideGeo.translate(0, 0, -0.122);
  const frontSlide = new THREE.Mesh(frontSlideGeo, slideMat);
  frontSlide.castShadow = true;
  slideGroup.add(frontSlide);

  // Ejection port left wall & dark breech
  const portLeft = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.0065, slideH, 0.039)),
    slideMat,
  );
  portLeft.position.set(-slideW / 2 + 0.0033, slideH * 0.5, -0.025);
  slideGroup.add(portLeft);

  const portRightLip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.004, 0.0085, 0.039)),
    slideMat,
  );
  portRightLip.position.set(slideW / 2 - 0.002, 0.0042, -0.025);
  slideGroup.add(portRightLip);

  // Rear serrations
  const serrGeo = trackGeo(new THREE.BoxGeometry(0.0014, 0.015, 0.002));
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Mesh(serrGeo, frameMat);
      g.position.set(side * (slideW / 2 + 0.0003), 0.01, 0.042 - i * 0.0048);
      g.rotation.x = 0.2;
      slideGroup.add(g);
    }
  }

  // Iron sights + Soviet rear ammo status bar LED
  const rearSight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.005, 0.007)), frameMat);
  rearSight.position.set(0, slideH + 0.0025, 0.044);
  slideGroup.add(rearSight);

  const frontSight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.003, 0.0055, 0.01)), frameMat);
  frontSight.position.set(0, slideH + 0.0026, -0.114);
  slideGroup.add(frontSight);

  const frontDot = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.0012, 8, 6)), sightDotMat);
  frontDot.position.set(0, slideH + 0.0042, -0.109);
  slideGroup.add(frontDot);

  const ammoLed = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.011, 0.0024, 0.002)), ledMat);
  ammoLed.position.set(0, 0.0165, 0.0525);
  slideGroup.add(ammoLed);

  // Stainless chamber hood & fixed barrel (stays stationary when slide cycles!)
  const chamberHood = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.015, 0.013, 0.036)),
    barrelSteelMat,
  );
  chamberHood.position.set(0.001, 0.025, -0.025);
  root.add(chamberHood);

  const barrelGeo = trackGeo(new THREE.CylinderGeometry(0.0058, 0.0062, 0.12, 14));
  barrelGeo.rotateX(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, barrelSteelMat);
  barrel.position.set(0, 0.023, -0.072);
  root.add(barrel);

  // Lower frame & dust cover
  const frameMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.022, 0.016, 0.168)),
    frameMat,
  );
  frameMesh.position.set(0, 0.003, -0.034);
  frameMesh.castShadow = true;
  root.add(frameMesh);

  // Trigger guard
  const guardBot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.009, 0.003, 0.038)), frameMat);
  guardBot.position.set(0, -0.025, -0.024);
  root.add(guardBot);
  const guardFront = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.009, 0.026, 0.003)), frameMat);
  guardFront.position.set(0, -0.013, -0.043);
  guardFront.rotation.x = 0.2;
  root.add(guardFront);

  // Curved trigger
  const triggerPivot = new THREE.Group();
  triggerPivot.position.set(0, -0.003, -0.018);
  root.add(triggerPivot);
  const triggerBlade = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.004, 0.018, 0.005)),
    barrelSteelMat,
  );
  triggerBlade.position.set(0, -0.01, -0.003);
  triggerBlade.rotation.x = 0.25;
  triggerPivot.add(triggerBlade);

  // Angled pistol grip frame + Soviet reddish-brown bakelite side grip panels
  const gripGroup = new THREE.Group();
  gripGroup.position.set(0, -0.004, 0.019);
  gripGroup.rotation.x = -0.26;
  root.add(gripGroup);

  const gripCore = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.021, 0.094, 0.038)), frameMat);
  gripCore.position.set(0, -0.046, 0);
  gripGroup.add(gripCore);

  const panelGeo = trackGeo(new THREE.BoxGeometry(0.005, 0.086, 0.041));
  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(panelGeo, bakeliteMat);
    panel.position.set(side * 0.0115, -0.046, 0.001);
    gripGroup.add(panel);
  }

  // Removable steel magazine inside grip
  const magGroup = new THREE.Group();
  gripGroup.add(magGroup);
  const magBody = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.015, 0.092, 0.03)),
    barrelSteelMat,
  );
  magBody.position.set(0, -0.052, 0);
  magGroup.add(magBody);
  const magBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.022, 0.008, 0.038)), frameMat);
  magBase.position.set(0, -0.097, -0.001);
  magGroup.add(magBase);

  // Muzzle anchor & photorealistic starburst muzzle flash
  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.023, -0.135);
  root.add(muzzleAnchor);

  const flashGroup = new THREE.Group();
  flashGroup.visible = false;
  muzzleAnchor.add(flashGroup);

  const flashMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: flashTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const frontFlash = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.24, 0.24)), flashMat);
  flashGroup.add(frontFlash);
  const jetGeo = trackGeo(new THREE.PlaneGeometry(0.16, 0.34));
  const jetV = new THREE.Mesh(jetGeo, flashMat);
  jetV.rotation.x = Math.PI / 2;
  jetV.position.z = -0.13;
  flashGroup.add(jetV);
  const jetH = new THREE.Mesh(jetGeo, flashMat);
  jetH.rotation.x = Math.PI / 2;
  jetH.rotation.z = Math.PI / 2;
  jetH.position.z = -0.13;
  flashGroup.add(jetH);

  const flashLight = new THREE.PointLight(0xffb258, 0, 6.5, 2);
  flashLight.position.set(0, 0.02, -0.1);
  flashGroup.add(flashLight);

  const tmpColor = new THREE.Color();

  return {
    root,
    slideGroup,
    magGroup,
    triggerPivot,
    muzzleAnchor,
    setSlideOffset(back01: number) {
      slideGroup.position.z = THREE.MathUtils.clamp(back01, 0, 1) * 0.036;
    },
    setMagDrop(dropMeters: number) {
      magGroup.position.y = -Math.max(0, dropMeters);
    },
    setTriggerPull(pull01: number) {
      triggerPivot.rotation.x = THREE.MathUtils.clamp(pull01, 0, 1) * 0.42;
    },
    setMuzzleFlash(intensity: number) {
      const i = THREE.MathUtils.clamp(intensity, 0, 1.4);
      if (i <= 0.01) {
        flashGroup.visible = false;
        flashMat.opacity = 0;
        flashLight.intensity = 0;
        return;
      }
      flashGroup.visible = true;
      flashMat.opacity = Math.min(1, i);
      flashLight.intensity = i * 3.4;
      const jitter = 0.85 + Math.random() * 0.3;
      flashGroup.scale.setScalar(jitter * (0.75 + i * 0.42));
      frontFlash.rotation.z = Math.random() * Math.PI * 2;
    },
    updateAmmoLeds(ammo: number, maxAmmo: number, isReloading: boolean, elapsed: number) {
      const frac = maxAmmo > 0 ? ammo / maxAmmo : 0;
      const hue = THREE.MathUtils.lerp(0.0, 0.36, Math.pow(frac, 0.85));
      tmpColor.setHSL(hue, 0.92, 0.56);
      ledMat.color.copy(tmpColor);
      ledMat.emissive.copy(tmpColor);
      ledMat.emissiveIntensity = isReloading ? 1.2 + Math.sin(elapsed * 16) * 0.9 : ammo === 0 ? 0.9 : 2.1;
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
