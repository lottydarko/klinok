import * as THREE from 'three';
import {
  createBrickTextures,
  createConcreteTextures,
  createCrateWoodTextures,
  createRustedRussianSteelTextures,
} from './textures';

export interface ArenaCollider {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface SurfaceHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  kind: 'floor' | 'wall' | 'crate';
}

export const HALL_BOUNDS = {
  width: 24,
  depth: 20,
  height: 8.2,
  halfW: 12,
  halfD: 10,
} as const;

export interface SovietArenaHandle {
  group: THREE.Group;
  colliders: ArenaCollider[];
  rayMeshes: THREE.Mesh[];
  resolveCircle: (
    x: number,
    z: number,
    radius: number,
    out?: { x: number; z: number; hitWall: boolean; normalX: number; normalZ: number },
  ) => { x: number; z: number; hitWall: boolean; normalX: number; normalZ: number };
  raycastWorld: (
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDist: number,
  ) => SurfaceHit | null;
  hasLineOfSight: (a: THREE.Vector3, b: THREE.Vector3) => boolean;
  update: (elapsed: number) => void;
  dispose: () => void;
}

const _raycaster = new THREE.Raycaster();
const _losDir = new THREE.Vector3();

/**
 * Enclosed Soviet warehouse dueling hall adapted from demo2Room.ts:
 * concrete expansion-joint floor, brick & poured concrete walls, steel ceiling trusses,
 * stacked Soviet cargo crates, flickering cold industrial fluorescents,
 * one distinctly dark unlit SW corner, and a north-wall red alarm bulkhead sconce.
 */
