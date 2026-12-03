import * as THREE from 'three';
import type { SovietArenaHandle } from './arena';
import type { GoreAndSparksSystem } from './gore';
import {
  createBlackLeatherGloveTextures,
  createBlackLeatherJacketTextures,
} from './textures';
import type {
  BotRhythmCue,
  CutLine,
  CutVariation,
  DeathMethod,
  GuardLine,
  RallyTier,
  SeverableLimb,
  SwingPhase,
  WeaponKind,
} from './types';
import {
  buildDuelSword,
  buildSovietPistol,
  type DuelSwordRig,
  type SovietPistolRig,
} from './weapons';

interface SeveredLimbBody {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  active: boolean;
  settled: boolean;
}

export interface FighterPoseInput {
  dt: number;
  elapsed: number;
  moveSpeed: number;
  strafeVel: number;
  weapon: WeaponKind;
  swingLine: CutLine;
  swingPhase: SwingPhase;
  swingPhaseT: number;
  rallyTier: RallyTier;
  rhythmCue: BotRhythmCue;
  /** Direction (+1 or -1) of blade deflection / bind-slide bloom */
  contactSide: number;
  blocking: boolean;
  guardLine: GuardLine | null;
  dodgingSide: number;
  dodgeT: number;
  /** True when executing a Passata Sotto low duck-dodge under a high cut */
  dodgeDuck?: boolean;
  /** 0..4 complex French clash choreography style */
  clashStyle?: number;
  /** Amendment 3: 0 = holstered, 0..1 smooth left-hand Makarov draw/aim/holster */
  pistolDraw01?: number;
  /** Amendment 3: fresh per-cut variation so bot never swipes the same way twice */
  cutVar?: CutVariation | null;
  /** Amendment 3: seconds elapsed inside 5.2s Long Death sequence after hand sever */
  longDeathTime?: number;
  /** Amendment 3: which hand was severed */
  severedHandSide?: 'left' | 'right' | null;
  pistolRecoil: number;
  hitFlinch: number;
  heldByPlayer: boolean;
  heldFlinch: number;
  conceding: boolean;
  concedeTime: number;
  downed: boolean;
  dead: boolean;
  deathMethod: DeathMethod | null;
  deathVel: THREE.Vector3;
}

export interface HumanDuelistRig {
  root: THREE.Group;
  pelvis: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  headPivot: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  rightHandMount: THREE.Group;
  leftHandMount: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  sword: DuelSwordRig;
  pistol: SovietPistolRig;
  severedMask: Set<SeverableLimb>;
  severedGroup: THREE.Group;
  severLimb: (
    limb: SeverableLimb,
    impulseDir: THREE.Vector3,
    gore: GoreAndSparksSystem,
    hadPistolDrawn?: boolean,
  ) => boolean;
  getHeadWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  getChestWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  getWristWorldPos: (side: 'left' | 'right', out: THREE.Vector3) => THREE.Vector3;
  getSwordTipWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  getSwordMidWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  getSwordGuardWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  triggerDeathPhysics: (
    method: DeathMethod,
    launchVel: THREE.Vector3,
    gore: GoreAndSparksSystem,
  ) => void;
  resetForRound: () => void;
  updatePose: (
    input: FighterPoseInput,
    arena: SovietArenaHandle,
    gore: GoreAndSparksSystem,
    onWallImpact?: (speed: number, pos: THREE.Vector3, normal: THREE.Vector3) => void,
  ) => void;
  dispose: () => void;
}

/**
 * Procedural 1.80m human opponent duelist adapted from proceduralZombies.ts & humanCharacter.ts:
 * realistic proportions (pelvis 0.96m, shoulders 1.46m, eyes 1.68m, crown 1.80m),
 * Soviet dark field jacket, dark charcoal trousers, heavy combat boots, black tactical gloves,
 * full 19-joint articulation, severable limbs with physical bounce & blood stumps,
 * committed hip-shoulder sword arcs, ballistic launch & wall impact, and concede head-rub/limp!
 */
