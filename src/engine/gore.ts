import * as THREE from 'three';
import type { SovietArenaHandle } from './arena';

interface BloodParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
}

interface GrowingPool {
  mesh: THREE.Mesh;
  targetScale: number;
  currentScale: number;
  growSpeed: number;
}

export interface GoreAndSparksSystem {
  group: THREE.Group;
  spawnBloodBurst: (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    count: number,
    speed?: number,
    createImmediateSplatter?: boolean,
  ) => void;
  spawnFloorPool: (x: number, z: number, targetRadius?: number) => void;
  spawnSteelSparks: (origin: THREE.Vector3, normal: THREE.Vector3, count?: number) => void;
  spawnBulletImpactSparks: (origin: THREE.Vector3, normal: THREE.Vector3) => void;
  clearRound: () => void;
  update: (dt: number) => void;
  dispose: () => void;
}

const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 0, 1);
const _quat = new THREE.Quaternion();
const _tangent = new THREE.Vector3();

function createBloodSplatterTexture(elongated: boolean): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Core dark maroon glossy blotch
  const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.34);
  core.addColorStop(0.0, 'rgba(42, 4, 8, 0.98)');
  core.addColorStop(0.55, 'rgba(74, 7, 13, 0.94)');
  core.addColorStop(0.84, 'rgba(92, 10, 16, 0.65)');
  core.addColorStop(1.0, 'rgba(92, 10, 16, 0.0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.ellipse(cx, cy, size * (elongated ? 0.18 : 0.32), size * (elongated ? 0.42 : 0.3), 0, 0, Math.PI * 2);
  ctx.fill();

  // Organic directional droplets & streaks
  let s = elongated ? 9127 : 3341;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const lobes = elongated ? 26 : 18;
  for (let i = 0; i < lobes; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = (0.14 + rand() * 0.32) * size;
    const lx = cx + Math.cos(ang) * dist * (elongated ? 0.45 : 1.0);
    const ly = cy + Math.sin(ang) * dist * (elongated ? 1.12 : 1.0);
    const rx = (2.5 + rand() * 11) * (elongated ? 0.65 : 1.0);
    const ry = rx * (elongated ? 2.1 : 1.2);
    ctx.fillStyle = `rgba(${48 + Math.round(rand() * 34)}, 5, 10, ${0.72 + rand() * 0.25})`;
    ctx.beginPath();
    ctx.ellipse(lx, ly, rx, ry, ang, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Realistic dark maroon blood system + steel-on-steel spark bursts.
 * Every blood decal is strictly ray-projected onto the exact arena surface (floor/wall/crate)
 * reached by the trajectory — NEVER floating — and stretched along the travel vector.
 */
export function createGoreAndSparksSystem(arena: SovietArenaHandle): GoreAndSparksSystem {
  const group = new THREE.Group();
  group.name = 'GoreAndSparks';

  const poolTex = createBloodSplatterTexture(false);
  const streakTex = createBloodSplatterTexture(true);

  const dropletGeo = new THREE.SphereGeometry(0.022, 6, 5);
  const dropletMat = new THREE.MeshPhysicalMaterial({
    color: 0x45060b,
    roughness: 0.14,
    metalness: 0.04,
    clearcoat: 0.9,
  });

  const decalGeo = new THREE.PlaneGeometry(1, 1);
  const poolMat = new THREE.MeshPhysicalMaterial({
    map: poolTex,
    color: 0xffffff,
    roughness: 0.16,
    metalness: 0.05,
    clearcoat: 0.92,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const streakMat = new THREE.MeshPhysicalMaterial({
    map: streakTex,
    color: 0xffffff,
    roughness: 0.18,
    metalness: 0.05,
    clearcoat: 0.85,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const sparkGeo = new THREE.BoxGeometry(0.014, 0.014, 0.11);
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    blending: THREE.AdditiveBlending,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });

  // Pooled blood droplets (zero per-frame allocations)
  const bloodParticles: BloodParticle[] = [];
  for (let i = 0; i < 96; i++) {
    const m = new THREE.Mesh(dropletGeo, dropletMat);
    m.visible = false;
    group.add(m);
    bloodParticles.push({
      mesh: m,
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 1,
      active: false,
    });
  }
  let bloodCursor = 0;

  // Pooled steel sparks
  const sparkParticles: SparkParticle[] = [];
  for (let i = 0; i < 72; i++) {
    const m = new THREE.Mesh(sparkGeo, sparkMat);
    m.visible = false;
    group.add(m);
    sparkParticles.push({
      mesh: m,
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 0.35,
      active: false,
    });
  }
  let sparkCursor = 0;

  // Pooled surface decals (floor & walls)
  const decals: THREE.Mesh[] = [];
  const MAX_DECALS = 90;
  let decalCursor = 0;
  const growingPools: GrowingPool[] = [];

  function placeSurfaceDecal(
    point: THREE.Vector3,
    normal: THREE.Vector3,
    travelDir: THREE.Vector3,
    width: number,
    length: number,
    elongated: boolean,
  ) {
    let mesh: THREE.Mesh;
    if (decals.length < MAX_DECALS) {
      mesh = new THREE.Mesh(decalGeo, elongated ? streakMat : poolMat);
      group.add(mesh);
      decals.push(mesh);
    } else {
      mesh = decals[decalCursor % MAX_DECALS];
      mesh.material = elongated ? streakMat : poolMat;
    }
    decalCursor++;

    // Flush 0.008m off exact surface normal so it sits ON the surface without Z-fighting
    mesh.position.copy(point).addScaledVector(normal, 0.008);
    _quat.setFromUnitVectors(_up, normal);
    mesh.quaternion.copy(_quat);

    // Project travel vector onto surface plane to stretch decal along momentum!
    _tangent.copy(travelDir).addScaledVector(normal, -travelDir.dot(normal));
    if (_tangent.lengthSq() > 0.0001) {
      _tangent.normalize();
      const localY = new THREE.Vector3(0, 1, 0).applyQuaternion(_quat);
      const localX = new THREE.Vector3(1, 0, 0).applyQuaternion(_quat);
      const angle = Math.atan2(_tangent.dot(localX), _tangent.dot(localY));
      mesh.rotateZ(-angle);
    } else {
      mesh.rotateZ(Math.random() * Math.PI * 2);
    }

    mesh.scale.set(width, length, 1);
    mesh.visible = true;
  }

  const spawnBloodBurst: GoreAndSparksSystem['spawnBloodBurst'] = (
    origin,
    dir,
    count,
    speed = 4.2,
    createImmediateSplatter = true,
  ) => {
    const baseDir = dir.clone().normalize();
    for (let i = 0; i < count; i++) {
      const p = bloodParticles[bloodCursor];
      bloodCursor = (bloodCursor + 1) % bloodParticles.length;
      p.mesh.position.copy(origin);
      const spread = 0.55;
      p.vel.set(
        baseDir.x * (0.55 + Math.random() * 0.9) + (Math.random() - 0.5) * spread,
        baseDir.y * 0.55 + 0.25 + Math.random() * 0.6,
        baseDir.z * (0.55 + Math.random() * 0.9) + (Math.random() - 0.5) * spread,
      );
      p.vel.normalize().multiplyScalar(speed * (0.45 + Math.random() * 0.95));
      p.life = 0;
      p.maxLife = 0.65 + Math.random() * 0.55;
      p.active = true;
      const sc = 0.7 + Math.random() * 1.15;
      p.mesh.scale.set(sc, sc, sc * 1.6);
      p.mesh.visible = true;
    }

    // Immediate surface projection along cut/shot trajectory (lands on wall behind victim or floor beneath)
    if (createImmediateSplatter) {
      _rayOrigin.copy(origin);
      _rayDir.copy(baseDir);
      const hit = arena.raycastWorld(_rayOrigin, _rayDir, 6.5);
      if (hit) {
        const stretch = 1.45 + Math.random() * 0.95;
        const w = 0.34 + Math.random() * 0.32;
        placeSurfaceDecal(hit.point, hit.normal, baseDir, w, w * stretch, true);
      }
      // Also cast downward onto floor under wound
      _rayDir.set(baseDir.x * 0.35, -1, baseDir.z * 0.35).normalize();
      const floorHit = arena.raycastWorld(_rayOrigin, _rayDir, 3.2);
      if (floorHit) {
        const w = 0.32 + Math.random() * 0.34;
        placeSurfaceDecal(floorHit.point, floorHit.normal, baseDir, w, w * 1.45, true);
      }
    }
  };

  const spawnFloorPool: GoreAndSparksSystem['spawnFloorPool'] = (x, z, targetRadius = 1.25) => {
    const mesh = new THREE.Mesh(decalGeo, poolMat);
    mesh.position.set(x, 0.009, z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = Math.random() * Math.PI * 2;
    mesh.scale.set(0.18, 0.18, 1);
    group.add(mesh);
    decals.push(mesh);
    growingPools.push({
      mesh,
      targetScale: targetRadius * 2,
      currentScale: 0.18,
      growSpeed: 0.32 + Math.random() * 0.14,
    });
  };

  const spawnSteelSparks: GoreAndSparksSystem['spawnSteelSparks'] = (origin, normal, count = 34) => {
    for (let i = 0; i < count; i++) {
      const s = sparkParticles[sparkCursor];
      sparkCursor = (sparkCursor + 1) % sparkParticles.length;
      s.mesh.position.copy(origin);
      s.vel.set(
        normal.x * (0.4 + Math.random() * 0.8) + (Math.random() - 0.5) * 1.6,
        0.35 + Math.random() * 1.15,
        normal.z * (0.4 + Math.random() * 0.8) + (Math.random() - 0.5) * 1.6,
      );
      s.vel.normalize().multiplyScalar(3.4 + Math.random() * 6.8);
      s.life = 0;
      s.maxLife = 0.22 + Math.random() * 0.28;
      s.active = true;
      s.mesh.scale.set(1, 1, 0.8 + Math.random() * 1.4);
      s.mesh.visible = true;
    }
  };

  const spawnBulletImpactSparks: GoreAndSparksSystem['spawnBulletImpactSparks'] = (origin, normal) => {
    spawnSteelSparks(origin, normal, 16);
  };

  const clearRound = () => {
    for (const p of bloodParticles) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const s of sparkParticles) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const d of decals) {
      group.remove(d);
    }
    decals.length = 0;
    growingPools.length = 0;
    decalCursor = 0;
  };

  const _stepPos = new THREE.Vector3();
  const _stepDir = new THREE.Vector3();

  const update = (dt: number) => {
    // Update ballistic blood droplets -> spawn surface decal strictly on exact impact surface
    for (let i = 0; i < bloodParticles.length; i++) {
      const p = bloodParticles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= 9.8 * dt;
      const stepLen = p.vel.length() * dt;
      if (stepLen > 0.001) {
        _stepDir.copy(p.vel).normalize();
        const hit = arena.raycastWorld(p.mesh.position, _stepDir, stepLen + 0.04);
        if (hit) {
          const w = 0.14 + Math.random() * 0.18;
          placeSurfaceDecal(hit.point, hit.normal, _stepDir, w, w * (1.35 + Math.random() * 0.8), true);
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
      }
      p.mesh.position.addScaledVector(p.vel, dt);
      if (p.mesh.position.y <= 0.01) {
        _stepPos.set(p.mesh.position.x, 0.0, p.mesh.position.z);
        placeSurfaceDecal(_stepPos, new THREE.Vector3(0, 1, 0), p.vel, 0.18, 0.28, true);
        p.active = false;
        p.mesh.visible = false;
      }
    }

    // Update steel sparks
    for (let i = 0; i < sparkParticles.length; i++) {
      const s = sparkParticles[i];
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.vel.y -= 11.5 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      if (s.mesh.position.y < 0.015) {
        s.mesh.position.y = 0.015;
        s.vel.y *= -0.45;
        s.vel.x *= 0.72;
        s.vel.z *= 0.72;
      }
      // Orient spark streak along velocity vector
      _stepPos.copy(s.mesh.position).add(s.vel);
      s.mesh.lookAt(_stepPos);
      const fade = 1 - s.life / s.maxLife;
      s.mesh.scale.set(fade, fade, 0.5 + fade * 1.4);
    }

    // Grow persistent dark maroon blood pools on floor
    for (let i = 0; i < growingPools.length; i++) {
      const gp = growingPools[i];
      if (gp.currentScale < gp.targetScale) {
        gp.currentScale = Math.min(gp.targetScale, gp.currentScale + gp.growSpeed * dt);
        gp.mesh.scale.set(gp.currentScale, gp.currentScale, 1);
      }
    }
  };

  return {
    group,
    spawnBloodBurst,
    spawnFloorPool,
    spawnSteelSparks,
    spawnBulletImpactSparks,
    clearRound,
    update,
    dispose() {
      clearRound();
      dropletGeo.dispose();
      dropletMat.dispose();
      decalGeo.dispose();
      poolMat.dispose();
      streakMat.dispose();
      sparkGeo.dispose();
      sparkMat.dispose();
      poolTex.dispose();
      streakTex.dispose();
    },
  };
}
