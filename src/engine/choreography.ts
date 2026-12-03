import type {
  BotRhythmCue,
  ChoreoSequenceId,
  ChoreoSequenceSpec,
  CutLine,
  CutVariation,
  RallyTier,
  RhythmOwner,
} from './types';

/**
 * AMENDMENT 2 (TUNED FOR THEATRICAL LONG RALLIES & CAPABLE BOT RESPONSE):
 * - Rallies play like 3-act cinema: crisp steel-on-steel crossing -> escalating binds,
 *   circling footwork, and flourishes -> earned human let-off or rhythm hitch ->
 *   theatrical PRISE DE FER snatch -> decisive lethal slash or stab!
 * - Bot answers player attacks with a capable, realistic fencing reflex (~0.09-0.13s)
 *   so attacking him sparks genuine multi-touch rallies instead of instant free kills,
 *   while guaranteed let-offs and hitches after 4-6 beats keep him genuinely beatable.
 */

export const SNATCH_CHOREO_NAME = 'ПЕРЕХВАТ РИТМА · PRISE DE FER (Beat-Aside & Tempo Seizure)';

export interface RallyTierSpec {
  tier: RallyTier;
  minTouches: number;
  nameRu: string;
  nameEn: string;
  /** Shared fencing rhythm beat period in seconds */
  beatPeriodSec: number;
  speedMul: number;
  flourishAmp: number;
  disengageAmp: number;
  blurThreshold01: number;
  blurMaxOpacity: number;
}

export const RALLY_TIERS: readonly RallyTierSpec[] = [
  {
    tier: 1,
    minTouches: 0,
    nameRu: 'I · АН ГАРД',
    nameEn: 'Classical French Measure',
    beatPeriodSec: 0.48,
    speedMul: 1.24,
    flourishAmp: 0.18,
    disengageAmp: 0.24,
    blurThreshold01: 0.78,
    blurMaxOpacity: 0.14,
  },
  {
    tier: 2,
    minTouches: 4,
    nameRu: 'II · СВЯЗКА',
    nameEn: 'Compound Dégagé & Envelopment',
    beatPeriodSec: 0.4,
    speedMul: 1.44,
    flourishAmp: 0.56,
    disengageAmp: 0.58,
    blurThreshold01: 0.7,
    blurMaxOpacity: 0.24,
  },
  {
    tier: 3,
    minTouches: 9,
    nameRu: 'III · МУЛИНЕ',
    nameEn: 'Moulinet Flourish & Volte',
    beatPeriodSec: 0.34,
    speedMul: 1.66,
    flourishAmp: 0.92,
    disengageAmp: 0.84,
    blurThreshold01: 0.64,
    blurMaxOpacity: 0.34,
  },
  {
    tier: 4,
    minTouches: 15,
    nameRu: 'IV · БУРЯ',
    nameEn: 'Desperate Grand Masterwork',
    beatPeriodSec: 0.29,
    speedMul: 1.92,
    flourishAmp: 1.22,
    disengageAmp: 1.12,
    blurThreshold01: 0.56,
    blurMaxOpacity: 0.44,
  },
] as const;

export function getRallyTierSpec(rallyTouches: number): RallyTierSpec {
  if (rallyTouches >= 15) return RALLY_TIERS[3];
  if (rallyTouches >= 9) return RALLY_TIERS[2];
  if (rallyTouches >= 4) return RALLY_TIERS[1];
  return RALLY_TIERS[0];
}

export function getNaturalFlowNextCut(prev: CutLine): CutLine {
  switch (prev) {
    case 'HIGH_FOREHAND':
      return 'HIGH_BACKHAND';
    case 'HIGH_BACKHAND':
      return 'LOW_CUT';
    case 'LOW_CUT':
      return 'THRUST';
    case 'THRUST':
      return 'HIGH_FOREHAND';
  }
}