export function buildHumanDuelist(maxAnisotropy: number, isSoftwareGl: boolean): HumanDuelistRig {
  const root = new THREE.Group();
  root.name = 'OpponentDuelist';

  const severedGroup = new THREE.Group();
  severedGroup.name = 'SeveredLimbs';

  const jacketTex = createBlackLeatherJacketTextures(maxAnisotropy);
  const gloveTex = createBlackLeatherGloveTextures(maxAnisotropy);
  const disposables: Array<{ dispose: () => void }> = [jacketTex, gloveTex];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const jacketMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x3a434a,
      map: jacketTex.map,
      normalMap: jacketTex.normalMap,
      roughnessMap: jacketTex.roughnessMap,
      roughness: 0.82,
      metalness: 0.06,
      sheen: 0.14,
      sheenColor: new THREE.Color(0x52606d),
    }),
  );

  const trouserMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x20252c,
      roughness: 0.9,
      metalness: 0.04,
    }),
  );

  const shirtMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a2e33,
      roughness: 0.92,
      metalness: 0.02,
    }),
  );

  const skinMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xc29e88,
      roughness: 0.7,
      metalness: 0.0,
      sheen: 0.12,
      sheenColor: new THREE.Color(0xdcb8a2),
    }),
  );

  const hairMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b1918,
      roughness: 0.88,
    }),
  );

  const gloveMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x181b20,
      map: gloveTex.map,
      roughness: 0.76,
      metalness: 0.08,
    }),
  );

  const bootMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x131518,
      roughness: 0.58,
      metalness: 0.14,
    }),
  );

  const beltMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x191614,
      roughness: 0.52,
      metalness: 0.25,
    }),
  );

  const stumpMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x4b060c,
      roughness: 0.18,
      metalness: 0.04,
      clearcoat: 0.9,
    }),
  );

  const boneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc6b8a4,
      roughness: 0.56,
      metalness: 0.02,
    }),
  );

  const holsterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2b1d14,
      roughness: 0.72,
      metalness: 0.12,
    }),
  );

  const dropSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xbcc5cf,
      metalness: 0.9,
      roughness: 0.24,
    }),
  );

  const mkMesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = !isSoftwareGl;
    m.receiveShadow = true;
    return m;
  };

  // Ground contact shadow beneath duelist
  const contactShadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x050709,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    }),
  );
  const contactShadow = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.46, 20)), contactShadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.012;
  root.add(contactShadow);

  // Pelvis pivot at y = 0.96m (Convention: Rig local forward = -Z, Right = +X, Up = +Y.)
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.96, 0);
  root.add(pelvis);

  const pelvisMesh = mkMesh(trackGeo(new THREE.BoxGeometry(0.32, 0.16, 0.21)), trouserMat);
  pelvis.add(pelvisMesh);
  const beltMesh = mkMesh(trackGeo(new THREE.BoxGeometry(0.335, 0.052, 0.225)), beltMat);
  beltMesh.position.y = 0.06;
  pelvis.add(beltMesh);

  // Soviet leather Makarov PM holster pouch on the bot's left hip (matches Pistol Law!)
  const hipHolster = mkMesh(trackGeo(new THREE.BoxGeometry(0.055, 0.15, 0.105)), holsterMat);
  hipHolster.position.set(-0.185, -0.01, -0.02);
  hipHolster.rotation.z = 0.08;
  pelvis.add(hipHolster);
  const holsterFlap = mkMesh(trackGeo(new THREE.BoxGeometry(0.06, 0.055, 0.11)), holsterMat);
  holsterFlap.position.set(-0.186, 0.055, -0.02);
  pelvis.add(holsterFlap);

  // Spine & Chest
  const spine = new THREE.Group();
  spine.position.set(0, 0.09, 0);
  pelvis.add(spine);

  const abdomen = mkMesh(trackGeo(new THREE.CylinderGeometry(0.155, 0.145, 0.24, 14)), jacketMat);
  abdomen.scale.set(1.06, 1, 0.72);
  abdomen.position.y = 0.12;
  spine.add(abdomen);

  const chest = new THREE.Group();
  chest.position.set(0, 0.24, 0);
  spine.add(chest);

  const ribcage = mkMesh(trackGeo(new THREE.CylinderGeometry(0.195, 0.16, 0.3, 14)), jacketMat);
  ribcage.scale.set(1.12, 1, 0.74);
  ribcage.position.y = 0.15;
  chest.add(ribcage);

  // Collar & jacket lapels
  const collar = mkMesh(trackGeo(new THREE.TorusGeometry(0.105, 0.028, 8, 16)), jacketMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.305, 0.005);
  chest.add(collar);

  const undershirt = mkMesh(trackGeo(new THREE.BoxGeometry(0.11, 0.26, 0.04)), shirtMat);
  undershirt.position.set(0, 0.15, -0.118);
  chest.add(undershirt);

  // Neck & Head
  const neckStump = mkMesh(trackGeo(new THREE.CylinderGeometry(0.056, 0.062, 0.07, 12)), skinMat);
  neckStump.position.y = 0.33;
  chest.add(neckStump);

  const neckBloodCap = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.056, 12)), stumpMat);
  neckBloodCap.rotation.x = -Math.PI / 2;
  neckBloodCap.position.y = 0.366;
  neckBloodCap.visible = false;
  chest.add(neckBloodCap);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.37, 0);
  chest.add(headPivot);

  const cranium = mkMesh(trackGeo(new THREE.SphereGeometry(0.11, 16, 14)), skinMat);
  cranium.scale.set(0.92, 1.08, 1.0);
  cranium.position.y = 0.11;
  headPivot.add(cranium);

  const jaw = mkMesh(trackGeo(new THREE.BoxGeometry(0.125, 0.085, 0.12)), skinMat);
  jaw.position.set(0, 0.055, -0.025);
  headPivot.add(jaw);

  const hairCap = mkMesh(
    trackGeo(new THREE.SphereGeometry(0.114, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56)),
    hairMat,
  );
  hairCap.scale.set(0.94, 1.06, 1.02);
  hairCap.position.set(0, 0.122, 0.008);
  headPivot.add(hairCap);

  const browRidge = mkMesh(trackGeo(new THREE.BoxGeometry(0.12, 0.022, 0.025)), hairMat);
  browRidge.position.set(0, 0.132, -0.098);
  headPivot.add(browRidge);

  // Left & Right Arms with articulated gloved fingers & wrist sever stumps
  function buildArm(side: -1 | 1) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.235, 0.255, 0);
    chest.add(shoulder);

    const deltoid = mkMesh(trackGeo(new THREE.SphereGeometry(0.068, 12, 10)), jacketMat);
    shoulder.add(deltoid);

    const upperArm = mkMesh(trackGeo(new THREE.CylinderGeometry(0.056, 0.048, 0.29, 12)), jacketMat);
    upperArm.position.y = -0.15;
    shoulder.add(upperArm);

    const elbowStump = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.048, 10)), stumpMat);
    elbowStump.rotation.x = Math.PI / 2;
    elbowStump.position.y = -0.292;
    elbowStump.visible = false;
    shoulder.add(elbowStump);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.29, 0);
    shoulder.add(elbow);

    const forearm = mkMesh(trackGeo(new THREE.CylinderGeometry(0.046, 0.036, 0.27, 12)), jacketMat);
    forearm.position.y = -0.135;
    elbow.add(forearm);

    // Glistening wet arterial wrist stump cap + bone tips (revealed on close-range hand sever!)
    const wristStump = new THREE.Group();
    wristStump.position.set(0, -0.272, 0);
    wristStump.visible = false;
    const wCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.036, 10, 8)), stumpMat);
    wCap.scale.set(1, 0.45, 0.85);
    wristStump.add(wCap);
    const wBoneA = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.007, 0.008, 0.022, 8)), boneMat);
    wBoneA.position.set(-0.01, -0.01, 0);
    wristStump.add(wBoneA);
    const wBoneB = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.006, 0.007, 0.018, 8)), boneMat);
    wBoneB.position.set(0.011, -0.009, 0.003);
    wristStump.add(wBoneB);
    elbow.add(wristStump);

    const handMount = new THREE.Group();
    handMount.position.set(0, -0.28, 0);
    elbow.add(handMount);

    // Sculpted gloved palm + 4 curled finger silhouettes + opposable thumb (no blob boxes!)
    const palm = mkMesh(trackGeo(new THREE.BoxGeometry(0.068, 0.072, 0.034)), gloveMat);
    palm.position.set(0, -0.036, 0);
    handMount.add(palm);

    const knuckleBar = mkMesh(trackGeo(new THREE.BoxGeometry(0.072, 0.018, 0.038)), beltMat);
    knuckleBar.position.set(0, -0.068, 0.004);
    handMount.add(knuckleBar);

    for (let f = 0; f < 4; f++) {
      const fx = (-0.024 + f * 0.016) * side;
      const fl = f === 3 ? 0.034 : f === 1 ? 0.044 : 0.04;
      const fing = mkMesh(trackGeo(new THREE.CapsuleGeometry(0.0072, fl * 0.55, 4, 6)), gloveMat);
      fing.position.set(fx, -0.088, -0.012);
      fing.rotation.x = 0.65;
      handMount.add(fing);
    }

    const thumb = mkMesh(trackGeo(new THREE.CapsuleGeometry(0.0084, 0.026, 4, 6)), gloveMat);
    thumb.position.set(-0.036 * side, -0.052, -0.018);
    thumb.rotation.set(0.42, 0, -0.58 * side);
    handMount.add(thumb);

    return { shoulder, elbow, handMount, elbowStump, wristStump };
  }

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // AMENDMENT 3 PISTOL LAW:
  // Sword stays permanently in the bot's main (right) hand; Makarov PM lives in the left-hip
  // holster and is drawn smoothly by the off-hand (left) when firing!
  const sword = buildDuelSword(maxAnisotropy);
  sword.root.position.set(0, -0.05, -0.02);
  sword.root.rotation.set(-2.25, 0, 0);
  rightArm.handMount.add(sword.root);

  const pistol = buildSovietPistol(maxAnisotropy);
  pistol.root.position.set(0, -0.052, -0.026);
  pistol.root.rotation.set(-Math.PI * 0.5, 0, 0);
  pistol.root.visible = false;
  leftArm.handMount.add(pistol.root);

  // Left & Right Legs
  function buildLeg(side: -1 | 1) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.105, -0.05, 0);
    pelvis.add(hip);

    const thigh = mkMesh(trackGeo(new THREE.CylinderGeometry(0.082, 0.066, 0.44, 12)), trouserMat);
    thigh.position.y = -0.22;
    hip.add(thigh);

    const kneeStump = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.064, 10)), stumpMat);
    kneeStump.rotation.x = Math.PI / 2;
    kneeStump.position.y = -0.442;
    kneeStump.visible = false;
    hip.add(kneeStump);

    const knee = new THREE.Group();
    knee.position.set(0, -0.44, 0);
    hip.add(knee);

    const shin = mkMesh(trackGeo(new THREE.CylinderGeometry(0.062, 0.048, 0.42, 12)), trouserMat);
    shin.position.y = -0.21;
    knee.add(shin);

    const boot = mkMesh(trackGeo(new THREE.BoxGeometry(0.105, 0.11, 0.24)), bootMat);
    boot.position.set(0, -0.43, -0.045);
    knee.add(boot);

    return { hip, knee, kneeStump };
  }

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // Physical tumbling severed limbs
  const severedMask = new Set<SeverableLimb>();
  const severedBodies: SeveredLimbBody[] = [];

  function buildSeveredMesh(limb: SeverableLimb): THREE.Group {
    const g = new THREE.Group();
    if (limb === 'HEAD') {
      const c = mkMesh(trackGeo(new THREE.SphereGeometry(0.108, 12, 10)), skinMat);
      c.scale.set(0.92, 1.06, 1.0);
      g.add(c);
      const h = mkMesh(
        trackGeo(new THREE.SphereGeometry(0.112, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55)),
        hairMat,
      );
      h.position.y = 0.01;
      g.add(h);
      const st = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.052, 0.052, 0.03, 10)), stumpMat);
      st.position.y = -0.095;
      g.add(st);
    } else if (limb === 'LEFT_HAND' || limb === 'RIGHT_HAND') {
      const side = limb === 'RIGHT_HAND' ? 1 : -1;
      // Articulated severed gloved hand with glistening wet arterial wrist cross-section!
      const palm = mkMesh(trackGeo(new THREE.BoxGeometry(0.072, 0.078, 0.034)), gloveMat);
      g.add(palm);
      const kBar = mkMesh(trackGeo(new THREE.BoxGeometry(0.076, 0.018, 0.038)), beltMat);
      kBar.position.set(0, -0.032, 0.004);
      g.add(kBar);
      for (let f = 0; f < 4; f++) {
        const fx = (-0.024 + f * 0.016) * side;
        const fl = f === 3 ? 0.034 : f === 1 ? 0.044 : 0.04;
        const fing = mkMesh(trackGeo(new THREE.CapsuleGeometry(0.0074, fl * 0.55, 4, 6)), gloveMat);
        fing.position.set(fx, -0.054, -0.014);
        fing.rotation.x = 0.85;
        g.add(fing);
      }
      const th = mkMesh(trackGeo(new THREE.CapsuleGeometry(0.0086, 0.028, 4, 6)), gloveMat);
      th.position.set(-0.036 * side, -0.016, -0.018);
      th.rotation.set(0.45, 0, -0.62 * side);
      g.add(th);
      const st = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.034, 10, 8)), stumpMat);
      st.scale.set(1, 0.48, 0.86);
      st.position.set(0, 0.042, 0);
      g.add(st);
    } else if (limb === 'LEFT_ARM' || limb === 'RIGHT_ARM') {
      const f = mkMesh(trackGeo(new THREE.CylinderGeometry(0.046, 0.036, 0.27, 10)), jacketMat);
      g.add(f);
      const gl = mkMesh(trackGeo(new THREE.BoxGeometry(0.068, 0.09, 0.044)), gloveMat);
      gl.position.y = -0.16;
      g.add(gl);
      const st = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.046, 10)), stumpMat);
      st.rotation.x = -Math.PI / 2;
      st.position.y = 0.136;
      g.add(st);
    } else {
      const sh = mkMesh(trackGeo(new THREE.CylinderGeometry(0.062, 0.048, 0.42, 10)), trouserMat);
      g.add(sh);
      const bt = mkMesh(trackGeo(new THREE.BoxGeometry(0.105, 0.11, 0.24)), bootMat);
      bt.position.set(0, -0.22, -0.045);
      g.add(bt);
      const st = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.062, 10)), stumpMat);
      st.rotation.x = -Math.PI / 2;
      st.position.y = 0.212;
      g.add(st);
    }
    return g;
  }

  function buildDroppedWeaponMesh(kind: 'sword' | 'pistol'): THREE.Group {
    const g = new THREE.Group();
    if (kind === 'sword') {
      const hilt = mkMesh(trackGeo(new THREE.CylinderGeometry(0.015, 0.017, 0.24, 10)), beltMat);
      hilt.position.y = -0.14;
      g.add(hilt);
      const guard = mkMesh(trackGeo(new THREE.BoxGeometry(0.22, 0.022, 0.03)), dropSteelMat);
      g.add(guard);
      const blade = mkMesh(trackGeo(new THREE.BoxGeometry(0.038, 0.94, 0.008)), dropSteelMat);
      blade.position.y = 0.48;
      g.add(blade);
    } else {
      const slide = mkMesh(trackGeo(new THREE.BoxGeometry(0.032, 0.038, 0.17)), beltMat);
      slide.position.set(0, 0.02, -0.02);
      g.add(slide);
      const grip = mkMesh(trackGeo(new THREE.BoxGeometry(0.03, 0.095, 0.045)), holsterMat);
      grip.position.set(0, -0.032, 0.038);
      grip.rotation.x = 0.26;
      g.add(grip);
    }
    return g;
  }

  const _tmpW = new THREE.Vector3();

  const severLimb: HumanDuelistRig['severLimb'] = (limb, impulseDir, gore, hadPistolDrawn = false) => {
    if (severedMask.has(limb)) return false;
    severedMask.add(limb);

    let anchor: THREE.Object3D;
    let dropWeapon: 'sword' | 'pistol' | null = null;
    if (limb === 'HEAD') {
      headPivot.visible = false;
      neckBloodCap.visible = true;
      anchor = headPivot;
    } else if (limb === 'LEFT_HAND') {
      leftArm.handMount.visible = false;
      leftArm.wristStump.visible = true;
      anchor = leftArm.handMount;
      if (hadPistolDrawn) dropWeapon = 'pistol';
    } else if (limb === 'RIGHT_HAND') {
      rightArm.handMount.visible = false;
      rightArm.wristStump.visible = true;
      anchor = rightArm.handMount;
      dropWeapon = 'sword';
    } else if (limb === 'LEFT_ARM') {
      leftArm.elbow.visible = false;
      leftArm.elbowStump.visible = true;
      anchor = leftArm.elbow;
      if (hadPistolDrawn) dropWeapon = 'pistol';
    } else if (limb === 'RIGHT_ARM') {
      rightArm.elbow.visible = false;
      rightArm.elbowStump.visible = true;
      anchor = rightArm.elbow;
      dropWeapon = 'sword';
    } else if (limb === 'LEFT_LEG') {
      leftLeg.knee.visible = false;
      leftLeg.kneeStump.visible = true;
      anchor = leftLeg.knee;
    } else {
      rightLeg.knee.visible = false;
      rightLeg.kneeStump.visible = true;
      anchor = rightLeg.knee;
    }

    anchor.getWorldPosition(_tmpW);
    const mesh = buildSeveredMesh(limb);
    mesh.position.copy(_tmpW);
    severedGroup.add(mesh);

    const dir = impulseDir.clone().normalize();
    const isHand = limb === 'LEFT_HAND' || limb === 'RIGHT_HAND';
    const vel = new THREE.Vector3(
      dir.x * (isHand ? 2.6 : 3.2 + Math.random() * 2.0) + (Math.random() - 0.5) * 1.4,
      (isHand ? 2.1 : 2.4) + Math.random() * 1.4,
      dir.z * (isHand ? 2.6 : 3.2 + Math.random() * 2.0) + (Math.random() - 0.5) * 1.4,
    );
    const angVel = new THREE.Vector3(
      (Math.random() - 0.5) * 16,
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 16,
    );
    severedBodies.push({ mesh, vel, angVel, active: true, settled: false });

    // If the severed hand was holding a sword or drawn Makarov PM, it detaches and tumbles away too!
    if (dropWeapon) {
      const wepMesh = buildDroppedWeaponMesh(dropWeapon);
      wepMesh.position.copy(_tmpW).add(new THREE.Vector3(0.04, 0.05, 0.04));
      wepMesh.rotation.set(0.4, Math.random() * 3, 0.9);
      severedGroup.add(wepMesh);
      const wepVel = new THREE.Vector3(
        dir.x * 2.1 + (Math.random() - 0.5) * 1.8,
        1.75 + Math.random() * 1.1,
        dir.z * 2.1 + (Math.random() - 0.5) * 1.8,
      );
      const wepAng = new THREE.Vector3(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
      );
      severedBodies.push({ mesh: wepMesh, vel: wepVel, angVel: wepAng, active: true, settled: false });
    }

    gore.spawnBloodBurst(_tmpW, dir, isHand ? 34 : 26, 5.4, true);
    gore.spawnFloorPool(_tmpW.x, _tmpW.z, isHand ? 0.95 : 0.85);
    return true;
  };

  // Ragdoll / varied death physics state (adapted from proceduralZombies.ts)
  let deathProgress = 0;
  let deathFlightVel = new THREE.Vector3();
  let deathWallSlumped = false;
  let deathSpin = 0;
  let deathFallDir = -1; // -1 backward, +1 forward
  let poolSpawned = false;

  const triggerDeathPhysics: HumanDuelistRig['triggerDeathPhysics'] = (method, launchVel, gore) => {
    deathProgress = 0;
    deathFlightVel.copy(launchVel);
    deathWallSlumped = false;
    poolSpawned = false;
    deathSpin = (Math.random() - 0.5) * 0.9;
    deathFallDir = method === 'grab_thrust' ? 1 : -1;
    gore.spawnFloorPool(root.position.x, root.position.z, method === 'hand_sever' ? 1.55 : 1.35);
    poolSpawned = true;
  };

  const resetForRound = () => {
    severedMask.clear();
    headPivot.visible = true;
    neckBloodCap.visible = false;
    leftArm.elbow.visible = true;
    leftArm.elbowStump.visible = false;
    leftArm.handMount.visible = true;
    leftArm.wristStump.visible = false;
    rightArm.elbow.visible = true;
    rightArm.elbowStump.visible = false;
    rightArm.handMount.visible = true;
    rightArm.wristStump.visible = false;
    leftLeg.knee.visible = true;
    leftLeg.kneeStump.visible = false;
    rightLeg.knee.visible = true;
    rightLeg.kneeStump.visible = false;

    for (const sb of severedBodies) {
      severedGroup.remove(sb.mesh);
    }
    severedBodies.length = 0;

    deathProgress = 0;
    deathFlightVel.set(0, 0, 0);
    deathWallSlumped = false;
    poolSpawned = false;

    pelvis.position.set(0, 0.96, 0);
    pelvis.rotation.set(0, 0, 0);
    spine.rotation.set(0, 0, 0);
    chest.rotation.set(0, 0, 0);
    headPivot.rotation.set(0, 0, 0);
    sword.setBloodOnBlade(0);
    sword.setSlashTrail(0);
    pistol.setMuzzleFlash(0);
    pistol.root.visible = false;
  };

  const _res = { x: 0, z: 0, hitWall: false, normalX: 0, normalZ: 0 };
  const _impactPos = new THREE.Vector3();
  const _impactNorm = new THREE.Vector3();

  const updatePose: HumanDuelistRig['updatePose'] = (input, arena, gore, onWallImpact) => {
    const { dt, elapsed } = input;

    // 1. Update physical tumbling severed limbs
    for (let i = 0; i < severedBodies.length; i++) {
      const sb = severedBodies[i];
      if (!sb.active || sb.settled) continue;
      sb.vel.y -= 13.5 * dt;
      sb.mesh.position.addScaledVector(sb.vel, dt);
      sb.mesh.rotation.x += sb.angVel.x * dt;
      sb.mesh.rotation.y += sb.angVel.y * dt;
      sb.mesh.rotation.z += sb.angVel.z * dt;

      const resolved = arena.resolveCircle(sb.mesh.position.x, sb.mesh.position.z, 0.18, _res);
      if (resolved.hitWall) {
        sb.mesh.position.x = resolved.x;
        sb.mesh.position.z = resolved.z;
        sb.vel.x *= -0.35;
        sb.vel.z *= -0.35;
      }
      if (sb.mesh.position.y <= 0.085) {
        sb.mesh.position.y = 0.085;
        if (Math.abs(sb.vel.y) > 1.2) {
          sb.vel.y = -sb.vel.y * 0.28;
          sb.vel.x *= 0.55;
          sb.vel.z *= 0.55;
          sb.angVel.multiplyScalar(0.5);
          gore.spawnFloorPool(sb.mesh.position.x, sb.mesh.position.z, 0.42);
        } else {
          sb.vel.set(0, 0, 0);
          sb.angVel.set(0, 0, 0);
          sb.settled = true;
        }
      }
    }

    // Weapon visibility: stow sword completely away while drawing/shooting the Makarov PM!
    const pistolDraw01 = THREE.MathUtils.clamp(input.pistolDraw01 ?? 0, 0, 1);
    const showSword =
      pistolDraw01 < 0.35 &&
      !input.conceding &&
      !severedMask.has('RIGHT_HAND') &&
      !severedMask.has('RIGHT_ARM');
    const showPistol =
      pistolDraw01 > 0.14 &&
      !input.conceding &&
      !input.dead &&
      !severedMask.has('LEFT_HAND') &&
      !severedMask.has('LEFT_ARM');
    sword.root.visible = showSword;
    pistol.root.visible = showPistol;

    // 2. STANDARD DEAD / BALLISTIC FLIGHT / WALL-SLUMPED SETTLE
    if (input.dead) {
      deathProgress = Math.min(1, deathProgress + dt * 1.9);
      const speed = deathFlightVel.length();
      if (speed > 0.25) {
        root.position.x += deathFlightVel.x * dt;
        root.position.z += deathFlightVel.z * dt;
        const resolved = arena.resolveCircle(root.position.x, root.position.z, 0.44, _res);
        if (resolved.hitWall) {
          root.position.x = resolved.x;
          root.position.z = resolved.z;
          _impactPos.set(root.position.x, 1.05, root.position.z);
          _impactNorm.set(resolved.normalX, 0, resolved.normalZ);
          gore.spawnBloodBurst(
            _impactPos,
            new THREE.Vector3(-resolved.normalX, -0.1, -resolved.normalZ),
            24,
            4.8,
            true,
          );
          if (onWallImpact) onWallImpact(speed, _impactPos, _impactNorm);
          if (speed > 4.2) {
            deathWallSlumped = true;
            deathFlightVel.multiplyScalar(0.14);
          } else {
            deathFlightVel.multiplyScalar(-0.22);
          }
        }
        const damp = Math.exp(-3.4 * dt);
        deathFlightVel.multiplyScalar(damp);
        if (!poolSpawned && speed < 1.2) {
          gore.spawnFloorPool(root.position.x, root.position.z, 1.25);
          poolSpawned = true;
        }
      }

      const f = Math.min(1, deathProgress * deathProgress);
      if (deathWallSlumped) {
        pelvis.position.set(0, THREE.MathUtils.lerp(0.96, 0.26, f), 0);
        pelvis.rotation.set(THREE.MathUtils.lerp(0, -0.35, f), deathSpin * 0.4, 0.18 * f);
        spine.rotation.set(0.55 * f, 0, 0.24 * f);
        headPivot.rotation.set(0.65 * f, 0.3 * f, 0.2 * f);
        leftLeg.hip.rotation.set(-1.28 * f, 0.22 * f, -0.15 * f);
        rightLeg.hip.rotation.set(-1.18 * f, -0.28 * f, 0.18 * f);
        leftLeg.knee.rotation.set(0.45 * f, 0, 0);
        rightLeg.knee.rotation.set(0.65 * f, 0, 0);
        leftArm.shoulder.rotation.set(-0.3 * f, 0, -0.55 * f);
        rightArm.shoulder.rotation.set(-0.25 * f, 0, 0.6 * f);
      } else {
        pelvis.position.set(0, THREE.MathUtils.lerp(0.96, 0.16, f), 0);
        pelvis.rotation.set(deathFallDir * 1.48 * f, deathSpin * f, 0.22 * deathSpin * f);
        spine.rotation.set(-deathFallDir * 0.14 * f, 0.18 * deathSpin * f, 0);
        headPivot.rotation.set(0.32 * f, 0.45 * deathSpin * f, 0.25 * f);
        leftArm.shoulder.rotation.set(-0.65 * f, 0, -1.1 * f);
        leftArm.elbow.rotation.set(-0.45 * f, 0, 0);
        rightArm.shoulder.rotation.set(-0.55 * f, 0, 1.05 * f);
        rightArm.elbow.rotation.set(-0.6 * f, 0, 0);
        leftLeg.hip.rotation.set(0.22 * f, 0, -0.18 * f);
        leftLeg.knee.rotation.set(0.52 * f, 0, 0);
        rightLeg.hip.rotation.set(-0.14 * f, 0, 0.24 * f);
        rightLeg.knee.rotation.set(0.28 * f, 0, 0);
      }
      sword.setSlashTrail(0);
      return;
    }

    // 3. CONCESSION ANIMATION: rubs head, looks at player, limps out to hall edge!
    if (input.conceding) {
      const t = input.concedeTime;
      const limpCycle = elapsed * 4.4;
      const limpStride = Math.sin(limpCycle);
      const isLookingBack = t < 1.35;
      pelvis.position.set(0, 0.88 - Math.max(0, limpStride) * 0.08, 0);
      pelvis.rotation.set(0.14, 0, Math.sin(limpCycle) * 0.12);
      spine.rotation.set(0.22, isLookingBack ? 0.35 : 0.08, -0.1);
      headPivot.rotation.set(isLookingBack ? -0.12 : 0.14, isLookingBack ? 0.25 : 0, -0.12);
      // Left hand raised forward rubbing his bruised forehead/temple!
      leftArm.shoulder.rotation.set(1.65, -0.35, -0.32);
      leftArm.elbow.rotation.set(1.35 + Math.sin(elapsed * 7.5) * 0.12, 0, 0);
      // Right arm hangs limply clutching ribs
      rightArm.shoulder.rotation.set(0.35, 0.3, 0.12);
      rightArm.elbow.rotation.set(0.85, 0, 0);
      leftLeg.hip.rotation.set(limpStride * 0.42, 0, 0);
      leftLeg.knee.rotation.set(-Math.max(0, -limpStride) * 0.55 - 0.15, 0, 0);
      rightLeg.hip.rotation.set(-limpStride * 0.22, 0, 0);
      rightLeg.knee.rotation.set(-0.28, 0, 0);
      return;
    }

    // 4. HELD BY PLAYER IN GRAB (kneeling/hunched head-hold, flinching on every close sword thrust)
    if (input.heldByPlayer) {
      const fl = input.heldFlinch;
      pelvis.position.set(0, 0.54 - fl * 0.08, 0.12);
      pelvis.rotation.set(0.25 + fl * 0.18, 0, 0);
      spine.rotation.set(0.62 + fl * 0.28, (Math.random() - 0.5) * fl * 0.25, 0);
      chest.rotation.set(0.12, 0, 0);
      headPivot.rotation.set(-0.35 + fl * 0.5, 0, fl * 0.3);
      leftArm.shoulder.rotation.set(1.15, -0.35, -0.4);
      leftArm.elbow.rotation.set(1.1, 0, 0);
      rightArm.shoulder.rotation.set(0.95, 0.3, 0.45);
      rightArm.elbow.rotation.set(0.95, 0, 0);
      leftLeg.hip.rotation.set(1.25, 0, -0.14);
      leftLeg.knee.rotation.set(-1.75, 0, 0);
      rightLeg.hip.rotation.set(1.15, 0, 0.14);
      rightLeg.knee.rotation.set(-1.65, 0, 0);
      sword.setSlashTrail(0);
      return;
    }

    // 5. FRENCH FENCING COMBAT POSE (Razor-Fast Enemy Reaction + 5 Complex Clashes + Deep Follow-Through!)
    const tier = input.rallyTier;
    const clashStyle = input.clashStyle ?? 0;
    const isSnappyPhase =
      input.swingPhase === 'WINDUP' ||
      input.swingPhase === 'ACTIVE' ||
      input.swingPhase === 'BIND_SLIDE' ||
      input.swingPhase === 'DEFLECT_OPEN' ||
      input.swingPhase === 'FOLLOWTHROUGH';
    const dampRate = (isSnappyPhase ? 48 : 32) + (tier - 1) * 9;
    const k = 1 - Math.exp(-dampRate * dt);
    const walkFreq = 9.2 + (tier - 1) * 1.2;
    const speed01 = THREE.MathUtils.clamp(input.moveSpeed / 3.6, 0, 1);
    const gait = Math.sin(elapsed * walkFreq) * speed01;
    const breath = Math.sin(elapsed * 2.8) * 0.015;

    const isLetoff = input.rhythmCue === 'LETOFF';
    const isHitchCue = input.rhythmCue === 'HITCH';
    const isSnatched = input.rhythmCue === 'SNATCHED';

    const dodgeCurve = input.dodgingSide !== 0 ? Math.sin(input.dodgeT * Math.PI) : 0;
    const duckDepth = input.dodgeDuck ? dodgeCurve * 0.34 : dodgeCurve * 0.1;

    let pelvisY = 0.91 - duckDepth + (isLetoff ? -0.04 : 0) + Math.abs(gait) * 0.028 + breath * 0.45;
    let pelvisYaw = isLetoff ? -0.26 : isSnatched ? 0.38 : -0.48 + input.dodgingSide * dodgeCurve * 0.45;
    let spinePitch = (isLetoff ? 0.16 : isSnatched ? -0.16 : 0.08) + (input.dodgeDuck ? dodgeCurve * 0.42 : 0);
    let spineYaw = isLetoff ? 0.08 : isSnatched ? 0.58 : 0.24 - input.dodgingSide * dodgeCurve * 0.35;
    let spineRoll = input.dodgingSide * dodgeCurve * (input.dodgeDuck ? 0.44 : 0.68);
    let headPitch = isLetoff ? 0.08 : -0.03;
    let headYaw = isLetoff ? 0.12 : 0.28;

    // Lead sword arm reaches cleanly FORWARD (+X swings -Y arm toward local -Z / player!)
    let rShX = isLetoff ? 0.62 : 1.42;
    let rShY = isLetoff ? -0.28 : -0.08;
    let rShZ = isLetoff ? 0.34 : 0.06;
    let rElX = isLetoff ? 0.68 : 0.3;
    let lShX = isLetoff ? 0.28 : -0.35;
    let lShY = -0.32;
    let lShZ = isLetoff ? -0.48 : -1.18;
    let lElX = 1.24;

    let trail = 0;

    if (pistolDraw01 > 0.01) {
      // AMENDMENT 3 SYMMETRIC PISTOL LAW:
      // Bot draws Makarov PM smoothly from left-hip holster with the off-hand while holding
      // the sword one-handed in the right hand (same draw time, same exposure!).
      const rec = input.pistolRecoil;
      pelvisYaw = THREE.MathUtils.lerp(pelvisYaw, 0.26, pistolDraw01);
      spinePitch = 0.06;
      spineYaw = THREE.MathUtils.lerp(spineYaw, -0.22, pistolDraw01);

      // Sword is stowed away while bot shoots — relax right arm cleanly at its hip/side
      rShX = THREE.MathUtils.lerp(rShX, 0.14, pistolDraw01);
      rShY = THREE.MathUtils.lerp(rShY, -0.18, pistolDraw01);
      rShZ = THREE.MathUtils.lerp(rShZ, 0.24, pistolDraw01);
      rElX = THREE.MathUtils.lerp(rElX, 0.52, pistolDraw01);

      if (pistolDraw01 < 0.42) {
        // Reaching cleanly down to left-hip leather holster
        const u = pistolDraw01 / 0.42;
        lShX = THREE.MathUtils.lerp(lShX, -0.12, u);
        lShY = THREE.MathUtils.lerp(lShY, 0.14, u);
        lShZ = THREE.MathUtils.lerp(lShZ, -0.18, u);
        lElX = THREE.MathUtils.lerp(lElX, 0.92, u);
      } else {
        // Sweeping Makarov PM smoothly up into aimed off-hand sightline!
        const u = THREE.MathUtils.clamp((pistolDraw01 - 0.42) / 0.58, 0, 1);
        const ease = 1 - Math.pow(Math.max(0, 1 - u), 2.5);
        lShX = THREE.MathUtils.lerp(-0.12, 1.54 + rec * 0.34, ease);
        lShY = THREE.MathUtils.lerp(0.14, -0.16, ease);
        lShZ = THREE.MathUtils.lerp(-0.18, -0.06, ease);
        lElX = THREE.MathUtils.lerp(0.92, 0.14 - rec * 0.08, ease);
      }
      pistol.setSlideOffset(rec);
    } else if (input.swingPhase === 'BIND_SLIDE') {
      // COMPLEX MULTI-STYLE STEEL CLASH BINDS (Cross-Lock, Envelopment Spin, High Crown, Glissade!)
      const bt = input.swingPhaseT;
      const slideSign = input.contactSide >= 0 ? 1 : -1;
      const strain = Math.sin(elapsed * 52) * 0.038;

      if (clashStyle === 1) {
        // ENVELOPMENT_SPIN: full 360° circular wrist & shoulder wrap around the player's blade!
        const orbit = bt * Math.PI * 2;
        pelvisY = 0.82 - Math.sin(bt * Math.PI) * 0.06;
        pelvisYaw = -0.4 * slideSign + Math.sin(orbit) * 0.52;
        spinePitch = 0.18;
        spineYaw = Math.cos(orbit) * 0.62 * slideSign;
        spineRoll = Math.sin(orbit) * 0.32;
        rShX = 1.54 + Math.sin(orbit) * 0.42;
        rShY = Math.cos(orbit) * 0.74 * slideSign;
        rShZ = Math.sin(orbit) * 0.72 * slideSign;
        rElX = 0.34 + Math.cos(orbit) * 0.22;
        trail = 0.36;
      } else if (clashStyle === 2) {
        // HIGH_CROWN_PARRY: overhead St. George high-guard clash with deep athletic duck underneath!
        pelvisY = 0.74 - Math.sin(bt * Math.PI) * 0.09;
        pelvisYaw = THREE.MathUtils.lerp(-0.32 * slideSign, 0.48 * slideSign, bt);
        spinePitch = 0.28;
        spineYaw = THREE.MathUtils.lerp(-0.25 * slideSign, 0.56 * slideSign, bt);
        spineRoll = -0.24 * slideSign * Math.sin(bt * Math.PI);
        rShX = 2.18 + strain;
        rShY = THREE.MathUtils.lerp(-0.42 * slideSign, 0.48 * slideSign, bt);
        rShZ = 0.54 * slideSign;
        rElX = 0.62;
        trail = 0.32;
      } else if (clashStyle === 3) {
        // GLISSADE_SLIDE: aggressive forward razor-slide along the edge into a coiled lunge!
        pelvisY = THREE.MathUtils.lerp(0.86, 0.76, bt);
        pelvisYaw = THREE.MathUtils.lerp(-0.62 * slideSign, 0.34 * slideSign, bt);
        spinePitch = THREE.MathUtils.lerp(0.12, 0.32, bt);
        spineYaw = THREE.MathUtils.lerp(-0.48 * slideSign, 0.46 * slideSign, bt);
        rShX = THREE.MathUtils.lerp(1.22, 1.62, bt) + strain;
        rShY = THREE.MathUtils.lerp(-0.48 * slideSign, 0.38 * slideSign, bt);
        rShZ = THREE.MathUtils.lerp(0.55 * slideSign, -0.35 * slideSign, bt);
        rElX = THREE.MathUtils.lerp(0.68, 0.08, bt);
        trail = 0.34;
      } else {
        // CROSS_LOCK_GRIND: low corps-à-corps heavy bind & circling pivot!
        pelvisY = 0.78 - Math.sin(bt * Math.PI) * 0.08;
        pelvisYaw = THREE.MathUtils.lerp(-0.62 * slideSign, 0.64 * slideSign, bt);
        spinePitch = 0.24 + Math.sin(bt * Math.PI) * 0.14;
        spineYaw = THREE.MathUtils.lerp(-0.48 * slideSign, 0.72 * slideSign, bt);
        spineRoll = slideSign * 0.4 * Math.sin(bt * Math.PI) + strain;
        rShX = THREE.MathUtils.lerp(1.62, 1.16, bt) + strain;
        rShY = THREE.MathUtils.lerp(-0.6 * slideSign, 0.64 * slideSign, bt);
        rShZ = THREE.MathUtils.lerp(0.64 * slideSign, -0.54 * slideSign, bt);
        rElX = THREE.MathUtils.lerp(0.58, 0.14, bt);
        trail = 0.3;
      }
      lShX = -0.58;
      lShZ = -1.36;
      lElX = 0.92;
    } else if (input.swingPhase === 'DEFLECT_OPEN') {
      // CINEMATIC PARRY-RIPOSTE VOLTÉ OR PRISE DE FER WIDE-OPEN REACTION!
      const wt = input.swingPhaseT;
      const openArc = Math.sin(Math.min(1, wt * 1.18) * Math.PI * 0.9);
      const side = input.contactSide >= 0 ? 1 : -1;
      const volteSpin = clashStyle === 4 && !isSnatched ? Math.sin(wt * Math.PI) * 0.75 * side : 0;
      pelvisY = 0.82;
      pelvisYaw = 0.88 * side * openArc + volteSpin;
      spineYaw = 1.02 * side * openArc + volteSpin;
      spinePitch = isSnatched ? -0.34 * openArc : 0.12 * openArc;
      spineRoll = -0.38 * side * openArc;
      headPitch = isSnatched ? -0.24 * openArc : 0;
      rShX = isSnatched ? 1.08 + 0.38 * openArc : 1.48 + 0.35 * openArc;
      rShY = 1.32 * side * openArc;
      rShZ = 1.24 * side * openArc;
      rElX = 0.16;
      lShX = -0.45;
      lShZ = -1.48;
      lElX = 0.68;
      trail = !isSnatched ? 0.28 * openArc : 0;
    } else if (input.swingPhase === 'HITCH_STUMBLE' || isHitchCue) {
      const ht = input.swingPhase === 'HITCH_STUMBLE' ? input.swingPhaseT : (elapsed * 4.5) % 1;
      const wobble = Math.sin(ht * Math.PI * 3.0);
      pelvisY = 0.83;
      pelvisYaw = -0.34 + wobble * 0.28;
      spinePitch = 0.22 + Math.abs(wobble) * 0.1;
      spineYaw = -0.46 + wobble * 0.34;
      spineRoll = wobble * 0.24;
      headYaw = 0.22 - wobble * 0.2;
      rShX = 1.98 + wobble * 0.3;
      rShY = 0.68 + wobble * 0.36;
      rShZ = 0.86 + wobble * 0.28;
      rElX = 1.18;
      lShX = 0.45;
      lShZ = -0.58;
    } else if (input.swingPhase === 'STAGGERED') {
      const s = 1 - input.swingPhaseT;
      pelvisYaw = 0.56 * s;
      spinePitch = -0.24 * s;
      spineYaw = 0.74 * s;
      rShX = 0.95;
      rShY = 0.92 * s;
      rShZ = 1.08 * s;
      rElX = 0.32;
      lShX = -0.35;
      lShZ = -1.15 * s;
    } else if (isSnatched && input.swingPhase === 'IDLE') {
      const scramble = Math.sin(elapsed * 9.5);
      pelvisY = 0.86;
      pelvisYaw = 0.42 + scramble * 0.14;
      spinePitch = -0.12;
      spineYaw = 0.52 + scramble * 0.18;
      rShX = 0.88;
      rShY = 0.76 + scramble * 0.22;
      rShZ = 0.88;
      rElX = 0.42;
    } else if (input.swingPhase !== 'IDLE') {
      // POWERFUL FULL-BODY FRENCH FENCING CUTS WITH BLISTERING WHIP & COMMITTED FOLLOW-THROUGH!
      const p = input.swingPhase;
      const t = input.swingPhaseT;
      // Explosive whip acceleration through the strike plane!
      const easeActive =
        t < 0.35
          ? Math.pow(t / 0.35, 2.3) * 0.42
          : 0.42 + (1 - Math.pow((1 - t) / 0.65, 3.1)) * 0.58;
      const progress =
        p === 'WINDUP'
          ? -Math.sin(t * Math.PI * 0.5) * 1.18
          : p === 'ACTIVE'
            ? THREE.MathUtils.lerp(-1.18, 1.16, easeActive)
            : p === 'FOLLOWTHROUGH'
              ? 1.16 + (1 - (1 - t) * (1 - t)) * 0.38
              : THREE.MathUtils.lerp(1.54, 0, t * t);

      if (p === 'ACTIVE') {
        const peakVel = Math.sin(t * Math.PI);
        trail = peakVel > 0.42 ? (peakVel - 0.42) * 1.85 : 0;
      } else if (p === 'FOLLOWTHROUGH') {
        trail = (1 - t) * 0.28;
      }

      const degageDip =
        tier >= 2 && p === 'WINDUP' ? Math.sin(t * Math.PI) * (tier >= 3 ? 0.45 : 0.26) : 0;
      const moulinetSpin =
        tier >= 2 && p === 'WINDUP' ? Math.sin(t * Math.PI * 2) * (tier >= 3 ? 0.92 : 0.52) : 0;
      const volteTwist = tier >= 3 ? Math.sin(t * Math.PI) * (tier === 4 ? 0.62 : 0.38) : 0;
      const u = (progress + 1.18) / 2.34;

      // Trailing balance arm whips dramatically backward to counterweight the full-body cut
      lShX = THREE.MathUtils.lerp(0.42, -0.82, u);
      lShZ = THREE.MathUtils.lerp(-0.92, -1.45, u);
      lElX = THREE.MathUtils.lerp(1.28, 0.25, u);

      // AMENDMENT 3 SECTION 5: Apply fresh per-cut procedural variation so bot never swipes identically!
      const cv = input.cutVar;
      const vAng = cv ? cv.entryAngle : 0;
      const vH = cv ? cv.heightOffset : 0;
      const vSpread = cv ? cv.arcSpread : 1.0;
      const vRoll = cv ? cv.wristRoll : 0;
      const vFollow = cv ? cv.followCurl : 0;
      const followU = p === 'FOLLOWTHROUGH' ? Math.sin(t * Math.PI * 0.5) : 0;

      if (input.swingLine === 'HIGH_FOREHAND') {
        pelvisYaw = THREE.MathUtils.lerp(0.62, -1.04 - volteTwist, u);
        spineYaw = THREE.MathUtils.lerp(0.78, -1.12 - volteTwist, u) + vAng * 0.35;
        spinePitch = 0.16 + Math.max(0, progress) * (0.2 + (tier - 1) * 0.04) - vH * 0.4;
        spineRoll = THREE.MathUtils.lerp(-0.18, 0.28, u) + vAng * 0.24;
        rShX = THREE.MathUtils.lerp(2.42 + vH * 1.4, 0.58 - vH * 0.9, u) - degageDip + vFollow * followU * 0.45;
        rShY = THREE.MathUtils.lerp(0.84 * vSpread, -1.06 * vSpread, u) + moulinetSpin + vAng * 0.45;
        rShZ = THREE.MathUtils.lerp(0.86, -0.82, u) + moulinetSpin * 0.6 + vRoll * 0.52;
        rElX = THREE.MathUtils.lerp(0.92, 0.1, u);
      } else if (input.swingLine === 'HIGH_BACKHAND') {
        pelvisYaw = THREE.MathUtils.lerp(-0.92, 0.78 + volteTwist, u);
        spineYaw = THREE.MathUtils.lerp(-1.04, 0.92 + volteTwist, u) - vAng * 0.35;
        spinePitch = 0.16 + Math.max(0, progress) * (0.18 + (tier - 1) * 0.04) - vH * 0.4;
        spineRoll = THREE.MathUtils.lerp(0.2, -0.28, u) - vAng * 0.24;
        rShX = THREE.MathUtils.lerp(2.26 + vH * 1.4, 0.62 - vH * 0.9, u) - degageDip + vFollow * followU * 0.45;
        rShY = THREE.MathUtils.lerp(-1.06 * vSpread, 1.04 * vSpread, u) - moulinetSpin - vAng * 0.45;
        rShZ = THREE.MathUtils.lerp(-0.72, 1.02, u) - moulinetSpin * 0.6 + vRoll * 0.52;
        rElX = THREE.MathUtils.lerp(0.96, 0.1, u);
      } else if (input.swingLine === 'LOW_CUT') {
        pelvisY = tier >= 3 ? 0.68 : 0.76;
        pelvisYaw = THREE.MathUtils.lerp(0.84, -1.06 - volteTwist, u);
        spineYaw = THREE.MathUtils.lerp(0.94, -1.14, u) + vAng * 0.35;
        spinePitch = 0.34 + (tier >= 3 ? 0.12 : 0) - vH * 0.35;
        rShX = THREE.MathUtils.lerp(1.04 + vH * 1.1, 1.38 + vH * 0.8, u) + vFollow * followU * 0.4;
        rShY = THREE.MathUtils.lerp(1.12 * vSpread, -1.24 * vSpread, u) + moulinetSpin * 0.55;
        rShZ = THREE.MathUtils.lerp(1.22, -0.62, u) + vRoll * 0.48;
        rElX = 0.18;
      } else {
        // Explosive deep French Fente lunge with varied entry height & blade roll!
        const thrustExt = THREE.MathUtils.clamp(u, 0, 1.24);
        pelvisY = THREE.MathUtils.lerp(0.9, tier >= 3 ? 0.64 : 0.72, thrustExt);
        pelvisYaw = THREE.MathUtils.lerp(-0.76, -0.46, thrustExt);
        spineYaw = THREE.MathUtils.lerp(0.4, -0.34, thrustExt) + vAng * 0.25;
        spinePitch = THREE.MathUtils.lerp(0.06, 0.42, thrustExt);
        rShX = THREE.MathUtils.lerp(0.74, 1.56 + vH * 1.1, thrustExt) - degageDip;
        rShY = THREE.MathUtils.lerp(0.32, -0.1 + vAng * 0.38, thrustExt) + moulinetSpin * 0.35;
        rShZ = 0.08 + vRoll * 0.45;
        rElX = THREE.MathUtils.lerp(1.34, 0.04, thrustExt);
      }
    }

    if (input.hitFlinch > 0.01) {
      spinePitch -= input.hitFlinch * 0.38;
      headPitch -= input.hitFlinch * 0.42;
      spineRoll += input.hitFlinch * 0.25;
    }

    sword.setSlashTrail(trail);

    // Smoothly damp joints into target pose
    pelvis.position.y = THREE.MathUtils.lerp(pelvis.position.y, pelvisY, k);
    pelvis.rotation.y = THREE.MathUtils.lerp(pelvis.rotation.y, pelvisYaw, k);
    pelvis.rotation.x = THREE.MathUtils.lerp(pelvis.rotation.x, 0, k);
    pelvis.rotation.z = THREE.MathUtils.lerp(pelvis.rotation.z, spineRoll * 0.35, k);

    spine.rotation.x = THREE.MathUtils.lerp(spine.rotation.x, spinePitch, k);
    spine.rotation.y = THREE.MathUtils.lerp(spine.rotation.y, spineYaw, k);
    spine.rotation.z = THREE.MathUtils.lerp(spine.rotation.z, spineRoll, k);

    headPivot.rotation.x = THREE.MathUtils.lerp(headPivot.rotation.x, headPitch, k);
    headPivot.rotation.y = THREE.MathUtils.lerp(headPivot.rotation.y, headYaw - spineYaw * 0.5, k);

    rightArm.shoulder.rotation.x = THREE.MathUtils.lerp(rightArm.shoulder.rotation.x, rShX, k);
    rightArm.shoulder.rotation.y = THREE.MathUtils.lerp(rightArm.shoulder.rotation.y, rShY, k);
    rightArm.shoulder.rotation.z = THREE.MathUtils.lerp(rightArm.shoulder.rotation.z, rShZ, k);
    rightArm.elbow.rotation.x = THREE.MathUtils.lerp(rightArm.elbow.rotation.x, rElX, k);

    leftArm.shoulder.rotation.x = THREE.MathUtils.lerp(leftArm.shoulder.rotation.x, lShX, k);
    leftArm.shoulder.rotation.y = THREE.MathUtils.lerp(leftArm.shoulder.rotation.y, lShY, k);
    leftArm.shoulder.rotation.z = THREE.MathUtils.lerp(leftArm.shoulder.rotation.z, lShZ, k);
    leftArm.elbow.rotation.x = THREE.MathUtils.lerp(leftArm.elbow.rotation.x, lElX, k);

    // Legs lunge deeply into committed cuts, binds & Passata Sotto ducks!
    const lungeStep =
      input.swingPhase === 'ACTIVE' || input.swingPhase === 'FOLLOWTHROUGH' ? 0.78 : 0;
    const bindCrouch =
      input.swingPhase === 'BIND_SLIDE' ? 0.46 : input.dodgeDuck ? dodgeCurve * 0.7 : 0;
    rightLeg.hip.rotation.x = THREE.MathUtils.lerp(
      rightLeg.hip.rotation.x,
      0.24 + lungeStep * 0.82 + bindCrouch - gait * 0.48,
      k,
    );
    rightLeg.knee.rotation.x = THREE.MathUtils.lerp(
      rightLeg.knee.rotation.x,
      -0.26 - lungeStep * 0.58 - bindCrouch * 1.15 - Math.max(0, gait) * 0.48,
      k,
    );
    leftLeg.hip.rotation.x = THREE.MathUtils.lerp(
      leftLeg.hip.rotation.x,
      -0.24 - lungeStep * 0.62 - bindCrouch * 0.42 + gait * 0.48,
      k,
    );
    leftLeg.knee.rotation.x = THREE.MathUtils.lerp(
      leftLeg.knee.rotation.x,
      -0.22 - bindCrouch * 0.8 - Math.max(0, -gait) * 0.48,
      k,
    );
  };

  return {
    root,
    pelvis,
    spine,
    chest,
    headPivot,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    rightHandMount: rightArm.handMount,
    leftHandMount: leftArm.handMount,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    sword,
    pistol,
    severedMask,
    severedGroup,
    severLimb,
    getHeadWorldPos: (out) => headPivot.getWorldPosition(out).add(new THREE.Vector3(0, 0.1, 0)),
    getChestWorldPos: (out) => chest.getWorldPosition(out).add(new THREE.Vector3(0, 0.15, 0)),
    getWristWorldPos: (side, out) =>
      (side === 'right' ? rightArm.wristStump : leftArm.wristStump).getWorldPosition(out),
    getSwordTipWorldPos: (out) => sword.tipAnchor.getWorldPosition(out),
    getSwordMidWorldPos: (out) => sword.midAnchor.getWorldPosition(out),
    getSwordGuardWorldPos: (out) => sword.guardAnchor.getWorldPosition(out),
    triggerDeathPhysics,
    resetForRound,
    updatePose,
    dispose() {
      sword.dispose();
      pistol.dispose();
      for (const item of disposables) item.dispose();
    },
  };
}
