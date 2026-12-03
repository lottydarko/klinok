/**
 * 100% procedural Web Audio API sound engine for physical steel collisions,
 * blade bind-slides, shared rhythm pulse, bot let-off/hitch audio tells,
 * theatrical Prise de Fer rhythm snatch sting, deep slashes/stabs, and Soviet Makarov gunfire.
 */
export class DuelAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private humOsc: OscillatorNode | null = null;
  private muted = false;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.44;
      master.connect(ctx.destination);
      this.masterGain = master;

      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Subtle industrial Soviet warehouse fluorescent hum
      const hum = ctx.createOscillator();
      hum.type = 'sine';
      hum.frequency.value = 58;
      const humGain = ctx.createGain();
      humGain.gain.value = 0.028;
      hum.connect(humGain);
      humGain.connect(master);
      hum.start();
      this.humOsc = hum;
    } catch {
      // Ignore Web Audio errors on restricted headless environments
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.44, this.ctx.currentTime, 0.03);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /** Subtle organic floor/heart pulse keeping both fencers on the shared tempo */
  public playRhythmBeat(playerOwnsTempo: boolean, intensity = 0.45): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(playerOwnsTempo ? 92 : 68, now);
    osc.frequency.exponentialRampToValueAtTime(playerOwnsTempo ? 48 : 38, now + 0.11);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.12 * intensity, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /** Audible cue when the opponent lets off or hitches his beat (breath/boot scuff) */
  public playBotFalterCue(isHitch: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = isHitch ? 3.8 : 1.6;
    bp.frequency.setValueAtTime(isHitch ? 920 : 520, now);
    bp.frequency.exponentialRampToValueAtTime(isHitch ? 320 : 210, now + 0.22);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.26);
  }

  /** Subtle diegetic breath recovery inhale/exhale when combat adrenaline restores health */
  public playBreathRecovery(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.4;
    bp.frequency.setValueAtTime(340, now);
    bp.frequency.exponentialRampToValueAtTime(760, now + 0.18);
    bp.frequency.exponentialRampToValueAtTime(280, now + 0.46);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.5);
  }

  /**
   * THEATRICAL SNATCH STING (Prise de Fer):
   * Thunderous sub-bass drop + rising orchestral swell + shimmering French steel bell chord!
   */
  public playRhythmSnatchSting(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Deep cinematic sub impact + cello swell
    const sub = this.ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.45);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.001, now);
    subG.gain.linearRampToValueAtTime(0.62, now + 0.03);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    sub.connect(subG);
    subG.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.76);

    // Rising tension brass/string fifth
    const swell = this.ctx.createOscillator();
    swell.type = 'sawtooth';
    swell.frequency.setValueAtTime(146.8, now);
    swell.frequency.exponentialRampToValueAtTime(220, now + 0.24);
    const swellLp = this.ctx.createBiquadFilter();
    swellLp.type = 'lowpass';
    swellLp.frequency.setValueAtTime(380, now);
    swellLp.frequency.exponentialRampToValueAtTime(1600, now + 0.22);
    swellLp.frequency.exponentialRampToValueAtTime(260, now + 0.68);
    const swellG = this.ctx.createGain();
    swellG.gain.setValueAtTime(0.001, now);
    swellG.gain.linearRampToValueAtTime(0.22, now + 0.06);
    swellG.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    swell.connect(swellLp);
    swellLp.connect(swellG);
    swellG.connect(this.masterGain);
    swell.start(now);
    swell.stop(now + 0.72);

    // Resonant steel bell harmonics ringing through the warehouse
    const freqs = [1568, 2349, 3136, 4698, 6272];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.99, now + 0.85);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28 / (i + 1), now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.52 + i * 0.14);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.92);
    }
  }

  public playSwordWhoosh(heavy = false, pitchScale = 1.0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = heavy ? 3.2 : 4.2;
    filter.frequency.setValueAtTime((heavy ? 320 : 520) * pitchScale, now);
    filter.frequency.exponentialRampToValueAtTime((heavy ? 1200 : 1850) * pitchScale, now + 0.07);
    filter.frequency.exponentialRampToValueAtTime(250 * pitchScale, now + 0.2);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(heavy ? 0.52 : 0.36, now + 0.048);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.23);
  }

  /**
   * Physical blade-on-blade contact sound scaled by contact velocity, forte/foible pitch,
   * and rally escalation (higher rallies ring brighter and tighter like heated steel!).
   */
  public playSteelClash(intensity = 1.0, forteToFoible01 = 0.5, isBeatAside = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitchMul = 0.84 + forteToFoible01 * 0.44;
    const partials = isBeatAside
      ? [1540, 2620, 4180, 5920, 7420]
      : [1880, 3040, 4620, 6340];

    for (let i = 0; i < partials.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      const base = partials[i] * pitchMul * (0.96 + Math.random() * 0.08);
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * 0.96, now + 0.56);

      const g = this.ctx.createGain();
      const peak = (0.36 / (i + 1)) * intensity;
      g.gain.setValueAtTime(peak, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.34 + i * 0.11);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.72);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'highpass';
    bp.frequency.value = 2600 * pitchMul;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.48 * intensity, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.16);
  }

  public playSteelBindSlide(force01 = 0.8): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 7.2;
    bp.frequency.setValueAtTime(2100, now);
    bp.frequency.exponentialRampToValueAtTime(4950, now + 0.13);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.3 * force01, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.16);
  }

  public playFleshCut(dismember = false, isStab = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isStab ? 168 : dismember ? 155 : 128, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.21);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(dismember || isStab ? 0.76 : 0.56, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    sub.connect(subG);
    subG.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.26);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isStab ? 1320 : 980, now);
    bp.frequency.exponentialRampToValueAtTime(280, now + 0.19);
    bp.Q.value = isStab ? 2.4 : 1.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(dismember ? 0.64 : 0.48, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.23);
  }

  public playDodgeDilation(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.28);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.48, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  public playPistolShot(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4800, now);
    lp.frequency.exponentialRampToValueAtTime(520, now + 0.32);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.85, now);
    g.gain.exponentialRampToValueAtTime(0.14, now + 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.45);

    const punch = this.ctx.createOscillator();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(220, now);
    punch.frequency.exponentialRampToValueAtTime(42, now + 0.11);
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.65, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    punch.connect(pg);
    pg.connect(this.masterGain);
    punch.start(now);
    punch.stop(now + 0.14);
  }

  public playMechanicalClick(pitch = 1.0): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(720 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(210 * pitch, now + 0.04);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playBodyImpact(heavy = true): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(heavy ? 110 : 88, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.24);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.78 : 0.48, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  public playFootstep(heavy = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = heavy ? 420 : 320;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.2 : 0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.09);
  }

  /** Amendment 3: High-harmonic steel-vs-lead whistle + sharp ricochet ring when cutting a bullet out of the air */
  public playBulletSlice(deflected: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Bright resonant steel shear harmonics
    const freqs = deflected ? [2420, 4180, 6450, 8820] : [2950, 4920, 7200];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      const base = freqs[i] * (0.97 + Math.random() * 0.06);
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * (deflected ? 0.62 : 0.86), now + 0.36);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32 / (i + 1), now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.24 + i * 0.07);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.42);
    }

    // Supersonic lead split/ricochet whine
    const whine = this.ctx.createOscillator();
    whine.type = 'sawtooth';
    whine.frequency.setValueAtTime(deflected ? 3400 : 2100, now);
    whine.frequency.exponentialRampToValueAtTime(deflected ? 680 : 390, now + 0.22);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 5.5;
    bp.frequency.setValueAtTime(2400, now);
    const wg = this.ctx.createGain();
    wg.gain.setValueAtTime(0.24, now);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    whine.connect(bp);
    bp.connect(wg);
    wg.connect(this.masterGain);
    whine.start(now);
    whine.stop(now + 0.26);
  }

  /** Amendment 3: Leather holster draw / re-holster friction + faint Makarov steel click */
  public playHolsterRustle(drawing: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(drawing ? 640 : 980, now);
    bp.frequency.exponentialRampToValueAtTime(drawing ? 1320 : 460, now + 0.16);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.035);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.21);

    // Subtle steel snap when seating or clearing the holster
    const snap = this.ctx.createOscillator();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(drawing ? 1180 : 860, now + 0.07);
    snap.frequency.exponentialRampToValueAtTime(340, now + 0.11);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.setValueAtTime(0.14, now + 0.07);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    snap.connect(sg);
    sg.connect(this.masterGain);
    snap.start(now + 0.07);
    snap.stop(now + 0.13);
  }

  /** Amendment 3: Dropped sword or Makarov PM clattering across warehouse concrete */
  public playWeaponDropClatter(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const hits = [0, 0.11, 0.21];
    for (let h = 0; h < hits.length; h++) {
      const t = now + hits[h];
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1480 - h * 210 + Math.random() * 140, t);
      osc.frequency.exponentialRampToValueAtTime(420, t + 0.12);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.26 / (h + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.14);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.15);
    }
  }

  /** Amendment 3: Slow heavy arterial heartbeat thump during the 5.2s Long Death sequence */
  public playLongDeathPulse(intensity = 0.8): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const beats = [0, 0.16];
    for (let i = 0; i < beats.length; i++) {
      const t = now + beats[i];
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(i === 0 ? 64 : 52, t);
      osc.frequency.exponentialRampToValueAtTime(26, t + 0.22);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime((i === 0 ? 0.44 : 0.28) * intensity, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.28);
    }
  }

  public dispose(): void {
    try {
      this.humOsc?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.masterGain = null;
  }
}
