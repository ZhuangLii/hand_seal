import type { JutsuElement, JutsuId } from '../types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private ambienceStarted = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.68;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.ambienceStarted) {
      this.startAmbience();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.68, this.ctx.currentTime, 0.05);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private startAmbience(): void {
    if (!this.ctx || !this.masterGain) return;
    this.ambienceStarted = true;
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 390;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.045;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start();
  }

  /** Crisp Japanese wooden clack + ascending chakra pentatonic chime. */
  public playSealLock(stepIndex: number, element: JutsuElement): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // 1. Hyōshigi wooden clack
    const clack = this.ctx.createOscillator();
    const clackGain = this.ctx.createGain();
    clack.type = 'triangle';
    clack.frequency.setValueAtTime(1450, now);
    clack.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    clackGain.gain.setValueAtTime(0.24, now);
    clackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    clack.connect(clackGain);
    clackGain.connect(this.masterGain);
    clack.start(now);
    clack.stop(now + 0.07);

    // 2. Ascending Yo-scale chakra harmonic
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const freq = scale[stepIndex % scale.length] * (element === 'water' ? 1.0 : 0.94);
    const chime = this.ctx.createOscillator();
    const chimeGain = this.ctx.createGain();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(freq, now);
    chimeGain.gain.setValueAtTime(0.0001, now);
    chimeGain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    chimeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    chime.connect(chimeGain);
    chimeGain.connect(this.masterGain);
    chime.start(now);
    chime.stop(now + 0.3);
  }

  public playClearSeals(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.18);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playJutsuCast(element: JutsuElement, id: JutsuId): void {
    if (!this.ctx || !this.masterGain) return;
    if (id === 'katon_gokakyu') {
      this.playGokakyuSound();
      return;
    }
    if (id === 'katon_hosenka') {
      this.playHosenkaSound();
      return;
    }
    if (id === 'katon_ryuka') {
      this.playRyukaSound();
      return;
    }
    if (id === 'suiton_mizurappa') {
      this.playMizurappaSound();
      return;
    }
    if (id === 'suiton_suikodan') {
      this.playSuikodanSound();
      return;
    }
    if (id === 'suiton_suiryudan') {
      this.playSuiryudanSound();
      return;
    }
    const now = this.ctx.currentTime;

    // Taiko drum hit
    const taiko = this.ctx.createOscillator();
    const taikoGain = this.ctx.createGain();
    taiko.type = 'sine';
    taiko.frequency.setValueAtTime(140, now);
    taiko.frequency.exponentialRampToValueAtTime(42, now + 0.35);
    taikoGain.gain.setValueAtTime(0.45, now);
    taikoGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    taiko.connect(taikoGain);
    taikoGain.connect(this.masterGain);
    taiko.start(now);
    taiko.stop(now + 0.48);

    // Filtered noise burst for fire roar or surging water
    const dur = 1.25;
    const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = element === 'fire' ? 'lowpass' : 'bandpass';
    filter.frequency.setValueAtTime(element === 'fire' ? 680 : 1250, now);
    filter.frequency.exponentialRampToValueAtTime(element === 'fire' ? 240 : 480, now + dur);
    filter.Q.value = element === 'water' ? 1.4 : 0.9;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now);
  }

  /** Multi-phase Naruto Great Fireball audio: inhale -> blowtorch FWOOM -> deep impact DOON! */
  private playGokakyuSound(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // 1. Brief inhale/chakra draw (0.00s - 0.10s)
    const drawOsc = this.ctx.createOscillator();
    const drawGain = this.ctx.createGain();
    drawOsc.type = 'triangle';
    drawOsc.frequency.setValueAtTime(180, now);
    drawOsc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
    drawGain.gain.setValueAtTime(0.01, now);
    drawGain.gain.linearRampToValueAtTime(0.14, now + 0.08);
    drawGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    drawOsc.connect(drawGain);
    drawGain.connect(this.masterGain);
    drawOsc.start(now);
    drawOsc.stop(now + 0.12);

    // 2. Blowtorch ignition + roaring jet (0.09s - 2.1s)
    const dur = 2.05;
    const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const jetSrc = this.ctx.createBufferSource();
    jetSrc.buffer = buf;

    const jetFilter = this.ctx.createBiquadFilter();
    jetFilter.type = 'bandpass';
    jetFilter.frequency.setValueAtTime(1150, now + 0.09);
    jetFilter.frequency.exponentialRampToValueAtTime(320, now + 0.95);
    jetFilter.frequency.exponentialRampToValueAtTime(160, now + dur);
    jetFilter.Q.value = 0.75;

    const jetGain = this.ctx.createGain();
    jetGain.gain.setValueAtTime(0.001, now + 0.09);
    jetGain.gain.linearRampToValueAtTime(0.42, now + 0.16);
    jetGain.gain.setValueAtTime(0.36, now + 0.85);
    jetGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    jetSrc.connect(jetFilter);
    jetFilter.connect(jetGain);
    jetGain.connect(this.masterGain);
    jetSrc.start(now + 0.09);

    // 3. Taiko + sub-bass impact boom at peak collision (0.80s)
    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(135, now + 0.8);
    boom.frequency.exponentialRampToValueAtTime(34, now + 1.42);
    boomGain.gain.setValueAtTime(0.001, now + 0.8);
    boomGain.gain.linearRampToValueAtTime(0.55, now + 0.83);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
    boom.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now + 0.8);
    boom.stop(now + 1.52);
  }

  /**
   * Rapid-fire Phoenix Flower Jutsu (火遁 · 凤仙花之术) audio:
   * staccato machine-gun fire-puff bursts + concealed metallic shuriken SHING glints + staggered detonation thumps!
   */
  private playHosenkaSound(): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const out = this.masterGain;
    const now = ctx.currentTime;

    // Shared 0.22s white-noise buffer for crisp rapid fire puffs
    const puffLen = Math.floor(ctx.sampleRate * 0.22);
    const puffBuf = ctx.createBuffer(1, puffLen, ctx.sampleRate);
    const pData = puffBuf.getChannelData(0);
    for (let i = 0; i < puffLen; i++) pData[i] = Math.random() * 2 - 1;

    const shots = 12;
    for (let i = 0; i < shots; i++) {
      const t0 = now + 0.04 + i * 0.068;

      // 1. Crisp staccato mouth fire-puff ("FWOOM!")
      const src = ctx.createBufferSource();
      src.buffer = puffBuf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      const baseFreq = 980 + (i % 3) * 165;
      filt.frequency.setValueAtTime(baseFreq, t0);
      filt.frequency.exponentialRampToValueAtTime(290, t0 + 0.17);
      filt.Q.value = 1.15;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.24, t0 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);
      src.connect(filt);
      filt.connect(g);
      g.connect(out);
      src.start(t0);

      // 2. Concealed metallic shuriken high-harmonic "SHING!" glint on alternating shots
      if (i % 2 === 1) {
        const ring = ctx.createOscillator();
        const ringGain = ctx.createGain();
        ring.type = 'triangle';
        ring.frequency.setValueAtTime(3400 + (i % 4) * 260, t0 + 0.01);
        ring.frequency.exponentialRampToValueAtTime(2150, t0 + 0.14);
        ringGain.gain.setValueAtTime(0.001, t0 + 0.01);
        ringGain.gain.linearRampToValueAtTime(0.065, t0 + 0.025);
        ringGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
        ring.connect(ringGain);
        ringGain.connect(out);
        ring.start(t0 + 0.01);
        ring.stop(t0 + 0.17);
      }

      // 3. Staggered mini-fireball impact crack/thump ~0.42s after launch
      const tHit = t0 + 0.41;
      const thump = ctx.createOscillator();
      const thumpG = ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(145 + (i % 3) * 18, tHit);
      thump.frequency.exponentialRampToValueAtTime(44, tHit + 0.18);
      thumpG.gain.setValueAtTime(0.001, tHit);
      thumpG.gain.linearRampToValueAtTime(i === shots - 2 ? 0.34 : 0.19, tHit + 0.012);
      thumpG.gain.exponentialRampToValueAtTime(0.0001, tHit + 0.21);
      thump.connect(thumpG);
      thumpG.connect(out);
      thump.start(tHit);
      thump.stop(tHit + 0.23);
    }
  }

  /**
   * Dragon Flame Jutsu (火遁 · 龙火之术) audio:
   * taut ninja-wire ZING -> roaring low-register Eastern Fire Dragon howl + jet hurricane -> double piercing impact boom!
   */
  private playRyukaSound(): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const out = this.masterGain;
    const now = ctx.currentTime;

    // 1. Twin ninja-wire chakra ignition ZING (0.00s - 0.16s)
    const wire = ctx.createOscillator();
    const wireGain = ctx.createGain();
    wire.type = 'sawtooth';
    wire.frequency.setValueAtTime(680, now);
    wire.frequency.exponentialRampToValueAtTime(2480, now + 0.11);
    const wireFilt = ctx.createBiquadFilter();
    wireFilt.type = 'bandpass';
    wireFilt.frequency.value = 1850;
    wireFilt.Q.value = 3.2;
    wireGain.gain.setValueAtTime(0.001, now);
    wireGain.gain.linearRampToValueAtTime(0.16, now + 0.03);
    wireGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    wire.connect(wireFilt);
    wireFilt.connect(wireGain);
    wireGain.connect(out);
    wire.start(now);
    wire.stop(now + 0.2);

    // 2. Resonant Fire Dragon Roar (detuned formant sweep across sweeping S-coil, 0.09s - 2.05s)
    for (const detune of [-14, 11]) {
      const roarOsc = ctx.createOscillator();
      roarOsc.type = 'sawtooth';
      roarOsc.frequency.setValueAtTime(192, now + 0.09);
      roarOsc.frequency.exponentialRampToValueAtTime(255, now + 0.42);
      roarOsc.frequency.exponentialRampToValueAtTime(74, now + 1.98);
      roarOsc.detune.value = detune;

      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(640, now + 0.09);
      formant.frequency.exponentialRampToValueAtTime(1020, now + 0.55);
      formant.frequency.exponentialRampToValueAtTime(210, now + 1.98);
      formant.Q.value = 2.6;

      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now + 0.09);
      rGain.gain.linearRampToValueAtTime(0.16, now + 0.24);
      rGain.gain.setValueAtTime(0.14, now + 1.28);
      rGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.04);

      roarOsc.connect(formant);
      formant.connect(rGain);
      rGain.connect(out);
      roarOsc.start(now + 0.09);
      roarOsc.stop(now + 2.08);
    }

    // 3. High-velocity jet torrent noise (0.09s - 2.35s)
    const dur = 2.3;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const jet = ctx.createBufferSource();
    jet.buffer = buf;
    const jFilt = ctx.createBiquadFilter();
    jFilt.type = 'bandpass';
    jFilt.frequency.setValueAtTime(1450, now + 0.09);
    jFilt.frequency.exponentialRampToValueAtTime(460, now + 1.28);
    jFilt.frequency.exponentialRampToValueAtTime(170, now + dur);
    jFilt.Q.value = 0.7;

    const jGain = ctx.createGain();
    jGain.gain.setValueAtTime(0.001, now + 0.09);
    jGain.gain.linearRampToValueAtTime(0.42, now + 0.18);
    jGain.gain.setValueAtTime(0.36, now + 1.28);
    jGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    jet.connect(jFilt);
    jFilt.connect(jGain);
    jGain.connect(out);
    jet.start(now + 0.09);

    // 4. Primary piercing impact DOON (~1.29s) + sweeping far blast (~1.72s)
    for (const [delay, peak] of [
      [1.29, 0.56],
      [1.72, 0.36]
    ] as const) {
      const boom = ctx.createOscillator();
      const bGain = ctx.createGain();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(150, now + delay);
      boom.frequency.exponentialRampToValueAtTime(34, now + delay + 0.52);
      bGain.gain.setValueAtTime(0.001, now + delay);
      bGain.gain.linearRampToValueAtTime(peak, now + delay + 0.025);
      bGain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.58);
      boom.connect(bGain);
      bGain.connect(out);
      boom.start(now + delay);
      boom.stop(now + delay + 0.62);
    }
  }

  /**
   * Violent Water Wave (水遁 · 水乱波之术) audio:
   * high-pressure hydro-jet blast + shimmering spray hiss + twin crashing surge thumps!
   */
  private playMizurappaSound(): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const out = this.masterGain;
    const now = ctx.currentTime;

    const dur = 1.65;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // 1. Deep pressurized hydro-jet body
    const jet = ctx.createBufferSource();
    jet.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(1650, now);
    lp.frequency.exponentialRampToValueAtTime(520, now + 0.35);
    lp.frequency.exponentialRampToValueAtTime(280, now + dur);
    lp.Q.value = 0.95;

    const jg = ctx.createGain();
    jg.gain.setValueAtTime(0.001, now);
    jg.gain.linearRampToValueAtTime(0.42, now + 0.06);
    jg.gain.setValueAtTime(0.36, now + 0.98);
    jg.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    jet.connect(lp);
    lp.connect(jg);
    jg.connect(out);
    jet.start(now);

    // 2. Crisp foaming spray shimmer layer
    const hiss = ctx.createBufferSource();
    hiss.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2600, now);
    hp.frequency.exponentialRampToValueAtTime(1400, now + dur);

    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.001, now);
    hg.gain.linearRampToValueAtTime(0.14, now + 0.14);
    hg.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    hiss.connect(hp);
    hp.connect(hg);
    hg.connect(out);
    hiss.start(now);

    // 3. Twin surging impact thumps (0.17s & 0.62s)
    for (const [delay, peak] of [
      [0.17, 0.42],
      [0.62, 0.28]
    ] as const) {
      const thump = ctx.createOscillator();
      const tg = ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(138, now + delay);
      thump.frequency.exponentialRampToValueAtTime(42, now + delay + 0.36);
      tg.gain.setValueAtTime(0.001, now + delay);
      tg.gain.linearRampToValueAtTime(peak, now + delay + 0.02);
      tg.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.42);
      thump.connect(tg);
      tg.connect(out);
      thump.start(now + delay);
      thump.stop(now + delay + 0.45);
    }
  }

  /**
   * Water Shark Bomb (水遁 · 水鲛弹之术) audio:
   * hydro-vortex launch -> whistling torpedo water rush -> towering geyser SPLASH-BOOM (~0.92s)!
   */
  private playSuikodanSound(): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const out = this.masterGain;
    const now = ctx.currentTime;

    // 1. Torpedo launch & predatory rushing slipstream (0.0s - 1.05s)
    const rushDur = 1.05;
    const rushBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * rushDur), ctx.sampleRate);
    const rd = rushBuf.getChannelData(0);
    for (let i = 0; i < rd.length; i++) rd[i] = Math.random() * 2 - 1;

    const rush = ctx.createBufferSource();
    rush.buffer = rushBuf;
    const rf = ctx.createBiquadFilter();
    rf.type = 'bandpass';
    rf.frequency.setValueAtTime(520, now);
    rf.frequency.exponentialRampToValueAtTime(1850, now + 0.72);
    rf.frequency.exponentialRampToValueAtTime(920, now + rushDur);
    rf.Q.value = 1.8;

    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.001, now);
    rg.gain.linearRampToValueAtTime(0.32, now + 0.14);
    rg.gain.exponentialRampToValueAtTime(0.0001, now + rushDur);
    rush.connect(rf);
    rf.connect(rg);
    rg.connect(out);
    rush.start(now);

    // 2. Massive geyser SPLASH-BOOM at impact (0.92s) + cascading water rain wash!
    const splashDelay = 0.92;
    const splashDur = 1.45;
    const sBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * splashDur), ctx.sampleRate);
    const sd = sBuf.getChannelData(0);
    for (let i = 0; i < sd.length; i++) sd[i] = Math.random() * 2 - 1;

    const splash = ctx.createBufferSource();
    splash.buffer = sBuf;
    const sf = ctx.createBiquadFilter();
    sf.type = 'lowpass';
    sf.frequency.setValueAtTime(3400, now + splashDelay);
    sf.frequency.exponentialRampToValueAtTime(460, now + splashDelay + splashDur);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.001, now + splashDelay);
    sg.gain.linearRampToValueAtTime(0.46, now + splashDelay + 0.03);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + splashDelay + splashDur);
    splash.connect(sf);
    sf.connect(sg);
    sg.connect(out);
    splash.start(now + splashDelay);

    const boom = ctx.createOscillator();
    const bg = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(160, now + splashDelay);
    boom.frequency.exponentialRampToValueAtTime(36, now + splashDelay + 0.55);
    bg.gain.setValueAtTime(0.001, now + splashDelay);
    bg.gain.linearRampToValueAtTime(0.54, now + splashDelay + 0.02);
    bg.gain.exponentialRampToValueAtTime(0.0001, now + splashDelay + 0.62);
    boom.connect(bg);
    bg.connect(out);
    boom.start(now + splashDelay);
    boom.stop(now + splashDelay + 0.66);
  }

  /**
   * Water Dragon Jutsu (水遁 · 水龙弹之术) audio:
   * whirlpool eruption -> soaring crystalline Water Dragon roar -> colossal tidal tsunami crash (~1.82s)!
   */
  private playSuiryudanSound(): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const out = this.masterGain;
    const now = ctx.currentTime;

    // 1. Churning whirlpool & rising waterfall rush (0.0s - 2.1s)
    const riseDur = 2.05;
    const riseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * riseDur), ctx.sampleRate);
    const rd = riseBuf.getChannelData(0);
    for (let i = 0; i < rd.length; i++) rd[i] = Math.random() * 2 - 1;

    const vortex = ctx.createBufferSource();
    vortex.buffer = riseBuf;
    const vf = ctx.createBiquadFilter();
    vf.type = 'bandpass';
    vf.frequency.setValueAtTime(340, now);
    vf.frequency.exponentialRampToValueAtTime(1350, now + 1.1);
    vf.frequency.exponentialRampToValueAtTime(520, now + riseDur);
    vf.Q.value = 1.15;

    const vg = ctx.createGain();
    vg.gain.setValueAtTime(0.001, now);
    vg.gain.linearRampToValueAtTime(0.36, now + 0.22);
    vg.gain.setValueAtTime(0.32, now + 1.65);
    vg.gain.exponentialRampToValueAtTime(0.0001, now + riseDur);
    vortex.connect(vf);
    vf.connect(vg);
    vg.connect(out);
    vortex.start(now);

    // 2. Soaring crystalline aquatic Water Dragon Roar (0.20s - 1.85s)
    for (const [baseF, detune] of [
      [230, -10],
      [345, 9]
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseF, now + 0.2);
      osc.frequency.exponentialRampToValueAtTime(baseF * 1.48, now + 0.72);
      osc.frequency.exponentialRampToValueAtTime(baseF * 0.56, now + 1.82);
      osc.detune.value = detune;

      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(820, now + 0.2);
      f.frequency.exponentialRampToValueAtTime(1420, now + 0.85);
      f.frequency.exponentialRampToValueAtTime(380, now + 1.82);
      f.Q.value = 3.0;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now + 0.2);
      g.gain.linearRampToValueAtTime(0.14, now + 0.42);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.88);

      osc.connect(f);
      f.connect(g);
      g.connect(out);
      osc.start(now + 0.2);
      osc.stop(now + 1.92);
    }

    // 3. Colossal Tidal Tsunami Crash (1.82s) + Secondary Wave Wash (2.14s)
    const crashDelay = 1.82;
    const washDur = 1.85;
    const wBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * washDur), ctx.sampleRate);
    const wd = wBuf.getChannelData(0);
    for (let i = 0; i < wd.length; i++) wd[i] = Math.random() * 2 - 1;

    const wash = ctx.createBufferSource();
    wash.buffer = wBuf;
    const wf = ctx.createBiquadFilter();
    wf.type = 'lowpass';
    wf.frequency.setValueAtTime(4200, now + crashDelay);
    wf.frequency.exponentialRampToValueAtTime(380, now + crashDelay + washDur);
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.001, now + crashDelay);
    wg.gain.linearRampToValueAtTime(0.52, now + crashDelay + 0.035);
    wg.gain.exponentialRampToValueAtTime(0.0001, now + crashDelay + washDur);
    wash.connect(wf);
    wf.connect(wg);
    wg.connect(out);
    wash.start(now + crashDelay);

    for (const [dOff, peak] of [
      [0, 0.58],
      [0.32, 0.34]
    ] as const) {
      const boom = ctx.createOscillator();
      const bg = ctx.createGain();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(145, now + crashDelay + dOff);
      boom.frequency.exponentialRampToValueAtTime(32, now + crashDelay + dOff + 0.62);
      bg.gain.setValueAtTime(0.001, now + crashDelay + dOff);
      bg.gain.linearRampToValueAtTime(peak, now + crashDelay + dOff + 0.025);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + crashDelay + dOff + 0.68);
      boom.connect(bg);
      bg.connect(out);
      boom.start(now + crashDelay + dOff);
      boom.stop(now + crashDelay + dOff + 0.72);
    }
  }
}