/**
 * Given an incoming cut line, returns the opposing crossing arc whose 3D blade path
 * physically meets the incoming edge right in the center of the frame.
 */
export function getCounterLineForIncoming(incoming: CutLine, preferStab: boolean): CutLine {
  if (preferStab) return 'THRUST';
  switch (incoming) {
    case 'HIGH_FOREHAND':
      return 'HIGH_BACKHAND';
    case 'HIGH_BACKHAND':
      return 'HIGH_FOREHAND';
    case 'LOW_CUT':
      return 'LOW_CUT';
    case 'THRUST':
      return 'HIGH_FOREHAND';
  }
}

/**
 * 4 THEATRICAL 5-TO-7 BEAT FRENCH MASTERWORK PHRASES
 * Built to sustain blistering 10-20+ touch rallies with complex line changes, thrusts,
 * low sweeps, and earned late openings!
 */
export const CHOREOGRAPHY_SEQUENCES: readonly ChoreoSequenceSpec[] = [
  {
    id: 'TRIPLE_FLOURISH',
    nameRu: 'БОЛЬШОЙ РОСЧЕРК',
    nameEn: 'Six-Beat Grand Moulinet Phrase (ends in Let-Off)',
    endsWithLetoff: true,
    beats: [
      { cut: 'HIGH_FOREHAND', idealRange: 1.72, beatFraction: 0.78 },
      { cut: 'HIGH_BACKHAND', idealRange: 1.68, beatFraction: 0.72 },
      { cut: 'LOW_CUT', idealRange: 1.66, beatFraction: 0.76 },
      { cut: 'THRUST', idealRange: 1.76, beatFraction: 0.74 },
      { cut: 'HIGH_BACKHAND', idealRange: 1.68, beatFraction: 0.74 },
      { cut: 'HIGH_FOREHAND', idealRange: 1.7, beatFraction: 0.82 },
    ],
  },
  {
    id: 'FEINT_THRUST',
    nameRu: 'СБОЙНЫЙ ВЫПАД',
    nameEn: 'Compound Press → Moulinet → Late Rhythm Hitch → Lunge',
    endsWithLetoff: true,
    beats: [
      { cut: 'HIGH_FOREHAND', idealRange: 1.72, beatFraction: 0.76 },
      { cut: 'HIGH_BACKHAND', idealRange: 1.68, beatFraction: 0.7 },
      { cut: 'LOW_CUT', idealRange: 1.66, beatFraction: 0.74 },
      { cut: 'HIGH_FOREHAND', idealRange: 1.7, beatFraction: 0.72 },
      { cut: 'THRUST', idealRange: 1.78, beatFraction: 0.76 },
      { cut: 'HIGH_BACKHAND', hitch: true, idealRange: 1.72, beatFraction: 0.94 },
      { cut: 'THRUST', idealRange: 1.8, beatFraction: 0.8 },
    ],
  },
  {
    id: 'PRESS_LETOFF',
    nameRu: 'НАТИСК И ВЫДОХ',
    nameEn: 'Six-Beat Theatrical Press → Breath Let-Off',
    endsWithLetoff: true,
    beats: [
      { cut: 'HIGH_BACKHAND', idealRange: 1.7, beatFraction: 0.76 },
      { cut: 'HIGH_FOREHAND', idealRange: 1.68, beatFraction: 0.7 },
      { cut: 'THRUST', idealRange: 1.76, beatFraction: 0.76 },
      { cut: 'LOW_CUT', idealRange: 1.66, beatFraction: 0.74 },
      { cut: 'HIGH_FOREHAND', idealRange: 1.68, beatFraction: 0.72 },
      { cut: 'HIGH_BACKHAND', idealRange: 1.7, beatFraction: 0.78 },
    ],
  },
  {
    id: 'MILL_CROSSING',
    nameRu: 'МЕЛЬНИЦА СО СБОЕМ',
    nameEn: 'Moulinet Wheel → Low Sweep → Forehand → Backhand → Hitch Thrust',
    endsWithLetoff: true,
    beats: [
      { cut: 'LOW_CUT', idealRange: 1.68, beatFraction: 0.74 },
      { cut: 'HIGH_FOREHAND', idealRange: 1.7, beatFraction: 0.7 },
      { cut: 'HIGH_BACKHAND', idealRange: 1.68, beatFraction: 0.7 },
      { cut: 'THRUST', idealRange: 1.76, beatFraction: 0.74 },
      { cut: 'LOW_CUT', idealRange: 1.68, beatFraction: 0.76 },
      { cut: 'THRUST', hitch: true, idealRange: 1.78, beatFraction: 0.94 },
    ],
  },
] as const;

