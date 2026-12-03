import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildSovietArena, HALL_BOUNDS, type SovietArenaHandle } from './arena';
import { DuelAudioEngine } from './audio';
import {
  CHOREO_BY_ID,
  createInitialBotBrain,
  createInitialRhythmState,
  createNeutralCutVariation,
  CUT_TIMINGS,
  generateUniqueCutVariation,
  getCounterLineForIncoming,
  getNaturalFlowNextCut,
  getRallyTierSpec,
  pickNextChoreoSequence,
  SNATCH_CHOREO_NAME,
  type BotBrainState,
  type SharedRhythmState,
} from './choreography';
import { createGoreAndSparksSystem, type GoreAndSparksSystem } from './gore';
import { buildDuelHands, type DuelHandsRig, type HandPoseParams } from './hands';
import { DuelHapticsEngine } from './haptics';
import { buildHumanDuelist, type HumanDuelistRig } from './humanRig';
import type {
  BladeContactKind,
  ChoreoSequenceId,
  CutLine,
  CutVariation,
  DeathMethod,
  DuelScreen,
  HudSnapshot,
  PistolDrawPhase,
  RoundOutcome,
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

const ROUNDS_TO_WIN = 3;
const PLAYER_EYE_HEIGHT = 1.66;
const PLAYER_RADIUS = 0.42;
const BOT_RADIUS = 0.44;
const PISTOL_MAX_AMMO = 8;

// Pistol Law timing (crisp draw, instant sword return on LT release)
const PISTOL_DRAW_SEC = 0.28;
// Physical Bullet Speed & swing-block radius
const BULLET_SPEED_MPS = 28;
const BULLET_SWING_BLOCK_RADIUS = 0.36;

// Physical edge-to-edge steel collision tolerances (meters) — real 3D swept segment geometry
const BLADE_TOUCH_THRESHOLD = 0.145;
const BLADE_PART_HYSTERESIS = 0.22;

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface SegmentContactResult {
  dist: number;
  s: number; // 0..1 along blade 1 (guard -> tip)
  t: number; // 0..1 along blade 2 (guard -> tip)
}

/**
 * Exact 3D line-segment vs line-segment shortest distance, parametric contact ratios (forte/foible),
 * and world-space contact midpoint. Used for 100% real edge-to-edge steel collision.
 */
function closestSegmentSegment(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  outContact: THREE.Vector3,
  outRes: SegmentContactResult,
): SegmentContactResult {
  const d1x = q1.x - p1.x;
  const d1y = q1.y - p1.y;
  const d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x;
  const d2y = q2.y - p2.y;
  const d2z = q2.z - p2.z;
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= 1e-6 && e <= 1e-6) {
    outContact.copy(p1).lerp(p2, 0.5);
    outRes.dist = p1.distanceTo(p2);
    outRes.s = 0.5;
    outRes.t = 0.5;
    return outRes;
  }
  if (a <= 1e-6) {
    t = THREE.MathUtils.clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-6) {
      s = THREE.MathUtils.clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      if (denom > 1e-6) {
        s = THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 1);
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = THREE.MathUtils.clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = THREE.MathUtils.clamp((b - c) / a, 0, 1);
      }
    }
  }

  const c1x = p1.x + d1x * s;
  const c1y = p1.y + d1y * s;
  const c1z = p1.z + d1z * s;
  const c2x = p2.x + d2x * t;
  const c2y = p2.y + d2y * t;
  const c2z = p2.z + d2z * t;

  outContact.set((c1x + c2x) * 0.5, (c1y + c2y) * 0.5, (c1z + c2z) * 0.5);
  outRes.dist = Math.hypot(c1x - c2x, c1y - c2y, c1z - c2z);
  outRes.s = s;
  outRes.t = t;
  return outRes;
}

interface ActiveBullet {
  active: boolean;
  shooterIsPlayer: boolean;
  deflected: boolean;
  age: number;
  originPos: THREE.Vector3;
  prevPos: THREE.Vector3;
  currPos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh: THREE.Group;
}

interface PlayerDroppedBody {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  settled: boolean;
}

interface SwingState {
  line: CutLine;
  phase: SwingPhase;
  timer: number;
  phaseDuration: number;
  hitChecked: boolean;
  queuedCut: CutLine | null;
  chainedFromFlow: boolean;
  /** True if launched while player owns snatched rhythm (lethal tempo boost!) */
  snatchPowered: boolean;
  /** True if launched specifically as a counterattack answering an incoming enemy strike */
  isCounterAnswer: boolean;
  /** Lateral direction (+1 / -1) of last physical blade deflection/bind bloom */
  contactSide: number;
  /** Amendment 3 Section 5: unique fresh per-cut trajectory variation */
  cutVar: CutVariation;
}

interface FighterRuntime {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  timeSinceDamaged: number;
  regenerating: boolean;
  weapon: WeaponKind;
  /** Amendment 3 Pistol Law: holstered -> drawing -> ready -> holstering */
  pistolPhase: PistolDrawPhase;
  pistolDraw01: number;
  pistolAmmo: number;
  reloading: boolean;
  reloadTimer: number;
  pistolFireCd: number;
  pistolRecoil: number;
  swing: SwingState;
  hitFlinch: number;
  dead: boolean;
  deathMethod: DeathMethod | null;
  /** Amendment 3 Section 4: close-range hand sever & 5.2s Long Death state */
  severedHand: 'left' | 'right' | null;
  longDeathTimer: number;
  longDeathArteryAccum: number;
  longDeathPulseAccum: number;
  /** Amendment 3 Section 5: anti-repeat swipe history */
  cutVarHistory: CutVariation[];
}

function createSwingState(): SwingState {
  return {
    line: 'HIGH_FOREHAND',
    phase: 'IDLE',
    timer: 0,
    phaseDuration: 0.1,
    hitChecked: false,
    queuedCut: null,
    chainedFromFlow: false,
    snatchPowered: false,
    isCounterAnswer: false,
    contactSide: 1,
    cutVar: createNeutralCutVariation(),
  };
}

function createFighter(x: number, z: number, yaw: number): FighterRuntime {
  return {
    x,
    z,
    vx: 0,
    vz: 0,
    yaw,
    hp: 100,
    maxHp: 100,
    timeSinceDamaged: 99,
    regenerating: false,
    weapon: 'sword',
    pistolPhase: 'holstered',
    pistolDraw01: 0,
    pistolAmmo: PISTOL_MAX_AMMO,
    reloading: false,
    reloadTimer: 0,
    pistolFireCd: 0,
    pistolRecoil: 0,
    swing: createSwingState(),
    hitFlinch: 0,
    dead: false,
    deathMethod: null,
    severedHand: null,
    longDeathTimer: 0,
    longDeathArteryAccum: 0,
    longDeathPulseAccum: 0,
    cutVarHistory: [],
  };
}

export class DuelEngine {
  private container: HTMLElement;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private arena: SovietArenaHandle;
  private gore: GoreAndSparksSystem;
  private audio: DuelAudioEngine;
  private haptics: DuelHapticsEngine;

  // First-person viewmodel & IK living arms
  private hands: DuelHandsRig;
  private fpSword: DuelSwordRig;
  private fpPistol: SovietPistolRig;
  private bladeArcRibbon: THREE.Mesh;
  private bladeArcMat: THREE.MeshBasicMaterial;
  private bladeArcPositions: Float32Array;
  private bladeTrailHistory: Array<{ tip: THREE.Vector3; mid: THREE.Vector3 }> = [];

  // Third-person opponent procedural rig
  private botRig: HumanDuelistRig;
  private botBrain: BotBrainState = createInitialBotBrain();

  // Simulation & Round state
  private screen: DuelScreen = 'title';
  private roundNumber = 1;
  private playerScore = 0;
  private botScore = 0;
  private roundOutcome: RoundOutcome | null = null;
  private roundEndDelay = 0;

  private player: FighterRuntime = createFighter(0, 3.8, 0);
  private bot: FighterRuntime = createFighter(0, -2.6, Math.PI);
  private playerPitch = -0.025;

  // Shared Rhythm & Continuous Real Blade Collision Physics state
  private rhythm: SharedRhythmState = createInitialRhythmState();
  private bestRallyInRound = 0;
  private bladesCurrentlyTouching = false;
  private bladeContactDuration = 0;
  private bladeSlideSparkAccum = 0;
  private lastEdgeDistMeters = 9.9;
  private lastContactKind: BladeContactKind | null = null;
  private bladeHistoryReady = false;

  // Previous-frame world endpoints for continuous swept edge-to-edge collision (no tunneling!)
  private prevPGuard = new THREE.Vector3();
  private prevPTip = new THREE.Vector3();
  private prevBGuard = new THREE.Vector3();
  private prevBTip = new THREE.Vector3();
  private currPGuard = new THREE.Vector3();
  private currPTip = new THREE.Vector3();
  private currBGuard = new THREE.Vector3();
  private currBTip = new THREE.Vector3();

  // Living player arm & physical feel drivers (zero HUD — everything felt in motion!)
  private armContactShock01 = 0;
  private bindTension01 = 0;
  private rhythmPulse01 = 0;
  private reSeatTimer = 0;
  private camRoll = 0;
  private camShake = 0;
  private camJoltZ = 0;
  private fpBladeBlood = 0;
  private footstepTimer = 0;

  // Amendment 3: Pooled physical traveling bullets (sword cuts/deflects at ANY distance!)
  private bullets: ActiveBullet[] = [];
  private bulletGroup = new THREE.Group();
  private bulletsBlockedCount = 0;
  private lastBulletBlockDistMeters = 0;
  private lastBulletBlockOutcome: 'split' | 'deflected' | null = null;
  private botWantsPistol = false;

  // Amendment 3: Physical tumbling severed player hand & dropped weapon on close-range sever
  private playerSeveredGroup = new THREE.Group();
  private playerSeveredBodies: PlayerDroppedBody[] = [];

  // Input state (Amendment 3 Pistol Law: RMB / LT / C hold draws off-hand Makarov; LMB / RT slashes or fires!)
  private selectedCutLine: CutLine = 'HIGH_FOREHAND';
  private mouseBiasX = 0.6;
  private mouseBiasY = 0.5;
  private pointerLocked = false;
  private keys = new Set<string>();
  private lmbDown = false;
  private rmbHeld = false;
  private padLtHeld = false;
  private grabKeyHeld = false;
  private gamepadConnected = false;
  private prevPadButtons: boolean[] = [];

  // Dynamic molten steel-clash PointLight & theatrical slow-mo beats
  private clashLight: THREE.PointLight;
  private clashLightIntensity = 0;
  private clashVariant = 0;
  private snatchSlowMoTimer = 0;
  private killSlowMoTimer = 0;
  private wasPlayerCritical = false;

  // Swift zero-float dodge & attack-triggered rally slip-dodge
  private timeScale = 1.0;
  private dodgeActiveTimer = 0;
  private dodgeDuration = 0.18;
  private dodgeCooldownTimer = 0;
  private dodgeDirX = 0;
  private dodgeDirZ = 0;
  private dodgeRollTarget = 0;
  private dodgeDuckActive = false;
  private dodgeTriggeredByRally = false;
  private rallyDodgeCounter = 0;
  private rallyAutoRiposteLine: CutLine | null = null;
  private rallyAutoRiposteTimer = 0;

  // Close-quarters Hand Scheme (Grab / Thrust / Throw / Concede / Kick / Downed Punch)
  private playerGrabbing = false;
  private grabThrustCount = 0;
  private grabThrustAnim = 0;
  private grabFlinch = 0;
  private downedPunchAnim = 0;
  private kickType: 'none' | 'push' | 'roundhouse' = 'none';
  private kickTimer = 0;
  private kickHitChecked = false;
  private botGrabbingPlayer = false;
  private botGrabEscapeCount = 0;
  private botConceding = false;
  private botConcedeTimer = 0;
  private botThrownVel = new THREE.Vector3();
  private botThrownFlight = false;

  // Loop management
  private frameId = 0;
  private disposed = false;
  private lastTimeMs = 0;
  private elapsed = 0;

  // Reusable math scratch (zero per-frame allocations)
  private readonly _vA = new THREE.Vector3();
  private readonly _vB = new THREE.Vector3();
  private readonly _vC = new THREE.Vector3();
  private readonly _vD = new THREE.Vector3();
  private readonly _subPG = new THREE.Vector3();
  private readonly _subPT = new THREE.Vector3();
  private readonly _subBG = new THREE.Vector3();
  private readonly _subBT = new THREE.Vector3();
  private readonly _dirP = new THREE.Vector3();
  private readonly _dirB = new THREE.Vector3();
  private readonly _cross = new THREE.Vector3();
  private readonly _contact = new THREE.Vector3();
  private readonly _segRes: SegmentContactResult = { dist: 99, s: 0.5, t: 0.5 };
  private readonly _res = { x: 0, z: 0, hitWall: false, normalX: 0, normalZ: 0 };
  private readonly _handParams: HandPoseParams = {};

