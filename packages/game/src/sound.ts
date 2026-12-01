// 声音：WebAudio 现合成（没有音频文件）。每个音效是一小段配方——振荡器的波形、起止频率、时长、可选的噪声。
// 浏览器要用户先按一下才让出声：第一次按键 / 点击时 unlock()。没有 AudioContext（无头测试、老浏览器）时整个是哑的，不报错。

type Wave = 'sine' | 'square' | 'sawtooth' | 'triangle';

interface Tone {
  wave: Wave;
  /** 起止频率（Hz） */
  f0: number;
  f1: number;
  /** 秒 */
  dur: number;
  gain: number;
  /** 晚多少秒开始 */
  at?: number;
}

interface Recipe {
  tones?: Tone[];
  /** 一段噪声：时长、音量、低通的起止频率 */
  noise?: { dur: number; gain: number; f0: number; f1: number; at?: number };
}

const T = (wave: Wave, f0: number, f1: number, dur: number, gain: number, at = 0): Tone => ({ wave, f0, f1, dur, gain, at });

const RECIPES = {
  shot: { tones: [T('square', 520, 140, 0.07, 0.16)], noise: { dur: 0.08, gain: 0.22, f0: 5000, f1: 900 } },
  shotSilent: { tones: [T('sine', 300, 120, 0.05, 0.08)], noise: { dur: 0.05, gain: 0.07, f0: 1800, f1: 500 } },
  enemyShot: { tones: [T('sawtooth', 300, 90, 0.09, 0.12)], noise: { dur: 0.07, gain: 0.12, f0: 2500, f1: 500 } },
  hit: { tones: [T('square', 900, 500, 0.035, 0.07)] },
  zap: { tones: [T('sawtooth', 1800, 400, 0.08, 0.07)], noise: { dur: 0.06, gain: 0.06, f0: 8000, f1: 3000 } },
  kill: { tones: [T('triangle', 420, 90, 0.18, 0.2), T('square', 880, 220, 0.08, 0.06)] },
  bossDown: { tones: [T('sawtooth', 220, 40, 0.7, 0.26), T('triangle', 660, 110, 0.4, 0.14)], noise: { dur: 0.5, gain: 0.2, f0: 2500, f1: 200 } },
  hurt: { tones: [T('sawtooth', 200, 70, 0.16, 0.22)], noise: { dur: 0.1, gain: 0.14, f0: 1500, f1: 300 } },
  echoHurt: { tones: [T('sine', 500, 180, 0.22, 0.14), T('sine', 250, 90, 0.3, 0.1, 0.05)] },
  ricochet: { tones: [T('sine', 2400, 900, 0.09, 0.07)] },
  reflect: { tones: [T('sine', 700, 1700, 0.09, 0.16), T('triangle', 1400, 2400, 0.07, 0.08, 0.03)] },
  pickup: { tones: [T('sine', 520, 780, 0.1, 0.16), T('sine', 780, 1170, 0.14, 0.14, 0.08)] },
  pickupBig: { tones: [T('sawtooth', 110, 55, 0.5, 0.2), T('sine', 440, 880, 0.2, 0.16), T('sine', 660, 1320, 0.3, 0.14, 0.14)], noise: { dur: 0.3, gain: 0.1, f0: 600, f1: 3000 } },
  seal: { tones: [T('square', 300, 600, 0.05, 0.08), T('square', 600, 600, 0.05, 0.08, 0.06)] },
  drop: { tones: [T('triangle', 300, 150, 0.1, 0.12)] },
  crate: { tones: [T('square', 440, 660, 0.06, 0.1), T('square', 660, 880, 0.08, 0.1, 0.06)] },
  cash: { tones: [T('sine', 1200, 1600, 0.05, 0.08)] },
  scream: { tones: [T('sawtooth', 900, 1500, 0.5, 0.2), T('square', 1350, 2100, 0.5, 0.1)], noise: { dur: 0.5, gain: 0.12, f0: 3000, f1: 6000 } },
  freeze: { tones: [T('sine', 1800, 500, 0.35, 0.16), T('triangle', 2400, 900, 0.25, 0.08)], noise: { dur: 0.3, gain: 0.1, f0: 9000, f1: 2000 } },
  thaw: { tones: [T('sine', 500, 1200, 0.15, 0.1)] },
  meltdown: { tones: [T('sawtooth', 160, 30, 0.8, 0.3)], noise: { dur: 0.7, gain: 0.34, f0: 4000, f1: 120 } },
  nova: { tones: [T('sawtooth', 240, 60, 0.3, 0.18)], noise: { dur: 0.2, gain: 0.12, f0: 1200, f1: 200 } },
  strikeWarn: { tones: [T('square', 1100, 1100, 0.07, 0.1), T('square', 1100, 1100, 0.07, 0.1, 0.14), T('square', 1100, 1100, 0.07, 0.1, 0.28)] },
  strike: { tones: [T('sawtooth', 1400, 60, 0.45, 0.26)], noise: { dur: 0.4, gain: 0.3, f0: 7000, f1: 200 } },
  dash: { noise: { dur: 0.16, gain: 0.16, f0: 600, f1: 4000 } },
  deny: { tones: [T('square', 180, 140, 0.1, 0.1)] },
  reload: { tones: [T('square', 260, 200, 0.04, 0.07), T('square', 180, 240, 0.04, 0.07, 0.12)] },
  reloaded: { tones: [T('square', 520, 760, 0.05, 0.08)] },
  medkit: { tones: [T('sine', 440, 660, 0.12, 0.14), T('sine', 660, 990, 0.16, 0.12, 0.1)] },
  alarm: { tones: [T('square', 620, 620, 0.22, 0.14), T('square', 470, 470, 0.22, 0.14, 0.24), T('square', 620, 620, 0.22, 0.14, 0.48), T('square', 470, 470, 0.22, 0.14, 0.72)] },
  wave: { tones: [T('sawtooth', 150, 220, 0.3, 0.14), T('sawtooth', 220, 150, 0.3, 0.14, 0.3)] },
  spotted: { tones: [T('square', 900, 1200, 0.06, 0.07)] },
  exfil: { tones: [T('sine', 660, 660, 0.08, 0.1), T('sine', 880, 880, 0.1, 0.1, 0.1)] },
  extract: { tones: [T('sine', 523, 523, 0.14, 0.16), T('sine', 659, 659, 0.14, 0.16, 0.14), T('sine', 784, 784, 0.14, 0.16, 0.28), T('sine', 1047, 1047, 0.4, 0.18, 0.42)] },
  death: { tones: [T('sawtooth', 300, 40, 0.9, 0.26), T('sine', 150, 30, 1.1, 0.2)] },
  click: { tones: [T('square', 700, 500, 0.03, 0.06)] },
  buy: { tones: [T('sine', 660, 990, 0.08, 0.12), T('sine', 990, 1320, 0.14, 0.12, 0.07)] },
} satisfies Record<string, Recipe>;

