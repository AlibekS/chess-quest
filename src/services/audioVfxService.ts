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

type SampleName = 'Move' | 'Capture' | 'Check' | 'GenericNotify' | 'LowTime' | 'Victory' | 'Defeat' | 'Draw' | 'Error';

interface SamplePack {
  /** Folder URL ending with '/' */
  base: () => string;
  /** Bundled pack to use while a remote pack can't be loaded (offline before the first cache) */
  offlineFallback?: SoundPackId;
  /** Which sample file plays for an event; null = this pack has no such sound */
  files: Partial<Record<SampleName, SampleName | null>>;
}

const localFolder = (folder: string) => () => `${import.meta.env.BASE_URL || '/'}sounds/lichess/${folder}/`;

/**
 * Lichess' classic "standard" set is not freely licensed, so it is not bundled: it is streamed for
 * personal use from the lila repository (pinned commit) and cached by the service worker after first use.
 */
const LICHESS_STANDARD_BASE =
  'https://raw.githubusercontent.com/lichess-org/lila/63b61af64fcb1e58e0f35c0c742b242ed22d58f3/public/sound/standard/';

const BUNDLED_FILES: SamplePack['files'] = { Error: null };

/** Sample-based packs (sfx/piano/nes: lichess-org/lila, AGPLv3+, see public/sounds/lichess/README.md) */
const SAMPLE_PACKS: Partial<Record<SoundPackId, SamplePack>> = {
  'lichess-standard': {
    base: () => LICHESS_STANDARD_BASE,
    offlineFallback: 'lichess-sfx',
    // Like on Lichess: no separate check sound (a check plays the move/capture sound), one notify for results
    files: { Check: null, Victory: 'GenericNotify', Defeat: 'GenericNotify', Draw: 'GenericNotify' },
  },
  'lichess-sfx': { base: localFolder('sfx'), files: BUNDLED_FILES },
  'lichess-piano': { base: localFolder('piano'), files: BUNDLED_FILES },
  'lichess-nes': { base: localFolder('nes'), files: BUNDLED_FILES },
};

export function isSamplePack(pack: SoundPackId): boolean {
  return Boolean(SAMPLE_PACKS[pack]);
}

/** File for an event in a pack: undefined = not a sample pack, null = pack has no such sound */
function sampleFile(pack: SoundPackId, name: SampleName): SampleName | null | undefined {
  const def = SAMPLE_PACKS[pack];
  if (!def) return undefined;
  return name in def.files ? (def.files[name] ?? null) : name;
}

class AudioVfxService {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private buffers = new Map<string, AudioBuffer | null>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  private failedAt = new Map<string, number>();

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

  private sampleUrl(pack: SoundPackId, file: SampleName): string {
    return `${SAMPLE_PACKS[pack]!.base()}${file}.mp3`;
  }

  private loadSample(url: string): Promise<AudioBuffer | null> {
    if (this.buffers.has(url)) return Promise.resolve(this.buffers.get(url) ?? null);
    const pending = this.loading.get(url);
    if (pending) return pending;
    const failedAt = this.failedAt.get(url);
    if (failedAt && Date.now() - failedAt < 30_000) return Promise.resolve(null);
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
        // Not cached permanently: a network sample may become reachable later (retry after 30 s)
        this.failedAt.set(url, Date.now());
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
    if (!SAMPLE_PACKS[pack] || typeof window === 'undefined') return;
    (['Move', 'Capture', 'Check', 'GenericNotify'] as SampleName[]).forEach((n) => {
      const file = sampleFile(pack, n);
      if (file) void this.loadSample(this.sampleUrl(pack, file));
    });
  }

  /** true = handled by the sample pack (played, or the pack deliberately has no such sound) */
  private playSample(pack: SoundPackId, name: SampleName, volume: number): boolean {
    const file = sampleFile(pack, name);
    if (file === undefined) return false;
    if (file === null) return name !== 'Error'; // packs without an error sample use the soft synth cue
    this.unlock();
    const url = this.sampleUrl(pack, file);
    const start = (buf: AudioBuffer | null) => {
      const fallback = SAMPLE_PACKS[pack]?.offlineFallback;
      if (!buf && fallback) {
        this.playSample(fallback, name, volume);
        return;
      }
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
    if (after.inCheck() && sampleFile(pack, 'Check') === null) {
      // Pack without a check sound (Lichess standard): play the move itself
      if (mv.captured) this.playCapture(pack, volume);
      else this.playMove(pack, volume);
    } else if (after.isCheckmate()) this.playCheckmate(pack, volume);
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
    if (sampleFile(pack, 'Error') && this.playSample(pack, 'Error', volume)) return;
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