  constructor(container: HTMLElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.audio = new DuelAudioEngine();
    this.haptics = new DuelHapticsEngine();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight,
    );
    container.appendChild(this.renderer.domElement);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0f14);
    this.scene.fog = new THREE.FogExp2(0x0b0f14, 0.042);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      72,
      (container.clientWidth || window.innerWidth) /
        Math.max(1, container.clientHeight || window.innerHeight),
      0.04,
      65,
    );
    this.scene.add(this.camera);

    this.arena = buildSovietArena(maxAniso, this.isSoftwareGl);
    this.scene.add(this.arena.group);

    this.gore = createGoreAndSparksSystem(this.arena);
    this.scene.add(this.gore.group);

    // Dynamic molten spark-contact light that illuminates both duelists & concrete on every clash!
    this.clashLight = new THREE.PointLight(0xffcf78, 0, 8.0, 2);
    this.scene.add(this.clashLight);

    this.hands = buildDuelHands(maxAniso);
    this.hands.root.position.set(0, -0.04, 0);
    this.camera.add(this.hands.root);

    this.fpSword = buildDuelSword(maxAniso);
    this.fpSword.root.position.set(0.012, -0.02, -0.015);
    this.hands.weaponPivot.add(this.fpSword.root);

    // AMENDMENT 3 PISTOL LAW: Makarov PM mounts on the independent off-hand (leftPistolMount)
    // and starts HOLSTERED (never in hand by default!). Sword stays one-handed in right hand!
    this.fpPistol = buildSovietPistol(maxAniso);
    this.fpPistol.root.position.set(0, 0, 0);
    this.fpPistol.root.rotation.set(0, 0, 0);
    this.fpPistol.root.visible = false;
    this.hands.leftPistolMount.add(this.fpPistol.root);

    // Pooled physical bullet projectiles (bright brass slug + glowing additive tracer streak)
    this.bulletGroup.name = 'PhysicalBullets';
    this.scene.add(this.bulletGroup);
    const slugGeo = new THREE.CylinderGeometry(0.009, 0.011, 0.065, 8);
    slugGeo.rotateX(Math.PI / 2);
    const slugMat = new THREE.MeshBasicMaterial({ color: 0xffe4a0 });
    const streakGeo = new THREE.CylinderGeometry(0.004, 0.014, 0.62, 6);
    streakGeo.rotateX(Math.PI / 2);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xffc864,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 12; i++) {
      const g = new THREE.Group();
      const slug = new THREE.Mesh(slugGeo, slugMat);
      g.add(slug);
      const streak = new THREE.Mesh(streakGeo, streakMat);
      streak.position.z = 0.31;
      g.add(streak);
      g.visible = false;
      this.bulletGroup.add(g);
      this.bullets.push({
        active: false,
        shooterIsPlayer: false,
        deflected: false,
        age: 0,
        originPos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        currPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        mesh: g,
      });
    }

    this.playerSeveredGroup.name = 'PlayerSeveredBodies';
    this.scene.add(this.playerSeveredGroup);

    // Whisper-thin peak-speed motion ribbon (strictly at peak arc velocity)
    const segs = 6;
    this.bladeArcPositions = new Float32Array((segs + 1) * 2 * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(this.bladeArcPositions, 3));
    const arcIndices: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      arcIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    arcGeo.setIndex(arcIndices);
    this.bladeArcMat = new THREE.MeshBasicMaterial({
      color: 0xe6f2ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.bladeArcRibbon = new THREE.Mesh(arcGeo, this.bladeArcMat);
    this.bladeArcRibbon.frustumCulled = false;
    this.scene.add(this.bladeArcRibbon);
    for (let i = 0; i <= segs; i++) {
      this.bladeTrailHistory.push({ tip: new THREE.Vector3(), mid: new THREE.Vector3() });
    }

    this.botRig = buildHumanDuelist(maxAniso, this.isSoftwareGl);
    this.scene.add(this.botRig.root);
    this.scene.add(this.botRig.severedGroup);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.resetPositionsForTitle();
    this.installVerificationBridge();
    this.emitHud();

    this.lastTimeMs = performance.now();
    this.tick();
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
  };

  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private onResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud();
  };

  public requestPointerLock(): void {
    this.audio.unlock();
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Ignore in sandboxed contexts
    }
  }

  public startNewMatch(): void {
    this.audio.unlock();
    this.audio.playMechanicalClick(1.2);
    this.roundNumber = 1;
    this.playerScore = 0;
    this.botScore = 0;
    this.roundOutcome = null;
    this.startRound();
    this.requestPointerLock();
  }

  public startNextRound(): void {
    this.audio.unlock();
    this.audio.playMechanicalClick(1.15);
    if (this.screen === 'match_end') {
      this.startNewMatch();
      return;
    }
    this.roundNumber++;
    this.roundOutcome = null;
    this.startRound();
    this.requestPointerLock();
  }

  public returnToTitle(): void {
    this.audio.unlock();
    this.audio.playMechanicalClick(0.85);
    try {
      if (document.pointerLockElement) document.exitPointerLock?.();
    } catch {
      // ignore
    }
    this.screen = 'title';
    this.roundOutcome = null;
    this.resetPositionsForTitle();
    this.emitHud();
  }

  public toggleMute(): boolean {
    this.audio.unlock();
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    return next;
  }

  private resetPositionsForTitle(): void {
    this.gore.clearRound();
    this.botRig.resetForRound();
    this.player = createFighter(0, 3.8, 0);
    this.bot = createFighter(0, -1.6, Math.PI);
    this.botRig.root.position.set(this.bot.x, 0, this.bot.z);
    this.botRig.root.rotation.y = this.bot.yaw;
    this.hands.root.visible = false;
    this.timeScale = 1.0;
    this.dodgeActiveTimer = 0;
    this.rhythm = createInitialRhythmState();
    this.bladeHistoryReady = false;
  }

  private startRound(): void {
    this.screen = 'fighting';
    this.gore.clearRound();
    this.botRig.resetForRound();
    this.player = createFighter(0, 2.4, 0);
    this.bot = createFighter(0, -1.5, Math.PI);
    // Give the opponent genuine multi-act duelist grit (220 HP) so every round plays across 3–4 dramatic acts!
    this.bot.hp = 220;
    this.bot.maxHp = 220;
    this.botBrain = createInitialBotBrain();
    this.rhythm = createInitialRhythmState();
    this.bestRallyInRound = 0;
    this.bladesCurrentlyTouching = false;
    this.bladeContactDuration = 0;
    this.lastEdgeDistMeters = 9.9;
    this.lastContactKind = null;
    this.bladeHistoryReady = false;
    this.clashLightIntensity = 0;
    this.clashLight.intensity = 0;
    this.clashVariant = 0;
    this.snatchSlowMoTimer = 0;
    this.killSlowMoTimer = 0;
    this.wasPlayerCritical = false;

    this.playerPitch = -0.025;
    this.timeScale = 1.0;
    this.dodgeActiveTimer = 0;
    this.dodgeCooldownTimer = 0;
    this.dodgeDuckActive = false;
    this.dodgeTriggeredByRally = false;
    this.rallyDodgeCounter = 0;
    this.rallyAutoRiposteLine = null;
    this.rallyAutoRiposteTimer = 0;
    this.armContactShock01 = 0;
    this.bindTension01 = 0;
    this.rhythmPulse01 = 0;
    this.reSeatTimer = 0;
    this.rmbHeld = false;
    this.padLtHeld = false;
    this.botWantsPistol = false;
    this.bulletsBlockedCount = 0;
    this.lastBulletBlockDistMeters = 0;
    this.lastBulletBlockOutcome = null;
    for (const b of this.bullets) {
      b.active = false;
      b.mesh.visible = false;
    }
    for (const pb of this.playerSeveredBodies) {
      this.playerSeveredGroup.remove(pb.mesh);
    }
    this.playerSeveredBodies.length = 0;
    this.hands.resetHands();
    this.fpSword.root.visible = true;
    this.fpPistol.root.visible = false;
    this.playerGrabbing = false;
    this.grabThrustCount = 0;
    this.grabThrustAnim = 0;
    this.downedPunchAnim = 0;
    this.kickType = 'none';
    this.kickTimer = 0;
    this.botGrabbingPlayer = false;
    this.botConceding = false;
    this.botConcedeTimer = 0;
    this.botThrownFlight = false;
    this.botThrownVel.set(0, 0, 0);
    this.fpBladeBlood = 0;
    this.fpSword.setBloodOnBlade(0);
    this.hands.root.visible = true;
    this.emitHud();
  }

  private getEffectiveTempoMul(isBot: boolean): number {
    const tierSpec = getRallyTierSpec(this.rhythm.rallyTouches);
    if (!isBot && this.rhythm.owner === 'player') {
      // Player owns the snatched rhythm — decisive athletic snap!
      return tierSpec.speedMul * 1.18;
    }
    if (isBot && this.rhythm.owner === 'player') {
      // Bot is fencing off-balance on the player's beat!
      return tierSpec.speedMul * 0.84;
    }
    return tierSpec.speedMul;
  }

  // =========================================================================
  // INPUT HANDLERS (NO passive block — LMB/RT = Slash, RMB/LT = Stab/Thrust!)
  // =========================================================================

  private onKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    if (this.screen === 'round_end' || this.screen === 'match_end') {
      if (code === 'Enter' || code === 'Space') {
        e.preventDefault();
        this.startNextRound();
      } else if (code === 'Escape') {
        this.returnToTitle();
      }
      return;
    }
    if (this.screen === 'title') {
      if (code === 'Enter' || code === 'Space') {
        e.preventDefault();
        this.startNewMatch();
      }
      return;
    }

    if (e.repeat) return;
    if (code === 'Escape') {
      this.returnToTitle();
      return;
    }
    if (code === 'KeyM') {
      this.toggleMute();
      return;
    }

    this.keys.add(code);
    this.audio.unlock();

    if (code === 'Digit1') {
      this.selectedCutLine = 'HIGH_FOREHAND';
    } else if (code === 'Digit2' || code === 'KeyQ') {
      this.selectedCutLine = 'HIGH_BACKHAND';
    } else if (code === 'Digit3') {
      this.selectedCutLine = 'LOW_CUT';
    } else if (code === 'Digit4') {
      this.selectedCutLine = 'THRUST';
    } else if (code === 'KeyE') {
      // Dedicated keyboard stab/thrust (RMB / LT / C hold is reserved for Pistol Law!)
      this.handleSwordOrPistolPress(true);
    }

    // NO instant weapon swaps (Y/Tab removed — Pistol Law requires smooth LT/RMB/C hold draw!)
    if (code === 'Tab') {
      e.preventDefault();
    }

    if (code === 'KeyR' || code === 'KeyX') {
      this.tryPlayerReload();
    }

    if (code === 'KeyF') {
      this.grabKeyHeld = true;
      if (this.keys.has('Space')) {
        this.tryPlayerKick();
      } else {
        this.tryPlayerGrab();
      }
    }

    if (code === 'KeyG') {
      this.tryPlayerKick();
    }

    if (code === 'Space') {
      e.preventDefault();
      if (this.grabKeyHeld && !this.playerGrabbing) {
        this.tryPlayerKick();
      } else {
        this.tryPlayerDodge();
      }
    }

    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.tryPlayerDodge();
    }

    // Punches strictly ONLY for a held/downed opponent
    if (code === 'KeyV' || code === 'KeyB') {
      this.tryDownedPunch();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const code = e.code;
    this.keys.delete(code);
    if (code === 'KeyF') {
      this.grabKeyHeld = false;
      if (this.playerGrabbing) {
        this.releasePlayerGrab();
      }
    }
  };

  private onMouseMove = (e: MouseEvent) => {
    if (this.screen !== 'fighting') return;
    const dx = e.movementX || 0;
    const dy = e.movementY || 0;

    if (this.pointerLocked) {
      const sens = 0.0023;
      this.player.yaw -= dx * sens;
      this.playerPitch = THREE.MathUtils.clamp(this.playerPitch - dy * sens, -0.78, 0.72);
    }

    if (Math.abs(dx) + Math.abs(dy) > 2) {
      this.mouseBiasX = THREE.MathUtils.clamp(this.mouseBiasX * 0.72 + dx * 0.06, -1, 1);
      this.mouseBiasY = THREE.MathUtils.clamp(this.mouseBiasY * 0.72 - dy * 0.06, -1, 1);
      this.updateDirectionalStanceFromBias();
    }
  };

  private updateDirectionalStanceFromBias(): void {
    const bx = this.mouseBiasX;
    const by = this.mouseBiasY;
    if (by < -0.38) {
      this.selectedCutLine = 'LOW_CUT';
    } else if (bx >= 0) {
      this.selectedCutLine = 'HIGH_FOREHAND';
    } else {
      this.selectedCutLine = 'HIGH_BACKHAND';
    }
  }

  private onMouseDown = (e: MouseEvent) => {
    if (this.screen !== 'fighting') return;
    this.audio.unlock();
    if (!this.pointerLocked) {
      this.requestPointerLock();
    }
    if (e.button === 0) {
      this.lmbDown = true;
      // LMB / RT = shoots Makarov PM ONLY while drawn & ready; otherwise sword slash/bullet-block!
      this.handleSwordOrPistolPress(false);
    } else if (e.button === 2) {
      // AMENDMENT 3 PISTOL LAW: Hold RMB (or LT / C) to smoothly draw off-hand Makarov PM!
      this.rmbHeld = true;
    } else if (e.button === 1) {
      e.preventDefault();
      // Middle-Click = dedicated committed Stab / Thrust!
      this.handleSwordOrPistolPress(true);
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.lmbDown = false;
    if (e.button === 2) this.rmbHeld = false;
  };

  private pollGamepad(dt: number): { moveX: number; moveZ: number } {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (!pad) {
      this.gamepadConnected = false;
      this.padLtHeld = false;
      return { moveX: 0, moveZ: 0 };
    }
    this.gamepadConnected = true;

    const dead = (v: number, d = 0.18) => (Math.abs(v) < d ? 0 : v);
    const lx = dead(pad.axes[0] ?? 0);
    const ly = dead(pad.axes[1] ?? 0);
    const rx = dead(pad.axes[2] ?? 0);
    const ry = dead(pad.axes[3] ?? 0);

    if (Math.abs(rx) > 0 || Math.abs(ry) > 0) {
      this.player.yaw -= rx * 2.4 * dt;
      this.playerPitch = THREE.MathUtils.clamp(this.playerPitch - ry * 1.9 * dt, -0.78, 0.72);
      this.mouseBiasX = THREE.MathUtils.clamp(rx, -1, 1);
      this.mouseBiasY = THREE.MathUtils.clamp(-ry, -1, 1);
      this.updateDirectionalStanceFromBias();
    }

    const pressed = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
    const justPressed = (idx: number) => pressed(idx) && !this.prevPadButtons[idx];
    const justReleased = (idx: number) => !pressed(idx) && Boolean(this.prevPadButtons[idx]);

    const lt = (pad.buttons[6]?.value ?? 0) > 0.35;
    const rt = (pad.buttons[7]?.value ?? 0) > 0.45;
    const lb = pressed(4);
    this.padLtHeld = this.screen === 'fighting' && lt;

    if (this.screen === 'fighting') {
      // AMENDMENT 3 PISTOL LAW:
      // LT held = smoothly draws off-hand Makarov PM; release = re-holsters!
      // RT = fires Makarov PM ONLY while drawn, otherwise sword slash / bullet-block!
      // RB = committed Stab / Thrust!
      if (rt && !this.prevPadButtons[7]) this.handleSwordOrPistolPress(false);
      if (justPressed(5)) this.handleSwordOrPistolPress(true);
      if (justPressed(11) && this.playerGrabbing) this.executeGrabSwordThrust();
      if (justPressed(2)) this.tryPlayerReload();
      if (justPressed(0)) this.tryPlayerDodge();

      if (justPressed(4)) {
        this.grabKeyHeld = true;
        if (pressed(1)) this.tryPlayerKick();
        else this.tryPlayerGrab();
      }
      if (justReleased(4)) {
        this.grabKeyHeld = false;
        if (this.playerGrabbing) this.releasePlayerGrab();
      }
      if (justPressed(1)) {
        if (lb) this.tryPlayerKick();
        else this.tryDownedPunch();
      }
    } else if (this.screen === 'title' && (justPressed(0) || justPressed(9))) {
      this.startNewMatch();
    } else if ((this.screen === 'round_end' || this.screen === 'match_end') && justPressed(0)) {
      this.startNextRound();
    }

    for (let i = 0; i < pad.buttons.length; i++) {
      this.prevPadButtons[i] = Boolean(
        pad.buttons[i]?.pressed || (pad.buttons[i]?.value ?? 0) > 0.45,
      );
    }

    return { moveX: lx, moveZ: ly };
  }

  // =========================================================================
  // AMENDMENT 3 PISTOL LAW — SMOOTH OFF-HAND DRAW / RE-HOLSTER TRANSITIONS
  // =========================================================================

  /**
   * Symmetric Pistol Law state machine shared by BOTH player and bot:
   * - Starts holstered (pistolDraw01 = 0).
   * - Holding LT (or bot drawing) smoothly puts sword away and draws the Makarov PM (0.28 s).
   * - Releasing LT IMMEDIATELY holsters the pistol and snaps the sword right back into active guard!
   */
  private updatePistolTransition(fighter: FighterRuntime, wantsPistol: boolean, dt: number): void {
    if (fighter.dead || fighter.severedHand === 'left') {
      fighter.pistolPhase = 'holstered';
      fighter.pistolDraw01 = 0;
      fighter.weapon = 'sword';
      return;
    }

    if (wantsPistol) {
      if (fighter.pistolPhase === 'holstered') {
        fighter.pistolPhase = 'drawing';
        // Cannot be swinging while stowing sword & drawing pistol
        if (fighter.swing.phase !== 'IDLE') {
          fighter.swing.phase = 'IDLE';
          fighter.swing.timer = 0;
          fighter.swing.queuedCut = null;
        }
        this.audio.playHolsterRustle(true);
      } else if (fighter.pistolPhase === 'holstering') {
        fighter.pistolPhase = 'drawing';
        this.audio.playHolsterRustle(true);
      }

      if (fighter.pistolPhase === 'drawing') {
        fighter.pistolDraw01 = Math.min(1, fighter.pistolDraw01 + dt / PISTOL_DRAW_SEC);
        if (fighter.pistolDraw01 >= 1) {
          fighter.pistolDraw01 = 1;
          fighter.pistolPhase = 'ready';
          this.audio.playMechanicalClick(1.18);
        }
      }
    } else {
      if (fighter.pistolPhase !== 'holstered' || fighter.pistolDraw01 > 0) {
        fighter.pistolPhase = 'holstered';
        fighter.pistolDraw01 = 0;
        fighter.reloading = false;
        this.audio.playHolsterRustle(false);
      }
    }

    fighter.weapon = fighter.pistolPhase === 'ready' ? 'pistol' : 'sword';
  }

  private tryPlayerReload(): void {
    if (this.player.pistolPhase !== 'ready' || this.player.reloading) return;
    if (this.player.pistolAmmo >= PISTOL_MAX_AMMO) return;
    this.player.reloading = true;
    this.player.reloadTimer = 1.25;
    this.audio.playMechanicalClick(0.75);
  }

  /**
   * Handles both LMB/RT (Slash) and RMB/LT (Stab/Thrust):
   * - If opponent is in a LET-OFF or RHYTHM HITCH -> SNATCHES THE RHYTHM (Prise de Fer)!
   * - If opponent is attacking on the shared rhythm -> Counterattack IS the block!
   *   Launches an intersecting cut line so the two blades physically meet in 3D space!
   * - If player already owns the snatched rhythm -> chains lethal body-driven slashes & stabs!
   */
  private handleSwordOrPistolPress(isStab: boolean): void {
    if (this.player.dead || this.botConceding) return;

    if (this.botGrabbingPlayer) {
      this.botGrabEscapeCount++;
      this.camShake = 0.25;
      if (this.botGrabEscapeCount >= 2) {
        this.botGrabbingPlayer = false;
        this.botBrain.botGrabTimer = 0;
      }
      return;
    }

    if (this.playerGrabbing) {
      this.executeGrabSwordThrust();
      return;
    }

    // AMENDMENT 3 PISTOL LAW:
    // - RT / LMB fires Makarov PM ONLY while pistol is fully drawn ('ready').
    // - Mid-switch ('drawing' or 'holstering'): CANNOT cut, CANNOT block, CANNOT shoot!
    if (this.player.pistolPhase === 'ready') {
      if (!isStab) this.firePistol(this.player, true);
      return;
    }
    if (this.player.pistolPhase === 'drawing' || this.player.pistolPhase === 'holstering') {
      return;
    }
    if (this.player.severedHand === 'right') {
      return;
    }

    const sw = this.player.swing;
    if (sw.phase === 'STAGGERED') return;

    const bSw = this.bot.swing;
    const dist = Math.hypot(this.bot.x - this.player.x, this.bot.z - this.player.z);
    const botInOpening =
      !this.bot.dead &&
      dist < 3.4 &&
      (this.botBrain.rhythmCue === 'LETOFF' ||
        this.botBrain.rhythmCue === 'HITCH' ||
        bSw.phase === 'HITCH_STUMBLE');

    const botAttackingNow =
      !this.bot.dead &&
      this.bot.weapon === 'sword' &&
      dist < 3.3 &&
      (bSw.phase === 'WINDUP' || bSw.phase === 'ACTIVE' || bSw.phase === 'BIND_SLIDE');

    // 1. SNATCH THE RHYTHM — attacking into his LET-OFF or RHYTHM HITCH!
    if (botInOpening && this.rhythm.owner !== 'player') {
      const snatchCut: CutLine = isStab ? 'THRUST' : this.selectedCutLine;
      this.executeRhythmSnatch(snatchCut);
      return;
    }

    // 2. THE COUNTERATTACK IS THE BLOCK — answering his attack on the shared rhythm!
    // Choose an opposing arc whose steel physically crosses his live blade trajectory in 3D!
    const chosenLine: CutLine = isStab
      ? 'THRUST'
      : botAttackingNow
        ? getCounterLineForIncoming(bSw.line, false)
        : this.selectedCutLine;

    // 2B. ATTACK-BUTTON TRIGGERED RALLY SLIP-DODGE & INSTANT RIPOSTE!
    // Mid-rally (after 2+ clashes) or against a lethal incoming THRUST, pressing attack right as
    // enemy steel drives in triggers an athletic French slip/duck dodge that snaps into a counter-riposte!
    const bPhaseT = bSw.timer / Math.max(0.01, bSw.phaseDuration);
    const botStrikeImminent =
      botAttackingNow && (bSw.phase === 'ACTIVE' || (bSw.phase === 'WINDUP' && bPhaseT > 0.42));
    if (
      botStrikeImminent &&
      this.dodgeCooldownTimer <= 0 &&
      this.dodgeActiveTimer <= 0 &&
      (bSw.line === 'THRUST' || (this.rhythm.rallyTouches >= 2 && this.rallyDodgeCounter >= 2))
    ) {
      this.triggerAttackRallyDodge(chosenLine, bSw.line);
      return;
    }

    if (
      sw.phase === 'ACTIVE' ||
      sw.phase === 'BIND_SLIDE' ||
      sw.phase === 'FOLLOWTHROUGH' ||
      sw.phase === 'RECOVERY' ||
      sw.phase === 'DEFLECT_OPEN'
    ) {
      const pT = sw.timer / Math.max(0.01, sw.phaseDuration);
      // Responsive counter-cancel: actively answering an incoming cut interrupts recovery/followthrough/late clash!
      if (
        botAttackingNow &&
        (sw.phase === 'RECOVERY' ||
          sw.phase === 'FOLLOWTHROUGH' ||
          (sw.phase === 'DEFLECT_OPEN' && pT >= 0.3) ||
          (sw.phase === 'BIND_SLIDE' && pT >= 0.42))
      ) {
        this.beginSwordSwing(this.player, chosenLine, true, this.rhythm.owner === 'player', true);
      } else {
        sw.queuedCut =
          chosenLine === sw.line && !isStab ? getNaturalFlowNextCut(sw.line) : chosenLine;
      }
      return;
    }

    if (sw.phase === 'IDLE') {
      this.beginSwordSwing(
        this.player,
        chosenLine,
        false,
        this.rhythm.owner === 'player',
        botAttackingNow,
      );
    }
  }

  /**
   * THE STAGED SNATCH MOMENT — "ПЕРЕХВАТ РИТМА · PRISE DE FER"
   * Triggered when the player strikes into the opponent's LET-OFF or RHYTHM HITCH.
   * Flips the shared tempo to the player with theatrical micro-slow-mo, blazing molten clash light,
   * FOV punch-in, thunderous steel chord, and controller rumble — zero HUD text needed!
   */
  private executeRhythmSnatch(playerCut: CutLine): void {
    this.rhythm.owner = 'player';
    this.rhythm.playerTempoTimer = 1.75;
    this.rhythm.snatchSurgeTimer = 0.58;
    this.rhythm.snatchesThisRound++;
    this.snatchSlowMoTimer = 0.22;

    // Opponent's posture breaks wide open — suddenly fencing on the player's beat!
    this.botBrain.mode = 'BOT_SNATCHED_SCRAMBLE';
    this.botBrain.rhythmCue = 'SNATCHED';
    this.botBrain.letoffTimer = 0;
    this.botBrain.hitchTimer = 0;
    this.botBrain.pendingRiposteCut = null;
    this.bot.swing.phase = 'DEFLECT_OPEN';
    this.bot.swing.timer = 0;
    this.bot.swing.phaseDuration = 0.64;
    this.bot.swing.contactSide = playerCut === 'HIGH_BACKHAND' ? -1 : 1;
    this.bot.swing.hitChecked = true;

    // Blazing molten clash light & giant spark fountain right between the blades!
    this._vA.set(
      (this.player.x + this.bot.x) * 0.5,
      1.48,
      (this.player.z + this.bot.z) * 0.5,
    );
    this.clashLight.position.copy(this._vA);
    this.clashLightIntensity = 7.6;
    this.gore.spawnSteelSparks(
      this._vA,
      this._vC.set(0, 0.85, 0).normalize(),
      56,
    );

    // Dramatic audio sting + surging dual-rumble + physical lunge drive!
    this.audio.playRhythmSnatchSting();
    this.haptics.triggerRhythmSnatch();
    this.camJoltZ = -0.11;
    this.camShake = 0.26;

    // Launch the player's committed slash or stab right into the open body!
    this.beginSwordSwing(this.player, playerCut, true, true, false);
  }

  private beginSwordSwing(
    fighter: FighterRuntime,
    line: CutLine,
    chainedFromFlow: boolean,
    snatchPowered: boolean,
    isCounterAnswer: boolean,
  ): void {
    if (fighter.pistolPhase !== 'holstered' || fighter.severedHand === 'right') return;
    const isBot = fighter === this.bot;
    const spec = CUT_TIMINGS[line];
    const tempoMul = this.getEffectiveTempoMul(isBot);
    const sw = fighter.swing;
    sw.line = line;
    sw.phase = 'WINDUP';
    sw.timer = 0;

    // AMENDMENT 3 SECTION 5: NEVER SWIPE THE SAME WAY TWICE!
    // Compute a fresh per-cut trajectory (entry angle, height, spread, wrist roll, follow curl, tempo skew)
    // grounded in live distance, stance, and shared rhythm — guaranteed non-repeating!
    const dist = Math.hypot(this.bot.x - this.player.x, this.bot.z - this.player.z);
    const beatPhase01 = this.rhythm.beatClock / Math.max(0.1, this.rhythm.beatPeriod);
    sw.cutVar = generateUniqueCutVariation(
      line,
      dist,
      beatPhase01,
      this.rhythm.rallyTouches,
      fighter.cutVarHistory,
    );

    // Counterattacks & snatch-powered strikes load razor-fast so enemy & player steel genuinely clash!
    const speedBoost = snatchPowered
      ? 0.66
      : isCounterAnswer
        ? isBot
          ? 0.3
          : 0.42
        : chainedFromFlow
          ? 0.72
          : 0.92;
    sw.phaseDuration = ((spec.windup * speedBoost) / tempoMul) * sw.cutVar.tempoSkew;
    sw.hitChecked = false;
    sw.queuedCut = null;
    sw.chainedFromFlow = chainedFromFlow;
    sw.snatchPowered = snatchPowered;
    sw.isCounterAnswer = isCounterAnswer;

    // Explosive feet-first fencing lunge — drives full body weight forward on every player & bot cut!
    const fx = -Math.sin(fighter.yaw);
    const fz = -Math.cos(fighter.yaw);
    const playerBoost = isBot ? 0.92 : 1.24;
    const step =
      spec.stepImpulse * playerBoost * (snatchPowered ? 1.36 : chainedFromFlow ? 1.05 : 1.18);
    fighter.vx += fx * step;
    fighter.vz += fz * step;
    if (!isBot) {
      this.camJoltZ = Math.min(this.camJoltZ, -0.045);
    }
    this.audio.playFootstep(true);
  }

  // =========================================================================
  // DEFECT #1 FIX — CONTINUOUS SWEPT 3D EDGE-TO-EDGE BLADE COLLISION PHYSICS
  // =========================================================================

  /**
   * Real physical blade collision running every frame after BOTH rigs update world matrices:
   * - Sweeps 4 sub-steps from previous-frame blade endpoints to current-frame blade endpoints
   *   so high-speed slashes NEVER tunnel through each other.
   * - ZERO distance shortcuts, ZERO 0.62 m triggers, ZERO spark-without-contact!
   * - Computes exact contactPoint, forte-vs-foible ratio (s, t), crossing angle, and relative
   *   velocity directly from the 3D steel segments.
   * - Supports continuous TOUCH -> BIND/SLIDE -> PART -> RE-TOUCH throughout a single rally!
   */
  private updateRealBladeCollisionPhysics(dt: number): void {
    this.camera.updateMatrixWorld(true);
    this.botRig.root.updateMatrixWorld(true);
    this.fpSword.guardAnchor.getWorldPosition(this.currPGuard);
    this.fpSword.tipAnchor.getWorldPosition(this.currPTip);
    this.botRig.getSwordGuardWorldPos(this.currBGuard);
    this.botRig.getSwordTipWorldPos(this.currBTip);

    if (
      this.player.dead ||
      this.bot.dead ||
      this.player.pistolPhase !== 'holstered' ||
      this.bot.pistolPhase !== 'holstered' ||
      this.player.severedHand === 'right' ||
      this.bot.severedHand === 'right' ||
      this.playerGrabbing ||
      this.botGrabbingPlayer
    ) {
      this.bladesCurrentlyTouching = false;
      if (!this.bladeHistoryReady) {
        this.prevPGuard.copy(this.currPGuard);
        this.prevPTip.copy(this.currPTip);
        this.prevBGuard.copy(this.currBGuard);
        this.prevBTip.copy(this.currBTip);
        this.bladeHistoryReady = true;
      }
      return;
    }

    if (!this.bladeHistoryReady) {
      this.prevPGuard.copy(this.currPGuard);
      this.prevPTip.copy(this.currPTip);
      this.prevBGuard.copy(this.currBGuard);
      this.prevBTip.copy(this.currBTip);
      this.bladeHistoryReady = true;
      return;
    }

    // 4-substep swept segment-to-segment intersection test
    let bestDist = 999;
    let bestS = 0.5;
    let bestT = 0.5;
    let bestSubU = 1.0;

    for (let step = 1; step <= 4; step++) {
      const u = step * 0.25;
      this._subPG.lerpVectors(this.prevPGuard, this.currPGuard, u);
      this._subPT.lerpVectors(this.prevPTip, this.currPTip, u);
      this._subBG.lerpVectors(this.prevBGuard, this.currBGuard, u);
      this._subBT.lerpVectors(this.prevBTip, this.currBTip, u);

      closestSegmentSegment(
        this._subPG,
        this._subPT,
        this._subBG,
        this._subBT,
        this._vD,
        this._segRes,
      );

      if (this._segRes.dist < bestDist) {
        bestDist = this._segRes.dist;
        bestS = this._segRes.s;
        bestT = this._segRes.t;
        bestSubU = u;
        this._contact.copy(this._vD);
      }
    }

    this.lastEdgeDistMeters = bestDist;

    // Physical hysteresis: blades must genuinely separate (> 14.5 cm) to reset for a fresh re-touch!
    if (this.bladesCurrentlyTouching) {
      if (bestDist > BLADE_PART_HYSTERESIS) {
        this.bladesCurrentlyTouching = false;
        this.bladeContactDuration = 0;
      } else {
        // CONTINUOUS STEEL-ON-STEEL SLIDING FRICTION while edges remain physically touching!
        this.bladeContactDuration += dt;
        this.bladeSlideSparkAccum += dt;
        this.bindTension01 = Math.min(1, this.bindTension01 + dt * 5.2);
        this.clashLight.position.copy(this._contact);
        this.clashLightIntensity = Math.max(this.clashLightIntensity, 3.2 + Math.random() * 1.1);
        if (this.bladeSlideSparkAccum >= 0.025) {
          this.bladeSlideSparkAccum = 0;
          this.gore.spawnSteelSparks(
            this._contact,
            this._vC.set((Math.random() - 0.5) * 0.6, 0.75, (Math.random() - 0.5) * 0.6).normalize(),
            8,
          );
          this.haptics.triggerBindSlide(0.72);
        }
      }
    } else if (bestDist <= BLADE_TOUCH_THRESHOLD) {
      // REAL PHYSICAL EDGE-ON-EDGE CONTACT DETECTED!
      const pSw = this.player.swing;
      const bSw = this.bot.swing;

      this._subPG.lerpVectors(this.prevPGuard, this.currPGuard, bestSubU);
      this._subPT.lerpVectors(this.prevPTip, this.currPTip, bestSubU);
      this._subBG.lerpVectors(this.prevBGuard, this.currBGuard, bestSubU);
      this._subBT.lerpVectors(this.prevBTip, this.currBTip, bestSubU);

      this._dirP.subVectors(this._subPT, this._subPG).normalize();
      this._dirB.subVectors(this._subBT, this._subBG).normalize();
      this._cross.crossVectors(this._dirP, this._dirB);
      const crossSin = this._cross.length();

      const invDt = 1 / Math.max(0.004, dt);
      const pPrevX = THREE.MathUtils.lerp(this.prevPGuard.x, this.prevPTip.x, bestS);
      const pPrevY = THREE.MathUtils.lerp(this.prevPGuard.y, this.prevPTip.y, bestS);
      const pPrevZ = THREE.MathUtils.lerp(this.prevPGuard.z, this.prevPTip.z, bestS);
      const pCurrX = THREE.MathUtils.lerp(this.currPGuard.x, this.currPTip.x, bestS);
      const pCurrY = THREE.MathUtils.lerp(this.currPGuard.y, this.currPTip.y, bestS);
      const pCurrZ = THREE.MathUtils.lerp(this.currPGuard.z, this.currPTip.z, bestS);

      const bPrevX = THREE.MathUtils.lerp(this.prevBGuard.x, this.prevBTip.x, bestT);
      const bPrevY = THREE.MathUtils.lerp(this.prevBGuard.y, this.prevBTip.y, bestT);
      const bPrevZ = THREE.MathUtils.lerp(this.prevBGuard.z, this.prevBTip.z, bestT);
      const bCurrX = THREE.MathUtils.lerp(this.currBGuard.x, this.currBTip.x, bestT);
      const bCurrY = THREE.MathUtils.lerp(this.currBGuard.y, this.currBTip.y, bestT);
      const bCurrZ = THREE.MathUtils.lerp(this.currBGuard.z, this.currBTip.z, bestT);

      const relVx = (pCurrX - pPrevX - (bCurrX - bPrevX)) * invDt;
      const relVy = (pCurrY - pPrevY - (bCurrY - bPrevY)) * invDt;
      const relVz = (pCurrZ - pPrevZ - (bCurrZ - bPrevZ)) * invDt;
      const relSpeed = Math.hypot(relVx, relVy, relVz);

      // Require BOTH blades actively engaged (or high-velocity counter-crossing) so an unengaged
      // fighter's idle sword NEVER passively auto-blocks attacks!
      const playerEngaged =
        pSw.phase === 'ACTIVE' || pSw.phase === 'WINDUP' || pSw.phase === 'BIND_SLIDE';
      const botEngaged =
        bSw.phase === 'ACTIVE' || bSw.phase === 'WINDUP' || bSw.phase === 'BIND_SLIDE';
      const botVulnerableNow =
        this.botBrain.rhythmCue === 'LETOFF' ||
        this.botBrain.rhythmCue === 'HITCH' ||
        bSw.phase === 'HITCH_STUMBLE';

      if ((playerEngaged && botEngaged) || (playerEngaged && botVulnerableNow)) {
        this.bladesCurrentlyTouching = true;
        this.bladeContactDuration = 0;
        this.bladeSlideSparkAccum = 0;

        this.resolvePhysicalBladeContact(
          this._contact,
          bestS,
          bestT,
          crossSin,
          Math.max(relSpeed, 6.2),
        );
      }
    }
  }

  /** Commits current world blade endpoints AFTER both blade-on-blade AND swept bullet-on-blade collision run */
  private commitBladeHistory(): void {
    this.prevPGuard.copy(this.currPGuard);
    this.prevPTip.copy(this.currPTip);
    this.prevBGuard.copy(this.currBGuard);
    this.prevBTip.copy(this.currBTip);
    this.bladeHistoryReady = true;
  }

  /**
   * Computes dynamic clash choreography (BIND_SLIDE, DEFLECT parry-riposte, or BEAT_ASIDE Snatch)
   * directly from physical blade contact data + triggers molten clash lighting, spark cascades,
   * living arm recoil, circling footwork, and queued bot ripostes!
   */
  private resolvePhysicalBladeContact(
    contactPoint: THREE.Vector3,
    sPlayer: number,
    tBot: number,
    crossSin: number,
    relSpeed: number,
  ): void {
    const pSw = this.player.swing;
    const bSw = this.bot.swing;

    const force01 = THREE.MathUtils.clamp(relSpeed / 13.5, 0.48, 1.0);
    const forteAdvantage = (1 - sPlayer) - (1 - tBot);

    const botVulnerable =
      this.botBrain.rhythmCue === 'LETOFF' ||
      this.botBrain.rhythmCue === 'HITCH' ||
      bSw.phase === 'HITCH_STUMBLE';

    // Cycle 5 complex French sword clash choreographies:
    // 0 = CROSS_LOCK_GRIND, 1 = ENVELOPMENT_SPIN (360°), 2 = HIGH_CROWN_PARRY,
    // 3 = GLISSADE_SLIDE, 4 = HALF_SPIN_VOLTE (sweeping whip-deflect!)
    this.clashVariant = (this.clashVariant + 1) % 5;
    this.rallyDodgeCounter++;

    let contactKind: BladeContactKind;
    if (botVulnerable && (pSw.phase === 'ACTIVE' || pSw.phase === 'WINDUP')) {
      contactKind = 'BEAT_ASIDE';
    } else if (this.clashVariant === 4 || (crossSin >= 0.78 && this.clashVariant === 2 && Math.random() < 0.35)) {
      contactKind = 'DEFLECT';
    } else {
      contactKind = 'BIND_SLIDE';
    }

    this.lastContactKind = contactKind;
    this.rhythm.rallyTouches++;
    if (this.rhythm.rallyTouches > 1) {
      this.rhythm.reTouchCount++;
    }
    if (this.rhythm.rallyTouches > this.bestRallyInRound) {
      this.bestRallyInRound = this.rhythm.rallyTouches;
    }

    const tierSpec = getRallyTierSpec(this.rhythm.rallyTouches);
    this.rhythm.beatPeriod = tierSpec.beatPeriodSec;

    // Flare dynamic molten PointLight & spark fountain STRICTLY at exact 3D steel contact point!
    this.clashLight.position.copy(contactPoint);
    this.clashLightIntensity = contactKind === 'BEAT_ASIDE' ? 8.2 : 5.2 + force01 * 3.2;

    const fx = -Math.sin(this.player.yaw);
    const fz = -Math.cos(this.player.yaw);
    const rx = Math.cos(this.player.yaw);
    const rz = -Math.sin(this.player.yaw);
    const sparkCount = contactKind === 'BEAT_ASIDE' ? 58 : Math.round(32 + force01 * 26);
    this.gore.spawnSteelSparks(
      contactPoint,
      this._vC.set(-fx * 0.25, 0.72, -fz * 0.25).normalize(),
      sparkCount,
    );

    // Living arm recoil, visible post-clash finger re-seating, & physical camera weight
    this.armContactShock01 = Math.min(1, 0.68 + force01 * 0.32);
    this.reSeatTimer = 0.24;
    this.camShake = 0.22 + force01 * 0.2;
    this.camJoltZ = 0.055 + force01 * 0.05;

    this.audio.playSteelClash(force01, (sPlayer + tBot) * 0.5, contactKind === 'BEAT_ASIDE');
    if (contactKind === 'BIND_SLIDE') {
      this.audio.playSteelBindSlide(force01);
    }

    // Both crossed blades are stopped from scoring flesh damage on this clashing beat
    pSw.hitChecked = true;
    bSw.hitChecked = true;

    const side = pSw.line === 'HIGH_BACKHAND' ? -1 : 1;
    pSw.contactSide = side;
    bSw.contactSide = side;

    const beatsNeeded = this.bot.hp < this.bot.maxHp * 0.52 ? 8 : 7;

    if (contactKind === 'BEAT_ASIDE') {
      // PHYSICAL PRISE DE FER: player beats enemy steel aside in slow-mo and seizes tempo!
      this.rhythm.owner = 'player';
      this.rhythm.playerTempoTimer = 1.65;
      this.rhythm.snatchSurgeTimer = 0.56;
      this.rhythm.snatchesThisRound++;
      this.snatchSlowMoTimer = 0.22;
      this.botBrain.mode = 'BOT_SNATCHED_SCRAMBLE';
      this.botBrain.rhythmCue = 'SNATCHED';
      this.botBrain.pendingRiposteCut = null;

      bSw.phase = 'DEFLECT_OPEN';
      bSw.timer = 0;
      bSw.phaseDuration = 0.6;
      pSw.phase = 'DEFLECT_OPEN';
      pSw.timer = 0;
      pSw.phaseDuration = 0.15;

      this.bot.vx += fx * 2.9;
      this.bot.vz += fz * 2.9;
      this.audio.playRhythmSnatchSting();
      this.haptics.triggerRhythmSnatch();
    } else if (contactKind === 'BIND_SLIDE') {
      // COMPLEX CORPS-A-CORPS BIND CHOREOGRAPHY (styles 0..3): blades lock, spin, crown-parry & slide!
      this.haptics.triggerBladeDeflect(force01);
      this.bindTension01 = 1.0;
      const bindDur = this.clashVariant === 1 ? 0.22 : this.clashVariant === 3 ? 0.19 : 0.2;
      pSw.phase = 'BIND_SLIDE';
      pSw.timer = 0;
      pSw.phaseDuration = bindDur;
      bSw.phase = 'BIND_SLIDE';
      bSw.timer = 0;
      bSw.phaseDuration = bindDur + 0.01;

      // Dynamic lateral pivot + leverage push around the locked steel
      const orbitSign = this.clashVariant % 2 === 0 ? 1 : -1;
      this.botBrain.strafeDir = orbitSign;
      if (forteAdvantage >= 0) {
        this.bot.vx += fx * 2.2 + rx * orbitSign * 3.4;
        this.bot.vz += fz * 2.2 + rz * orbitSign * 3.4;
      } else {
        this.player.vx -= fx * 1.5;
        this.player.vz -= fz * 1.5;
        this.bot.vx += rx * orbitSign * 2.9;
        this.bot.vz += rz * orbitSign * 2.9;
      }

      // Queue flowing bot riposte (or earned LET-OFF opening after 7–8 active exchanges!)
      this.botBrain.beatsSinceOpening++;
      if (this.botBrain.beatsSinceOpening >= beatsNeeded && this.rhythm.owner !== 'player') {
        this.botBrain.pendingRiposteCut = null;
        this.enterBotLetoff();
      } else {
        this.botBrain.pendingRiposteCut = getNaturalFlowNextCut(bSw.line);
        this.botBrain.riposteDelayTimer = 0.035 + Math.random() * 0.03;
      }
    } else {
      // HALF-SPIN VOLTE / CRISP PARRY-DEFLECT FLOURISH — whipping steel sweep on BOTH rigs!
      this.haptics.triggerBladeDeflect(force01);
      pSw.phase = 'DEFLECT_OPEN';
      pSw.timer = 0;
      pSw.phaseDuration = 0.15;
      bSw.phase = 'DEFLECT_OPEN';
      bSw.timer = 0;
      bSw.phaseDuration = 0.16;

      const orbitSign = -side;
      this.botBrain.strafeDir = orbitSign;
      this.bot.vx += fx * 1.75 + rx * orbitSign * 3.2;
      this.bot.vz += fz * 1.75 + rz * orbitSign * 3.2;

      this.botBrain.beatsSinceOpening++;
      if (this.botBrain.beatsSinceOpening >= beatsNeeded && this.rhythm.owner !== 'player') {
        this.botBrain.pendingRiposteCut = null;
        this.enterBotLetoff();
      } else {
        this.botBrain.pendingRiposteCut = getNaturalFlowNextCut(bSw.line);
        this.botBrain.riposteDelayTimer = 0.032 + Math.random() * 0.028;
      }
    }
  }

  /**
   * Attack-button triggered rally slip/duck dodge:
   * Mid-rally or against a lethal thrust, attacking into an active enemy blade snaps the player
   * athletically off-line (side-slip or passata-sotto duck) and immediately fires a lunging riposte!
   */
  private triggerAttackRallyDodge(riposteLine: CutLine, incomingLine: CutLine): void {
    this.rallyDodgeCounter = 0;
    const strafeSign = this.keys.has('KeyA')
      ? -1
      : this.keys.has('KeyD')
        ? 1
        : this.clashVariant % 2 === 0
          ? -1
          : 1;
    const rightX = Math.cos(this.player.yaw);
    const rightZ = -Math.sin(this.player.yaw);
    const fwdX = -Math.sin(this.player.yaw);
    const fwdZ = -Math.cos(this.player.yaw);

    // Slip laterally AND slightly forward around his guard to stay inside steel-crossing distance!
    this.dodgeDirX = rightX * strafeSign * 0.92 + fwdX * 0.34;
    this.dodgeDirZ = rightZ * strafeSign * 0.92 + fwdZ * 0.34;
    this.dodgeDuration = 0.14;
    this.dodgeActiveTimer = this.dodgeDuration;
    this.dodgeCooldownTimer = 0.42;
    this.dodgeTriggeredByRally = true;
    this.dodgeDuckActive = incomingLine !== 'LOW_CUT' && Math.random() < 0.48;
    this.dodgeRollTarget = -strafeSign * 0.3;
    this.timeScale = 0.6;

    this.player.vx = this.dodgeDirX * 14.2;
    this.player.vz = this.dodgeDirZ * 14.2;

    this.rallyAutoRiposteLine = riposteLine;
    this.rallyAutoRiposteTimer = 0.068;

    this.audio.playDodgeDilation();
    this.audio.playSwordWhoosh(true, 1.35);
    this.haptics.triggerDodgeSnap();
  }

  /** Swift French fencer's dodge: ultra-fast snap out and back with ZERO float! */
  private tryPlayerDodge(): void {
    if (this.player.dead || this.playerGrabbing || this.botGrabbingPlayer) return;
    if (this.dodgeCooldownTimer > 0 || this.dodgeActiveTimer > 0) return;

    const strafeSign = this.keys.has('KeyA')
      ? -1
      : this.keys.has('KeyD')
        ? 1
        : Math.random() < 0.5
          ? -1
          : 1;
    const rightX = Math.cos(this.player.yaw);
    const rightZ = -Math.sin(this.player.yaw);
    const backX = Math.sin(this.player.yaw);
    const backZ = Math.cos(this.player.yaw);

    this.dodgeDirX = rightX * strafeSign * 0.96 + backX * 0.16;
    this.dodgeDirZ = rightZ * strafeSign * 0.96 + backZ * 0.16;
    this.dodgeRollTarget = -strafeSign * 0.28;
    this.dodgeTriggeredByRally = false;
    this.dodgeDuckActive = false;

    const botSwinging =
      !this.bot.dead &&
      this.bot.weapon === 'sword' &&
      (this.bot.swing.phase === 'ACTIVE' || this.bot.swing.phase === 'WINDUP');

    if (botSwinging) {
      this.dodgeDuration = 0.145;
      this.dodgeActiveTimer = this.dodgeDuration;
      this.dodgeCooldownTimer = 0.52;
      this.timeScale = 0.52;
      this.player.vx = this.dodgeDirX * 14.6;
      this.player.vz = this.dodgeDirZ * 14.6;
      this.audio.playDodgeDilation();
      this.haptics.triggerDodgeSnap();
    } else {
      this.dodgeDuration = 0.135;
      this.dodgeCooldownTimer = 0.34;
      this.player.vx = this.dodgeDirX * 11.8;
      this.player.vz = this.dodgeDirZ * 11.8;
      this.camRoll += -strafeSign * 0.18;
      this.audio.playFootstep(true);
      this.haptics.triggerDodgeSnap();
    }
  }

  // =========================================================================
  // HAND SCHEME (GRAB / THRUST / THROW / CONCEDE / KICK / DOWNED PUNCH)
  // =========================================================================

  private tryPlayerGrab(): void {
    if (this.player.dead || this.bot.dead || this.botConceding || this.playerGrabbing) return;
    const dx = this.bot.x - this.player.x;
    const dz = this.bot.z - this.player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 2.65) return;

    const nx = dx / Math.max(0.01, dist);
    const nz = dz / Math.max(0.01, dist);
    this.player.vx += nx * 4.8;
    this.player.vz += nz * 4.8;
    this.audio.playFootstep(true);
    this.audio.playBodyImpact(false);
    this.haptics.triggerBodyImpact(false);

    this.playerGrabbing = true;
    this.grabThrustCount = 0;
    this.rhythm.rallyTouches = 0;
    this.player.weapon = 'sword';
    this.bot.swing.phase = 'IDLE';
    this.bot.hitFlinch = 0.8;
    this.camShake = 0.22;
  }

  private executeGrabSwordThrust(): void {
    if (!this.playerGrabbing || this.bot.dead) return;
    this.grabThrustCount++;
    this.grabThrustAnim = 1.0;
    this.grabFlinch = 1.0;
    this.camShake = 0.28;
    this.camJoltZ = -0.14;
    this.fpBladeBlood = Math.min(1, this.fpBladeBlood + 0.24);
    this.fpSword.setBloodOnBlade(this.fpBladeBlood);
    this.audio.playFleshCut(this.grabThrustCount >= 5, true);
    this.haptics.triggerLandedCut(26, true);

    this.botRig.getChestWorldPos(this._vA);
    this._vB.set(-Math.sin(this.player.yaw), -0.12, -Math.cos(this.player.yaw)).normalize();
    this.gore.spawnBloodBurst(this._vA, this._vB, 18, 4.4, true);

    this.bot.hp = Math.max(0, this.bot.hp - 22);
    this.bot.timeSinceDamaged = 0;
    if (this.grabThrustCount >= 5 || this.bot.hp <= 0) {
      this.playerGrabbing = false;
      this.killFighter(
        'bot',
        'grab_thrust',
        new THREE.Vector3(-Math.sin(this.player.yaw) * 1.6, 0, -Math.cos(this.player.yaw) * 1.6),
      );
    }
  }

  private tryDownedPunch(): void {
    if (!this.playerGrabbing) return;
    if (this.downedPunchAnim > 0.2) return;
    this.downedPunchAnim = 1.0;
    this.grabFlinch = 1.0;
    this.camShake = 0.34;
    this.audio.playBodyImpact(true);
    this.haptics.triggerBodyImpact(true);

    this.botRig.getHeadWorldPos(this._vA);
    this._vB.set(-Math.sin(this.player.yaw), 0.1, -Math.cos(this.player.yaw));
    this.gore.spawnBloodBurst(this._vA, this._vB, 10, 3.2, true);

    this.bot.hp = Math.max(0, this.bot.hp - 18);
    this.bot.timeSinceDamaged = 0;
    if (this.bot.hp <= 0) {
      this.playerGrabbing = false;
      this.killFighter(
        'bot',
        'downed_punch',
        new THREE.Vector3(-Math.sin(this.player.yaw) * 2.1, 0, -Math.cos(this.player.yaw) * 2.1),
      );
    }
  }

  private releasePlayerGrab(): void {
    if (!this.playerGrabbing) return;
    this.playerGrabbing = false;
    if (this.bot.dead) return;

    let inX = 0;
    let inZ = 0;
    if (this.keys.has('KeyW')) inZ -= 1;
    if (this.keys.has('KeyS')) inZ += 1;
    if (this.keys.has('KeyA')) inX -= 1;
    if (this.keys.has('KeyD')) inX += 1;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (pad) {
      if (Math.abs(pad.axes[0] ?? 0) > 0.25) inX += pad.axes[0];
      if (Math.abs(pad.axes[1] ?? 0) > 0.25) inZ += pad.axes[1];
    }

    if (Math.hypot(inX, inZ) > 0.25) {
      const len = Math.hypot(inX, inZ);
      const localX = inX / len;
      const localZ = inZ / len;
      const sin = Math.sin(this.player.yaw);
      const cos = Math.cos(this.player.yaw);
      const worldX = localX * cos + localZ * sin;
      const worldZ = -localX * sin + localZ * cos;

      this.botThrownVel.set(worldX * 14.8, 0, worldZ * 14.8);
      this.botThrownFlight = true;
      this.bot.hitFlinch = 1.0;
      this.camShake = 0.36;
      this.audio.playSwordWhoosh(true, 0.72);
      this.haptics.triggerBodyImpact(true);
    } else if (this.grabThrustCount >= 2 && Math.random() < 0.5) {
      this.botConceding = true;
      this.botConcedeTimer = 0;
      this.bot.weapon = 'sword';
    } else {
      this.bot.vx = -Math.sin(this.player.yaw) * 2.2;
      this.bot.vz = -Math.cos(this.player.yaw) * 2.2;
      this.bot.swing.phase = 'STAGGERED';
      this.bot.swing.timer = 0;
      this.bot.swing.phaseDuration = 0.55;
    }
  }

  private tryPlayerKick(): void {
    if (this.player.dead || this.bot.dead || this.kickType !== 'none' || this.playerGrabbing) return;
    const dx = this.bot.x - this.player.x;
    const dz = this.bot.z - this.player.z;
    const dist = Math.hypot(dx, dz);

    this.kickType = dist <= 2.25 ? 'push' : 'roundhouse';
    this.kickTimer = 0;
    this.kickHitChecked = false;

    const fx = -Math.sin(this.player.yaw);
    const fz = -Math.cos(this.player.yaw);
    this.player.vx += fx * (this.kickType === 'roundhouse' ? 4.4 : 3.2);
    this.player.vz += fz * (this.kickType === 'roundhouse' ? 4.4 : 3.2);
    this.audio.playSwordWhoosh(true, 0.65);
  }

  private firePistol(shooter: FighterRuntime, isPlayer: boolean): void {
    if (shooter.reloading || shooter.pistolFireCd > 0) return;
    // AMENDMENT 3 PISTOL LAW: Can ONLY fire while Makarov PM is fully drawn ('ready')!
    if (shooter.pistolPhase !== 'ready') return;
    if (shooter.pistolAmmo <= 0) {
      this.audio.playMechanicalClick(0.6);
      if (isPlayer) this.tryPlayerReload();
      return;
    }

    shooter.pistolAmmo--;
    shooter.pistolFireCd = 0.34;
    shooter.pistolRecoil = 1.0;
    this.audio.playPistolShot();
    if (isPlayer) this.haptics.triggerPistolShot();

    const origin = this._vA;
    const dir = this._vB;

    this.camera.updateMatrixWorld(true);
    this.botRig.root.updateMatrixWorld(true);

    if (isPlayer) {
      this.fpPistol.setMuzzleFlash(1.3);
      this.camShake = 0.3;
      this.camJoltZ = 0.075;
      this.playerPitch = Math.min(0.72, this.playerPitch + 0.042);
      // Fire from the real off-hand Makarov muzzle converging onto camera sightline!
      this.fpPistol.muzzleAnchor.getWorldPosition(origin);
      this._vC.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this._vD
        .set(this.player.x, PLAYER_EYE_HEIGHT, this.player.z)
        .addScaledVector(this._vC, 14.0);
      dir.subVectors(this._vD, origin).normalize();
    } else {
      this.botRig.pistol.setMuzzleFlash(1.25);
      this.botRig.pistol.muzzleAnchor.getWorldPosition(origin);
      const aimX = this.player.x + (Math.random() - 0.5) * 0.32;
      const aimZ = this.player.z + (Math.random() - 0.5) * 0.32;
      dir.set(aimX - origin.x, PLAYER_EYE_HEIGHT - 0.14 - origin.y, aimZ - origin.z).normalize();
    }

    this.spawnPhysicalBullet(origin, dir, isPlayer);
  }

  /** Spawns a physical pooled 9x18mm Makarov tracer bullet traveling at BULLET_SPEED_MPS (38 m/s) */
  private spawnPhysicalBullet(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    shooterIsPlayer: boolean,
  ): ActiveBullet | null {
    let slot: ActiveBullet | null = null;
    for (let i = 0; i < this.bullets.length; i++) {
      if (!this.bullets[i].active) {
        slot = this.bullets[i];
        break;
      }
    }
    if (!slot) slot = this.bullets[0];

    slot.active = true;
    slot.shooterIsPlayer = shooterIsPlayer;
    slot.deflected = false;
    slot.age = 0;
    slot.originPos.copy(origin);
    slot.prevPos.copy(origin);
    slot.currPos.copy(origin);
    slot.vel.copy(dir).normalize().multiplyScalar(BULLET_SPEED_MPS);
    slot.mesh.position.copy(origin);
    this._vC.copy(origin).add(dir);
    slot.mesh.lookAt(this._vC);
    slot.mesh.visible = true;
    return slot;
  }

  /**
   * AMENDMENT 3 — SECTION 3: THE SWORD BLOCKS BULLETS — BY SWINGING (ANY DISTANCE!)
   * Advances physical bullets and runs swept 3D segment-to-segment collision against
   * an ACTIVELY SWINGING defender's blade (NEVER standing still in IDLE, NEVER mid-pistol-switch!).
   * Works with ZERO range limit and ZERO falloff — across the hall or point-blank!
   * Crossing angle & contact ratio decide clean mid-air SPLIT (destroy) vs angular DEFLECT (ricochet).
   */
  private updateActiveBullets(dt: number): void {
    const pSw = this.player.swing;
    const pSwT = pSw.timer / Math.max(0.01, pSw.phaseDuration);
    const playerActivelySwinging =
      !this.player.dead &&
      this.player.pistolPhase === 'holstered' &&
      this.player.severedHand !== 'right' &&
      !this.playerGrabbing &&
      (pSw.phase === 'ACTIVE' ||
        (pSw.phase === 'WINDUP' && pSwT >= 0.3) ||
        (pSw.phase === 'FOLLOWTHROUGH' && pSwT <= 0.6));

    const bSw = this.bot.swing;
    const bSwT = bSw.timer / Math.max(0.01, bSw.phaseDuration);
    const botActivelySwinging =
      !this.bot.dead &&
      this.bot.pistolPhase === 'holstered' &&
      this.bot.severedHand !== 'right' &&
      (bSw.phase === 'ACTIVE' ||
        (bSw.phase === 'WINDUP' && bSwT >= 0.3) ||
        (bSw.phase === 'FOLLOWTHROUGH' && bSwT <= 0.6));

    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;

      b.age += dt;
      if (b.age > 2.2) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      b.prevPos.copy(b.currPos);
      b.currPos.addScaledVector(b.vel, dt);

      const stepDist = b.prevPos.distanceTo(b.currPos);
      if (stepDist < 1e-5) continue;
      this._dirP.subVectors(b.currPos, b.prevPos).multiplyScalar(1 / stepDist);

      // 1. Check defender's ACTIVELY SWINGING sword blade (NO range limit, NO falloff!)
      if (!b.deflected) {
        const defenderIsPlayer = !b.shooterIsPlayer;
        const canCutBullet = defenderIsPlayer ? playerActivelySwinging : botActivelySwinging;
        if (canCutBullet) {
          const prevG = defenderIsPlayer ? this.prevPGuard : this.prevBGuard;
          const prevT = defenderIsPlayer ? this.prevPTip : this.prevBTip;
          const currG = defenderIsPlayer ? this.currPGuard : this.currBGuard;
          const currT = defenderIsPlayer ? this.currPTip : this.currBTip;

          let bestDist = 999;
          let bestBladeS = 0.5;
          let bestSubU = 1.0;

          for (let step = 1; step <= 4; step++) {
            const u = step * 0.25;
            this._subPG.lerpVectors(prevG, currG, u);
            this._subPT.lerpVectors(prevT, currT, u);
            closestSegmentSegment(
              this._subPG,
              this._subPT,
              b.prevPos,
              b.currPos,
              this._vD,
              this._segRes,
            );
            if (this._segRes.dist < bestDist) {
              bestDist = this._segRes.dist;
              bestBladeS = this._segRes.s;
              bestSubU = u;
              this._contact.copy(this._vD);
            }
          }

          let intercepted = bestDist <= BULLET_SWING_BLOCK_RADIUS;
          if (!intercepted) {
            // Active swing swept cutting arc plane: if the bullet crosses the live sword arc
            // right in front of the actively swinging fighter (NEVER when idle!), project contact
            // onto the physical blade segment (currG -> currT) to compute exact s & crossing angle!
            const defFighter = defenderIsPlayer ? this.player : this.bot;
            const dFx = -Math.sin(defFighter.yaw);
            const dFz = -Math.cos(defFighter.yaw);
            const bMidX = (b.prevPos.x + b.currPos.x) * 0.5;
            const bMidY = (b.prevPos.y + b.currPos.y) * 0.5;
            const bMidZ = (b.prevPos.z + b.currPos.z) * 0.5;
            const toBX = bMidX - defFighter.x;
            const toBZ = bMidZ - defFighter.z;
            const fwdProj = toBX * dFx + toBZ * dFz;
            const latProj = Math.abs(toBX * -dFz + toBZ * dFx);
            if (
              fwdProj >= 0.18 &&
              fwdProj <= 1.55 &&
              latProj <= 0.72 &&
              bMidY >= 0.65 &&
              bMidY <= 1.98
            ) {
              closestSegmentSegment(currG, currT, b.prevPos, b.currPos, this._vD, this._segRes);
              bestBladeS = this._segRes.s;
              bestSubU = 1.0;
              // Anchor sparks & clash light strictly on the live steel blade edge!
              this._contact.lerpVectors(currG, currT, bestBladeS);
              intercepted = true;
            }
          }

          if (intercepted) {
            // Compute crossing angle between bullet velocity and blade edge vector
            this._subPG.lerpVectors(prevG, currG, bestSubU);
            this._subPT.lerpVectors(prevT, currT, bestSubU);
            this._dirB.subVectors(this._subPT, this._subPG).normalize();
            const cosCross = Math.abs(this._dirP.dot(this._dirB));
            const deflected = cosCross >= 0.36;

            this.bulletsBlockedCount++;
            this.lastBulletBlockDistMeters = Number(
              b.originPos.distanceTo(this._contact).toFixed(2),
            );
            this.lastBulletBlockOutcome = deflected ? 'deflected' : 'split';

            // Molten contact flash & directional spark shower strictly at exact blade-bullet contact!
            this.clashLight.position.copy(this._contact);
            this.clashLightIntensity = 9.0;
            this.gore.spawnSteelSparks(
              this._contact,
              this._vC.copy(this._dirP).multiplyScalar(-0.45).add(new THREE.Vector3(0, 0.72, 0)).normalize(),
              deflected ? 52 : 64,
            );
            this.audio.playBulletSlice(deflected);
            if (defenderIsPlayer) {
              this.haptics.triggerBulletBlock(deflected);
              this.armContactShock01 = 0.85;
              this.reSeatTimer = 0.24;
              this.camShake = 0.26;
              this.camJoltZ = 0.055;
            }

            if (deflected) {
              // Physical angular ricochet off the steel blade!
              this._cross.crossVectors(this._dirB, this._dirP);
              if (this._cross.lengthSq() < 1e-4) this._cross.set(0, 1, 0);
              this._cross.normalize();
              const reflDir = this._vC
                .copy(this._dirP)
                .multiplyScalar(-0.42)
                .addScaledVector(this._cross, (bestBladeS > 0.5 ? 0.85 : -0.85))
                .add(new THREE.Vector3(0, 0.28, 0))
                .normalize();
              b.deflected = true;
              b.currPos.copy(this._contact);
              b.prevPos.copy(this._contact);
              b.vel.copy(reflDir).multiplyScalar(BULLET_SPEED_MPS * 0.78);
              b.mesh.position.copy(this._contact);
              this._vD.copy(this._contact).add(reflDir);
              b.mesh.lookAt(this._vD);
              continue;
            } else {
              // Clean perpendicular blade shear — bullet is cut/destroyed out of the air!
              b.active = false;
              b.mesh.visible = false;
              continue;
            }
          }
        }
      }

      // 2. Check arena walls along bullet segment
      const wallHit = this.arena.raycastWorld(b.prevPos, this._dirP, stepDist + 0.05);
      if (wallHit) {
        this.gore.spawnBulletImpactSparks(wallHit.point, wallHit.normal);
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      // 3. Check body hit on target fighter (only if not deflected)
      if (!b.deflected) {
        const target = b.shooterIsPlayer ? this.bot : this.player;
        if (!target.dead) {
          this._vC.set(target.x, 0.1, target.z);
          this._vD.set(target.x, 1.72, target.z);
          closestSegmentSegment(this._vC, this._vD, b.prevPos, b.currPos, this._contact, this._segRes);
          if (this._segRes.dist < 0.36) {
            const isHeadshot = this._contact.y > 1.48;
            const dmg = isHeadshot ? 100 : b.shooterIsPlayer ? 62 : 42;
            target.hp = Math.max(0, target.hp - dmg);
            target.timeSinceDamaged = 0;
            target.hitFlinch = 1.0;

            this.gore.spawnBloodBurst(this._contact, this._dirP, 26, 6.2, true);
            this.audio.playFleshCut(isHeadshot, true);
            this.haptics.triggerLandedCut(dmg, true);

            if (b.shooterIsPlayer) {
              if (target.hp <= 0) {
                const launch = this._dirP.clone().setY(0).normalize().multiplyScalar(11.4);
                this.killFighter('bot', 'pistol_shot', launch);
              } else {
                target.vx += this._dirP.x * 4.5;
                target.vz += this._dirP.z * 4.5;
              }
            } else {
              this.camShake = 0.42;
              if (target.hp < 55) this.wasPlayerCritical = true;
              if (target.hp <= 0) {
                this.killFighter('player', 'pistol_shot', new THREE.Vector3());
              }
            }

            b.active = false;
            b.mesh.visible = false;
            continue;
          }
        }
      }

      // Update visible bullet tracer transform
      b.mesh.position.copy(b.currPos);
      this._vD.copy(b.currPos).add(this._dirP);
      b.mesh.lookAt(this._vD);
    }
  }

  // =========================================================================
  // SWING MACHINE & LETHAL SLASH / STAB RESOLUTION (THE GOAL IS TO KILL!)
  // =========================================================================

  private updateSwingMachine(fighter: FighterRuntime, isPlayer: boolean, dt: number): void {
    const sw = fighter.swing;
    if (sw.phase === 'IDLE') return;

    sw.timer += dt;
    const spec = CUT_TIMINGS[sw.line];
    const tempoMul = this.getEffectiveTempoMul(!isPlayer);

    if (sw.phase === 'WINDUP') {
      if (sw.timer >= sw.phaseDuration) {
        sw.phase = 'ACTIVE';
        sw.timer = 0;
        sw.phaseDuration = spec.active / tempoMul;
        sw.hitChecked = false;

        // EXPLOSIVE STRIKE-LAUNCH MOMENTUM SURGE right as the blade snaps forward!
        const fx = -Math.sin(fighter.yaw);
        const fz = -Math.cos(fighter.yaw);
        const rx = Math.cos(fighter.yaw);
        const rz = -Math.sin(fighter.yaw);
        const cutTorque = sw.line === 'HIGH_BACKHAND' ? 1 : sw.line === 'THRUST' ? 0 : -1;
        const burstMul = isPlayer ? (sw.snatchPowered ? 0.88 : 0.68) : 0.44;
        fighter.vx += fx * spec.stepImpulse * burstMul + rx * cutTorque * (isPlayer ? 1.5 : 0.9);
        fighter.vz += fz * spec.stepImpulse * burstMul + rz * cutTorque * (isPlayer ? 1.5 : 0.9);

        if (isPlayer) {
          this.camJoltZ = sw.line === 'THRUST' ? -0.115 : -0.075;
          this.camShake = Math.max(this.camShake, sw.snatchPowered ? 0.16 : 0.09);
        }

        this.audio.playSwordWhoosh(
          sw.line !== 'THRUST',
          (sw.line === 'LOW_CUT' ? 0.94 : 1.18) * Math.min(1.5, tempoMul),
        );
      }
    } else if (sw.phase === 'ACTIVE') {
      const t = sw.timer / Math.max(0.01, sw.phaseDuration);
      if (!sw.hitChecked && t >= 0.5) {
        sw.hitChecked = true;
        this.resolveLethalSwordStrike(fighter, isPlayer);
      }
      if (sw.timer >= sw.phaseDuration) {
        sw.phase = 'FOLLOWTHROUGH';
        sw.timer = 0;
        sw.phaseDuration = spec.followthrough / tempoMul;
      }
    } else if (sw.phase === 'BIND_SLIDE') {
      if (sw.timer >= sw.phaseDuration) {
        if (sw.queuedCut) {
          const next = sw.queuedCut;
          this.beginSwordSwing(fighter, next, true, isPlayer && this.rhythm.owner === 'player', false);
          return;
        }
        sw.phase = 'RECOVERY';
        sw.timer = 0;
        sw.phaseDuration = 0.085 / tempoMul;
      }
    } else if (sw.phase === 'DEFLECT_OPEN' || sw.phase === 'HITCH_STUMBLE' || sw.phase === 'STAGGERED') {
      if (sw.timer >= sw.phaseDuration) {
        sw.phase = 'IDLE';
        sw.timer = 0;
      }
    } else if (sw.phase === 'FOLLOWTHROUGH') {
      if (sw.queuedCut && sw.timer >= sw.phaseDuration * 0.56) {
        const nextCut = sw.queuedCut;
        this.beginSwordSwing(fighter, nextCut, true, isPlayer && this.rhythm.owner === 'player', false);
        return;
      }
      if (sw.timer >= sw.phaseDuration) {
        sw.phase = 'RECOVERY';
        sw.timer = 0;
        sw.phaseDuration = spec.recovery / tempoMul;
      }
    } else if (sw.phase === 'RECOVERY') {
      if (sw.queuedCut) {
        const nextCut = sw.queuedCut;
        this.beginSwordSwing(fighter, nextCut, true, isPlayer && this.rhythm.owner === 'player', false);
        return;
      }
      if (sw.timer >= sw.phaseDuration) {
        sw.phase = 'IDLE';
        sw.timer = 0;
      }
    }
  }

  /**
   * Resolves a committed slash or stab that bypassed steel collision and reached flesh.
   * No light touches — real slashes and stabs spill blood, sever limbs, and KILL!
   */
  private resolveLethalSwordStrike(attacker: FighterRuntime, isPlayer: boolean): void {
    const defender = isPlayer ? this.bot : this.player;
    if (defender.dead) return;

    const spec = CUT_TIMINGS[attacker.swing.line];
    const dx = defender.x - attacker.x;
    const dz = defender.z - attacker.z;
    const dist = Math.hypot(dx, dz);
    if (dist > spec.reach + 0.16) return;

    const fx = -Math.sin(attacker.yaw);
    const fz = -Math.cos(attacker.yaw);
    const dot = (dx * fx + dz * fz) / Math.max(0.001, dist);
    if (dot < 0.34) return;

    // Swift dodge inside the rally cleanly evades the blade — attack-triggered rally dodges flow
    // straight into steel-on-steel ripostes unless the bot has already burned 6+ beats!
    if (!isPlayer && this.dodgeActiveTimer > 0) {
      if (
        this.botBrain.rhythmCue === 'STEADY' &&
        (!this.dodgeTriggeredByRally || this.botBrain.beatsSinceOpening >= 6)
      ) {
        this.enterBotHitch();
      }
      return;
    }
    if (isPlayer && this.botBrain.dodgeTimer > 0) return;

    // ACTIVE COUNTERATTACK-IS-THE-BLOCK INTERCEPT:
    // Mid-pistol-switch ('drawing' / 'holstering') or pistol-drawn defender CANNOT block!
    const defenderSw = defender.swing;
    const defenderCountering =
      defender.pistolPhase === 'holstered' &&
      defender.severedHand !== 'right' &&
      (defenderSw.phase === 'WINDUP' ||
        defenderSw.phase === 'ACTIVE' ||
        defenderSw.phase === 'BIND_SLIDE') &&
      !(
        isPlayer &&
        (this.botBrain.rhythmCue === 'LETOFF' ||
          this.botBrain.rhythmCue === 'HITCH' ||
          this.botBrain.rhythmCue === 'SNATCHED' ||
          this.rhythm.owner === 'player')
      );

    if (defenderCountering) {
      this.camera.updateMatrixWorld(true);
      this.botRig.root.updateMatrixWorld(true);
      this.fpSword.guardAnchor.getWorldPosition(this.currPGuard);
      this.fpSword.tipAnchor.getWorldPosition(this.currPTip);
      this.botRig.getSwordGuardWorldPos(this.currBGuard);
      this.botRig.getSwordTipWorldPos(this.currBTip);

      closestSegmentSegment(
        this.currPGuard,
        this.currPTip,
        this.currBGuard,
        this.currBTip,
        this._contact,
        this._segRes,
      );
      this.lastEdgeDistMeters = this._segRes.dist;
      this.bladesCurrentlyTouching = true;
      this.bladeContactDuration = 0;
      this.bladeSlideSparkAccum = 0;

      this._dirP.subVectors(this.currPTip, this.currPGuard).normalize();
      this._dirB.subVectors(this.currBTip, this.currBGuard).normalize();
      this._cross.crossVectors(this._dirP, this._dirB);
      this.resolvePhysicalBladeContact(
        this._contact,
        this._segRes.s,
        this._segRes.t,
        this._cross.length(),
        10.2,
      );
      return;
    }

    const isStab = attacker.swing.line === 'THRUST';
    const baseDmg = isPlayer ? spec.playerDamage : spec.botDamage;
    const snatchMul =
      isPlayer && (attacker.swing.snatchPowered || this.rhythm.owner === 'player') ? 1.38 : 1.0;
    const dmg = baseDmg * snatchMul;

    defender.hp = Math.max(0, defender.hp - dmg);
    defender.timeSinceDamaged = 0;
    defender.hitFlinch = 1.0;

    // Reset rally touch chain on clean flesh impact
    this.rhythm.rallyTouches = 0;
    this.haptics.triggerLandedCut(dmg, isStab);

    const rightX = Math.cos(attacker.yaw);
    const rightZ = -Math.sin(attacker.yaw);
    const slashDir = this._vC;
    if (attacker.swing.line === 'HIGH_FOREHAND') {
      slashDir.set(-rightX * 0.8 + fx * 0.5, -0.35, -rightZ * 0.8 + fz * 0.5).normalize();
    } else if (attacker.swing.line === 'HIGH_BACKHAND') {
      slashDir.set(rightX * 0.8 + fx * 0.5, -0.3, rightZ * 0.8 + fz * 0.5).normalize();
    } else if (attacker.swing.line === 'LOW_CUT') {
      slashDir.set(-rightX * 0.9 + fx * 0.4, 0.12, -rightZ * 0.9 + fz * 0.4).normalize();
    } else {
      slashDir.set(fx, 0.05, fz).normalize();
    }

    // AMENDMENT 3 — SECTION 4: CLOSE-RANGE HAND SEVER & THE LONG DEATH (SYMMETRIC!)
    // At close quarters (<= 1.94 m), a clean slash landing on a vulnerable wrist/hand
    // (caught mid-pistol-switch, low HP, or snatched close-range cut) CHOPS THE HAND OFF!
    const caughtMidSwitch =
      defender.pistolPhase === 'drawing' || defender.pistolPhase === 'holstering';
    const closeQuarterSlash = !isStab && dist <= 1.94 && defender.severedHand === null;
    const canChopHand =
      closeQuarterSlash &&
      (caughtMidSwitch ||
        defender.hp <= 0 ||
        (defender.hp <= defender.maxHp * 0.44 && Math.random() < 0.72) ||
        (attacker.swing.snatchPowered && defender.hp <= defender.maxHp * 0.65 && Math.random() < 0.55));

    if (canChopHand) {
      const handSide: 'left' | 'right' = defender.pistolDraw01 > 0.2 ? 'left' : 'right';
      if (isPlayer) {
        this.fpBladeBlood = Math.min(1, this.fpBladeBlood + 0.52);
        this.fpSword.setBloodOnBlade(this.fpBladeBlood);
      }
      this.triggerHandSever(isPlayer ? 'bot' : 'player', handSide, slashDir);
      return;
    }

    const hitY = isStab ? 1.24 : attacker.swing.line === 'LOW_CUT' ? 0.76 : 1.46;
    const hitPos = this._vD.set(defender.x, hitY, defender.z);
    this.gore.spawnBloodBurst(hitPos, slashDir, isStab ? 34 : 30, 5.6, true);

    if (isPlayer) {
      this.fpBladeBlood = Math.min(1, this.fpBladeBlood + 0.38);
      this.fpSword.setBloodOnBlade(this.fpBladeBlood);
      this.camShake = 0.34;
      this.armContactShock01 = 0.9;

      if (this.rhythm.owner === 'player' && this.rhythm.playerTempoTimer > 0.62) {
        this.rhythm.playerTempoTimer = 0.62;
      }

      let severed = false;
      const shouldSever =
        !isStab &&
        (defender.hp <= 0
          ? Math.random() < 0.88
          : defender.hp < defender.maxHp * 0.3 && Math.random() < 0.35);

      if (shouldSever) {
        const limb: SeverableLimb =
          attacker.swing.line === 'LOW_CUT'
            ? Math.random() < 0.5
              ? 'LEFT_LEG'
              : 'RIGHT_LEG'
            : defender.hp <= 0 && Math.random() < 0.52
              ? 'HEAD'
              : attacker.swing.line === 'HIGH_FOREHAND'
                ? 'LEFT_ARM'
                : 'RIGHT_ARM';
        severed = this.botRig.severLimb(limb, slashDir, this.gore, this.bot.pistolDraw01 > 0.14);
        if (limb === 'HEAD') defender.hp = 0;
      }

      this.audio.playFleshCut(severed || defender.hp <= 0, isStab);

      if (defender.hp <= 0) {
        const method: DeathMethod = severed
          ? 'sword_dismember'
          : isStab
            ? 'sword_stab'
            : 'sword_slash';
        this.killFighter('bot', method, slashDir.clone().setY(0).multiplyScalar(isStab ? 4.4 : 3.4));
      } else {
        this.bot.vx += fx * 2.6;
        this.bot.vz += fz * 2.6;
      }
    } else {
      this.camShake = 0.44;
      if (defender.hp < 55) this.wasPlayerCritical = true;
      this.audio.playFleshCut(defender.hp <= 0, isStab);
      if (defender.hp <= 0) {
        this.killFighter('player', isStab ? 'sword_stab' : 'sword_slash', new THREE.Vector3());
      }
    }
  }

  /** Builds a physical tumbling severed player gloved hand + dropped weapon for close-range sever */
  private spawnPlayerSeveredPhysics(
    worldPos: THREE.Vector3,
    side: 'left' | 'right',
    hadWeapon: 'sword' | 'pistol' | null,
    impulseDir: THREE.Vector3,
  ): void {
    const sign = side === 'right' ? 1 : -1;
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x20242b, roughness: 0.72, metalness: 0.1 });
    const stumpMat = new THREE.MeshPhysicalMaterial({
      color: 0x4d060c,
      roughness: 0.18,
      clearcoat: 0.9,
    });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd4, metalness: 0.9, roughness: 0.24 });

    // Detached gloved hand with articulated fingers & arterial wrist cross-section
    const handGroup = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.026, 0.082), gloveMat);
    handGroup.add(palm);
    for (let f = 0; f < 4; f++) {
      const fx = (-0.026 + f * 0.017) * sign;
      const fing = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.036, 4, 6), gloveMat);
      fing.rotation.x = Math.PI / 2 + 0.55;
      fing.position.set(fx, -0.014, -0.056);
      handGroup.add(fing);
    }
    const st = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), stumpMat);
    st.scale.set(1, 0.72, 0.45);
    st.position.z = 0.045;
    handGroup.add(st);
    handGroup.position.copy(worldPos);
    this.playerSeveredGroup.add(handGroup);

    const fwdX = -Math.sin(this.player.yaw);
    const fwdZ = -Math.cos(this.player.yaw);
    this.playerSeveredBodies.push({
      mesh: handGroup,
      vel: new THREE.Vector3(
        fwdX * 2.4 + impulseDir.x * 1.4,
        1.9,
        fwdZ * 2.4 + impulseDir.z * 1.4,
      ),
      angVel: new THREE.Vector3(9, -11, 13),
      settled: false,
    });

    if (hadWeapon) {
      const wep = new THREE.Group();
      if (hadWeapon === 'sword') {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.94, 0.008), steelMat);
        blade.position.y = 0.45;
        wep.add(blade);
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.022, 0.03), steelMat);
        wep.add(guard);
        const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.017, 0.22, 8), gloveMat);
        hilt.position.y = -0.12;
        wep.add(hilt);
      } else {
        const slide = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.038, 0.17), gloveMat);
        wep.add(slide);
        const grip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.092, 0.044), stumpMat);
        grip.position.set(0, -0.048, 0.04);
        wep.add(grip);
      }
      wep.position.copy(worldPos).add(new THREE.Vector3(0.06 * sign, 0.02, 0));
      wep.rotation.set(0.5, 0.8, 1.1);
      this.playerSeveredGroup.add(wep);
      this.playerSeveredBodies.push({
        mesh: wep,
        vel: new THREE.Vector3(fwdX * 2.0 + sign * 0.9, 1.4, fwdZ * 2.0),
        angVel: new THREE.Vector3(-8, 10, 9),
        settled: false,
      });
    }
  }

  private updatePlayerSeveredBodies(dt: number): void {
    for (let i = 0; i < this.playerSeveredBodies.length; i++) {
      const pb = this.playerSeveredBodies[i];
      if (pb.settled) continue;
      pb.vel.y -= 13.5 * dt;
      pb.mesh.position.addScaledVector(pb.vel, dt);
      pb.mesh.rotation.x += pb.angVel.x * dt;
      pb.mesh.rotation.y += pb.angVel.y * dt;
      pb.mesh.rotation.z += pb.angVel.z * dt;

      const resolved = this.arena.resolveCircle(pb.mesh.position.x, pb.mesh.position.z, 0.16, this._res);
      if (resolved.hitWall) {
        pb.mesh.position.x = resolved.x;
        pb.mesh.position.z = resolved.z;
        pb.vel.x *= -0.35;
        pb.vel.z *= -0.35;
      }
      if (pb.mesh.position.y <= 0.065) {
        pb.mesh.position.y = 0.065;
        if (Math.abs(pb.vel.y) > 1.1) {
          pb.vel.y = -pb.vel.y * 0.26;
          pb.vel.x *= 0.55;
          pb.vel.z *= 0.55;
          pb.angVel.multiplyScalar(0.5);
          this.gore.spawnFloorPool(pb.mesh.position.x, pb.mesh.position.z, 0.48);
        } else {
          pb.vel.set(0, 0, 0);
          pb.angVel.set(0, 0, 0);
          pb.settled = true;
        }
      }
    }
  }

  /**
   * Close-range physical Hand Sever — crisp immediate lethal finish (no drawn-out Long Death).
   */
  private triggerHandSever(
    victim: 'player' | 'bot',
    handSide: 'left' | 'right',
    slashDir: THREE.Vector3,
  ): void {
    const f = victim === 'player' ? this.player : this.bot;
    if (f.dead) return;

    f.severedHand = handSide;
    f.longDeathTimer = 0;
    f.longDeathArteryAccum = 0;
    f.longDeathPulseAccum = 0;

    if (victim === 'bot') {
      const hadPistol = this.bot.pistolDraw01 > 0.14;
      this.botRig.severLimb(
        handSide === 'right' ? 'RIGHT_HAND' : 'LEFT_HAND',
        slashDir,
        this.gore,
        hadPistol,
      );
    } else {
      const wristPos = new THREE.Vector3();
      this.camera.updateMatrixWorld(true);
      this.hands.severHand(handSide, wristPos);
      const dropped: 'sword' | 'pistol' | null =
        handSide === 'right' ? 'sword' : this.player.pistolDraw01 > 0.14 ? 'pistol' : null;
      if (handSide === 'right') this.fpSword.root.visible = false;
      if (handSide === 'left') this.fpPistol.root.visible = false;
      this.spawnPlayerSeveredPhysics(wristPos, handSide, dropped, slashDir);
      this.gore.spawnBloodBurst(wristPos, slashDir, 38, 5.2, true);
      this.gore.spawnFloorPool(this.player.x, this.player.z, 1.35);
    }

    this.audio.playFleshCut(true, false);
    this.audio.playWeaponDropClatter();
    this.haptics.triggerHandSever();
    this.camShake = 0.44;

    const knockback = slashDir.clone().setY(0);
    if (knockback.lengthSq() > 0.001) knockback.normalize().multiplyScalar(3.4);
    this.killFighter(victim, 'hand_sever', knockback);
  }

  private killFighter(who: 'player' | 'bot', method: DeathMethod, launchVel: THREE.Vector3): void {
    const f = who === 'player' ? this.player : this.bot;
    if (f.dead) return;
    f.dead = true;
    f.hp = 0;
    f.deathMethod = method;
    f.swing.phase = 'IDLE';

    // Dramatic theatrical slow-mo execution beat on the killing blow
    this.killSlowMoTimer = 0.42;
    this.camShake = 0.42;

    if (who === 'bot') {
      this.botRig.triggerDeathPhysics(method, launchVel, this.gore);
      this.playerScore++;
    } else {
      this.botScore++;
    }

    const matchFinished = this.playerScore >= ROUNDS_TO_WIN || this.botScore >= ROUNDS_TO_WIN;
    const winner = who === 'bot' ? 'player' : 'bot';

    const headlines: Record<DeathMethod, { ru: string; en: string }> = {
      sword_slash: { ru: 'ЗАРУБЛЕН КЛИНКОМ', en: 'Killed by a committed slash' },
      sword_stab: { ru: 'ПРОНЗЁН КЛИНКОМ', en: 'Killed by a deep thrust' },
      sword_dismember: { ru: 'РАССЕЧЁН НАЧАСТИ', en: 'Severed under a full-body cut' },
      hand_sever: { ru: 'КИСТЬ ОТСЕЧЕНА', en: 'Hand severed in close quarters' },
      pistol_shot: { ru: 'СРАЖЁН ПУЛЕЙ ПМ', en: 'Killed by Makarov pistol shot' },
      grab_thrust: { ru: 'ДОБИТ В ЗАХВАТЕ', en: 'Finished in close-quarters hold' },
      throw_wall: { ru: 'РАЗБИТ О БЕТОН', en: 'Killed on warehouse wall impact' },
      concede: { ru: 'ПРОТИВНИК СДАЛСЯ', en: 'Opponent conceded and limped out' },
      downed_punch: { ru: 'ДОБИТ НА ПОЛУ', en: 'Finished on the floor' },
    };

    const meta = headlines[method];
    this.roundOutcome = {
      winner,
      method,
      headlineRu: winner === 'player' ? `ПОБЕДА В РАУНДЕ · ${meta.ru}` : `ПОРАЖЕНИЕ · ${meta.ru}`,
      subtitleEn: winner === 'player' ? `Round won — ${meta.en}` : `Round lost — ${meta.en}`,
      roundNumber: this.roundNumber,
      playerScore: this.playerScore,
      botScore: this.botScore,
      matchFinished,
      longestRally: this.bestRallyInRound,
      snatchesLanded: this.rhythm.snatchesThisRound,
    };
    this.roundEndDelay = 1.65;
    this.emitHud();
  }

  // =========================================================================
  // DEFECT #0 FIX — HUMAN FENCER BOT BRAIN (READABLE LET-OFFS & RHYTHM HITCHES!)
  // =========================================================================

  private updateBotAI(dt: number): void {
    if (this.bot.dead || this.player.dead) return;

    if (this.botConceding) {
      this.botConcedeTimer += dt;
      if (this.botConcedeTimer > 1.15) {
        const targetYaw = Math.PI * 0.5;
        this.bot.yaw = THREE.MathUtils.lerp(this.bot.yaw, targetYaw, 1 - Math.exp(-3.5 * dt));
        this.bot.x -= 1.15 * dt;
      } else {
        const dx = this.player.x - this.bot.x;
        const dz = this.player.z - this.bot.z;
        this.bot.yaw = Math.atan2(-dx, -dz);
      }
      if (this.botConcedeTimer >= 3.2 || this.bot.x < -HALL_BOUNDS.halfW + 1.4) {
        this.botConceding = false;
        this.killFighter('bot', 'concede', new THREE.Vector3());
      }
      return;
    }

    if (this.botThrownFlight) {
      this.bot.x += this.botThrownVel.x * dt;
      this.bot.z += this.botThrownVel.z * dt;
      const res = this.arena.resolveCircle(this.bot.x, this.bot.z, BOT_RADIUS, this._res);
      const spd = this.botThrownVel.length();
      if (res.hitWall) {
        this.bot.x = res.x;
        this.bot.z = res.z;
        this.botThrownFlight = false;
        this.audio.playBodyImpact(true);
        this.haptics.triggerBodyImpact(true);
        const wallPt = new THREE.Vector3(this.bot.x, 1.15, this.bot.z);
        const wallDir = new THREE.Vector3(-res.normalX, -0.1, -res.normalZ);
        this.gore.spawnBloodBurst(wallPt, wallDir, 30, 5.0, true);
        if (spd > 6.5) {
          this.killFighter('bot', 'throw_wall', this.botThrownVel.clone().multiplyScalar(0.55));
        } else {
          this.bot.hp = Math.max(0, this.bot.hp - 35);
          this.bot.timeSinceDamaged = 0;
          if (this.bot.hp <= 0) {
            this.killFighter('bot', 'throw_wall', this.botThrownVel.clone().multiplyScalar(0.5));
          }
        }
        return;
      }
      this.botThrownVel.multiplyScalar(Math.exp(-2.1 * dt));
      if (spd < 1.2) this.botThrownFlight = false;
      return;
    }

    if (this.playerGrabbing) {
      const fx = -Math.sin(this.player.yaw);
      const fz = -Math.cos(this.player.yaw);
      const targetX = this.player.x + fx * 0.92;
      const targetZ = this.player.z + fz * 0.92;
      const clamped = this.arena.resolveCircle(targetX, targetZ, BOT_RADIUS, this._res);
      this.bot.x = clamped.x;
      this.bot.z = clamped.z;
      this.bot.yaw = this.player.yaw + Math.PI;
      this.bot.vx = 0;
      this.bot.vz = 0;
      return;
    }

    if (this.botGrabbingPlayer) {
      this.botBrain.botGrabTimer += dt;
      if (this.botBrain.botGrabTimer >= 1.15) {
        this.botGrabbingPlayer = false;
        this.botBrain.botGrabTimer = 0;
        this.botBrain.grabCooldown = 6.5;
        // NPC LAW: standard non-lethal toss ONLY, no head-bash
        const fx = -Math.sin(this.bot.yaw);
        const fz = -Math.cos(this.bot.yaw);
        this.player.vx = fx * 4.2;
        this.player.vz = fz * 4.2;
        this.camShake = 0.25;
        this.audio.playBodyImpact(false);
      }
      return;
    }

    const brain = this.botBrain;
    brain.dodgeCooldown = Math.max(0, brain.dodgeCooldown - dt);
    brain.grabCooldown = Math.max(0, brain.grabCooldown - dt);
    brain.pistolCooldown = Math.max(0, brain.pistolCooldown - dt);
    brain.strafeSwitchTimer -= dt;
    if (brain.strafeSwitchTimer <= 0) {
      brain.strafeDir *= -1;
      brain.strafeSwitchTimer = 1.2 + Math.random() * 1.4;
    }

    const dx = this.player.x - this.bot.x;
    const dz = this.player.z - this.bot.z;
    const dist = Math.hypot(dx, dz);
    const dirX = dx / Math.max(0.001, dist);
    const dirZ = dz / Math.max(0.001, dist);
    const targetYaw = Math.atan2(-dx, -dz);

    let yawDiff = targetYaw - this.bot.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.bot.yaw += yawDiff * Math.min(1, 9.5 * dt);

    if (brain.dodgeTimer > 0) {
      brain.dodgeTimer = Math.max(0, brain.dodgeTimer - dt);
    }

    if (
      this.bot.swing.phase === 'STAGGERED' ||
      this.bot.swing.phase === 'BIND_SLIDE' ||
      this.bot.swing.phase === 'DEFLECT_OPEN'
    ) {
      return;
    }

    // 1. SNATCHED SCRAMBLE: Player owns the rhythm! Bot scrambles off-balance and CAN BE KILLED!
    if (this.rhythm.owner === 'player') {
      brain.mode = 'BOT_SNATCHED_SCRAMBLE';
      brain.rhythmCue = 'SNATCHED';
      // Steps slightly off-balance; only manages a sluggish desperate counter ~35% of the time!
      const radial = THREE.MathUtils.clamp((dist - 1.95) * 2.0, -2.0, 1.4);
      this.bot.vx = THREE.MathUtils.lerp(
        this.bot.vx,
        dirX * radial - dirZ * brain.strafeDir * 1.3,
        5 * dt,
      );
      this.bot.vz = THREE.MathUtils.lerp(
        this.bot.vz,
        dirZ * radial + dirX * brain.strafeDir * 1.3,
        5 * dt,
      );
      return;
    }

    // 2. READABLE HUMAN OPENING #1: LET-OFF (pressure drops, shoulders exhale, beat skips!)
    if (brain.mode === 'BOT_LETOFF') {
      brain.rhythmCue = 'LETOFF';
      brain.letoffTimer -= dt;
      // Holds close fencing measure (1.78 m) with relaxed blade so player can read & snatch!
      const radial = THREE.MathUtils.clamp((dist - 1.78) * 2.2, -1.6, 1.8);
      this.bot.vx = THREE.MathUtils.lerp(
        this.bot.vx,
        dirX * radial - dirZ * brain.strafeDir * 0.65,
        5 * dt,
      );
      this.bot.vz = THREE.MathUtils.lerp(
        this.bot.vz,
        dirZ * radial + dirX * brain.strafeDir * 0.65,
        5 * dt,
      );
      if (brain.letoffTimer <= 0) {
        brain.rhythmCue = 'STEADY';
        brain.beatsSinceOpening = 0;
        pickNextChoreoSequence(brain);
        brain.mode = 'RUN_RHYTHM_PHRASE';
        brain.beatTimer = this.rhythm.beatPeriod * 0.45;
      }
      return;
    }

    // 3. READABLE HUMAN OPENING #2: RHYTHM HITCH (mistimed backswing / off-beat stumble!)
    if (brain.mode === 'BOT_HITCH') {
      brain.rhythmCue = 'HITCH';
      brain.hitchTimer -= dt;
      const radial = THREE.MathUtils.clamp((dist - 1.74) * 2.2, -1.4, 1.6);
      this.bot.vx = THREE.MathUtils.lerp(this.bot.vx, dirX * radial, 5 * dt);
      this.bot.vz = THREE.MathUtils.lerp(this.bot.vz, dirZ * radial, 5 * dt);
      if (brain.hitchTimer <= 0) {
        brain.rhythmCue = 'STEADY';
        brain.beatsSinceOpening = 0;
        brain.mode = 'RUN_RHYTHM_PHRASE';
        brain.beatTimer = this.rhythm.beatPeriod * 0.4;
      }
      return;
    }

    brain.rhythmCue = 'STEADY';

    // Anti-camp Soviet Makarov pistol punish (only if player retreats far across the hall)
    if (
      dist > 6.4 &&
      this.arena.hasLineOfSight(
        this._vA.set(this.bot.x, 1.45, this.bot.z),
        this._vB.set(this.player.x, 1.5, this.player.z),
      )
    ) {
      brain.playerCampTimer += dt;
    } else {
      brain.playerCampTimer = Math.max(0, brain.playerCampTimer - dt * 1.8);
    }

    if (
      brain.playerCampTimer > 1.85 &&
      brain.pistolCooldown <= 0 &&
      this.bot.pistolAmmo > 0 &&
      this.bot.swing.phase === 'IDLE' &&
      this.bot.severedHand !== 'left'
    ) {
      brain.mode = 'PISTOL_PUNISH';
      brain.pistolShotsLeftInBurst = 2;
      brain.pistolCooldown = 6.2;
      brain.playerCampTimer = 0;
      this.botWantsPistol = true;
    }

    if (brain.mode === 'PISTOL_PUNISH') {
      if (
        dist < 3.6 ||
        brain.pistolShotsLeftInBurst <= 0 ||
        this.bot.pistolAmmo <= 0 ||
        this.bot.severedHand === 'left'
      ) {
        // Release pistol -> bot must smoothly re-holster (same 0.32s risk window as player!)
        this.botWantsPistol = false;
        if (this.bot.pistolPhase === 'holstered') {
          brain.mode = 'EN_GARDE_MEASURE';
        }
      } else {
        this.botWantsPistol = true;
        // Bot obeys Pistol Law: can ONLY fire once smooth draw reaches 'ready'!
        if (this.bot.pistolPhase === 'ready' && this.bot.pistolFireCd <= 0) {
          this.firePistol(this.bot, false);
          brain.pistolShotsLeftInBurst--;
          this.bot.pistolFireCd = 0.72;
        }
      }
      const rx = -dirZ * brain.strafeDir;
      const rz = dirX * brain.strafeDir;
      this.bot.vx = THREE.MathUtils.lerp(this.bot.vx, rx * 2.0, 6 * dt);
      this.bot.vz = THREE.MathUtils.lerp(this.bot.vz, rz * 2.0, 6 * dt);
      return;
    }

    this.botWantsPistol = false;
    // Bot lives under the same switch exposure: mid-holster / mid-draw it CANNOT swing or block!
    if (this.bot.pistolPhase !== 'holstered') {
      return;
    }

    // RAZOR-SHARP DUELIST SWORD REFLEX (~0.022–0.048 s) + RECOVERY COUNTER-CANCEL:
    // Whenever the player attacks while the bot is steady, the bot instantly snaps into a crossing
    // steel parry-counter (even cancelling RECOVERY/FOLLOWTHROUGH!) or executes an athletic
    // side-slip / Passata Sotto duck-dodge into an immediate riposte!
    const secondWind = this.bot.hp < this.bot.maxHp * 0.52;
    const playerAttacking =
      this.player.weapon === 'sword' &&
      (this.player.swing.phase === 'WINDUP' || this.player.swing.phase === 'ACTIVE') &&
      dist < 2.85;
    const botCanCounter =
      this.bot.swing.phase === 'IDLE' ||
      this.bot.swing.phase === 'RECOVERY' ||
      this.bot.swing.phase === 'FOLLOWTHROUGH';

    if (playerAttacking && botCanCounter) {
      brain.counterReactTimer -= dt;
      if (brain.counterReactTimer <= 0) {
        brain.counterReactTimer = secondWind
          ? 0.022 + Math.random() * 0.015
          : 0.028 + Math.random() * 0.02;
        brain.pendingRiposteCut = null;
        const roll = Math.random();
        const hitchChance = brain.beatsSinceOpening >= 5 ? 0.12 : 0.0;
        const dodgeChance = brain.dodgeCooldown <= 0 ? (secondWind ? 0.22 : 0.17) : 0.0;

        if (roll < hitchChance) {
          this.enterBotHitch();
        } else if (roll < hitchChance + dodgeChance) {
          // Fast French side-slip or Passata Sotto duck-dodge + instant counter-riposte!
          brain.dodgeSide = Math.random() < 0.5 ? -1 : 1;
          brain.dodgeDuck =
            this.player.swing.line === 'HIGH_FOREHAND' ||
            this.player.swing.line === 'HIGH_BACKHAND';
          brain.dodgeTimer = 0.16;
          brain.dodgeCooldown = secondWind ? 1.05 : 1.35;
          this.bot.vx = -dirZ * brain.dodgeSide * 10.2;
          this.bot.vz = dirX * brain.dodgeSide * 10.2;
          brain.pendingRiposteCut = getCounterLineForIncoming(this.player.swing.line, false);
          brain.riposteDelayTimer = 0.055;
          this.audio.playFootstep(true);
        } else {
          // Razor-fast crossing counterattack that physically meets the player's steel in 3D!
          const answerCut = getCounterLineForIncoming(this.player.swing.line, false);
          this.beginSwordSwing(this.bot, answerCut, false, false, true);
        }
      }
      return;
    } else {
      brain.counterReactTimer = Math.min(0.028, brain.counterReactTimer + dt * 1.8);
    }

    // FLOWING RIPOSTE RIGHT OUT OF STEEL BINDS & DEFLECTIONS — sustains 10–20+ touch rallies!
    if (brain.pendingRiposteCut && this.bot.swing.phase === 'IDLE') {
      const radial = THREE.MathUtils.clamp((dist - 1.62) * 4.4, -1.8, 5.8);
      this.bot.vx = THREE.MathUtils.lerp(
        this.bot.vx,
        dirX * radial - dirZ * brain.strafeDir * 2.2,
        10.5 * dt,
      );
      this.bot.vz = THREE.MathUtils.lerp(
        this.bot.vz,
        dirZ * radial + dirX * brain.strafeDir * 2.2,
        10.5 * dt,
      );
      brain.riposteDelayTimer -= dt;
      if (brain.riposteDelayTimer <= 0 && dist < 2.85) {
        const riposte = brain.pendingRiposteCut;
        brain.pendingRiposteCut = null;
        this.rhythm.owner = 'bot';
        this.beginSwordSwing(this.bot, riposte, true, false, false);
      }
      return;
    }

    // RUN_RHYTHM_PHRASE: Fencing steadily on the shared human beat, with earned openings!
    if (brain.mode === 'RUN_RHYTHM_PHRASE') {
      const seq = brain.activeSequence;
      const beat = seq.beats[brain.beatIndex];

      if (!beat) {
        // End of phrase -> clear human LET-OFF opening!
        this.enterBotLetoff();
        return;
      }

      // Close authentic steel-crossing measure (1.58–1.72 m) so both blades physically meet!
      const targetRange = Math.max(1.56, beat.idealRange - 0.14);
      const radial = THREE.MathUtils.clamp((dist - targetRange) * 4.5, -1.8, 5.8);
      this.bot.vx = THREE.MathUtils.lerp(
        this.bot.vx,
        dirX * radial - dirZ * brain.strafeDir * 1.55,
        10.0 * dt,
      );
      this.bot.vz = THREE.MathUtils.lerp(
        this.bot.vz,
        dirZ * radial + dirX * brain.strafeDir * 1.55,
        10.0 * dt,
      );

      if (this.bot.swing.phase === 'IDLE') {
        brain.beatTimer -= dt;
        if (brain.beatTimer <= 0 && dist <= targetRange + 0.72) {
          // Earned human rhythm hitch on scripted hitch beats or after 7–8 steady exchanges
          const phraseHitchCap = secondWind ? 8 : 7;
          if (beat.hitch || brain.beatsSinceOpening >= phraseHitchCap) {
            brain.beatIndex++;
            this.enterBotHitch();
            return;
          }

          this.rhythm.owner = 'bot';
          this.beginSwordSwing(this.bot, beat.cut, brain.beatIndex > 0, false, false);
          brain.beatIndex++;
          brain.beatsSinceOpening++;
          brain.beatTimer = this.rhythm.beatPeriod * beat.beatFraction;
        }
      }
      return;
    }

    // EN_GARDE_MEASURE: step cleanly into steel-crossing measure (1.64 m) and begin rhythm phrase!
    const targetDist = 1.64;
    const radial = THREE.MathUtils.clamp((dist - targetDist) * 3.8, -1.8, 5.4);
    const strafeX = -dirZ * brain.strafeDir * 2.15;
    const strafeZ = dirX * brain.strafeDir * 2.15;
    this.bot.vx = THREE.MathUtils.lerp(this.bot.vx, dirX * radial + strafeX, 8.6 * dt);
    this.bot.vz = THREE.MathUtils.lerp(this.bot.vz, dirZ * radial + strafeZ, 8.6 * dt);

    brain.beatTimer -= dt;
    if (brain.beatTimer <= 0 && dist < 2.65) {
      pickNextChoreoSequence(brain);
      brain.mode = 'RUN_RHYTHM_PHRASE';
      brain.beatIndex = 0;
      brain.beatTimer = 0.08;
    }
  }

  private enterBotLetoff(): void {
    this.botBrain.mode = 'BOT_LETOFF';
    this.botBrain.rhythmCue = 'LETOFF';
    this.botBrain.letoffTimer = 0.6;
    this.botBrain.beatsSinceOpening = 0;
    this.botBrain.pendingRiposteCut = null;
    this.audio.playBotFalterCue(false);
    this.haptics.triggerBotFalterCue();
  }

  private enterBotHitch(): void {
    this.botBrain.mode = 'BOT_HITCH';
    this.botBrain.rhythmCue = 'HITCH';
    this.botBrain.hitchTimer = 0.56;
    this.botBrain.beatsSinceOpening = 0;
    this.botBrain.pendingRiposteCut = null;
    this.bot.swing.phase = 'HITCH_STUMBLE';
    this.bot.swing.timer = 0;
    this.bot.swing.phaseDuration = 0.54;
    this.audio.playBotFalterCue(true);
    this.haptics.triggerBotFalterCue();
  }

  // =========================================================================
  // FIRST-PERSON VIEWMODEL KINEMATICS + LIVING IK ARMS (DEFECT #2 FIX!)
  // =========================================================================

  private updateFirstPersonViewmodel(dt: number): void {
    const tierSpec = getRallyTierSpec(this.rhythm.rallyTouches);
    const tier = tierSpec.tier;

    // PISTOL LAW: Put the sword completely away while drawing/shooting the Makarov PM,
    // and bring it IMMEDIATELY back into En Garde the instant LT is released!
    const pDraw = this.player.pistolDraw01;
    this.fpSword.root.visible = this.player.severedHand !== 'right' && pDraw < 0.35;
    const showPistol =
      pDraw > 0.14 && this.player.severedHand !== 'left' && !this.playerGrabbing;
    this.fpPistol.root.visible = showPistol;

    if (showPistol) {
      const rec = this.player.pistolRecoil;
      this.fpPistol.setSlideOffset(rec);
      this.fpPistol.setTriggerPull(this.lmbDown && this.player.pistolPhase === 'ready' ? 1 : 0);
      this.fpPistol.updateAmmoLeds(
        this.player.pistolAmmo,
        PISTOL_MAX_AMMO,
        this.player.reloading,
        this.elapsed,
      );
      if (this.player.reloading) {
        const rp = 1 - this.player.reloadTimer / 1.25;
        const magOut = rp < 0.55 ? Math.sin((rp / 0.55) * Math.PI) * 0.15 : 0;
        this.fpPistol.setMagDrop(magOut);
        if (rp > 0.65) {
          this.fpPistol.setSlideOffset(Math.sin(((rp - 0.65) / 0.35) * Math.PI));
        }
      } else {
        this.fpPistol.setMagDrop(0);
      }
    }

    const speed = Math.hypot(this.player.vx, this.player.vz);
    const bob = Math.sin(this.elapsed * 8.2) * Math.min(1, speed / 4.2) * 0.011;
    const breathY = Math.sin(this.elapsed * 2.0) * 0.0045;
    const breathX = Math.cos(this.elapsed * 1.4) * 0.0035;
    const snatch01 = THREE.MathUtils.clamp(this.rhythm.snatchSurgeTimer / 0.58, 0, 1);

    let shX = 0.14 + breathX;
    let shY = -0.18 + breathY + bob;
    let shZ = -0.48 + this.camJoltZ - snatch01 * 0.06;
    let shRotX = -0.52;
    let shRotY = -0.12;
    let shRotZ = -0.08;

    let wpRotX = 0.0;
    let wpRotY = 0.0;
    let wpRotZ = 0.0;
    let peakSpeed01 = 0;

    const sw = this.player.swing;
    const phaseT = THREE.MathUtils.clamp(sw.timer / Math.max(0.01, sw.phaseDuration), 0, 1);

    if (this.playerGrabbing) {
      const thrustCurve = Math.sin(this.grabThrustAnim * Math.PI);
      shX = 0.06;
      shY = -0.16 + breathY;
      shZ = -0.36;
      shRotX = -0.1;
      shRotY = 0.0;
      shRotZ = 0.0;
      this.fpSword.root.position.set(
        0.18 - thrustCurve * 0.14,
        -0.14 + thrustCurve * 0.1,
        -0.04 - thrustCurve * 0.42,
      );
      this.fpSword.root.rotation.set(-1.35 - thrustCurve * 0.22, -0.12, -0.35);
    } else {
      // FRENCH FENCING SWORD ENGINE — blade held UP in the live crossing plane (never sitting low!)
      this.fpSword.root.position.set(0.012, -0.02, -0.015);
      this.fpSword.root.rotation.set(0, 0, 0);

      if (sw.phase === 'BIND_SLIDE') {
        // 4 COMPLEX CORPS-A-CORPS BIND CHOREOGRAPHIES right across center eye-line!
        const slideDir = sw.contactSide >= 0 ? 1 : -1;
        const grind = Math.sin(this.elapsed * 58) * 0.014;
        const style = this.clashVariant;
        if (style === 1) {
          // ENVELOPMENT SPIN (360° French envelopment around the locked enemy blade!)
          const spinAng = phaseT * Math.PI * 2;
          shX = Math.cos(spinAng) * 0.16 * slideDir + grind;
          shY = -0.1 + Math.sin(spinAng) * 0.12;
          shZ = -0.62 + Math.sin(phaseT * Math.PI) * 0.09;
          shRotX = -0.68 - Math.sin(phaseT * Math.PI) * 0.28;
          shRotY = Math.sin(spinAng) * 0.45 * slideDir;
          shRotZ = -0.45 * slideDir + Math.sin(spinAng) * 0.72;
          wpRotZ = Math.sin(spinAng) * 0.58 * slideDir;
          peakSpeed01 = Math.sin(phaseT * Math.PI) * 0.85;
        } else if (style === 2) {
          // HIGH CROWN PARRY (overhead steel lock driving down into an explosive break!)
          shX = THREE.MathUtils.lerp(-0.08 * slideDir, 0.16 * slideDir, phaseT) + grind;
          shY = THREE.MathUtils.lerp(0.06, -0.06, phaseT);
          shZ = -0.56 + Math.sin(phaseT * Math.PI) * 0.08;
          shRotX = -0.32 + Math.sin(phaseT * Math.PI) * 0.2;
          shRotY = THREE.MathUtils.lerp(0.28 * slideDir, -0.36 * slideDir, phaseT);
          shRotZ = THREE.MathUtils.lerp(-1.12 * slideDir, -0.42 * slideDir, phaseT);
          wpRotZ = -0.52 * slideDir;
        } else if (style === 3) {
          // GLISSADE SLIDE (razor-edge lunge slide straight down his forte toward his throat!)
          const thrustSlide = Math.sin(phaseT * Math.PI * 0.85);
          shX = THREE.MathUtils.lerp(0.14 * slideDir, -0.06 * slideDir, phaseT) + grind;
          shY = THREE.MathUtils.lerp(-0.14, -0.08, phaseT);
          shZ = -0.52 - thrustSlide * 0.28;
          shRotX = -0.94 - thrustSlide * 0.36;
          shRotY = THREE.MathUtils.lerp(-0.24 * slideDir, 0.22 * slideDir, phaseT);
          shRotZ = THREE.MathUtils.lerp(0.46 * slideDir, -0.32 * slideDir, phaseT);
          wpRotX = -0.28 * thrustSlide;
          wpRotZ = -0.24 * slideDir;
        } else {
          // CROSS-LOCK GRIND (classic heavy hilt-to-hilt steel push & twist!)
          shX = THREE.MathUtils.lerp(-0.16 * slideDir, 0.22 * slideDir, phaseT) + grind;
          shY = THREE.MathUtils.lerp(-0.06, -0.17, phaseT);
          shZ = -0.58 + Math.sin(phaseT * Math.PI) * 0.08;
          shRotX = -0.58 + Math.sin(phaseT * Math.PI) * 0.26;
          shRotY = THREE.MathUtils.lerp(0.48 * slideDir, -0.42 * slideDir, phaseT);
          shRotZ = THREE.MathUtils.lerp(-0.84 * slideDir, 0.64 * slideDir, phaseT);
          wpRotZ = -0.48 * slideDir + Math.sin(phaseT * Math.PI) * 0.26 * slideDir;
        }
      } else if (sw.phase === 'DEFLECT_OPEN') {
        // HALF-SPIN VOLTE / PRISE DE FER WHIP-DEFLECT FLOURISH!
        const beat = Math.sin(phaseT * Math.PI);
        const dir = sw.contactSide >= 0 ? 1 : -1;
        const volteWhip = this.clashVariant === 4 ? Math.sin(phaseT * Math.PI * 2) * 0.44 : 0;
        shX = 0.06 + 0.3 * dir * beat;
        shY = -0.11 + 0.11 * beat;
        shZ = -0.58 - 0.18 * beat;
        shRotX = -0.78 - 0.34 * beat;
        shRotY = -0.72 * dir * beat;
        shRotZ = 0.78 * dir * beat + volteWhip;
        wpRotZ = 0.44 * dir * beat + volteWhip * 0.5;
        peakSpeed01 = beat * 0.92;
      } else if (sw.phase === 'STAGGERED') {
        const st = 1 - phaseT;
        shX = 0.28 * st + 0.12;
        shY = -0.14;
        shZ = -0.38;
        shRotY = -0.62 * st;
        shRotZ = -0.78 * st;
      } else if (sw.phase !== 'IDLE') {
        // POWERFUL COMMITTED SWINGS + AMENDMENT 3 UNIQUE CUT VARIATION (never the same swipe twice!)
        const cv = sw.cutVar;
        const easeCut =
          phaseT < 0.34
            ? Math.pow(phaseT / 0.34, 2.2) * 0.38
            : 0.38 + (1 - Math.pow((1 - phaseT) / 0.66, 3.2)) * 0.62;
        let arcS = 0;
        if (sw.phase === 'WINDUP') {
          arcS = -Math.sin(phaseT * Math.PI * 0.5) * 1.2;
        } else if (sw.phase === 'ACTIVE') {
          arcS = THREE.MathUtils.lerp(-1.2, 1.18, easeCut);
          peakSpeed01 = Math.pow(Math.sin(phaseT * Math.PI), 0.6);
        } else if (sw.phase === 'FOLLOWTHROUGH') {
          arcS = 1.18 + (1 - (1 - phaseT) * (1 - phaseT)) * (0.36 + cv.followCurl * 0.14);
          peakSpeed01 = (1 - phaseT) * 0.56;
        } else {
          arcS = THREE.MathUtils.lerp(1.54 + cv.followCurl * 0.14, 0, phaseT * phaseT);
        }

        const u = (arcS + 1.2) / 2.38;
        const spread = cv.arcSpread;
        const degage =
          sw.phase === 'WINDUP' ? Math.sin(phaseT * Math.PI) * tierSpec.disengageAmp * 0.24 : 0;
        const moulinet =
          sw.phase === 'WINDUP' ? Math.sin(phaseT * Math.PI * 2) * tierSpec.flourishAmp * 0.68 : 0;
        const followLift =
          sw.phase === 'FOLLOWTHROUGH' || sw.phase === 'RECOVERY'
            ? cv.followCurl * 0.16 * Math.sin(THREE.MathUtils.clamp(u - 0.7, 0, 1) * Math.PI)
            : 0;

        // Forward-projected high-velocity arcs modulated uniquely by cv (entryAngle, heightOffset, arcSpread, wristRoll, depthReach)
        if (sw.line === 'HIGH_FOREHAND') {
          shX = THREE.MathUtils.lerp(0.52 * spread, -0.52 * spread, u);
          shY = THREE.MathUtils.lerp(0.12, -0.32, u) + cv.heightOffset - degage + followLift;
          shZ = -0.52 - Math.sin(THREE.MathUtils.clamp(u, 0, 1) * Math.PI) * (0.44 + cv.depthReach);
          shRotX = THREE.MathUtils.lerp(-0.2, -1.5, u) + cv.entryAngle * 0.45;
          shRotY = THREE.MathUtils.lerp(-1.06 * spread, 1.3 * spread, u);
          shRotZ = THREE.MathUtils.lerp(-0.88, 1.48, u) + cv.entryAngle + moulinet;
          wpRotX = THREE.MathUtils.lerp(0.32, -0.68, u) + cv.followCurl * 0.18;
          wpRotZ = cv.wristRoll + moulinet * 0.56;
        } else if (sw.line === 'HIGH_BACKHAND') {
          shX = THREE.MathUtils.lerp(-0.52 * spread, 0.52 * spread, u);
          shY = THREE.MathUtils.lerp(0.1, -0.3, u) + cv.heightOffset - degage + followLift;
          shZ = -0.52 - Math.sin(THREE.MathUtils.clamp(u, 0, 1) * Math.PI) * (0.44 + cv.depthReach);
          shRotX = THREE.MathUtils.lerp(-0.22, -1.48, u) - cv.entryAngle * 0.4;
          shRotY = THREE.MathUtils.lerp(1.08 * spread, -1.3 * spread, u);
          shRotZ = THREE.MathUtils.lerp(0.92, -1.48, u) - cv.entryAngle - moulinet;
          wpRotX = THREE.MathUtils.lerp(0.32, -0.66, u) + cv.followCurl * 0.18;
          wpRotZ = cv.wristRoll - moulinet * 0.56;
        } else if (sw.line === 'LOW_CUT') {
          shX = THREE.MathUtils.lerp(0.54 * spread, -0.54 * spread, u);
          shY = THREE.MathUtils.lerp(-0.3, -0.08, u) + cv.heightOffset * 0.85 + followLift;
          shZ = -0.48 - Math.sin(THREE.MathUtils.clamp(u, 0, 1) * Math.PI) * (0.42 + cv.depthReach);
          shRotX = THREE.MathUtils.lerp(-0.52, -1.02, u) + cv.entryAngle * 0.35;
          shRotY = THREE.MathUtils.lerp(-1.14 * spread, 1.36 * spread, u);
          shRotZ = THREE.MathUtils.lerp(-1.36, 1.44, u) + cv.entryAngle * 0.9 + moulinet * 0.6;
          wpRotX = THREE.MathUtils.lerp(0.16, -0.62, u);
          wpRotZ = cv.wristRoll;
        } else {
          // EXPLOSIVE LETHAL STAB / THRUST (French Fente with unique spiral pronation!)
          const lunge = THREE.MathUtils.clamp(u, 0, 1.28);
          shX = THREE.MathUtils.lerp(0.18, -0.03, lunge) + cv.entryAngle * 0.12 + degage * 0.3;
          shY = THREE.MathUtils.lerp(-0.18, -0.06, lunge) + cv.heightOffset * 0.85;
          shZ = THREE.MathUtils.lerp(-0.3, -1.04 - cv.depthReach * 1.1, lunge);
          shRotX = THREE.MathUtils.lerp(-0.92, -1.62, lunge);
          shRotY = THREE.MathUtils.lerp(-0.14, 0.05, lunge) + cv.entryAngle * 0.18;
          shRotZ = THREE.MathUtils.lerp(-0.2, 0.1, lunge) + cv.wristRoll * 0.9 + moulinet * 0.34;
          wpRotX = THREE.MathUtils.lerp(0.12, -0.34, lunge);
          wpRotZ = cv.wristRoll * 0.7;
        }
      } else {
        // Living French En Garde: steel held HIGH & FORWARD in the shared crossing line!
        const enGardePulse =
          Math.sin(this.elapsed * (2.6 + tier * 0.35)) * 0.008 + this.rhythmPulse01 * 0.012;
        const snatchDrive = this.rhythm.owner === 'player' ? -0.06 : 0;
        if (this.selectedCutLine === 'HIGH_FOREHAND') {
          shX = 0.16;
          shY = -0.14 + enGardePulse;
          shZ = -0.52 + snatchDrive;
          shRotX = -0.78;
          shRotY = -0.12;
          shRotZ = -0.1;
        } else if (this.selectedCutLine === 'HIGH_BACKHAND') {
          shX = -0.12;
          shY = -0.14 + enGardePulse;
          shZ = -0.52 + snatchDrive;
          shRotX = -0.78;
          shRotY = 0.2;
          shRotZ = 0.22;
        } else {
          shX = 0.14;
          shY = -0.2 + enGardePulse;
          shZ = -0.5 + snatchDrive;
          shRotX = -0.92;
          shRotY = -0.18;
          shRotZ = -0.36;
        }
      }

      // While LT is held (pDraw > 0), tuck the right arm & sword cleanly down/away out of the sightline!
      if (pDraw > 0.01) {
        shX += pDraw * 0.28;
        shY -= pDraw * 0.44;
        shZ += pDraw * 0.14;
        shRotX -= pDraw * 0.85;
        shRotY -= pDraw * 0.24;
        shRotZ -= pDraw * 0.32;
      }

      // Athletic slip-dodge guard tuck while slipping past enemy steel
      if (this.dodgeActiveTimer > 0 && sw.phase === 'IDLE') {
        const d01 = Math.sin((1 - this.dodgeActiveTimer / Math.max(0.01, this.dodgeDuration)) * Math.PI);
        shY -= d01 * (this.dodgeDuckActive ? 0.09 : 0.045);
        shZ += d01 * 0.08;
        shRotZ += Math.sign(this.dodgeRollTarget || 1) * d01 * 0.42;
      }
    }

    const isSwiftViewPhase =
      sw.phase === 'ACTIVE' || sw.phase === 'BIND_SLIDE' || sw.phase === 'DEFLECT_OPEN';
    const dampRate = (isSwiftViewPhase ? 56 : 44) + (tier - 1) * 11;
    const sp = this.hands.shoulderPivot;
    // Instant snap-back when LT is released so sword returns from stowed Y immediately with zero lag!
    const returningFromStow = pDraw === 0 && sp.position.y < -0.34;
    const k = returningFromStow ? 1 : 1 - Math.exp(-dampRate * dt);
    sp.position.x = THREE.MathUtils.lerp(sp.position.x, shX, k);
    sp.position.y = THREE.MathUtils.lerp(sp.position.y, shY, k);
    sp.position.z = THREE.MathUtils.lerp(sp.position.z, shZ, k);
    sp.rotation.x = THREE.MathUtils.lerp(sp.rotation.x, shRotX, k);
    sp.rotation.y = THREE.MathUtils.lerp(sp.rotation.y, shRotY, k);
    sp.rotation.z = THREE.MathUtils.lerp(sp.rotation.z, shRotZ, k);

    const wp = this.hands.weaponPivot;
    wp.rotation.x = THREE.MathUtils.lerp(wp.rotation.x, wpRotX, k);
    wp.rotation.y = THREE.MathUtils.lerp(wp.rotation.y, wpRotY, k);
    wp.rotation.z = THREE.MathUtils.lerp(wp.rotation.z, wpRotZ, k);

    // Pose active articulated Hands Engine (off-hand pistol smoothly driven via pistolDraw01!)
    const handMode: 'sword' | 'pistol' | 'grab' | 'reload' = this.playerGrabbing
      ? 'grab'
      : this.player.reloading
        ? 'reload'
        : 'sword';

    const rallyDodge01 =
      this.dodgeActiveTimer > 0
        ? Math.sin((1 - this.dodgeActiveTimer / Math.max(0.01, this.dodgeDuration)) * Math.PI)
        : 0;

    this._handParams.grabReach01 = this.playerGrabbing ? 1 : 0;
    this._handParams.triggerPull = this.lmbDown && this.player.pistolPhase === 'ready' ? 1 : 0;
    this._handParams.reloadPhase01 = this.player.reloading
      ? 1 - this.player.reloadTimer / 1.25
      : 0;
    this._handParams.punchPhase01 = this.downedPunchAnim;
    this._handParams.kickType = this.kickType;
    this._handParams.kickPhase01 = this.kickType === 'none' ? 0 : this.kickTimer / 0.34;
    this._handParams.swingPhase = sw.phase;
    this._handParams.swingPhaseT = phaseT;
    this._handParams.swingLine = sw.line;
    this._handParams.contactShock01 = this.armContactShock01;
    this._handParams.bindTension01 = this.bindTension01;
    this._handParams.snatchSurge01 = snatch01;
    this._handParams.rhythmPulse01 = this.rhythmPulse01;
    this._handParams.clashStyle = this.clashVariant;
    this._handParams.rallyDodge01 = rallyDodge01;
    this._handParams.pistolDraw01 = pDraw;
    this._handParams.pistolRecoil = this.player.pistolRecoil;
    this._handParams.reSeat01 = this.reSeatTimer > 0 ? Math.min(1, this.reSeatTimer / 0.24) : 0;
    this._handParams.cutVar = sw.cutVar;
    this._handParams.longDeathPhase01 = 0;
    this._handParams.severedSide = this.player.severedHand;

    this.hands.setPoseMode(handMode, dt, this.elapsed, this._handParams);
    this.hands.updateArmIK(this.elapsed, this._handParams);

    // Peak-velocity-only WHISPER BLUR (never a whole-swing smear!)
    this.camera.updateMatrixWorld(true);
    this.fpSword.tipAnchor.getWorldPosition(this._vA);
    this.fpSword.midAnchor.getWorldPosition(this._vB);

    const whisperBlur =
      peakSpeed01 > tierSpec.blurThreshold01
        ? ((peakSpeed01 - tierSpec.blurThreshold01) / (1 - tierSpec.blurThreshold01)) *
          tierSpec.blurMaxOpacity
        : 0;
    this.fpSword.setSlashTrail(whisperBlur * 1.35);

    for (let i = this.bladeTrailHistory.length - 1; i > 0; i--) {
      this.bladeTrailHistory[i].tip.copy(this.bladeTrailHistory[i - 1].tip);
      this.bladeTrailHistory[i].mid.copy(this.bladeTrailHistory[i - 1].mid);
    }
    this.bladeTrailHistory[0].tip.copy(this._vA);
    this.bladeTrailHistory[0].mid.copy(this._vB);

    if (whisperBlur > 0.015) {
      this.bladeArcRibbon.visible = true;
      this.bladeArcMat.opacity = whisperBlur;
      const pos = this.bladeArcPositions;
      for (let i = 0; i < this.bladeTrailHistory.length; i++) {
        const h = this.bladeTrailHistory[i];
        const base = i * 6;
        pos[base] = h.tip.x;
        pos[base + 1] = h.tip.y;
        pos[base + 2] = h.tip.z;
        pos[base + 3] = h.mid.x;
        pos[base + 4] = h.mid.y;
        pos[base + 5] = h.mid.z;
      }
      (this.bladeArcRibbon.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    } else {
      this.bladeArcRibbon.visible = false;
      this.bladeArcMat.opacity = 0;
    }
  }

  // =========================================================================
  // MAIN SIMULATION STEP & RENDER LOOP
  // =========================================================================

  private stepSimulation(rawDt: number): void {
    const clampedRaw = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += clampedRaw;
    this.arena.update(this.elapsed);

    if (this.screen === 'title') {
      const ang = this.elapsed * 0.16;
      this.camera.position.set(
        Math.sin(ang) * 5.4,
        1.82 + Math.sin(this.elapsed * 0.5) * 0.08,
        Math.cos(ang) * 5.4,
      );
      this.camera.lookAt(0, 1.25, -1.2);
      this.botRig.updatePose(
        {
          dt: clampedRaw,
          elapsed: this.elapsed,
          moveSpeed: 0,
          strafeVel: 0,
          weapon: 'sword',
          swingLine: 'HIGH_FOREHAND',
          swingPhase: 'IDLE',
          swingPhaseT: 0,
          rallyTier: 1,
          rhythmCue: 'STEADY',
          contactSide: 1,
          blocking: false,
          guardLine: null,
          dodgingSide: 0,
          dodgeT: 0,
          pistolRecoil: 0,
          hitFlinch: 0,
          heldByPlayer: false,
          heldFlinch: 0,
          conceding: false,
          concedeTime: 0,
          downed: false,
          dead: false,
          deathMethod: null,
          deathVel: this.botThrownVel,
        },
        this.arena,
        this.gore,
      );
      return;
    }

    // Theatrical slow-mo beats: killing execution > Prise de Fer snatch > swift dodge dilation!
    if (this.killSlowMoTimer > 0) {
      this.killSlowMoTimer = Math.max(0, this.killSlowMoTimer - clampedRaw);
    }
    if (this.snatchSlowMoTimer > 0) {
      this.snatchSlowMoTimer = Math.max(0, this.snatchSlowMoTimer - clampedRaw);
    }
    if (this.dodgeActiveTimer > 0) {
      this.dodgeActiveTimer = Math.max(0, this.dodgeActiveTimer - clampedRaw);
    }

    // Auto-fire seamless lunging counter-riposte out of an attack-button triggered rally slip-dodge!
    if (this.rallyAutoRiposteLine && !this.player.dead && this.screen === 'fighting') {
      this.rallyAutoRiposteTimer -= clampedRaw;
      if (this.rallyAutoRiposteTimer <= 0) {
        const riposteLine = this.rallyAutoRiposteLine;
        this.rallyAutoRiposteLine = null;
        if (this.player.pistolPhase === 'holstered' && !this.playerGrabbing) {
          this.beginSwordSwing(this.player, riposteLine, true, this.rhythm.owner === 'player', true);
          const fx = -Math.sin(this.player.yaw);
          const fz = -Math.cos(this.player.yaw);
          this.player.vx += fx * 3.8;
          this.player.vz += fz * 3.8;
        }
      }
    }

    if (this.killSlowMoTimer > 0) {
      this.timeScale = 0.28;
    } else if (this.snatchSlowMoTimer > 0) {
      this.timeScale = 0.36;
    } else if (this.dodgeActiveTimer > 0) {
      this.timeScale = this.dodgeTriggeredByRally ? 0.54 : 0.46;
    } else {
      this.timeScale = 1.0;
    }

    // Exponential decay of dynamic molten clash PointLight
    if (this.clashLightIntensity > 0.02) {
      this.clashLightIntensity *= Math.exp(-10.5 * clampedRaw);
      this.clashLight.intensity = this.clashLightIntensity;
    } else {
      this.clashLightIntensity = 0;
      this.clashLight.intensity = 0;
    }

    this.dodgeCooldownTimer = Math.max(0, this.dodgeCooldownTimer - clampedRaw);
    this.camShake = Math.max(0, this.camShake - clampedRaw * 3.0);
    this.camJoltZ = THREE.MathUtils.lerp(this.camJoltZ, 0, 1 - Math.exp(-16 * clampedRaw));
    this.armContactShock01 = Math.max(0, this.armContactShock01 - clampedRaw * 4.5);
    this.bindTension01 = Math.max(0, this.bindTension01 - clampedRaw * 3.2);
    this.rhythmPulse01 = Math.max(0, this.rhythmPulse01 - clampedRaw * 3.8);
    this.reSeatTimer = Math.max(0, this.reSeatTimer - clampedRaw);
    this.grabThrustAnim = Math.max(0, this.grabThrustAnim - clampedRaw * 4.8);
    this.grabFlinch = Math.max(0, this.grabFlinch - clampedRaw * 3.6);
    this.downedPunchAnim = Math.max(0, this.downedPunchAnim - clampedRaw * 3.8);

    const dt = clampedRaw * this.timeScale;

    // ORGANIC COMBAT HEALTH REGENERATION (active fencing rallies accelerate adrenaline recovery!)
    if (this.screen === 'fighting') {
      // Player health regeneration
      if (!this.player.dead) {
        this.player.timeSinceDamaged += dt;
        const activeRallyBoost =
          this.rhythm.rallyTouches >= 2 || this.rhythm.owner === 'player';
        const regenDelay = activeRallyBoost ? 1.5 : 2.8;
        if (this.player.hp < this.player.maxHp && this.player.timeSinceDamaged >= regenDelay) {
          const prevHp = this.player.hp;
          const regenRate = activeRallyBoost ? 12.5 : 7.5;
          this.player.hp = Math.min(this.player.maxHp, this.player.hp + regenRate * dt);
          this.player.regenerating = true;
          if (this.wasPlayerCritical && prevHp < 55 && this.player.hp >= 55) {
            this.wasPlayerCritical = false;
            this.audio.playBreathRecovery();
          }
        } else {
          this.player.regenerating = false;
        }
      } else {
        this.player.regenerating = false;
      }

      // Opponent health regeneration if player stays passive/unengaged
      if (!this.bot.dead && !this.playerGrabbing && !this.botConceding) {
        this.bot.timeSinceDamaged += dt;
        if (this.bot.hp < this.bot.maxHp && this.bot.timeSinceDamaged >= 4.5) {
          this.bot.hp = Math.min(this.bot.maxHp, this.bot.hp + 4.5 * dt);
          this.bot.regenerating = true;
        } else {
          this.bot.regenerating = false;
        }
      } else {
        this.bot.regenerating = false;
      }
    }

    // Shared fencing tempo clock — subtle organic pulse felt in hands & audio!
    if (this.screen === 'fighting' && !this.player.dead && !this.bot.dead) {
      this.rhythm.beatClock += dt;
      if (this.rhythm.beatClock >= this.rhythm.beatPeriod) {
        this.rhythm.beatClock -= this.rhythm.beatPeriod;
        this.rhythmPulse01 = 1.0;
        const dist = Math.hypot(this.bot.x - this.player.x, this.bot.z - this.player.z);
        if (dist < 4.2) {
          this.audio.playRhythmBeat(this.rhythm.owner === 'player', this.rhythm.owner === 'player' ? 0.65 : 0.35);
          if (this.rhythm.owner === 'player') {
            this.haptics.triggerRhythmBeat(0.3);
          }
        }
      }

      if (this.rhythm.snatchSurgeTimer > 0) {
        this.rhythm.snatchSurgeTimer = Math.max(0, this.rhythm.snatchSurgeTimer - clampedRaw);
      }
      if (this.rhythm.owner === 'player') {
        this.rhythm.playerTempoTimer -= dt;
        if (this.rhythm.playerTempoTimer <= 0) {
          this.rhythm.owner = 'neutral';
          this.botBrain.mode = 'EN_GARDE_MEASURE';
          this.botBrain.rhythmCue = 'STEADY';
          this.botBrain.beatTimer = 0.45;
        }
      }
    }

    if (this.roundOutcome && this.screen === 'fighting') {
      this.roundEndDelay -= clampedRaw;
      if (this.roundEndDelay <= 0) {
        this.screen = this.roundOutcome.matchFinished ? 'match_end' : 'round_end';
        try {
          if (document.pointerLockElement) document.exitPointerLock?.();
        } catch {
          // ignore
        }
        this.emitHud();
      }
    }

    const padMove = this.pollGamepad(clampedRaw);
    if (!this.player.dead && this.screen === 'fighting') {
      let inX = padMove.moveX;
      let inZ = padMove.moveZ;
      if (this.keys.has('KeyW')) inZ -= 1;
      if (this.keys.has('KeyS')) inZ += 1;
      if (this.keys.has('KeyA')) inX -= 1;
      if (this.keys.has('KeyD')) inX += 1;

      const mag = Math.hypot(inX, inZ);
      const maxSpeed = this.playerGrabbing
        ? 1.55
        : this.botGrabbingPlayer
          ? 0.25
          : this.rhythm.owner === 'player'
            ? 6.6
            : 5.8;

      let wishX = 0;
      let wishZ = 0;
      if (mag > 0.05) {
        const nx = inX / Math.max(1, mag);
        const nz = inZ / Math.max(1, mag);
        const sin = Math.sin(this.player.yaw);
        const cos = Math.cos(this.player.yaw);
        wishX = (nx * cos + nz * sin) * maxSpeed;
        wishZ = (-nx * sin + nz * cos) * maxSpeed;
      }

      // Let attack lunge & dodge momentum CARRY across the floor instead of choking it immediately!
      const playerLunging =
        this.player.swing.phase === 'ACTIVE' || this.player.swing.phase === 'FOLLOWTHROUGH';
      const accel = this.dodgeActiveTimer > 0 ? 3.8 : playerLunging ? 4.4 : 16.5;
      this.player.vx = THREE.MathUtils.lerp(this.player.vx, wishX, 1 - Math.exp(-accel * dt));
      this.player.vz = THREE.MathUtils.lerp(this.player.vz, wishZ, 1 - Math.exp(-accel * dt));

      this.player.x += this.player.vx * dt;
      this.player.z += this.player.vz * dt;
      const pRes = this.arena.resolveCircle(this.player.x, this.player.z, PLAYER_RADIUS, this._res);
      this.player.x = pRes.x;
      this.player.z = pRes.z;

      const spd = Math.hypot(this.player.vx, this.player.vz);
      if (spd > 1.3) {
        this.footstepTimer -= dt * (spd / 3.8);
        if (this.footstepTimer <= 0) {
          this.footstepTimer = 0.4;
          this.audio.playFootstep(false);
        }
      }
    }

    if (this.kickType !== 'none') {
      this.kickTimer += dt;
      if (!this.kickHitChecked && this.kickTimer >= 0.14) {
        this.kickHitChecked = true;
        const dx = this.bot.x - this.player.x;
        const dz = this.bot.z - this.player.z;
        const dist = Math.hypot(dx, dz);
        const range = this.kickType === 'roundhouse' ? 3.3 : 2.45;
        const fx = -Math.sin(this.player.yaw);
        const fz = -Math.cos(this.player.yaw);
        const dot = (dx * fx + dz * fz) / Math.max(0.01, dist);
        if (!this.bot.dead && dist <= range && dot > 0.35) {
          this.audio.playBodyImpact(true);
          this.haptics.triggerBodyImpact(true);
          this.camShake = 0.32;
          const pushForce = this.kickType === 'push' ? 9.5 : 7.2;
          this.bot.vx = fx * pushForce;
          this.bot.vz = fz * pushForce;
          this.bot.swing.phase = 'STAGGERED';
          this.bot.swing.timer = 0;
          this.bot.swing.phaseDuration = this.kickType === 'roundhouse' ? 0.72 : 0.52;
          this.bot.hitFlinch = 1.0;
          const kDmg = this.kickType === 'roundhouse' ? 24 : 12;
          this.bot.hp = Math.max(0, this.bot.hp - kDmg);
          this.bot.timeSinceDamaged = 0;
          if (this.kickType === 'roundhouse') {
            this.botRig.getHeadWorldPos(this._vA);
            this.gore.spawnBloodBurst(this._vA, new THREE.Vector3(fx, 0.15, fz), 12, 3.8, true);
          }
          if (this.bot.hp <= 0) {
            this.killFighter('bot', 'throw_wall', new THREE.Vector3(fx * 8.2, 0, fz * 8.2));
          }
        }
      }
      if (this.kickTimer >= 0.34) {
        this.kickType = 'none';
        this.kickTimer = 0;
      }
    }

    for (const f of [this.player, this.bot]) {
      f.pistolFireCd = Math.max(0, f.pistolFireCd - dt);
      f.pistolRecoil = Math.max(0, f.pistolRecoil - dt * 5.8);
      f.hitFlinch = Math.max(0, f.hitFlinch - dt * 4.0);
      if (f.reloading) {
        f.reloadTimer -= dt;
        if (f.reloadTimer <= 0) {
          f.reloading = false;
          f.pistolAmmo = PISTOL_MAX_AMMO;
          this.audio.playMechanicalClick(1.4);
        }
      }
    }
    this.fpPistol.setMuzzleFlash(Math.max(0, this.player.pistolRecoil - 0.65) * 3.5);
    this.botRig.pistol.setMuzzleFlash(Math.max(0, this.bot.pistolRecoil - 0.65) * 3.5);

    this.updateSwingMachine(this.player, true, dt);
    this.updateSwingMachine(this.bot, false, dt);

    this.updateBotAI(dt);

    // AMENDMENT 3 PISTOL LAW: Smooth symmetric off-hand draw/re-holster transitions for BOTH fighters!
    const playerWantsPistol =
      !this.player.dead &&
      !this.playerGrabbing &&
      !this.botGrabbingPlayer &&
      this.player.severedHand !== 'left' &&
      (this.rmbHeld || this.keys.has('KeyC') || this.padLtHeld);
    this.updatePistolTransition(this.player, playerWantsPistol, dt);
    this.updatePistolTransition(
      this.bot,
      !this.bot.dead && this.bot.severedHand !== 'left' && this.botWantsPistol,
      dt,
    );

    // Advance severed player hand / dropped weapon tumble physics
    this.updatePlayerSeveredBodies(dt);

    if (!this.bot.dead && !this.playerGrabbing && !this.botThrownFlight && !this.botConceding) {
      this.bot.x += this.bot.vx * dt;
      this.bot.z += this.bot.vz * dt;
      const bRes = this.arena.resolveCircle(this.bot.x, this.bot.z, BOT_RADIUS, this._res);
      this.bot.x = bRes.x;
      this.bot.z = bRes.z;

      const sepX = this.bot.x - this.player.x;
      const sepZ = this.bot.z - this.player.z;
      const sepD = Math.hypot(sepX, sepZ);
      const minSep = PLAYER_RADIUS + BOT_RADIUS + 0.14;
      if (sepD > 0.001 && sepD < minSep) {
        const push = (minSep - sepD) * 0.5;
        const nx = sepX / sepD;
        const nz = sepZ / sepD;
        this.bot.x += nx * push;
        this.bot.z += nz * push;
        this.player.x -= nx * push;
        this.player.z -= nz * push;
      }
    }

    const rallyTier = getRallyTierSpec(this.rhythm.rallyTouches).tier;

    this.botRig.root.position.set(this.bot.x, 0, this.bot.z);
    this.botRig.root.rotation.y = this.bot.yaw;
    this.botRig.updatePose(
      {
        dt,
        elapsed: this.elapsed,
        moveSpeed: Math.hypot(this.bot.vx, this.bot.vz),
        strafeVel: 0,
        weapon: this.bot.weapon,
        swingLine: this.bot.swing.line,
        swingPhase: this.bot.swing.phase,
        swingPhaseT: THREE.MathUtils.clamp(
          this.bot.swing.timer / Math.max(0.01, this.bot.swing.phaseDuration),
          0,
          1,
        ),
        rallyTier,
        rhythmCue: this.botBrain.rhythmCue,
        contactSide: this.bot.swing.contactSide,
        clashStyle: this.clashVariant,
        blocking: false,
        guardLine: null,
        dodgingSide: this.botBrain.dodgeTimer > 0 ? this.botBrain.dodgeSide : 0,
        dodgeDuck: this.botBrain.dodgeTimer > 0 && this.botBrain.dodgeDuck,
        dodgeT: this.botBrain.dodgeTimer > 0 ? THREE.MathUtils.clamp(1 - this.botBrain.dodgeTimer / 0.16, 0, 1) : 0,
        pistolRecoil: this.bot.pistolRecoil,
        pistolDraw01: this.bot.pistolDraw01,
        cutVar: this.bot.swing.cutVar,
        hitFlinch: this.bot.hitFlinch,
        heldByPlayer: this.playerGrabbing,
        heldFlinch: this.grabFlinch,
        conceding: this.botConceding,
        concedeTime: this.botConcedeTimer,
        downed: false,
        dead: this.bot.dead,
        deathMethod: this.bot.deathMethod,
        deathVel: this.botThrownVel,
        longDeathTime: this.bot.longDeathTimer,
        severedHandSide: this.bot.severedHand,
      },
      this.arena,
      this.gore,
      () => {
        this.audio.playBodyImpact(true);
      },
    );

    // Camera posture, explosive swing body-torque, snatch surge breath & zero-float dodge snap
    let targetRoll = 0;
    if (this.dodgeActiveTimer > 0) {
      const dodgeU = 1 - this.dodgeActiveTimer / Math.max(0.01, this.dodgeDuration);
      const snapCurve = dodgeU < 0.3 ? dodgeU / 0.3 : 1 - (dodgeU - 0.3) / 0.7;
      targetRoll = this.dodgeRollTarget * snapCurve;
    } else if (this.kickType === 'roundhouse') {
      targetRoll = -0.22 * Math.sin((this.kickTimer / 0.34) * Math.PI);
    } else if (this.player.swing.phase === 'BIND_SLIDE') {
      const sign = this.player.swing.contactSide >= 0 ? 1 : -1;
      targetRoll = sign * 0.18;
    } else if (
      this.player.swing.phase === 'ACTIVE' ||
      this.player.swing.phase === 'FOLLOWTHROUGH'
    ) {
      const sign = this.player.swing.line === 'HIGH_BACKHAND' ? -1 : 1;
      targetRoll = sign * 0.175;
    } else {
      const rightX = Math.cos(this.player.yaw);
      const rightZ = -Math.sin(this.player.yaw);
      const latVel = this.player.vx * rightX + this.player.vz * rightZ;
      targetRoll = -latVel * 0.014;
    }
    this.camRoll = THREE.MathUtils.lerp(this.camRoll, targetRoll, 1 - Math.exp(-26 * clampedRaw));

    // Kinetic camera FOV surge: bursts WIDE (76°) on explosive attack lunges, snaps TIGHT (59–63°) on clashes & snatches!
    const targetFov =
      this.snatchSlowMoTimer > 0
        ? 59
        : this.dodgeActiveTimer > 0
          ? 62
          : this.player.swing.phase === 'BIND_SLIDE'
            ? 63
            : this.player.swing.phase === 'ACTIVE'
              ? 76
              : this.rhythm.snatchSurgeTimer > 0
                ? 66
                : this.playerGrabbing
                  ? 68
                  : 72;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(
        this.camera.fov,
        targetFov,
        1 - Math.exp(-20 * clampedRaw),
      );
      this.camera.updateProjectionMatrix();
    }

    const shakeX = (Math.random() - 0.5) * this.camShake * 0.075;
    const shakeY = (Math.random() - 0.5) * this.camShake * 0.075;
    // Diegetic wounded breathing depth when low HP (clears smoothly as health regenerates!)
    const woundBreathAmp = this.player.hp < 60 ? 0.015 : 0.007;
    const dodgeDip =
      this.dodgeActiveTimer > 0 ? (this.dodgeDuckActive ? 0.26 : 0.16) : 0;

    let eyeY =
      PLAYER_EYE_HEIGHT -
      dodgeDip +
      Math.sin(this.elapsed * (this.player.hp < 60 ? 3.2 : 2.1)) * woundBreathAmp;
    let camPitch = this.playerPitch;
    let camRollFinal = this.camRoll;
    let camSwayX = 0;

    if (this.player.dead) {
      eyeY = 0.34;
      camPitch = -0.35;
      camRollFinal = 0.62;
    }

    this.camera.position.set(this.player.x + shakeX + camSwayX, eyeY + shakeY, this.player.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.player.yaw;
    this.camera.rotation.x = camPitch;
    this.camera.rotation.z = camRollFinal;

    this.updateFirstPersonViewmodel(dt);

    // REAL SWEPT 3D EDGE-TO-EDGE COLLISION CHECK AFTER BOTH RIGS & IK ARMS UPDATE!
    this.updateRealBladeCollisionPhysics(dt);

    // AMENDMENT 3: SWEPT PHYSICAL BULLET TRAVEL & ANY-DISTANCE SWORD BULLET-BLOCKING!
    this.updateActiveBullets(dt);

    // Commit blade history AFTER both blade-on-blade and bullet-on-blade sweep tests finish!
    this.commitBladeHistory();

    this.gore.update(dt);
  }

  private emitHud(): void {
    if (this.disposed) return;
    this.onHudUpdate({
      screen: this.screen,
      pointerLocked: this.pointerLocked,
      roundNumber: this.roundNumber,
      playerScore: this.playerScore,
      botScore: this.botScore,
      roundOutcome: this.roundOutcome,
      gamepadConnected: this.gamepadConnected,
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const dt = (now - this.lastTimeMs) / 1000;
    this.lastTimeMs = now;

    this.stepSimulation(dt);
    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  /**
   * Live deterministic verification hooks (Amendment 2 + Amendment 3 proof suite):
   * - stageHandsOnHilt()              — proves articulated Hands Engine on the hilt (zero blob hands)
   * - stagePistolCycle(stage)         — proves LT draw -> RT shot -> release -> re-holster transitions
   * - stageLongRangeBulletBlock()     — proves bullet sliced/deflected by active swing at ~12m+ across hall
   * - stageHandSeverLongDeath()       — proves close-range hand sever + full 5.2s Long Death sequence
   * - testUniqueSwipes(count)         — proves zero repeated swipes across consecutive player & bot cuts
   */
  private installVerificationBridge(): void {
    const api = {
      startFight: () => {
        this.startNewMatch();
        this.renderSync();
      },
      returnToTitle: () => {
        this.returnToTitle();
        this.renderSync();
      },
      /** Amendment 3 Proof 1: Articulated Hands Engine on the leather hilt (knuckles, 3-phalanx fingers, live re-seat) */
      stageHandsOnHilt: () => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 2.4;
        this.player.yaw = 0;
        this.playerPitch = -0.08;
        this.bot.x = 0;
        this.bot.z = -1.8;
        this.bot.yaw = Math.PI;
        this.selectedCutLine = 'HIGH_BACKHAND';
        this.reSeatTimer = 0.12;
        this.bindTension01 = 0.45;
        this.rhythmPulse01 = 0.75;
        for (let i = 0; i < 16; i++) this.stepSimulation(0.016);
        // Frame the wrapped hilt & articulated knuckles prominently in view!
        this.hands.shoulderPivot.position.set(0.06, -0.11, -0.4);
        this.hands.shoulderPivot.rotation.set(-0.46, 0.34, 0.18);
        this.hands.setPoseMode('sword', 0.016, this.elapsed, this._handParams);
        this.hands.updateArmIK(this.elapsed, this._handParams);
        this.renderSync();
        return api.getPhysicsTelemetry();
      },
      /** Amendment 3 Proof 2: Full Pistol Law cycle (holstered -> LT draw -> RT shot -> release -> re-holster) */
      stagePistolCycle: (stage: 'holstered' | 'draw_mid' | 'aim_shot' | 'holster_mid') => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 3.2;
        this.player.yaw = 0;
        this.playerPitch = -0.04;
        this.bot.x = 0;
        this.bot.z = -2.8;
        this.bot.yaw = Math.PI;
        this.botWantsPistol = false;

        if (stage === 'holstered') {
          this.rmbHeld = false;
          for (let i = 0; i < 8; i++) this.stepSimulation(0.016);
        } else if (stage === 'draw_mid') {
          this.rmbHeld = true;
          for (let i = 0; i < 14; i++) this.stepSimulation(0.016); // ~0.22s mid-draw sweep
        } else if (stage === 'aim_shot') {
          this.rmbHeld = true;
          for (let i = 0; i < 30; i++) this.stepSimulation(0.016); // reaches 'ready'
          this.lmbDown = true;
          this.firePistol(this.player, true);
          this.stepSimulation(0.016);
          this.lmbDown = false;
        } else {
          // holster_mid: reach ready first, then release LT and capture mid-holster sweep!
          this.rmbHeld = true;
          for (let i = 0; i < 30; i++) this.stepSimulation(0.016);
          this.rmbHeld = false;
          for (let i = 0; i < 8; i++) this.stepSimulation(0.016); // ~0.13s mid-holster
        }
        this.renderSync();
        return api.getPhysicsTelemetry();
      },
      /** Amendment 3 Proof 3: Bullet blocked/sliced by active sword swing at LONG RANGE across the hall (~12.6 m!) */
      stageLongRangeBulletBlock: () => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 5.4;
        this.player.yaw = 0;
        this.playerPitch = -0.02;
        this.bot.x = 0;
        this.bot.z = -7.2; // 12.6 m across the warehouse hall!
        this.bot.yaw = Math.PI;
        // Put bot into legitimate PISTOL_PUNISH mode so updateBotAI keeps botWantsPistol=true!
        this.botBrain.mode = 'PISTOL_PUNISH';
        this.botBrain.pistolShotsLeftInBurst = 2;
        this.bot.pistolFireCd = 9.0; // wait so we fire deterministically right when ready
        this.botWantsPistol = true;
        // Let bot finish its real 0.36s LT draw transition across the hall
        for (let i = 0; i < 28; i++) this.stepSimulation(0.016);
        this.bot.pistolFireCd = 0;
        // Bot fires a real physical Makarov PM bullet straight toward player across the hall
        this.firePistol(this.bot, false);
        // Advance bullet across the 12.6m hall until ~4.8m from player (~0.145s lead time -> meets center ACTIVE arc!)
        for (let i = 0; i < 40; i++) {
          this.stepSimulation(0.016);
          const activeB = this.bullets.find((b) => b.active && !b.shooterIsPlayer);
          if (activeB && activeB.currPos.z >= this.player.z - 4.8) break;
        }
        this.selectedCutLine = 'HIGH_FOREHAND';
        this.beginSwordSwing(this.player, 'HIGH_FOREHAND', false, false, false);
        for (let i = 0; i < 24; i++) {
          this.stepSimulation(0.016);
          if (this.bulletsBlockedCount > 0) {
            // Advance 1 tiny frame so the golden molten spark shower blossoms unmistakably on camera!
            this.stepSimulation(0.012);
            break;
          }
        }
        this.renderSync();
        return api.getPhysicsTelemetry();
      },
      /** Amendment 3 Proof 4: Close-range physical Hand Sever + full 5.2 s Long Death sequence */
      stageHandSeverLongDeath: (victim: 'bot' | 'player' = 'bot', progressSec = 1.9) => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 1.05;
        this.player.yaw = 0;
        this.playerPitch = victim === 'bot' ? -0.14 : -0.18;
        this.bot.x = 0;
        this.bot.z = -0.58; // 1.63 m close quarters!
        this.bot.yaw = Math.PI;
        this.stepSimulation(0.016);
        const slashDir =
          victim === 'bot'
            ? new THREE.Vector3(0.65, 0.28, -0.7).normalize()
            : new THREE.Vector3(-0.65, 0.25, 0.7).normalize();
        this.triggerHandSever(victim, 'right', slashDir);
        const steps = Math.max(1, Math.round(progressSec / 0.032));
        for (let i = 0; i < steps; i++) this.stepSimulation(0.032);
        this.renderSync();
        return api.getPhysicsTelemetry();
      },
      /** Amendment 3 Proof 5: Verify no two consecutive swipes ever repeat for player OR bot */
      testUniqueSwipes: (count = 20) => {
        this.startRound();
        const pSigs: string[] = [];
        const bSigs: string[] = [];
        let anyConsecutiveRepeat = false;
        const lines: CutLine[] = ['HIGH_FOREHAND', 'HIGH_BACKHAND', 'LOW_CUT', 'THRUST'];
        for (let i = 0; i < count; i++) {
          const line = lines[i % lines.length];
          this.beginSwordSwing(this.player, line, false, false, false);
          this.beginSwordSwing(this.bot, line, false, false, false);
          const ps = this.player.swing.cutVar.signature;
          const bs = this.bot.swing.cutVar.signature;
          if (i > 0 && (ps === pSigs[i - 1] || bs === bSigs[i - 1])) {
            anyConsecutiveRepeat = true;
          }
          pSigs.push(ps);
          bSigs.push(bs);
        }
        return {
          count,
          uniquePlayerSignatures: new Set(pSigs).size,
          uniqueBotSignatures: new Set(bSigs).size,
          anyConsecutiveRepeat,
          samplePlayer: pSigs.slice(0, 6),
          sampleBot: bSigs.slice(0, 6),
        };
      },
      /** 1. Real physical blade contact mid-rally (touch -> bind/slide -> part -> re-touch!) */
      stageRealBladeContact: () => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 0.88;
        this.player.yaw = 0;
        this.playerPitch = -0.02;
        this.bot.x = 0;
        this.bot.z = -0.82;
        this.bot.yaw = Math.PI;
        this.stepSimulation(0.016);
        this.beginSwordSwing(this.bot, 'HIGH_FOREHAND', false, false, false);
        for (let i = 0; i < 6; i++) this.stepSimulation(0.016);
        this.handleSwordOrPistolPress(false);
        for (let i = 0; i < 12; i++) this.stepSimulation(0.016);
        this.renderSync();
        return api.getPhysicsTelemetry();
      },
      /** 2. Inspect living IK-anchored player arm at any extreme cut / thrust / bind angle */
      stageArmAngles: (pose: 'slash' | 'thrust' | 'bind' | 'backhand' = 'slash') => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 1.4;
        this.player.yaw = 0;
        this.playerPitch = pose === 'thrust' ? 0.15 : -0.1;
        this.bot.x = 0;
        this.bot.z = -0.6;
        this.bot.yaw = Math.PI;
        if (pose === 'bind') {
          this.player.swing.phase = 'BIND_SLIDE';
          this.player.swing.timer = 0.07;
          this.player.swing.phaseDuration = 0.16;
          this.armContactShock01 = 0.7;
          this.bindTension01 = 0.9;
        } else {
          const line: CutLine =
            pose === 'thrust'
              ? 'THRUST'
              : pose === 'backhand'
                ? 'HIGH_BACKHAND'
                : 'HIGH_FOREHAND';
          this.beginSwordSwing(this.player, line, false, true, false);
        }
        for (let i = 0; i < 12; i++) this.stepSimulation(0.016);
        this.renderSync();
        return api.getPhysicsTelemetry();
      },
      /** 3 & 4. Full rally -> bot lets off/hitches -> player executes PRISE DE FER snatch -> lethal kill (ZERO HUD!) */
      stageRhythmSnatchKill: (finishBy: 'stab' | 'slash' = 'stab') => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 0.86;
        this.player.yaw = 0;
        this.playerPitch = -0.02;
        this.bot.x = 0;
        this.bot.z = -0.84;
        this.bot.yaw = Math.PI;
        this.bot.hp = 52;
        this.stepSimulation(0.016);
        // Opponent hitches off-beat -> player snatches rhythm (Prise de Fer) & kills by stab or slash!
        this.enterBotHitch();
        for (let i = 0; i < 4; i++) this.stepSimulation(0.016);
        this.handleSwordOrPistolPress(finishBy === 'stab');
        for (let i = 0; i < 18; i++) this.stepSimulation(0.016);
        this.renderSync();
        return api.getPhysicsTelemetry();
      },
      stageChoreoSequence: (seqId: ChoreoSequenceId, steps: number) => {
        this.startRound();
        this.player.x = 0;
        this.player.z = 0.9;
        this.player.yaw = 0;
        this.bot.x = 0;
        this.bot.z = -0.85;
        this.bot.yaw = Math.PI;
        this.botBrain.activeSequence = CHOREO_BY_ID[seqId];
        this.botBrain.mode = 'RUN_RHYTHM_PHRASE';
        this.botBrain.beatIndex = 0;
        this.botBrain.beatTimer = 0;
        for (let i = 0; i < steps; i++) this.stepSimulation(0.02);
        this.renderSync();
      },
      getPhysicsTelemetry: () => ({
        screen: this.screen,
        inFightHudVisible: false,
        snatchChoreographyName: SNATCH_CHOREO_NAME,
        bladeEdgeDistanceMeters: Number(this.lastEdgeDistMeters.toFixed(4)),
        bladesCurrentlyTouching: this.bladesCurrentlyTouching,
        lastContactKind: this.lastContactKind,
        rallyTouches: this.rhythm.rallyTouches,
        reTouchCount: this.rhythm.reTouchCount,
        rhythmOwner: this.rhythm.owner,
        botRhythmCue: this.botBrain.rhythmCue,
        snatchesThisRound: this.rhythm.snatchesThisRound,
        playerHp: Math.ceil(this.player.hp),
        playerRegenerating: this.player.regenerating,
        botHp: Math.ceil(this.bot.hp),
        botRegenerating: this.bot.regenerating,
        clashLightIntensity: Number(this.clashLightIntensity.toFixed(2)),
        botDead: this.bot.dead,
        playerDead: this.player.dead,
        deathMethod: this.bot.dead ? this.bot.deathMethod : this.player.deathMethod,
        playerPistolPhase: this.player.pistolPhase,
        playerPistolDraw01: Number(this.player.pistolDraw01.toFixed(3)),
        fpSwordVisible: this.fpSword.root.visible,
        fpPistolVisible: this.fpPistol.root.visible,
        botPistolPhase: this.bot.pistolPhase,
        botPistolDraw01: Number(this.bot.pistolDraw01.toFixed(3)),
        bulletsBlockedCount: this.bulletsBlockedCount,
        lastBulletBlockDistMeters: Number(this.lastBulletBlockDistMeters.toFixed(2)),
        lastBulletBlockOutcome: this.lastBulletBlockOutcome,
        playerSeveredHand: this.player.severedHand,
        botSeveredHand: this.bot.severedHand,
        botLongDeathTimer: Number(this.bot.longDeathTimer.toFixed(2)),
        playerLongDeathTimer: Number(this.player.longDeathTimer.toFixed(2)),
        roundEndDelay: Number(this.roundEndDelay.toFixed(2)),
        lastPlayerCutSignature: this.player.swing.cutVar.signature,
        lastBotCutSignature: this.bot.swing.cutVar.signature,
        lastHaptic: this.haptics.getLastEvent(),
      }),
    };
    (window as unknown as { __DUEL_ENGINE__?: typeof api }).__DUEL_ENGINE__ = api;
  }

  private renderSync(): void {
    this.emitHud();
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);

    this.arena.dispose();
    this.gore.dispose();
    this.hands.dispose();
    this.fpSword.dispose();
    this.fpPistol.dispose();
    this.botRig.dispose();
    this.bladeArcRibbon.geometry.dispose();
    this.bladeArcMat.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