export type SoundName = keyof typeof RECIPES;

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  /** 一共放了多少个音效（调试、自检看接没接上） */
  played = 0;
  /** 同一个音效太密时丢掉：上一次是什么时候放的 */
  private readonly last = new Map<string, number>();

  constructor(
    private readonly muted = false,
    public volume = 0.6,
  ) {}

  /** 用户第一次按键 / 点击时调：建 AudioContext */
  unlock(): void {
    if (this.muted || this.ctx !== null) {
      if (this.ctx?.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const Ctor = (globalThis as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
      if (Ctor === undefined) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 1);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      let s = 12345;
      for (let i = 0; i < len; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        d[i] = (s / 2147483648) * 0.9;
      }
    } catch {
      this.ctx = null;
    }
  }

  play(name: SoundName, scale = 1): void {
    this.played++;
    const ctx = this.ctx;
    const master = this.master;
    if (ctx === null || master === null) return;
    const now = ctx.currentTime;
    const prev = this.last.get(name) ?? -1;
    if (now - prev < 0.03) return;
    this.last.set(name, now);
    const recipe: Recipe = RECIPES[name];
    for (const t of recipe.tones ?? []) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t0 = now + (t.at ?? 0);
      o.type = t.wave;
      o.frequency.setValueAtTime(t.f0, t0);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, t.f1), t0 + t.dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, t.gain * scale), t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + t.dur);
      o.connect(g);
      g.connect(master);
      o.start(t0);
      o.stop(t0 + t.dur + 0.02);
    }
    const n = recipe.noise;
    if (n !== undefined && this.noiseBuf !== null) {
      const src = ctx.createBufferSource();
      const f = ctx.createBiquadFilter();
      const g = ctx.createGain();
      const t0 = now + (n.at ?? 0);
      src.buffer = this.noiseBuf;
      f.type = 'lowpass';
      f.frequency.setValueAtTime(n.f0, t0);
      f.frequency.exponentialRampToValueAtTime(Math.max(40, n.f1), t0 + n.dur);
      g.gain.setValueAtTime(Math.max(0.0002, n.gain * scale), t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);
      src.connect(f);
      f.connect(g);
      g.connect(master);
      src.start(t0, Math.random() * 0.5, n.dur + 0.02);
    }
  }
}
