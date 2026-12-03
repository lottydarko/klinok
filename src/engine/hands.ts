import * as THREE from 'three';
import {
  createBlackLeatherGloveTextures,
  createBlackLeatherJacketTextures,
} from './textures';
import type { CutLine, CutVariation, SwingPhase } from './types';

export interface FingerRig {
  mcp: THREE.Group;
  pip: THREE.Group;
  dip: THREE.Group;
  baseSplay: number;
}

export interface ThumbRig {
  cmc: THREE.Group;
  mcp: THREE.Group;
  ip: THREE.Group;
}

export interface GlovedHandUnit {
  wrist: THREE.Group;
  palm: THREE.Group;
  cuffAnchor: THREE.Object3D;
  fingers: FingerRig[];
  thumb: ThumbRig;
}

interface IkArmVisual {
  shoulderAnchor: THREE.Vector3;
  poleDir: THREE.Vector3;
  upperMesh: THREE.Group;
  elbowCap: THREE.Mesh;
  forearmMesh: THREE.Group;
  wristStump: THREE.Group;
  upperLen: number;
  forearmLen: number;
}

export interface HandPoseParams {
  grabReach01?: number;
  triggerPull?: number;
  reloadPhase01?: number;
  punchPhase01?: number;
  kickType?: 'none' | 'push' | 'roundhouse';
  kickPhase01?: number;
  // Active living sword-arm animation drivers
  swingPhase?: SwingPhase;
  swingPhaseT?: number;
  swingLine?: CutLine;
  contactShock01?: number;
  bindTension01?: number;
  snatchSurge01?: number;
  rhythmPulse01?: number;
  /** 0..4 complex French clash choreography style */
  clashStyle?: number;
  /** 0..1 active rally slip-dodge intensity */
  rallyDodge01?: number;
  /** Amendment 3: 0 = holstered (two-hand sword), 0..1 smooth off-hand LT pistol draw/holster */
  pistolDraw01?: number;
  /** Amendment 3: off-hand Makarov blowback recoil 0..1 */
  pistolRecoil?: number;
  /** Amendment 3: post-clash finger re-seat ripple 0..1 */
  reSeat01?: number;
  /** Amendment 3: fresh per-cut procedural variation driving wrist roll & grip pressure */
  cutVar?: CutVariation | null;
  /** Amendment 3: 0..1 player Long Death progress after close-range hand sever */
  longDeathPhase01?: number;
  /** Amendment 3: which player hand has been severed */
  severedSide?: 'left' | 'right' | null;
}

export interface DuelHandsRig {
  root: THREE.Group;
  /** Upper-body chain pivot for organic hip/shoulder swing rotation */
  shoulderPivot: THREE.Group;
  /** Main-hand sword pivot (sword stays here one-handed when off-hand draws Makarov) */
  weaponPivot: THREE.Group;
  /** Independent off-hand pivot allowing smooth hilt-leave, French counterweight, and LT pistol draw */
  leftHandPivot: THREE.Group;
  /** Dedicated off-hand Makarov PM attachment mount on the left wrist */
  leftPistolMount: THREE.Group;
  rightHand: GlovedHandUnit;
  leftHand: GlovedHandUnit;
  /** First-person combat leg & boot pivot for push kick and roundhouse kick */
  kickLegPivot: THREE.Group;
  severHand: (side: 'left' | 'right', outWorldPos: THREE.Vector3) => void;
  getStumpWorldPos: (side: 'left' | 'right', out: THREE.Vector3) => THREE.Vector3;
  resetHands: () => void;
  setPoseMode: (
    mode: 'sword' | 'pistol' | 'grab' | 'reload',
    dt: number,
    elapsed: number,
    params?: HandPoseParams,
  ) => void;
  /** Updates torso-anchored 2-bone IK arms after shoulderPivot/weaponPivot transforms settle */
  updateArmIK: (elapsed: number, params?: HandPoseParams) => void;
  dispose: () => void;
}

/**
 * Full Articulated First-Person Hands Engine (Amendment 3):
 * - 3-phalanx articulated fingers (MCP / PIP / DIP) + 3-joint opposable thumb (CMC / MCP / IP),
 *   sculpted dorsal metacarpal tendon ridges, knuckle condyles, Kevlar knuckle plates, and
 *   tapered anatomical palm — zero blob hands, zero flat boxes.
 * - Alive grip on the hilt: tightens into cuts, braces thumb on thrusts, visibly re-seats
 *   fingers in a staggered knuckle ripple after clashes, and dynamically releases/rejoins
 *   the support hand for French lunges, flourishes, and LT off-hand Makarov pistol draws.
 * - Both arms remain permanently torso-anchored behind camera near plane (z >= 0.16 m) via
 *   exact 2-bone analytic IK straight into the wrist cuffs (or glistening arterial wrist
 *   stump when severed at close range).
 */
