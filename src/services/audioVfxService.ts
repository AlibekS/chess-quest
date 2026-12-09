import type { SoundPackId } from '../types/models';

/** Minimal shape of a chess.js move / position used to pick a sound */
interface MoveLike {
  captured?: string;
  san?: string;
  flags?: string;
  promotion?: string;
}
interface PositionLike {
  inCheck(): boolean;
  isCheckmate(): boolean;
}

type SampleName = 'Move' | 'Capture' | 'Check' | 'GenericNotify' | 'LowTime' | 'Victory' | 'Defeat' | 'Draw';

/** Sample-based packs (sounds from lichess-org/lila, AGPLv3+, see public/sounds/lichess/README.md) */
const SAMPLE_PACKS: Partial<Record<SoundPackId, string>> = {
  'lichess-sfx': 'sfx',
  'lichess-piano': 'piano',
  'lichess-nes': 'nes',
};

export function isSamplePack(pack: SoundPackId): boolean {
  return Boolean(SAMPLE_PACKS[pack]);
}

class AudioVfxService {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private buffers = new Map<string, AudioBuffer | null>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();

  public unlock = () => {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.unlocked = true;
  };

  // ---------- Sample playback (Lichess sound sets) ----------

  private sampleUrl(folder: string, name: SampleName): string {
    const base = import.meta.env.BASE_URL || '/';
    return `${base}sounds/lichess/${folder}/${name}.mp3`;
  }

  private loadSample(url: string): Promise<AudioBuffer | null> {
    if (this.buffers.has(url)) return Promise.resolve(this.buffers.get(url) ?? null);
    const pending = this.loading.get(url);
    if (pending) return pending;
    const p = (async () => {
      try {
        this.unlock();
        if (!this.ctx) return null;
        const res = await fetch(url);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.arrayBuffer();
        const buf = await this.ctx.decodeAudioData(data);
        this.buffers.set(url, buf);
        return buf;
      } catch {
        this.buffers.set(url, null);
        return null;
      } finally {
        this.loading.delete(url);
      }
    })();
    this.loading.set(url, p);
    return p;
  }

  /** Warm up the sample cache for a pack so the first move sound has no delay. */
  public preload(pack: SoundPackId) {
    const folder = SAMPLE_PACKS[pack];
    if (!folder || typeof window === 'undefined') return;
    (['Move', 'Capture', 'Check', 'GenericNotify'] as SampleName[]).forEach((n) => {
      void this.loadSample(this.sampleUrl(folder, n));
    });
  }