export function buildSovietArena(maxAnisotropy: number, isSoftwareGl: boolean): SovietArenaHandle {
  const group = new THREE.Group();
  group.name = 'SovietWarehouseHall';

  const floorTex = createConcreteTextures(maxAnisotropy, true);
  const wallConcreteTex = createConcreteTextures(maxAnisotropy, false);
  const brickTex = createBrickTextures(maxAnisotropy);
  const crateTex = createCrateWoodTextures(maxAnisotropy);
  const steelTex = createRustedRussianSteelTextures(maxAnisotropy);

  const disposables: Array<{ dispose: () => void }> = [
    floorTex,
    wallConcreteTex,
    brickTex,
    crateTex,
    steelTex,
  ];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const { width, depth, height, halfW, halfD } = HALL_BOUNDS;
  const colliders: ArenaCollider[] = [];
  const rayMeshes: THREE.Mesh[] = [];

  // Floor (wet concrete slab flush at Y = 0)
  floorTex.map.repeat.set(6, 5);
  floorTex.normalMap.repeat.set(6, 5);
  floorTex.roughnessMap.repeat.set(6, 5);
  const floorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7a838c,
      map: floorTex.map,
      normalMap: floorTex.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: floorTex.roughnessMap,
      roughness: 0.72,
      metalness: 0.08,
    }),
  );
  const floorMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(width, depth)), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = true;
  floorMesh.name = 'hall_floor';
  group.add(floorMesh);
  rayMeshes.push(floorMesh);

  // Subtle painted Soviet center dueling circle on concrete floor (polygonOffset prevents Z-fight)
  const ringMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8b7e5c,
      roughness: 0.88,
      metalness: 0.04,
      transparent: true,
      opacity: 0.34,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const centerRing = new THREE.Mesh(trackGeo(new THREE.RingGeometry(3.8, 3.96, 48)), ringMat);
  centerRing.rotation.x = -Math.PI / 2;
  centerRing.position.y = 0.004;
  group.add(centerRing);

  // Ceiling slab
  const ceilMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x20252b,
      roughness: 0.9,
      metalness: 0.2,
    }),
  );
  const ceilMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(width, depth)), ceilMat);
  ceilMesh.rotation.x = Math.PI / 2;
  ceilMesh.position.y = height;
  group.add(ceilMesh);

  // Walls: North & South poured concrete; East & West Soviet weathered brick
  wallConcreteTex.map.repeat.set(6, 2);
  wallConcreteTex.normalMap.repeat.set(6, 2);
  wallConcreteTex.roughnessMap.repeat.set(6, 2);
  const concreteWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x6c757e,
      map: wallConcreteTex.map,
      normalMap: wallConcreteTex.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: wallConcreteTex.roughnessMap,
      roughness: 0.84,
      metalness: 0.06,
    }),
  );

  brickTex.map.repeat.set(5, 2);
  brickTex.normalMap.repeat.set(5, 2);
  brickTex.roughnessMap.repeat.set(5, 2);
  const brickWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7c6f68,
      map: brickTex.map,
      normalMap: brickTex.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: brickTex.roughnessMap,
      roughness: 0.88,
      metalness: 0.05,
    }),
  );

  const wallSpecs: Array<{
    name: string;
    w: number;
    h: number;
    x: number;
    y: number;
    z: number;
    ry: number;
    mat: THREE.Material;
  }> = [
    { name: 'wall_north', w: width, h: height, x: 0, y: height * 0.5, z: -halfD, ry: 0, mat: concreteWallMat },
    { name: 'wall_south', w: width, h: height, x: 0, y: height * 0.5, z: halfD, ry: Math.PI, mat: concreteWallMat },
    { name: 'wall_west', w: depth, h: height, x: -halfW, y: height * 0.5, z: 0, ry: Math.PI / 2, mat: brickWallMat },
    { name: 'wall_east', w: depth, h: height, x: halfW, y: height * 0.5, z: 0, ry: -Math.PI / 2, mat: brickWallMat },
  ];

  for (const ws of wallSpecs) {
    const wall = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(ws.w, ws.h)), ws.mat);
    wall.position.set(ws.x, ws.y, ws.z);
    wall.rotation.y = ws.ry;
    wall.receiveShadow = true;
    wall.name = ws.name;
    group.add(wall);
    rayMeshes.push(wall);
  }

  // Structural steel wall pilasters & overhead ceiling girders (instanced / shared geometry)
  const steelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b424b,
      map: steelTex.map,
      normalMap: steelTex.normalMap,
      roughnessMap: steelTex.roughnessMap,
      roughness: 0.58,
      metalness: 0.78,
    }),
  );

  const beamGeo = trackGeo(new THREE.BoxGeometry(width, 0.36, 0.32));
  const pillarGeo = trackGeo(new THREE.BoxGeometry(0.42, height, 0.42));
  for (let z = -6; z <= 6; z += 4) {
    const beam = new THREE.Mesh(beamGeo, steelMat);
    beam.position.set(0, height - 0.22, z);
    group.add(beam);

    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(pillarGeo, steelMat);
      pillar.position.set(side * (halfW - 0.22), height * 0.5, z);
      pillar.receiveShadow = true;
      group.add(pillar);
    }
  }

  // Dark industrial wainscot band along wall bases
  const trimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x262d34,
      roughness: 0.76,
      metalness: 0.3,
    }),
  );
  const trimN = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(width, 1.1, 0.08)), trimMat);
  trimN.position.set(0, 0.55, -halfD + 0.04);
  group.add(trimN);
  const trimS = trimN.clone();
  trimS.position.set(0, 0.55, halfD - 0.04);
  group.add(trimS);

  // Wooden & steel Soviet warehouse crates (leave center duel lane wide open!)
  const crateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8d8274,
      map: crateTex.map,
      normalMap: crateTex.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: crateTex.roughnessMap,
      roughness: 0.85,
      metalness: 0.05,
    }),
  );
  const steelCrateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x47525c,
      map: steelTex.map,
      normalMap: steelTex.normalMap,
      roughnessMap: steelTex.roughnessMap,
      roughness: 0.54,
      metalness: 0.74,
    }),
  );

  const crateDefs: Array<{
    id: string;
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    d: number;
    steel?: boolean;
  }> = [
    // East flank cover stack
    { id: 'crate_e1', x: 7.4, y: 0.75, z: -2.2, w: 1.8, h: 1.5, d: 1.8 },
    { id: 'crate_e2', x: 7.7, y: 0.65, z: -0.2, w: 1.5, h: 1.3, d: 1.5, steel: true },
    { id: 'crate_e3', x: 7.5, y: 2.05, z: -2.1, w: 1.25, h: 1.1, d: 1.25 },
    // West flank cover stack
    { id: 'crate_w1', x: -7.6, y: 0.75, z: 1.4, w: 1.9, h: 1.5, d: 1.7, steel: true },
    { id: 'crate_w2', x: -7.4, y: 0.6, z: -0.5, w: 1.5, h: 1.2, d: 1.4 },
    // Dark SW corner looming crate cluster (the "one dark corner")
    { id: 'crate_sw1', x: -9.3, y: 1.1, z: 7.4, w: 2.4, h: 2.2, d: 2.2 },
    { id: 'crate_sw2', x: -6.8, y: 0.75, z: 8.1, w: 1.8, h: 1.5, d: 1.6, steel: true },
    { id: 'crate_sw3', x: -9.5, y: 2.75, z: 7.6, w: 1.6, h: 1.1, d: 1.6 },
    // NE corner supply stack
    { id: 'crate_ne1', x: 9.2, y: 0.9, z: -7.4, w: 2.2, h: 1.8, d: 2.0, steel: true },
    { id: 'crate_ne2', x: 9.0, y: 2.35, z: -7.3, w: 1.4, h: 1.1, d: 1.4 },
    // NW concrete support column crate
    { id: 'crate_nw1', x: -8.9, y: 0.85, z: -7.2, w: 1.8, h: 1.7, d: 1.8 },
  ];

  for (const c of crateDefs) {
    const mesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(c.w, c.h, c.d)),
      c.steel ? steelCrateMat : crateMat,
    );
    mesh.position.set(c.x, c.y, c.z);
    mesh.castShadow = !isSoftwareGl;
    mesh.receiveShadow = true;
    mesh.name = c.id;
    group.add(mesh);
    rayMeshes.push(mesh);

    // Subtle steel corner cap detail on top of crates
    const cap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(c.w + 0.04, 0.04, c.d + 0.04)),
      steelMat,
    );
    cap.position.set(c.x, c.y + c.h * 0.5 + 0.02, c.z);
    group.add(cap);

    // Only ground-level crates participate in 2D character movement collision
    if (c.y - c.h * 0.5 < 0.2) {
      colliders.push({
        id: c.id,
        minX: c.x - c.w * 0.5,
        maxX: c.x + c.w * 0.5,
        minY: 0,
        maxY: c.y + c.h * 0.5,
        minZ: c.z - c.d * 0.5,
        maxZ: c.z + c.d * 0.5,
      });
    }
  }

  // Motivated lighting: dim cold industrial overhead fluorescents + ONE dark SW corner (no lamp there!)
  const fixtureHousingGeo = trackGeo(new THREE.BoxGeometry(2.6, 0.12, 0.36));
  const tubeGeo = trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 2.38, 10));
  tubeGeo.rotateZ(Math.PI / 2);

  const steadyTubeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdbe9f4,
      emissive: new THREE.Color(0xc2dced),
      emissiveIntensity: 2.1,
      roughness: 0.2,
    }),
  );
  const flickerTubeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc8deee,
      emissive: new THREE.Color(0x9ec4e0),
      emissiveIntensity: 1.85,
      roughness: 0.2,
    }),
  );
  const deadTubeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a3036,
      roughness: 0.6,
      metalness: 0.1,
    }),
  );

  const fixturePositions: Array<{ x: number; z: number; state: 'steady' | 'flicker' | 'dead' }> = [
    { x: 0, z: 0, state: 'steady' },
    { x: 5.2, z: -4.2, state: 'steady' },
    { x: -4.8, z: -4.6, state: 'flicker' },
    { x: 5.4, z: 4.6, state: 'flicker' },
    // SW dark corner fixture is dead/broken!
    { x: -6.4, z: 5.4, state: 'dead' },
  ];

  for (const fp of fixturePositions) {
    const housing = new THREE.Mesh(fixtureHousingGeo, steelMat);
    housing.position.set(fp.x, height - 0.45, fp.z);
    group.add(housing);
    const tube = new THREE.Mesh(
      tubeGeo,
      fp.state === 'steady' ? steadyTubeMat : fp.state === 'flicker' ? flickerTubeMat : deadTubeMat,
    );
    tube.position.set(fp.x, height - 0.54, fp.z);
    group.add(tube);
  }

  // Motivated overhead shadow-casting key spotlight directly over central duel ring
  const keySpot = new THREE.SpotLight(0xd9e8f5, 68, 28, Math.PI * 0.44, 0.58, 1.55);
  keySpot.position.set(0.6, height - 0.55, 0.4);
  keySpot.target.position.set(0, 0, -0.5);
  if (!isSoftwareGl) {
    keySpot.castShadow = true;
    keySpot.shadow.mapSize.set(1024, 1024);
    keySpot.shadow.camera.near = 1.0;
    keySpot.shadow.camera.far = 22;
    keySpot.shadow.bias = -0.0005;
    keySpot.shadow.normalBias = 0.025;
  }
  group.add(keySpot);
  group.add(keySpot.target);

  // Secondary motivated overhead fill lights (keeping SW corner dark!)
  const eastFill = new THREE.PointLight(0xc2d8ea, 26, 20, 1.65);
  eastFill.position.set(5.2, height - 0.8, -3.5);
  group.add(eastFill);

  const flickerLight = new THREE.PointLight(0xaac8e2, 22, 18, 1.7);
  flickerLight.position.set(-4.8, height - 0.8, -4.6);
  group.add(flickerLight);

  // Subtle cool/industrial hemisphere ground bounce (dim, never flat bright ambient)
  const hemi = new THREE.HemisphereLight(0x526476, 0x16191e, 0.42);
  group.add(hemi);

  // North-wall dark-red emergency alarm sconce (red reserved strictly for blood & alarms)
  const alarmMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7f1d1d,
      emissive: new THREE.Color(0xb91c1c),
      emissiveIntensity: 1.9,
      roughness: 0.3,
    }),
  );
  const alarmBox = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 0.2, 0.16)), alarmMat);
  alarmBox.position.set(0, 5.4, -halfD + 0.08);
  group.add(alarmBox);

  const alarmLight = new THREE.PointLight(0xb91c1c, 7.5, 11, 1.9);
  alarmLight.position.set(0, 5.3, -halfD + 0.55);
  group.add(alarmLight);

  const resolveCircle: SovietArenaHandle['resolveCircle'] = (
    x,
    z,
    radius,
    out = { x: 0, z: 0, hitWall: false, normalX: 0, normalZ: 0 },
  ) => {
    let rx = x;
    let rz = z;
    let hitWall = false;
    let nx = 0;
    let nz = 0;

    const minX = -halfW + radius + 0.18;
    const maxX = halfW - radius - 0.18;
    const minZ = -halfD + radius + 0.18;
    const maxZ = halfD - radius - 0.18;

    if (rx < minX) {
      rx = minX;
      hitWall = true;
      nx = 1;
    } else if (rx > maxX) {
      rx = maxX;
      hitWall = true;
      nx = -1;
    }
    if (rz < minZ) {
      rz = minZ;
      hitWall = true;
      nz = 1;
    } else if (rz > maxZ) {
      rz = maxZ;
      hitWall = true;
      nz = -1;
    }

    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const closestX = THREE.MathUtils.clamp(rx, c.minX, c.maxX);
      const closestZ = THREE.MathUtils.clamp(rz, c.minZ, c.maxZ);
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        hitWall = true;
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          const cx = dx / dist;
          const cz = dz / dist;
          rx += cx * push;
          rz += cz * push;
          nx = cx;
          nz = cz;
        } else {
          // Inside AABB fallback: push out nearest face
          const dLeft = Math.abs(rx - c.minX);
          const dRight = Math.abs(c.maxX - rx);
          const dNear = Math.abs(rz - c.minZ);
          const dFar = Math.abs(c.maxZ - rz);
          const minD = Math.min(dLeft, dRight, dNear, dFar);
          if (minD === dLeft) {
            rx = c.minX - radius;
            nx = -1;
          } else if (minD === dRight) {
            rx = c.maxX + radius;
            nx = 1;
          } else if (minD === dNear) {
            rz = c.minZ - radius;
            nz = -1;
          } else {
            rz = c.maxZ + radius;
            nz = 1;
          }
        }
      }
    }

    out.x = rx;
    out.z = rz;
    out.hitWall = hitWall;
    out.normalX = nx;
    out.normalZ = nz;
    return out;
  };

  const raycastWorld: SovietArenaHandle['raycastWorld'] = (origin, direction, maxDist) => {
    _raycaster.set(origin, direction);
    _raycaster.near = 0.02;
    _raycaster.far = maxDist;
    const hits = _raycaster.intersectObjects(rayMeshes, false);
    if (hits.length === 0) return null;
    const h = hits[0];
    const normal = h.face
      ? h.face.normal.clone().transformDirection(h.object.matrixWorld).normalize()
      : new THREE.Vector3(0, 1, 0);
    const kind: SurfaceHit['kind'] =
      h.object.name === 'hall_floor'
        ? 'floor'
        : h.object.name.startsWith('wall_')
          ? 'wall'
          : 'crate';
    return { point: h.point.clone(), normal, kind };
  };

  const hasLineOfSight: SovietArenaHandle['hasLineOfSight'] = (a, b) => {
    _losDir.subVectors(b, a);
    const dist = _losDir.length();
    if (dist < 0.05) return true;
    _losDir.divideScalar(dist);
    _raycaster.set(a, _losDir);
    _raycaster.near = 0.05;
    _raycaster.far = dist - 0.1;
    const hits = _raycaster.intersectObjects(rayMeshes, false);
    return hits.length === 0;
  };

  const update = (elapsed: number) => {
    // Organic cold industrial fluorescent flicker
    const w = Math.sin(elapsed * 21.0) * Math.sin(elapsed * 6.7) * Math.sin(elapsed * 1.9);
    const dip = w > 0.68 ? 0.28 : 1.0;
    flickerTubeMat.emissiveIntensity = 1.85 * dip;
    flickerLight.intensity = 22 * dip;

    const alarmWave = 0.62 + 0.38 * Math.sin(elapsed * 2.2);
    alarmMat.emissiveIntensity = 1.2 + alarmWave * 1.0;
    alarmLight.intensity = 5.5 + alarmWave * 4.5;
  };

  return {
    group,
    colliders,
    rayMeshes,
    resolveCircle,
    raycastWorld,
    hasLineOfSight,
    update,
    dispose: () => {
      for (const item of disposables) item.dispose();
    },
  };
}