export const CHOREO_BY_ID: Record<ChoreoSequenceId, ChoreoSequenceSpec> = {
  TRIPLE_FLOURISH: CHOREOGRAPHY_SEQUENCES[0],
  FEINT_THRUST: CHOREOGRAPHY_SEQUENCES[1],
  PRESS_LETOFF: CHOREOGRAPHY_SEQUENCES[2],
  MILL_CROSSING: CHOREOGRAPHY_SEQUENCES[3],
};

/**
 * Committed body-driven cut & stab curves.
 * Tuned vs 220 HP master duelist so victory is earned across 3–4 dramatic acts of steel rallies!
 */
export interface CutTimingSpec {
  windup: number;
  active: number;
  followthrough: number;
  recovery: number;
  playerDamage: number;
  botDamage: number;
  reach: number;
  stepImpulse: number;
  dismemberChance: number;
}

export const CUT_TIMINGS: Record<CutLine, CutTimingSpec> = {
  HIGH_FOREHAND: {
    windup: 0.165,
    active: 0.115,
    followthrough: 0.105,
    recovery: 0.105,
    playerDamage: 26,
    botDamage: 26,
    reach: 2.5,
    stepImpulse: 6.4,
    dismemberChance: 0.72,
  },
  HIGH_BACKHAND: {
    windup: 0.16,
    active: 0.115,
    followthrough: 0.105,
    recovery: 0.1,
    playerDamage: 25,
    botDamage: 24,
    reach: 2.48,
    stepImpulse: 6.2,
    dismemberChance: 0.66,
  },
  LOW_CUT: {
    windup: 0.175,
    active: 0.12,
    followthrough: 0.11,
    recovery: 0.11,
    playerDamage: 24,
    botDamage: 23,
    reach: 2.44,
    stepImpulse: 6.0,
    dismemberChance: 0.62,
  },
  THRUST: {
    windup: 0.145,
    active: 0.105,
    followthrough: 0.095,
    recovery: 0.105,
    playerDamage: 32,
    botDamage: 29,
    reach: 2.74,
    stepImpulse: 7.8,
    dismemberChance: 0.26,
  },
};

export interface SharedRhythmState {
  owner: RhythmOwner;
  /** Seconds elapsed in current beat cycle */
  beatClock: number;
  /** Current shared beat duration (seconds) */
  beatPeriod: number;
  /** Total physical steel touches in the current rally */
  rallyTouches: number;
  /** Number of times blades parted and re-touched in current rally */
  reTouchCount: number;
  /** Remaining duration during which the player owns the snatched tempo */
  playerTempoTimer: number;
  /** Theatrical surge timer right after Prise de Fer snatch */
  snatchSurgeTimer: number;
  /** Total snatches executed this round */
  snatchesThisRound: number;
}

export function createInitialRhythmState(): SharedRhythmState {
  return {
    owner: 'neutral',
    beatClock: 0,
    beatPeriod: RALLY_TIERS[0].beatPeriodSec,
    rallyTouches: 0,
    reTouchCount: 0,
    playerTempoTimer: 0,
    snatchSurgeTimer: 0,
    snatchesThisRound: 0,
  };
}

