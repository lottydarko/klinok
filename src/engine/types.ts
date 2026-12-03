export type CutLine = 'HIGH_FOREHAND' | 'HIGH_BACKHAND' | 'LOW_CUT' | 'THRUST';

export type GuardLine = 'HIGH_LEFT' | 'HIGH_RIGHT' | 'LOW' | 'CENTER';

export type WeaponKind = 'sword' | 'pistol';

/** Smooth off-hand pistol draw state machine (Amendment 3 — Pistol Law) */
export type PistolDrawPhase = 'holstered' | 'drawing' | 'ready' | 'holstering';

export type DuelScreen = 'title' | 'fighting' | 'round_end' | 'match_end';

export type SwingPhase =
  | 'IDLE'
  | 'WINDUP'
  | 'ACTIVE'
  | 'BIND_SLIDE'
  | 'DEFLECT_OPEN'
  | 'FOLLOWTHROUGH'
  | 'RECOVERY'
  | 'STAGGERED'
  | 'HITCH_STUMBLE';

export type RhythmOwner = 'neutral' | 'bot' | 'player';

/**
 * Readable physical tells on the opponent — the ONLY two openings to snatch the rhythm:
 * - LETOFF: his pressure drops, beat skips, shoulders exhale, point dips
 * - HITCH: an inconsistency in his rhythm — backswing stutters or cut lands wrong
 * - SNATCHED: the player has stolen the tempo; he is scrambling on someone else's beat
 */
export type BotRhythmCue = 'STEADY' | 'LETOFF' | 'HITCH' | 'SNATCHED';

export type BladeContactKind = 'DEFLECT' | 'BIND_SLIDE' | 'BEAT_ASIDE';

export type RallyTier = 1 | 2 | 3 | 4;

export type SeverableLimb =
  | 'HEAD'
  | 'LEFT_ARM'
  | 'RIGHT_ARM'
  | 'LEFT_HAND'
  | 'RIGHT_HAND'
  | 'LEFT_LEG'
  | 'RIGHT_LEG';

export type ChoreoSequenceId =
  | 'TRIPLE_FLOURISH'
  | 'FEINT_THRUST'
  | 'PRESS_LETOFF'
  | 'MILL_CROSSING';

export type DeathMethod =
  | 'sword_slash'
  | 'sword_stab'
  | 'sword_dismember'
  | 'hand_sever'
  | 'pistol_shot'
  | 'grab_thrust'
  | 'throw_wall'
  | 'concede'
  | 'downed_punch';

/**
 * Per-cut procedural variation vector computed fresh from stance, distance, and rhythm
 * so NO two swipes ever repeat the same trajectory, entry angle, height, or follow-through!
 */
export interface CutVariation {
  /** Entry slant angle offset (rad, -0.45..+0.45) */
  entryAngle: number;
  /** Vertical plane bias (meters, -0.11..+0.11) */
  heightOffset: number;
  /** Arc width/sweep skew (0.86..1.22) */
  arcSpread: number;
  /** Wrist pronation/supination roll offset (rad, -0.42..+0.42) */
  wristRoll: number;
  /** Follow-through carry curl (-0.35..+0.42) */
  followCurl: number;
  /** Forward reach lunge bias (-0.06..+0.12) */
  depthReach: number;
  /** Subtle tempo micro-skew (0.91..1.09) */
  tempoSkew: number;
  /** Unique kinematic signature for anti-repeat verification */
  signature: string;
}

export interface ChoreoBeat {
  cut: CutLine;
  /** True if this beat intentionally hitches / lands off-rhythm (opening to snatch!) */
  hitch?: boolean;
  /** Target spacing in meters (close enough for real physical edge-to-edge blade crossing!) */
  idealRange: number;
  /** Beat spacing multiplier relative to shared rhythm period */
  beatFraction: number;
}

export interface ChoreoSequenceSpec {
  id: ChoreoSequenceId;
  nameRu: string;
  nameEn: string;
  /** Whether the phrase ends with a clear human LET-OFF opening */
  endsWithLetoff: boolean;
  beats: readonly ChoreoBeat[];
}

export interface RoundOutcome {
  winner: 'player' | 'bot';
  method: DeathMethod;
  headlineRu: string;
  subtitleEn: string;
  roundNumber: number;
  playerScore: number;
  botScore: number;
  matchFinished: boolean;
  longestRally: number;
  snatchesLanded: number;
}

/**
 * Minimal UI state snapshot — NOTE: during `screen === 'fighting'`,
 * NO HUD elements are rendered over the duel (swords, hands, and hall only!).
 * Menus (title, round_end, match_end) remain all-Russian CRT.
 */
export interface HudSnapshot {
  screen: DuelScreen;
  pointerLocked: boolean;
  roundNumber: number;
  playerScore: number;
  botScore: number;
  roundOutcome: RoundOutcome | null;
  gamepadConnected: boolean;
}