  private playSample(pack: SoundPackId, name: SampleName, volume: number): boolean {
    const folder = SAMPLE_PACKS[pack];
    if (!folder) return false;
    this.unlock();
    const url = this.sampleUrl(folder, name);
    const start = (buf: AudioBuffer | null) => {
      if (!buf || !this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1, volume));
      src.buffer = buf;
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();
    };
    const cached = this.buffers.get(url);
    if (cached !== undefined) start(cached);
    else void this.loadSample(url).then(start);
    return true;
  }

  // ---------- Synth fallback (legacy packs) ----------

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    endFreq?: number,
    delaySec = 0
  ) {
    if (!this.ctx || volume <= 0) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, endFreq), now + durationSec);
    }
    gain.gain.setValueAtTime(Math.max(0.001, volume), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  // ---------- Public API ----------

  public playMove(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    if (this.playSample(pack, 'Move', volume)) return;
    this.unlock();
    const v = volume * 0.25;
    if (pack === 'tactical-wood') {
      this.playTone(190, 0.06, 'triangle', v, 85);
      this.playTone(420, 0.025, 'sine', v * 0.4, 180);
    } else if (pack === 'crystal-synth') {
      this.playTone(540, 0.075, 'sine', v * 0.85, 680);
    } else {
      this.playTone(330, 0.055, 'square', v * 0.45, 220);
    }
  }

  public playCapture(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    if (this.playSample(pack, 'Capture', volume)) return;
    this.unlock();
    const v = volume * 0.3;
    if (pack === 'tactical-wood') {
      this.playTone(250, 0.08, 'sawtooth', v * 0.65, 65);
      this.playTone(520, 0.04, 'triangle', v * 0.5, 190);
    } else if (pack === 'crystal-synth') {
      this.playTone(760, 0.09, 'triangle', v * 0.9, 380);
    } else {
      this.playTone(460, 0.07, 'square', v * 0.55, 140);
    }
  }

  public playCheck(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    if (this.playSample(pack, 'Check', volume)) return;
    this.unlock();
    const v = volume * 0.28;
    this.playTone(620, 0.11, pack === 'retro-8bit' ? 'square' : 'triangle', v, 880);
    this.playTone(880, 0.14, 'sine', v * 0.65, 660, 0.06);
  }

  public playCheckmate(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    // Lichess plays the check sound on mate; the result sound follows from playGameEnd
    if (this.playSample(pack, 'Check', volume)) return;
    this.unlock();
    const v = volume * 0.34;
    this.playTone(140, 0.38, 'sawtooth', v * 0.7, 45);
    this.playTone(523.25, 0.14, 'triangle', v * 0.8, 523.25, 0.05);
    this.playTone(659.25, 0.14, 'triangle', v * 0.8, 659.25, 0.15);
    this.playTone(783.99, 0.28, 'triangle', v * 0.9, 783.99, 0.25);
  }

  /** Picks move / capture / check / mate sound for a move that was just played on `after`. */
  public playMoveResult(pack: SoundPackId, volume: number, mv: MoveLike, after: PositionLike) {
    if (after.isCheckmate()) this.playCheckmate(pack, volume);
    else if (after.inCheck()) this.playCheck(pack, volume);
    else if (mv.captured) this.playCapture(pack, volume);
    else this.playMove(pack, volume);
  }

  public playGameEnd(pack: SoundPackId, volume: number, outcome: 'win' | 'loss' | 'draw') {
    if (pack === 'muted' || volume <= 0) return;
    const sample: SampleName = outcome === 'win' ? 'Victory' : outcome === 'loss' ? 'Defeat' : 'Draw';
    if (this.playSample(pack, sample, volume)) return;
    if (outcome === 'win') this.playLevelUp(pack, volume);
    else if (outcome === 'loss') this.playError(pack, volume);
    else this.playSuccess(pack, volume * 0.6);
  }

  public playSuccess(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    if (this.playSample(pack, 'GenericNotify', volume)) return;
    this.unlock();
    const v = volume * 0.26;
    const type: OscillatorType = pack === 'retro-8bit' ? 'square' : 'sine';
    this.playTone(523.25, 0.09, type, v);
    this.playTone(659.25, 0.09, type, v, undefined, 0.07);
    this.playTone(783.99, 0.16, type, v, undefined, 0.14);
  }

  public playError(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    this.unlock();
    // Soft, short "wrong" cue (Lichess' own error sample is not freely licensed)
    const v = volume * (isSamplePack(pack) ? 0.16 : 0.24);
    this.playTone(210, 0.14, isSamplePack(pack) ? 'triangle' : 'sawtooth', v, 145);
    this.playTone(155, 0.18, isSamplePack(pack) ? 'triangle' : 'sawtooth', v * 0.85, 110, 0.09);
  }

  public playLevelUp(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    if (this.playSample(pack, 'Victory', volume)) return;
    this.unlock();
    const v = volume * 0.3;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      this.playTone(f, 0.18, 'triangle', v, undefined, idx * 0.09);
    });
  }

  public playTick(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    if (this.playSample(pack, 'LowTime', volume)) return;
    this.unlock();
    this.playTone(940, 0.035, 'sine', volume * 0.14, 720);
  }

  public triggerHaptic(enabled: boolean, pattern: number | number[] = 14) {
    if (!enabled || typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore on unsupported devices
    }
  }

  public isUnlocked(): boolean {
    return this.unlocked;
  }
}

export const audioVfx = new AudioVfxService();