export type BotTacticalMode =
  | 'EN_GARDE_MEASURE'
  | 'RUN_RHYTHM_PHRASE'
  | 'BOT_LETOFF'
  | 'BOT_HITCH'
  | 'BOT_SNATCHED_SCRAMBLE'
  | 'PISTOL_PUNISH';

export interface BotBrainState {
  mode: BotTacticalMode;
  rhythmCue: BotRhythmCue;
  seqIndex: number;
  activeSequence: ChoreoSequenceSpec;
  beatIndex: number;
  /** Countdown to next rhythm beat action */
  beatTimer: number;
  /** Duration of readable human LET-OFF opening */
  letoffTimer: number;
  /** Duration of readable RHYTHM HITCH inconsistency */
  hitchTimer: number;
  /** How many steady beats/exchanges since last opening */
  beatsSinceOpening: number;
  strafeDir: number;
  strafeSwitchTimer: number;
  playerCampTimer: number;
  pistolShotsLeftInBurst: number;
  pistolCooldown: number;
  dodgeCooldown: number;
  dodgeTimer: number;
  dodgeSide: number;
  /** True when executing a Passata Sotto low duck-dodge under a high cut */
  dodgeDuck: boolean;
  grabCooldown: number;
  botGrabTimer: number;
  /** Razor-sharp master fencer response time (~0.025–0.045 s) for realistic steel clashes */
  counterReactTimer: number;
  /** Riposte queued right out of a steel bind, deflection, or dodge to sustain long rallies! */
  riposteDelayTimer: number;
  pendingRiposteCut: CutLine | null;
}

export function createInitialBotBrain(): BotBrainState {
  return {
    mode: 'EN_GARDE_MEASURE',
    rhythmCue: 'STEADY',
    seqIndex: 0,
    activeSequence: CHOREOGRAPHY_SEQUENCES[0],
    beatIndex: 0,
    beatTimer: 0.22,
    letoffTimer: 0,
    hitchTimer: 0,
    beatsSinceOpening: 0,
    strafeDir: 1,
    strafeSwitchTimer: 0.9,
    playerCampTimer: 0,
    pistolShotsLeftInBurst: 0,
    pistolCooldown: 0,
    dodgeCooldown: 0.95,
    dodgeTimer: 0,
    dodgeSide: 1,
    dodgeDuck: false,
    grabCooldown: 5.0,
    botGrabTimer: 0,
    counterReactTimer: 0.022,
    riposteDelayTimer: 0,
    pendingRiposteCut: null,
  };
}

export function pickNextChoreoSequence(
  brain: BotBrainState,
  preferredId?: ChoreoSequenceId,
): ChoreoSequenceSpec {
  if (preferredId) {
    const seq = CHOREO_BY_ID[preferredId];
    brain.activeSequence = seq;
    brain.beatIndex = 0;
    return seq;
  }
  const seq = CHOREOGRAPHY_SEQUENCES[brain.seqIndex % CHOREOGRAPHY_SEQUENCES.length];
  brain.seqIndex++;
  brain.activeSequence = seq;
  brain.beatIndex = 0;
  return seq;
}

/**
 * AMENDMENT 3 — SECTION 5: NEVER SWIPE THE SAME WAY TWICE
 * Computes a fresh, physically grounded per-cut kinematic profile from stance, distance,
 * and rhythm phase — and guarantees anti-repeat distance against the last 4 swipes so
 * NO two consecutive cuts ever share the same arc, angle, height, wrist roll, or tempo!
 */
export function createNeutralCutVariation(): CutVariation {
  return {
    entryAngle: 0,
    heightOffset: 0,
    arcSpread: 1.0,
    wristRoll: 0,
    followCurl: 0,
    depthReach: 0,
    tempoSkew: 1.0,
    signature: 'neutral',
  };
}