export function buildDuelHands(maxAnisotropy: number): DuelHandsRig {
  const root = new THREE.Group();
  root.name = 'DuelHandsEngine';

  const gloveTex = createBlackLeatherGloveTextures(maxAnisotropy);
  const jacketTex = createBlackLeatherJacketTextures(maxAnisotropy);
  const disposables: Array<{ dispose: () => void }> = [gloveTex, jacketTex];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  // Pebbled charcoal-black tactical leather gloves
  const leatherMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x2a2f38,
      map: gloveTex.map,
      normalMap: gloveTex.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: gloveTex.roughnessMap,
      roughness: 0.68,
      metalness: 0.08,
      clearcoat: 0.16,
      clearcoatRoughness: 0.5,
      sheen: 0.24,
      sheenColor: new THREE.Color(0x6b7788),
      envMapIntensity: 0.72,
    }),
  );

  // Darker inner palm suede grip leather for crisp contrast against knuckles & hilt
  const palmSuedeMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1e2228,
      map: gloveTex.map,
      roughness: 0.84,
      metalness: 0.04,
      sheen: 0.14,
      sheenColor: new THREE.Color(0x4a5360),
    }),
  );

  // Carbon-kevlar molded hard-knuckle & finger-bridge armor
  const armorMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1b2027,
      map: gloveTex.armorMap,
      normalMap: gloveTex.armorNormalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: gloveTex.armorRoughnessMap,
      roughness: 0.48,
      metalness: 0.28,
      clearcoat: 0.26,
      envMapIntensity: 0.8,
    }),
  );

  // Heavy dark Soviet charcoal-slate leather moto jacket sleeves
  const sleeveMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x2b323b,
      map: jacketTex.map,
      normalMap: jacketTex.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: jacketTex.roughnessMap,
      roughness: 0.76,
      metalness: 0.08,
      sheen: 0.2,
      sheenColor: new THREE.Color(0x5a687a),
      envMapIntensity: 0.6,
    }),
  );

  const cuffMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x161a20,
      roughness: 0.84,
      metalness: 0.08,
    }),
  );

  const zipperMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9aa4b2,
      metalness: 0.9,
      roughness: 0.24,
    }),
  );

  // Wet arterial maroon tissue + pale bone ring for close-range wrist sever stump
  const stumpBloodMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x4d060c,
      roughness: 0.16,
      metalness: 0.04,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    }),
  );

  const stumpBoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc8b9a6,
      roughness: 0.52,
      metalness: 0.02,
    }),
  );

  const pantMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b2027,
      roughness: 0.9,
      metalness: 0.04,
    }),
  );

  const bootMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x14161a,
      roughness: 0.62,
      metalness: 0.12,
    }),
  );

  // Body-chain hierarchy:
  // root -> shoulderPivot -> weaponPivot -> rightHand + sword + leftPommelTarget
  // root -> leftHandPivot -> leftHand + leftPistolMount (Makarov PM)
  const shoulderPivot = new THREE.Group();
  shoulderPivot.name = 'ShoulderBodyChain';
  root.add(shoulderPivot);

  const weaponPivot = new THREE.Group();
  weaponPivot.name = 'WeaponPivot';
  shoulderPivot.add(weaponPivot);

  const leftPommelTarget = new THREE.Object3D();
  leftPommelTarget.name = 'LeftPommelTarget';
  leftPommelTarget.position.set(-0.028, -0.152, 0.052);
  leftPommelTarget.rotation.set(0.32, 0.28, 1.22);
  weaponPivot.add(leftPommelTarget);

  const leftHandPivot = new THREE.Group();
  leftHandPivot.name = 'LeftHandIndependentPivot';
  root.add(leftHandPivot);

  function buildHandUnit(side: 'left' | 'right'): GlovedHandUnit {
    const sign = side === 'right' ? 1 : -1;
    const wrist = new THREE.Group();
    wrist.name = `${side}_wrist`;

    const palm = new THREE.Group();
    wrist.add(palm);

    // Sculpted anatomical metacarpal palm (tapered main body + ulnar heel pad + thenar pad)
    const palmCore = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.076, 0.024, 0.084)),
      leatherMat,
    );
    palmCore.position.set(0, 0.002, -0.044);
    palmCore.castShadow = true;
    palm.add(palmCore);

    // Inner palm suede grip pad
    const palmPad = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.072, 0.01, 0.076)),
      palmSuedeMat,
    );
    palmPad.position.set(0, -0.01, -0.046);
    palm.add(palmPad);

    // Hypothenar (outer palm heel) contour cushion
    const heelPad = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.013, 0.042, 5, 10)),
      leatherMat,
    );
    heelPad.rotation.x = Math.PI / 2;
    heelPad.position.set(0.032 * sign, -0.004, -0.034);
    palm.add(heelPad);

    // Thenar eminence (muscular thumb base cushion)
    const thenarPad = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.02, 10, 8)),
      leatherMat,
    );
    thenarPad.scale.set(1.05, 0.72, 1.45);
    thenarPad.position.set(-0.028 * sign, -0.008, -0.032);
    palm.add(thenarPad);

    // Molded carbon-kevlar arched dorsal knuckle guard + 4 distinct knuckle domes
    const knuckleBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.082, 0.011, 0.024)),
      armorMat,
    );
    knuckleBar.position.set(0, 0.014, -0.082);
    palm.add(knuckleBar);

    // 4 Fully Articulated 3-Phalanx Fingers (MCP -> PIP -> DIP)
    const fingers: FingerRig[] = [];
    const fingerSpecs = [
      // Index, Middle, Ring, Pinky (anatomical lengths, radii, staggered metacarpal arc, splay)
      { x: -0.031 * sign, z: -0.091, l1: 0.036, l2: 0.024, l3: 0.019, r: 0.0086, splay: 0.07 * sign },
      { x: -0.01 * sign, z: -0.094, l1: 0.04, l2: 0.027, l3: 0.02, r: 0.009, splay: 0.015 * sign },
      { x: 0.011 * sign, z: -0.091, l1: 0.037, l2: 0.024, l3: 0.018, r: 0.0084, splay: -0.03 * sign },
      { x: 0.03 * sign, z: -0.085, l1: 0.029, l2: 0.02, l3: 0.016, r: 0.0074, splay: -0.08 * sign },
    ];

    for (let idx = 0; idx < fingerSpecs.length; idx++) {
      const fs = fingerSpecs[idx];

      // Raised dorsal metacarpal tendon ridge connecting wrist to knuckle
      const tendon = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(0.0042, 0.056, 4, 6)),
        leatherMat,
      );
      tendon.rotation.x = Math.PI / 2;
      tendon.position.set(fs.x * 0.88, 0.013, -0.048);
      palm.add(tendon);

      // Sculpted MCP knuckle dome
      const mcpDome = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(fs.r * 1.16, 10, 8)),
        armorMat,
      );
      mcpDome.position.set(fs.x, 0.009, fs.z + 0.006);
      palm.add(mcpDome);

      // MCP Joint (Proximal Phalanx)
      const mcp = new THREE.Group();
      mcp.position.set(fs.x, 0.002, fs.z);
      mcp.rotation.y = fs.splay;
      palm.add(mcp);

      const seg1 = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(fs.r, fs.l1 * 0.56, 5, 10)),
        leatherMat,
      );
      seg1.rotation.x = Math.PI / 2;
      seg1.position.set(0, 0, -fs.l1 * 0.5);
      seg1.castShadow = true;
      mcp.add(seg1);

      // Dorsal finger knuckle bumper
      const proxGuard = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(fs.r * 1.55, 0.0045, 0.011)),
        armorMat,
      );
      proxGuard.position.set(0, fs.r * 0.9, -fs.l1 * 0.48);
      mcp.add(proxGuard);

      // PIP Joint (Middle Phalanx)
      const pip = new THREE.Group();
      pip.position.set(0, 0, -fs.l1);
      mcp.add(pip);

      const pipJoint = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(fs.r * 0.96, 8, 8)),
        armorMat,
      );
      pipJoint.position.set(0, 0.002, 0);
      pip.add(pipJoint);

      const seg2 = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(fs.r * 0.88, fs.l2 * 0.54, 5, 10)),
        leatherMat,
      );
      seg2.rotation.x = Math.PI / 2;
      seg2.position.set(0, 0, -fs.l2 * 0.5);
      pip.add(seg2);

      // DIP Joint (Distal Phalanx + Tactile Fingertip Pad)
      const dip = new THREE.Group();
      dip.position.set(0, 0, -fs.l2);
      pip.add(dip);

      const seg3 = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(fs.r * 0.78, fs.l3 * 0.52, 5, 10)),
        palmSuedeMat,
      );
      seg3.rotation.x = Math.PI / 2;
      seg3.position.set(0, -0.0005, -fs.l3 * 0.48);
      dip.add(seg3);

      // Reinforced fingertip leather stitch cap
      const tipCap = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(fs.r * 0.76, 8, 6)),
        leatherMat,
      );
      tipCap.position.set(0, 0.0005, -fs.l3 * 0.86);
      dip.add(tipCap);

      fingers.push({ mcp, pip, dip, baseSplay: fs.splay });
    }

    // 3-Joint Opposable Thumb (CMC -> MCP -> IP)
    const thumbCmc = new THREE.Group();
    thumbCmc.position.set(-0.041 * sign, -0.006, -0.028);
    thumbCmc.rotation.set(0.14, 0.58 * sign, -0.26 * sign);
    palm.add(thumbCmc);

    const thumbMeta = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.0112, 0.022, 5, 10)),
      leatherMat,
    );
    thumbMeta.rotation.x = Math.PI / 2;
    thumbMeta.position.set(0, 0, -0.016);
    thumbCmc.add(thumbMeta);

    const thumbMcp = new THREE.Group();
    thumbMcp.position.set(0, 0, -0.032);
    thumbCmc.add(thumbMcp);

    const thumbKnuckle = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.0106, 8, 8)),
      armorMat,
    );
    thumbMcp.add(thumbKnuckle);

    const thumbSeg1 = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.0098, 0.02, 5, 10)),
      leatherMat,
    );
    thumbSeg1.rotation.x = Math.PI / 2;
    thumbSeg1.position.set(0, 0, -0.015);
    thumbMcp.add(thumbSeg1);

    const thumbIp = new THREE.Group();
    thumbIp.position.set(0, 0, -0.03);
    thumbMcp.add(thumbIp);

    const thumbSeg2 = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.0086, 0.018, 5, 10)),
      palmSuedeMat,
    );
    thumbSeg2.rotation.x = Math.PI / 2;
    thumbSeg2.position.set(0, 0, -0.013);
    thumbIp.add(thumbSeg2);

    // Sculpted neoprene wrist cuff + velcro strap & buckle (seamlessly receives IK forearm)
    const cuff = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.036, 0.042, 0.068, 14)),
      cuffMat,
    );
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, -0.002, 0.028);
    wrist.add(cuff);

    const strap = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.041, 0.0046, 6, 14)),
      armorMat,
    );
    strap.position.set(0, -0.002, 0.013);
    wrist.add(strap);

    const buckle = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.018, 0.009, 0.016)),
      zipperMat,
    );
    buckle.position.set(0, 0.038, 0.013);
    wrist.add(buckle);

    const cuffAnchor = new THREE.Object3D();
    cuffAnchor.position.set(0, -0.002, 0.044);
    wrist.add(cuffAnchor);

    return {
      wrist,
      palm,
      cuffAnchor,
      fingers,
      thumb: { cmc: thumbCmc, mcp: thumbMcp, ip: thumbIp },
    };
  }

  function buildIkArmVisual(side: 'left' | 'right'): IkArmVisual {
    const sign = side === 'right' ? 1 : -1;

    const upperMesh = new THREE.Group();
    upperMesh.name = `${side}_ik_upper_arm`;
    const upperCyl = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.056, 0.068, 1.0, 14)),
      sleeveMat,
    );
    upperCyl.rotation.x = Math.PI / 2;
    upperCyl.position.z = 0.5;
    upperMesh.add(upperCyl);

    const deltoid = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.078, 12, 10)),
      sleeveMat,
    );
    deltoid.position.set(0, 0, -0.02);
    upperMesh.add(deltoid);
    root.add(upperMesh);

    const elbowCap = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.057, 12, 10)),
      armorMat,
    );
    elbowCap.name = `${side}_ik_elbow_cap`;
    root.add(elbowCap);

    const forearmMesh = new THREE.Group();
    forearmMesh.name = `${side}_ik_forearm`;
    const foreCyl = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.03, 0.042, 1.0, 14)),
      sleeveMat,
    );
    foreCyl.rotation.x = Math.PI / 2;
    foreCyl.position.z = 0.5;
    forearmMesh.add(foreCyl);

    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.039 - i * 0.0022, 0.0026, 6, 14)),
        cuffMat,
      );
      rib.position.set(0, 0, 0.24 + i * 0.14);
      forearmMesh.add(rib);
    }

    const zipper = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.005, 0.005, 0.34)),
      zipperMat,
    );
    zipper.position.set(sign * 0.036, -0.003, 0.72);
    forearmMesh.add(zipper);
    root.add(forearmMesh);

    // Glistening arterial blood stump at wrist cuff (revealed only when hand is chopped off!)
    const wristStump = new THREE.Group();
    wristStump.name = `${side}_wrist_stump`;
    wristStump.visible = false;

    const cuffRemnant = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.034, 0.039, 0.042, 14)),
      cuffMat,
    );
    cuffRemnant.rotation.x = Math.PI / 2;
    cuffRemnant.position.z = -0.014;
    wristStump.add(cuffRemnant);

    const fleshDisc = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.032, 12, 10)),
      stumpBloodMat,
    );
    fleshDisc.scale.set(1, 0.85, 0.45);
    fleshDisc.position.z = 0.006;
    wristStump.add(fleshDisc);

    // Exposed radius & ulna bone tips glistening inside the wet wrist stump
    const boneA = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.0075, 0.0085, 0.022, 8)),
      stumpBoneMat,
    );
    boneA.rotation.x = Math.PI / 2;
    boneA.position.set(-0.01, 0.003, 0.014);
    wristStump.add(boneA);

    const boneB = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.0065, 0.0075, 0.019, 8)),
      stumpBoneMat,
    );
    boneB.rotation.x = Math.PI / 2;
    boneB.position.set(0.011, -0.004, 0.012);
    wristStump.add(boneB);

    root.add(wristStump);

    return {
      shoulderAnchor: new THREE.Vector3(sign * 0.34, -0.44, 0.24),
      poleDir: new THREE.Vector3(sign * 0.82, -0.72, 0.06).normalize(),
      upperMesh,
      elbowCap,
      forearmMesh,
      wristStump,
      upperLen: 0.44,
      forearmLen: 0.44,
    };
  }

  const rightHand = buildHandUnit('right');
  const leftHand = buildHandUnit('left');
  weaponPivot.add(rightHand.wrist);
  leftHandPivot.add(leftHand.wrist);

  // Dedicated off-hand Makarov PM attachment mount right in the left gloved grip!
  const leftPistolMount = new THREE.Group();
  leftPistolMount.name = 'LeftOffHandPistolMount';
  // Seated snugly deep in the left palm/thumb-web, barrel pointing forward (-Z)
  leftPistolMount.position.set(0.012, 0.032, -0.072);
  leftPistolMount.rotation.set(-0.14, 0.04, -0.18);
  leftHand.wrist.add(leftPistolMount);

  const rightIkArm = buildIkArmVisual('right');
  const leftIkArm = buildIkArmVisual('left');

  // Severed state tracking
  let rightSevered = false;
  let leftSevered = false;

  // First-person combat leg/boot
  const kickLegPivot = new THREE.Group();
  kickLegPivot.name = 'FirstPersonKickLeg';
  kickLegPivot.visible = false;
  root.add(kickLegPivot);

  const shin = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.066, 0.052, 0.44, 12)),
    pantMat,
  );
  shin.position.set(0, -0.22, -0.18);
  shin.rotation.x = 1.25;
  kickLegPivot.add(shin);

  const bootAnkle = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.055, 0.058, 0.16, 12)),
    bootMat,
  );
  bootAnkle.position.set(0, -0.34, -0.44);
  bootAnkle.rotation.x = 1.25;
  kickLegPivot.add(bootAnkle);

  const bootSole = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.11, 0.095, 0.27)),
    bootMat,
  );
  bootSole.position.set(0, -0.36, -0.56);
  bootSole.rotation.x = 0.28;
  kickLegPivot.add(bootSole);

  // Reusable math scratch (zero per-frame allocations)
  const _rPos = new THREE.Vector3();
  const _rRot = new THREE.Euler();
  const _lWorldPos = new THREE.Vector3();
  const _lWorldQuat = new THREE.Quaternion();
  const _lLocalPos = new THREE.Vector3();
  const _lTargetPos = new THREE.Vector3();
  const _lTargetQuat = new THREE.Quaternion();
  const _lTargetEuler = new THREE.Euler();
  const _rootInvQuat = new THREE.Quaternion();
  const _wristLocal = new THREE.Vector3();
  const _shoulder = new THREE.Vector3();
  const _toWrist = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _perp = new THREE.Vector3();
  const _elbowPos = new THREE.Vector3();
  const _pole = new THREE.Vector3();
  const _worldTmp = new THREE.Vector3();
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _segDir = new THREE.Vector3();
  const _qTmp = new THREE.Quaternion();

  /**
   * Articulated 3-phalanx finger curl with per-finger stagger, real knuckle arching,
   * and post-clash re-seating micro-release wave!
   */
  function setArticulatedGrip(
    hand: GlovedHandUnit,
    indexCurl: number,
    middleCurl: number,
    ringCurl: number,
    pinkyCurl: number,
    thumbOpposition: number,
    thumbFlex: number,
    splayFactor = 1.0,
    reSeat01 = 0,
  ) {
    const curls = [indexCurl, middleCurl, ringCurl, pinkyCurl];
    for (let i = 0; i < hand.fingers.length; i++) {
      // Staggered post-clash finger re-seat ripple (pinky -> ring -> middle -> index)
      let reSeatDip = 0;
      if (reSeat01 > 0.01) {
        const wave = Math.sin(Math.max(0, Math.min(1, reSeat01 * 1.4 - (3 - i) * 0.14)) * Math.PI);
        reSeatDip = wave * 0.34;
      }
      const c = THREE.MathUtils.clamp(curls[i] - reSeatDip, 0.04, 1.12);
      const f = hand.fingers[i];
      f.mcp.rotation.x = -c * 1.08;
      f.mcp.rotation.y = f.baseSplay * (splayFactor + reSeatDip * 0.65);
      f.pip.rotation.x = -c * 1.18;
      f.dip.rotation.x = -c * 0.88;
    }

    const sign = hand === rightHand ? 1 : -1;
    const thumbDip = reSeat01 > 0.01 ? Math.sin(reSeat01 * Math.PI) * 0.24 : 0;
    const tf = THREE.MathUtils.clamp(thumbFlex - thumbDip, 0.05, 1.08);
    hand.thumb.cmc.rotation.set(
      0.16 - thumbOpposition * 0.28,
      (0.42 + thumbOpposition * 0.44) * sign,
      (-0.18 - thumbOpposition * 0.36) * sign,
    );
    hand.thumb.mcp.rotation.x = -tf * 0.76;
    hand.thumb.ip.rotation.x = -tf * 0.72;
  }

  function orientUnitSegment(group: THREE.Group, from: THREE.Vector3, to: THREE.Vector3): void {
    _segDir.subVectors(to, from);
    const len = Math.max(0.05, _segDir.length());
    _segDir.multiplyScalar(1 / len);
    group.position.copy(from);
    _qTmp.setFromUnitVectors(_zAxis, _segDir);
    group.quaternion.copy(_qTmp);
    group.scale.set(1, 1, len + 0.028);
  }

  function solveTwoBoneArm(
    arm: IkArmVisual,
    hand: GlovedHandUnit,
    isSevered: boolean,
    severedTargetLocal: THREE.Vector3 | null,
    shoulderShiftX: number,
    shoulderShiftY: number,
    shoulderShiftZ: number,
    elbowFlare: number,
    tremorX: number,
    tremorY: number,
  ): void {
    if (isSevered && severedTargetLocal) {
      _wristLocal.copy(severedTargetLocal);
    } else {
      hand.cuffAnchor.getWorldPosition(_worldTmp);
      _wristLocal.copy(_worldTmp);
      root.worldToLocal(_wristLocal);
    }

    _shoulder.copy(arm.shoulderAnchor);
    _shoulder.x += shoulderShiftX;
    _shoulder.y += shoulderShiftY;
    // Clamp shoulder strictly behind camera near plane (z >= 0.16) so arm end NEVER clips into view!
    _shoulder.z = Math.max(0.16, _shoulder.z + shoulderShiftZ);

    _toWrist.subVectors(_wristLocal, _shoulder);
    const dist = Math.max(0.08, _toWrist.length());
    _dir.copy(_toWrist).multiplyScalar(1 / dist);

    const maxNatural = arm.upperLen + arm.forearmLen - 0.015;
    const stretch = dist > maxNatural ? dist / maxNatural : 1.0;
    const L1 = arm.upperLen * stretch;
    const L2 = arm.forearmLen * stretch;

    const clampedDist = Math.min(dist, L1 + L2 - 0.006);
    const cosAngle = THREE.MathUtils.clamp(
      (L1 * L1 + clampedDist * clampedDist - L2 * L2) / (2 * L1 * clampedDist),
      -1,
      1,
    );
    const along = L1 * cosAngle;
    const perpMag = Math.sqrt(Math.max(0, L1 * L1 - along * along));

    _pole.copy(arm.poleDir);
    _pole.x += Math.sign(arm.poleDir.x) * elbowFlare * 0.45;
    _pole.y += elbowFlare * 0.25;
    _pole.normalize();

    const proj = _pole.dot(_dir);
    _perp.copy(_pole).addScaledVector(_dir, -proj);
    if (_perp.lengthSq() < 1e-5) {
      _perp.set(Math.sign(arm.poleDir.x), -1, 0).normalize();
    } else {
      _perp.normalize();
    }

    _elbowPos
      .copy(_shoulder)
      .addScaledVector(_dir, along)
      .addScaledVector(_perp, perpMag);
    _elbowPos.x += tremorX;
    _elbowPos.y += tremorY;

    orientUnitSegment(arm.upperMesh, _shoulder, _elbowPos);
    arm.elbowCap.position.copy(_elbowPos);
    orientUnitSegment(arm.forearmMesh, _elbowPos, _wristLocal);

    // Keep arterial wrist stump aligned to the forearm tip when severed
    arm.wristStump.visible = isSevered;
    if (isSevered) {
      arm.wristStump.position.copy(_wristLocal);
      _segDir.subVectors(_wristLocal, _elbowPos).normalize();
      _qTmp.setFromUnitVectors(_zAxis, _segDir);
      arm.wristStump.quaternion.copy(_qTmp);
    }
  }

  const _stumpTargetR = new THREE.Vector3();
  const _stumpTargetL = new THREE.Vector3();

  const severHand: DuelHandsRig['severHand'] = (side, outWorldPos) => {
    if (side === 'right') {
      rightHand.wrist.getWorldPosition(outWorldPos);
      rightSevered = true;
      rightHand.wrist.visible = false;
      rightIkArm.wristStump.visible = true;
    } else {
      leftHand.wrist.getWorldPosition(outWorldPos);
      leftSevered = true;
      leftHand.wrist.visible = false;
      leftIkArm.wristStump.visible = true;
    }
  };

  const getStumpWorldPos: DuelHandsRig['getStumpWorldPos'] = (side, out) => {
    const stump = side === 'right' ? rightIkArm.wristStump : leftIkArm.wristStump;
    return stump.getWorldPosition(out);
  };

  const resetHands: DuelHandsRig['resetHands'] = () => {
    rightSevered = false;
    leftSevered = false;
    rightHand.wrist.visible = true;
    leftHand.wrist.visible = true;
    rightIkArm.wristStump.visible = false;
    leftIkArm.wristStump.visible = false;
  };

  const setPoseMode: DuelHandsRig['setPoseMode'] = (mode, dt, elapsed, params = {}) => {
    const phase = params.swingPhase ?? 'IDLE';
    const isSwiftPhase =
      phase === 'WINDUP' ||
      phase === 'ACTIVE' ||
      phase === 'BIND_SLIDE' ||
      phase === 'DEFLECT_OPEN' ||
      phase === 'FOLLOWTHROUGH';
    const k = 1 - Math.exp(-(isSwiftPhase ? 46 : 32) * dt);
    const breath = Math.sin(elapsed * 2.15) * 0.0045;
    const rhythm = params.rhythmPulse01 ?? 0;
    const shock = params.contactShock01 ?? 0;
    const bindT = params.bindTension01 ?? 0;
    const snatch = params.snatchSurge01 ?? 0;
    const phaseT = params.swingPhaseT ?? 0;
    const line = params.swingLine ?? 'HIGH_FOREHAND';
    const clashStyle = params.clashStyle ?? 0;
    const dodge01 = params.rallyDodge01 ?? 0;
    const pistolDraw01 = THREE.MathUtils.clamp(params.pistolDraw01 ?? 0, 0, 1);
    const pistolRecoil = params.pistolRecoil ?? 0;
    const reSeat01 = params.reSeat01 ?? 0;
    const cutVar = params.cutVar ?? null;
    const trig = params.triggerPull ?? 0;

    // 1. RIGHT HAND (Main Sword Hand — stays on sword hilt even when LT draws pistol in left hand!)
    let rPronate = 0;
    let rCock = 0;
    let lLeverageY = 0;
    let lLeverageZ = 0;
    let gripTight = 0.9;
    let thumbOpp = 0.72;
    let thumbFlex = 0.76;

    const varRoll = cutVar ? cutVar.wristRoll : 0;

    if (mode === 'grab') {
      const punch = params.punchPhase01 ?? 0;
      if (punch > 0.01) {
        const drive = Math.sin(punch * Math.PI);
        _rPos.set(0.14 - drive * 0.16, -0.06 - drive * 0.08, -0.04 - drive * 0.44);
        _rRot.set(-0.35 * drive, -0.22, -1.42);
        setArticulatedGrip(rightHand, 1.02, 1.04, 1.04, 1.02, 0.9, 0.95, 0.65, 0);
      } else {
        _rPos.set(0.18, -0.14 + breath, -0.02);
        _rRot.set(0.42, -0.32, -1.24);
        setArticulatedGrip(rightHand, 0.94, 0.98, 0.98, 0.96, 0.8, 0.86, 0.8, 0);
      }
    } else {
      if (phase === 'WINDUP') {
        const load = Math.sin(phaseT * Math.PI * 0.5);
        rCock = 0.52 * load;
        rPronate = (line === 'HIGH_BACKHAND' ? -0.58 : 0.58) * load + varRoll * 0.55 * load;
        lLeverageY = -0.024 * load;
        lLeverageZ = 0.03 * load;
        gripTight = 0.98;
      } else if (phase === 'ACTIVE') {
        const snap = Math.pow(Math.sin(phaseT * Math.PI), 0.72);
        rCock = -0.56 * snap;
        rPronate = (line === 'HIGH_BACKHAND' ? 0.74 : -0.74) * snap + varRoll * 0.8 * snap;
        lLeverageY = 0.028 * snap;
        lLeverageZ = -0.038 * snap;
        gripTight = 1.05;
        thumbOpp = line === 'THRUST' ? 0.22 : 0.88;
        thumbFlex = line === 'THRUST' ? 0.25 : 0.94;
      } else if (phase === 'BIND_SLIDE') {
        const grind = Math.sin(elapsed * 56) * 0.016 * (0.45 + bindT);
        if (clashStyle === 1) {
          const spin = Math.sin(phaseT * Math.PI * 2);
          rCock = -0.26 + spin * 0.52;
          rPronate = Math.cos(phaseT * Math.PI * 2) * 0.76;
          lLeverageY = 0.03 * spin;
          lLeverageZ = -0.026;
        } else if (clashStyle === 3) {
          rCock = THREE.MathUtils.lerp(0.28, -0.44, phaseT);
          rPronate = Math.sin(phaseT * Math.PI) * 0.56;
          lLeverageY = 0.028;
          lLeverageZ = THREE.MathUtils.lerp(0.018, -0.04, phaseT);
        } else {
          rCock = -0.24 + grind * 4.5;
          rPronate = Math.sin(phaseT * Math.PI) * 0.6;
          lLeverageY = 0.028;
          lLeverageZ = -0.022 + grind;
        }
        gripTight = 1.06;
        thumbOpp = 0.36;
        thumbFlex = 0.42;
      } else if (phase === 'DEFLECT_OPEN') {
        const beat = Math.sin(phaseT * Math.PI);
        const whirl = clashStyle === 4 ? Math.sin(phaseT * Math.PI * 2) * 0.65 : 0;
        rCock = -0.38 * beat + whirl * 0.4;
        rPronate = -0.74 * beat + whirl;
        lLeverageZ = -0.038 * beat;
        gripTight = 1.04;
      } else if (phase === 'FOLLOWTHROUGH') {
        const settle = 1 - phaseT * phaseT;
        rCock = -0.36 * settle;
        rPronate = (line === 'HIGH_BACKHAND' ? 0.36 : -0.36) * settle + varRoll * 0.45 * settle;
        lLeverageY = 0.018 * settle;
        lLeverageZ = -0.024 * settle;
        gripTight = 0.94;
      } else if (phase === 'RECOVERY') {
        const settle = 1 - phaseT;
        rCock = -0.14 * settle;
        lLeverageY = 0.008 * settle;
        gripTight = 0.87;
      } else {
        // Subtle living micro-adjustments on the leather hilt — never static!
        rCock = Math.sin(elapsed * 3.1) * 0.055 + rhythm * 0.08;
        rPronate = Math.cos(elapsed * 2.15) * 0.065;
        lLeverageY = rhythm * 0.01;
        gripTight = 0.86 + rhythm * 0.1 + Math.sin(elapsed * 2.6) * 0.03;
      }

      if (dodge01 > 0.05) {
        rCock += 0.34 * dodge01;
        rPronate += 0.44 * dodge01;
        lLeverageZ += 0.028 * dodge01;
      }

      const shockVib = shock > 0.02 ? Math.sin(elapsed * 68) * shock : 0;

      // Right hand sits cleanly wrapped around the sword leather hilt with knuckles & fingers visible!
      _rPos.set(
        0.024 + shockVib * 0.011,
        -0.056 + breath + rhythm * 0.006 - shock * 0.013,
        0.046 + shock * 0.02 - snatch * 0.016 - dodge01 * 0.012,
      );
      _rRot.set(
        0.18 + rCock - snatch * 0.16 + shock * 0.24,
        -0.14 + rPronate * 0.62,
        -0.96 + rPronate + shockVib * 0.16,
      );

      // Right fingers wrap asymmetrically (index leads slightly, pinky anchors hilt)
      const indexBias = line === 'THRUST' && phase === 'ACTIVE' ? -0.18 : -0.04;
      setArticulatedGrip(
        rightHand,
        gripTight + indexBias,
        gripTight + 0.04,
        gripTight + 0.08,
        gripTight + 0.1,
        thumbOpp,
        thumbFlex,
        0.85,
        reSeat01,
      );
    }

    rightHand.wrist.position.lerp(_rPos, k);
    rightHand.wrist.rotation.x = THREE.MathUtils.lerp(rightHand.wrist.rotation.x, _rRot.x, k);
    rightHand.wrist.rotation.y = THREE.MathUtils.lerp(rightHand.wrist.rotation.y, _rRot.y, k);
    rightHand.wrist.rotation.z = THREE.MathUtils.lerp(rightHand.wrist.rotation.z, _rRot.z, k);

    // Update sword pommel anchor for the off-hand's dynamic two-handed grip
    leftPommelTarget.position.set(
      -0.022 - (shock > 0.02 ? Math.sin(elapsed * 68) * shock * 0.009 : 0),
      -0.148 + breath + lLeverageY - shock * 0.011,
      0.048 + lLeverageZ + shock * 0.018,
    );
    leftPommelTarget.rotation.set(
      0.24 - rCock * 0.48 + shock * 0.18,
      0.18 - rPronate * 0.4,
      1.04 - rPronate * 0.52,
    );

    // 2. LEFT HAND (Independent Support Hand: Two-Hand Hilt ↔ French Counterweight ↔ LT Off-Hand Makarov PM!)
    root.updateMatrixWorld(true);
    leftPommelTarget.getWorldPosition(_lWorldPos);
    leftPommelTarget.getWorldQuaternion(_lWorldQuat);
    _lLocalPos.copy(_lWorldPos);
    root.worldToLocal(_lLocalPos);
    root.getWorldQuaternion(_rootInvQuat).invert();
    _lWorldQuat.premultiply(_rootInvQuat);

    if (mode === 'grab') {
      const reach = params.grabReach01 ?? 1;
      _lTargetPos.set(-0.16, -0.12 + breath, -0.44 - reach * 0.16);
      _lTargetEuler.set(-0.24, 0.22, 0.48);
      _lTargetQuat.setFromEuler(_lTargetEuler);
      setArticulatedGrip(
        leftHand,
        0.52 + reach * 0.26,
        0.56 + reach * 0.3,
        0.6 + reach * 0.28,
        0.64 + reach * 0.25,
        0.65,
        0.62,
        1.15,
        0,
      );
    } else if (pistolDraw01 > 0.005) {
      // SMOOTH LT PISTOL DRAW (sword stowed away — clean centered Makarov PM sightline!):
      // Phase A (0.00 -> 0.40): Left hand dips cleanly to left-hip holster
      // Phase B (0.40 -> 1.00): Sweeps Makarov PM smoothly up into firing sightline!
      const holsterPos = _worldTmp.set(-0.28, -0.29, -0.32);
      const aimPos = _segDir.set(
        -0.085 + Math.sin(elapsed * 2.4) * 0.004,
        -0.092 + breath * 0.7 + pistolRecoil * 0.036,
        -0.43 + pistolRecoil * 0.068,
      );

      if (pistolDraw01 < 0.4) {
        const u = THREE.MathUtils.clamp(pistolDraw01 / 0.4, 0, 1);
        const ease = u * u * (3 - 2 * u);
        _lTargetPos.lerpVectors(_lLocalPos, holsterPos, ease);
        _lTargetEuler.set(
          THREE.MathUtils.lerp(0.24, -0.62, ease),
          THREE.MathUtils.lerp(0.18, -0.18, ease),
          THREE.MathUtils.lerp(1.04, 0.34, ease),
        );
        _lTargetQuat.setFromEuler(_lTargetEuler);
        // Fingers open briefly as hand releases sword pommel to grasp Makarov grip
        const open = Math.sin(u * Math.PI);
        setArticulatedGrip(
          leftHand,
          0.78 - open * 0.44,
          0.84 - open * 0.4,
          0.86 - open * 0.36,
          0.88 - open * 0.34,
          0.52,
          0.55 - open * 0.25,
          1.25,
          0,
        );
      } else {
        const u = THREE.MathUtils.clamp((pistolDraw01 - 0.4) / 0.6, 0, 1);
        // Safe overshoot-damped draw curve (Math.max(0, ...) guarantees zero NaN at u=1!)
        const ease = 1 - Math.pow(Math.max(0, 1 - u), 2.5);
        _lTargetPos.lerpVectors(holsterPos, aimPos, ease);
        // Subtle sweeping upward wrist arc visible in mid-draw and mid-holster!
        _lTargetPos.x -= Math.sin(u * Math.PI) * 0.045;
        _lTargetPos.y -= Math.sin(u * Math.PI) * 0.025;

        const pitchKick = pistolRecoil * 0.34;
        _lTargetEuler.set(
          THREE.MathUtils.lerp(-0.62, 0.14 + pitchKick, ease),
          THREE.MathUtils.lerp(-0.18, 0.05, ease),
          THREE.MathUtils.lerp(0.34, 0.2 - pistolRecoil * 0.08, ease),
        );
        _lTargetQuat.setFromEuler(_lTargetEuler);

        // Articulated Makarov PM pistol grip: index finger sits cleanly on trigger & curls on fire!
        const indexTrigCurl = THREE.MathUtils.lerp(0.34, 0.92, Math.max(trig, pistolRecoil * 0.7));
        setArticulatedGrip(leftHand, indexTrigCurl, 0.96, 1.0, 1.02, 0.78, 0.68, 0.75, 0);
      }
    } else if (mode === 'reload') {
      const rp = params.reloadPhase01 ?? 0;
      const magDip = Math.sin(rp * Math.PI);
      _lTargetPos.set(-0.18, -0.24 - magDip * 0.14, -0.42);
      _lTargetEuler.set(0.28, 0.12, 0.36);
      _lTargetQuat.setFromEuler(_lTargetEuler);
      setArticulatedGrip(leftHand, 0.58, 0.78, 0.84, 0.88, 0.62, 0.64, 0.95, 0);
    } else {
      // SWORD CHOREOGRAPHY: Support hand lives on the hilt — and dynamically leaves into
      // classic French fencer counterweight balance on deep lunges/thrusts before rejoining!
      const leaveForThrust =
        line === 'THRUST' && (phase === 'ACTIVE' || phase === 'FOLLOWTHROUGH')
          ? phase === 'ACTIVE'
            ? Math.sin(phaseT * Math.PI * 0.85)
            : 1 - phaseT
          : 0;
      const leaveForFlourish =
        phase === 'DEFLECT_OPEN' && clashStyle === 4 ? Math.sin(phaseT * Math.PI) * 0.78 : 0;
      const leave01 = Math.min(1, Math.max(leaveForThrust, leaveForFlourish));

      if (leave01 > 0.02) {
        const balancePos = _worldTmp.set(-0.34, -0.14 + breath, -0.24);
        _lTargetPos.lerpVectors(_lLocalPos, balancePos, leave01);
        _lTargetEuler.set(0.12, -0.45, 0.42);
        _qTmp.setFromEuler(_lTargetEuler);
        _lTargetQuat.copy(_lWorldQuat).slerp(_qTmp, leave01);
        // Open fencer balance fingers when off the pommel!
        setArticulatedGrip(
          leftHand,
          THREE.MathUtils.lerp(gripTight, 0.24, leave01),
          THREE.MathUtils.lerp(gripTight, 0.3, leave01),
          THREE.MathUtils.lerp(gripTight, 0.38, leave01),
          THREE.MathUtils.lerp(gripTight, 0.46, leave01),
          THREE.MathUtils.lerp(0.75, 0.35, leave01),
          THREE.MathUtils.lerp(0.8, 0.28, leave01),
          1.0 + leave01 * 0.55,
          reSeat01 * (1 - leave01),
        );
      } else {
        // Seated snugly on the sword pommel — follows the hilt with zero drift!
        _lTargetPos.copy(_lLocalPos);
        _lTargetQuat.copy(_lWorldQuat);
        setArticulatedGrip(
          leftHand,
          gripTight * 0.94,
          gripTight * 0.98,
          gripTight * 1.0,
          gripTight * 1.02,
          0.74,
          0.8,
          0.85,
          reSeat01,
        );
      }
    }

    // Snap cleanly back onto pommel the instant LT is released; smoothly interpolate during draw/grab.
    const leftBlend = pistolDraw01 > 0.005 || mode === 'grab' ? Math.min(1, k * 1.15) : 0.96;
    leftHandPivot.position.lerp(_lTargetPos, leftBlend);
    leftHandPivot.quaternion.slerp(_lTargetQuat, leftBlend);
    leftHand.wrist.position.set(0, 0, 0);
    leftHand.wrist.rotation.set(0, 0, 0);

    // First-person leg kick visual
    const kType = params.kickType ?? 'none';
    const kPhase = params.kickPhase01 ?? 0;
    if (kType === 'none' || kPhase <= 0.01 || kPhase >= 0.99) {
      kickLegPivot.visible = false;
    } else {
      kickLegPivot.visible = true;
      const snap = Math.sin(kPhase * Math.PI);
      if (kType === 'push') {
        kickLegPivot.position.set(0.08, -0.18 + snap * 0.24, 0.24 - snap * 0.56);
        kickLegPivot.rotation.set(0.18 - snap * 0.38, -0.08, 0.04);
      } else {
        const sweep = THREE.MathUtils.lerp(-0.95, 0.92, kPhase);
        kickLegPivot.position.set(0.32 - sweep * 0.36, -0.1 + snap * 0.22, 0.16 - snap * 0.48);
        kickLegPivot.rotation.set(-0.22, sweep * 0.85, -0.82);
      }
    }
  };

  const updateArmIK: DuelHandsRig['updateArmIK'] = (elapsed, params = {}) => {
    root.updateMatrixWorld(true);

    const phase = params.swingPhase ?? 'IDLE';
    const phaseT = params.swingPhaseT ?? 0;
    const shock = params.contactShock01 ?? 0;
    const bindT = params.bindTension01 ?? 0;
    const snatch = params.snatchSurge01 ?? 0;
    const rhythm = params.rhythmPulse01 ?? 0;
    const pistolDraw01 = params.pistolDraw01 ?? 0;

    const cutFlare =
      phase === 'WINDUP'
        ? 0.56 * Math.sin(phaseT * Math.PI * 0.5)
        : phase === 'ACTIVE'
          ? 0.84 * Math.sin(phaseT * Math.PI)
          : phase === 'FOLLOWTHROUGH'
            ? 0.48 * (1 - phaseT)
            : phase === 'BIND_SLIDE'
              ? 0.64 + bindT * 0.3
              : phase === 'DEFLECT_OPEN'
                ? 0.8 * Math.sin(phaseT * Math.PI)
                : rhythm * 0.14;

    const tremorAmp =
      shock * 0.022 + (phase === 'BIND_SLIDE' ? 0.01 * (0.5 + bindT) : 0);
    const tremX = Math.sin(elapsed * 64) * tremorAmp;
    const tremY = Math.cos(elapsed * 54) * tremorAmp;

    const driveZ =
      -snatch * 0.07 -
      (phase === 'ACTIVE' ? 0.075 : phase === 'FOLLOWTHROUGH' ? 0.045 * (1 - phaseT) : 0) +
      shock * 0.06;
    const driveY = Math.sin(elapsed * 2.2) * 0.006 - shock * 0.024;

    let rSeverTarget: THREE.Vector3 | null = null;
    let lSeverTarget: THREE.Vector3 | null = null;
    if (rightSevered) {
      _stumpTargetR.set(0.11, -0.24, -0.32);
      rSeverTarget = _stumpTargetR;
    }
    if (leftSevered) {
      _stumpTargetL.set(-0.11, -0.24, -0.32);
      lSeverTarget = _stumpTargetL;
    }

    solveTwoBoneArm(
      rightIkArm,
      rightHand,
      rightSevered,
      rSeverTarget,
      0.022 * cutFlare,
      driveY,
      driveZ,
      cutFlare,
      tremX,
      tremY,
    );
    solveTwoBoneArm(
      leftIkArm,
      leftHand,
      leftSevered,
      lSeverTarget,
      -0.018 * cutFlare - pistolDraw01 * 0.03,
      driveY - 0.01,
      driveZ * 0.65 - pistolDraw01 * 0.04,
      pistolDraw01 > 0.15 ? 0.25 : cutFlare * 0.82,
      -tremX * 0.8,
      tremY * 0.8,
    );
  };

  return {
    root,
    shoulderPivot,
    weaponPivot,
    leftHandPivot,
    leftPistolMount,
    rightHand,
    leftHand,
    kickLegPivot,
    severHand,
    getStumpWorldPos,
    resetHands,
    setPoseMode,
    updateArmIK,
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
