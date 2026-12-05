// Fully procedural WebAudio SFX — no asset files needed.
class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  musicGain: GainNode | null = null;
  sfxGain: GainNode | null = null;
  ambientGain: GainNode | null = null;
  enabled = true;
  musicEnabled = true;
  started = false;
  ambientNodes: AudioNode[] = [];
  private noiseBuf: AudioBuffer | null = null;
  private musicTimer: number | null = null;
  private nextNote = 0;
  private intensity = 0;
  private droneNodes: AudioNode[] = [];

  init() {
    if (this.ctx) {
      this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.9;
    this.sfxGain.connect(this.master);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.26;
    this.musicGain.connect(this.master);
    this.ambientGain = this.ctx.createGain();
    this.ambientGain.gain.value = 0.32;
    this.ambientGain.connect(this.master);
    // pink-ish noise buffer
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.14;
    }
    this.noiseBuf = buf;
    this.started = true;
  }

  setVolumes(master: number, music: number, sfx: number) {
    if (!this.ctx) return;
    this.master!.gain.value = master;
    this.musicGain!.gain.value = music;
    this.sfxGain!.gain.value = sfx;
  }

  private nowT() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private noise(dur: number, gain: number, filterFreq: number, filterType: BiquadFilterType = 'bandpass', attack = 0.003, q = 1) {
    if (!this.ctx || !this.noiseBuf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = filterFreq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    const t = this.nowT();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfxGain!);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  private beep(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', dest?: AudioNode, slideTo?: number) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = type;
    const g = this.ctx.createGain();
    const t = this.nowT();
    o.frequency.setValueAtTime(freq, t);
    if (slideTo !== undefined) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest ?? this.sfxGain!);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  click() {
    if (!this.enabled) return;
    this.init();
    this.beep(1300, 0.045, 0.06, 'square');
    this.beep(2400, 0.03, 0.03, 'sine');
  }

  hover() {
    if (!this.enabled) return;
    this.init();
    this.beep(1800, 0.025, 0.02, 'sine');
  }

  select() {
    if (!this.enabled) return;
    this.init();
    this.beep(660, 0.09, 0.08, 'triangle');
    setTimeout(() => this.beep(990, 0.12, 0.07, 'triangle'), 60);
  }

  // distant artillery/explosion
  boom(strength = 1, when?: number) {
    if (!this.enabled || !this.ctx || !this.noiseBuf) return;
    const t = (when ?? this.nowT());
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = 0.6 + Math.random() * 0.3;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900 * strength, t);
    lp.frequency.exponentialRampToValueAtTime(90, t + 1.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.55 * strength, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.7);
    src.connect(lp).connect(g).connect(this.sfxGain!);
    src.start(t);
    src.stop(t + 1.8);
    // sub thump
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(70 * strength, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.6);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.5 * strength, t + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
    o.connect(og).connect(this.sfxGain!);
    o.start(t);
    o.stop(t + 0.9);
  }

  gunshot(distance = 1) {
    if (!this.enabled) return;
    this.init();
    const d = Math.min(1, Math.max(0.15, 1 / distance));
    this.noise(0.12 + d * 0.1, 0.22 * d, 2200 * (0.6 + d * 0.6), 'bandpass', 0.001, 0.7);
    this.noise(0.2, 0.1 * d, 300, 'lowpass', 0.002, 0.5);
  }

  rifle() {
    if (!this.enabled) return;
    this.init();
    this.noise(0.09, 0.2, 2600, 'bandpass', 0.001, 0.6);
    this.noise(0.16, 0.08, 420, 'lowpass', 0.002, 0.5);
    this.beep(120, 0.06, 0.05, 'sine', undefined, 60);
  }

  explosion(size = 1) {
    if (!this.enabled) return;
    this.init();
    this.boom(size);
  }

  whistle() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    const g = this.ctx.createGain();
    const t = this.nowT();
    o.frequency.setValueAtTime(800, t);
    o.frequency.linearRampToValueAtTime(1500, t + 0.4);
    o.frequency.linearRampToValueAtTime(1100, t + 0.55);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(g).connect(this.sfxGain!);
    o.start(t);
    o.stop(t + 0.62);
  }

  hit() {
    if (!this.enabled) return;
    this.init();
    this.noise(0.1, 0.12, 1800, 'bandpass', 0.001, 2);
    this.beep(180, 0.08, 0.06, 'sine', undefined, 80);
  }

  reload() {
    if (!this.enabled) return;
    this.init();
    this.noise(0.05, 0.08, 3400, 'bandpass', 0.001, 3);
    setTimeout(() => this.noise(0.06, 0.1, 1800, 'bandpass', 0.001, 2), 140);
    setTimeout(() => this.noise(0.05, 0.12, 2600, 'bandpass', 0.001, 2), 300);
  }

  whoosh() {
    if (!this.enabled) return;
    this.init();
    this.noise(0.5, 0.1, 900, 'bandpass', 0.03, 0.7);
  }

  alarm() {
    if (!this.enabled) return;
    this.init();
    this.beep(880, 0.18, 0.07, 'sawtooth');
    setTimeout(() => this.beep(660, 0.18, 0.07, 'sawtooth'), 200);
    setTimeout(() => this.beep(880, 0.18, 0.07, 'sawtooth'), 400);
  }

  victory() {
    if (!this.enabled) return;
    this.init();
    const notes = [392, 523, 659, 784];
    notes.forEach((n, i) => setTimeout(() => this.beep(n, 0.4, 0.1, 'triangle'), i * 140));
  }

  defeat() {
    if (!this.enabled) return;
    this.init();
    const notes = [330, 262, 220, 165];
    notes.forEach((n, i) => setTimeout(() => this.beep(n, 0.5, 0.1, 'triangle'), i * 180));
  }

  // ---- ambient battlefield bed ----
  startAmbient(kind: 'strategy' | 'battle') {
    if (!this.enabled || this.ambientNodes.length > 0) return;
    this.init();
    if (!this.ctx || !this.noiseBuf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = kind === 'battle' ? 520 : 260;
    const g = this.ctx.createGain();
    g.gain.value = 0.3;
    src.connect(lp).connect(g).connect(this.ambientGain!);
    src.start();
    this.ambientNodes.push(src, lp, g);
  }

  stopAmbient() {
    for (const n of this.ambientNodes) {
      try {
        (n as any).stop?.();
        n.disconnect();
      } catch (e) {}
    }
    this.ambientNodes = [];
  }

  // ---- dark generative music ----
  startMusic() {
    if (this.musicTimer !== null || !this.enabled) return;
    this.init();
    if (!this.ctx) return;
    // low drone
    const drone = this.ctx.createOscillator();
    drone.type = 'sawtooth';
    drone.frequency.value = 55;
    const dFilter = this.ctx.createBiquadFilter();
    dFilter.type = 'lowpass';
    dFilter.frequency.value = 180;
    const dg = this.ctx.createGain();
    dg.gain.value = 0.06;
    drone.connect(dFilter).connect(dg).connect(this.musicGain!);
    drone.start();
    this.droneNodes.push(drone, dFilter, dg);
    const drone2 = this.ctx.createOscillator();
    drone2.type = 'triangle';
    drone2.frequency.value = 82.4;
    const dg2 = this.ctx.createGain();
    dg2.gain.value = 0.025;
    drone2.connect(dg2).connect(this.musicGain!);
    drone2.start();
    this.droneNodes.push(drone2, dg2);
    this.musicTimer = window.setInterval(() => this.musicTick(), 250);
  }

  private musicTick() {
    if (!this.ctx || !this.musicEnabled || this.musicTimer === null) return;
    const t = this.ctx.currentTime;
    if (t < this.nextNote) return;
    // sparse pentatonic minor motif
    const scale = [220, 246.9, 261.6, 329.6, 349.2, 440, 493.9];
    const root = scale[Math.floor(Math.random() * scale.length)];
    const oct = Math.random() < 0.35 ? 2 : 1;
    this.pad(root * oct, 3.5, 0.035);
    if (Math.random() < 0.5) this.pad(root * 1.5, 2.5, 0.02);
    this.nextNote = t + 1.6 + Math.random() * 2.8;
  }

  private pad(freq: number, dur: number, gain: number) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    o.detune.value = (Math.random() - 0.5) * 12;
    const o2 = this.ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = freq * 2.001;
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    o2.connect(g);
    g.connect(this.musicGain!);
    o.start(t);
    o2.start(t);
    o.stop(t + dur + 0.1);
    o2.stop(t + dur + 0.1);
  }

  stopMusic() {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    for (const n of this.droneNodes) {
      try {
        (n as any).stop?.();
        n.disconnect();
      } catch (e) {}
    }
    this.droneNodes = [];
  }

  setIntensity(v: number) {
    this.intensity = v;
  }

  // music for battle: rhythmic percussion
  battleTension(level: number) {
    this.setIntensity(level);
  }

  dispose() {
    this.stopMusic();
    this.stopAmbient();
  }
}

export const Sound = new AudioEngine();