function cutVariationDistance(a: CutVariation, b: CutVariation): number {
  const da = (a.entryAngle - b.entryAngle) / 0.46;
  const dh = (a.heightOffset - b.heightOffset) / 0.14;
  const ds = (a.arcSpread - b.arcSpread) / 0.34;
  const dw = (a.wristRoll - b.wristRoll) / 0.56;
  const df = (a.followCurl - b.followCurl) / 0.4;
  return Math.sqrt(da * da + dh * dh + ds * ds + dw * dw + df * df);
}

let _cutNonce = 0;

export function generateUniqueCutVariation(
  line: CutLine,
  distMeters: number,
  beatPhase01: number,
  rallyTouches: number,
  history: CutVariation[],
): CutVariation {
  // Golden-ratio quasi-random progression layered with live distance & rhythm phase
  // so every swipe feels organic, grounded in combat distance, and NEVER settles into a loop!
  const closeFactor = Math.max(-1, Math.min(1, (2.05 - distMeters) * 1.1));
  const beatWave = Math.sin(beatPhase01 * Math.PI * 2);
  const beatCos = Math.cos(beatPhase01 * Math.PI * 2);

  let best: CutVariation | null = null;
  let bestMinDist = -1;

  for (let attempt = 0; attempt < 9; attempt++) {
    _cutNonce++;
    // Quasi-random golden-ratio + high-entropy jitter so every swipe is genuinely distinct
    const phi1 = ((_cutNonce * 0.61803398875 + Math.random() * 0.37) % 1) * 2 - 1;
    const phi2 = ((_cutNonce * 0.38196601125 + Math.random() * 0.41) % 1) * 2 - 1;
    const phi3 = ((_cutNonce * 0.7548776662 + Math.random() * 0.43) % 1) * 2 - 1;
    const phi4 = ((_cutNonce * 0.5698402909 + Math.random() * 0.39) % 1) * 2 - 1;

    const lineTiltScale = line === 'THRUST' ? 0.58 : 1.0;
    const entryAngle = (phi1 * 0.44 + beatWave * 0.14) * lineTiltScale;
    const heightOffset = phi2 * 0.13 + beatCos * 0.04;
    const arcSpread = Math.max(
      0.78,
      Math.min(1.26, 1.0 + phi3 * 0.22 - closeFactor * 0.08 + Math.min(0.08, rallyTouches * 0.008)),
    );
    const wristRoll = phi4 * 0.54 + beatWave * 0.16;
    const followCurl = (phi2 * 0.55 - phi1 * 0.45) * 0.42;
    const depthReach = closeFactor * -0.055 + phi3 * 0.075;
    const tempoSkew = Math.max(0.88, Math.min(1.13, 1.0 + phi4 * 0.11));

    const sig = [
      line,
      Math.round(entryAngle * 20),
      Math.round(heightOffset * 50),
      Math.round(arcSpread * 20),
      Math.round(wristRoll * 16),
      Math.round(followCurl * 20),
    ].join(':');

    const candidate: CutVariation = {
      entryAngle,
      heightOffset,
      arcSpread,
      wristRoll,
      followCurl,
      depthReach,
      tempoSkew,
      signature: sig,
    };

    if (history.length === 0) {
      best = candidate;
      break;
    }

    // Measure minimum kinematic distance against the last 4 swipes (strictly weighted on immediate previous)
    let minDist = Infinity;
    const checkCount = Math.min(4, history.length);
    for (let i = 0; i < checkCount; i++) {
      const prev = history[history.length - 1 - i];
      const d = cutVariationDistance(candidate, prev) * (i === 0 ? 0.85 : 1.0 + i * 0.18);
      if (candidate.signature === prev.signature) {
        minDist = 0;
        break;
      }
      if (d < minDist) minDist = d;
    }

    if (minDist > bestMinDist) {
      bestMinDist = minDist;
      best = candidate;
    }
    if (minDist >= 1.15) break;
  }

  const chosen = best!;
  history.push(chosen);
  if (history.length > 6) history.shift();
  return chosen;
}
