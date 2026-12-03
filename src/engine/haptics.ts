export type HapticEventKind =
  | 'rhythm_beat'
  | 'blade_deflect'
  | 'bind_slide'
  | 'bot_falter_cue'
  | 'rhythm_snatch'
  | 'landed_slash'
  | 'landed_stab'
  | 'dodge_snap'
  | 'pistol_shot'
  | 'body_impact'
  | 'bullet_block'
  | 'hand_sever';

export interface HapticPulseSpec {
  kind: HapticEventKind;
  durationMs: number;
  strongMagnitude: number;
  weakMagnitude: number;
  description: string;
}

/**
 * Controller Haptics Engine for Zero-HUD Fencing:
 * With zero HUD on screen, the controller hands speak the steel and the rhythm:
 * - Real blade contact deflect: bright metallic ring scaled by physical collision velocity
 * - Continuous bind-and-slide: textured steel-on-steel grind while edges remain touching
 * - Bot let-off / hitch: subtle flutter drop you feel in the steel as his tension breaks
 * - SNATCH THE RHYTHM (Prise de Fer): unmistakable dramatic rising beat-aside surge
 * - Landed slash / stab: heavy lethal thump scaled directly to damage & penetration
 */
export class DuelHapticsEngine {
  private lastEvent: HapticPulseSpec | null = null;

  public getLastEvent(): HapticPulseSpec | null {
    return this.lastEvent;
  }

  private playDualRumble(durationMs: number, strong: number, weak: number, delayMs = 0): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad) continue;
      const actuator = (
        pad as Gamepad & {
          vibrationActuator?: {
            playEffect?: (
              type: string,
              params: {
                startDelay?: number;
                duration: number;
                strongMagnitude: number;
                weakMagnitude: number;
              },
            ) => Promise<string>;
          };
        }
      ).vibrationActuator;

      if (actuator && typeof actuator.playEffect === 'function') {
        void actuator
          .playEffect('dual-rumble', {
            startDelay: Math.round(delayMs),
            duration: Math.round(durationMs),
            strongMagnitude: Math.min(1, Math.max(0, strong)),
            weakMagnitude: Math.min(1, Math.max(0, weak)),
          })
          .catch(() => {
            // Ignore unsupported actuator calls
          });
      }
    }
  }

  /** Subtle shared tempo heartbeat pulse felt through the grip */
  public triggerRhythmBeat(strength01 = 0.25): void {
    const s = Math.min(0.45, Math.max(0.1, strength01));
    const spec: HapticPulseSpec = {
      kind: 'rhythm_beat',
      durationMs: 36,
      strongMagnitude: s * 0.35,
      weakMagnitude: s * 0.22,
      description: 'Shared fencing tempo pulse',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  /** Real physical steel-on-steel deflection scaled by impact force & crossing angle */
  public triggerBladeDeflect(force01 = 0.8): void {
    const f = Math.min(1, Math.max(0.35, force01));
    const spec: HapticPulseSpec = {
      kind: 'blade_deflect',
      durationMs: Math.round(68 + f * 32),
      strongMagnitude: 0.28 + 0.24 * f,
      weakMagnitude: Math.min(1, 0.72 + 0.28 * f),
      description: 'Physical edge-on-edge steel ring',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  /** Continuous steel grind while blades physically bind & slide along each other */
  public triggerBindSlide(force01 = 0.7): void {
    const f = Math.min(1, Math.max(0.25, force01));
    const spec: HapticPulseSpec = {
      kind: 'bind_slide',
      durationMs: 48,
      strongMagnitude: 0.16 * f,
      weakMagnitude: 0.46 * f,
      description: 'Continuous edge bind-and-slide grind',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  /** Subtle slack/flutter cue when the opponent lets off or hitches his beat */
  public triggerBotFalterCue(): void {
    const spec: HapticPulseSpec = {
      kind: 'bot_falter_cue',
      durationMs: 52,
      strongMagnitude: 0.14,
      weakMagnitude: 0.26,
      description: 'Opponent rhythm let-off / hitch slack cue',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  /** THE SNATCH (Prise de Fer): theatrical surging double-pulse as tempo flips to player */
  public triggerRhythmSnatch(): void {
    const spec: HapticPulseSpec = {
      kind: 'rhythm_snatch',
      durationMs: 145,
      strongMagnitude: 0.76,
      weakMagnitude: 0.96,
      description: 'Prise de Fer rhythm snatch — tempo seized',
    };
    this.lastEvent = spec;
    this.playDualRumble(75, 0.52, 0.96, 0);
    this.playDualRumble(115, 0.82, 0.48, 72);
  }

  /** Lethal committed slash or stab landing in flesh (either direction) */
  public triggerLandedCut(damage: number, isStab = false): void {
    const dmg01 = Math.min(1, Math.max(0.25, damage / 60));
    const spec: HapticPulseSpec = {
      kind: isStab ? 'landed_stab' : 'landed_slash',
      durationMs: Math.round((isStab ? 190 : 165) + dmg01 * 95),
      strongMagnitude: Math.min(1, (isStab ? 0.62 : 0.5) + dmg01 * 0.48),
      weakMagnitude: (isStab ? 0.36 : 0.28) + dmg01 * 0.26,
      description: isStab ? 'Deep penetrating stab impact' : 'Heavy flesh slash impact',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  public triggerDodgeSnap(): void {
    const spec: HapticPulseSpec = {
      kind: 'dodge_snap',
      durationMs: 48,
      strongMagnitude: 0.22,
      weakMagnitude: 0.38,
      description: 'Swift zero-float fencer evade snap',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  public triggerPistolShot(): void {
    const spec: HapticPulseSpec = {
      kind: 'pistol_shot',
      durationMs: 115,
      strongMagnitude: 0.84,
      weakMagnitude: 0.46,
      description: 'Sharp Makarov PM recoil kick',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  public triggerBodyImpact(heavy: boolean): void {
    const spec: HapticPulseSpec = {
      kind: 'body_impact',
      durationMs: heavy ? 170 : 90,
      strongMagnitude: heavy ? 0.85 : 0.45,
      weakMagnitude: heavy ? 0.22 : 0.12,
      description: heavy ? 'Heavy wall/kick collision' : 'Grapple contact thump',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  /** Amendment 3: Crisp metallic shear ping when cutting a bullet out of the air */
  public triggerBulletBlock(deflected: boolean): void {
    const spec: HapticPulseSpec = {
      kind: 'bullet_block',
      durationMs: deflected ? 115 : 88,
      strongMagnitude: deflected ? 0.54 : 0.4,
      weakMagnitude: 0.98,
      description: deflected ? 'Deflected Makarov round off the blade' : 'Split Makarov round mid-air',
    };
    this.lastEvent = spec;
    this.playDualRumble(spec.durationMs, spec.strongMagnitude, spec.weakMagnitude);
  }

  /** Amendment 3: Visceral close-range hand sever impact + lingering shockwave */
  public triggerHandSever(): void {
    const spec: HapticPulseSpec = {
      kind: 'hand_sever',
      durationMs: 360,
      strongMagnitude: 1.0,
      weakMagnitude: 0.78,
      description: 'Close-range hand sever — Long Death triggered',
    };
    this.lastEvent = spec;
    this.playDualRumble(190, 1.0, 0.88, 0);
    this.playDualRumble(210, 0.72, 0.45, 195);
  }
}
