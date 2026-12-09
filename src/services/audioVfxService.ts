import type { SoundPackId } from '../types/models';

class AudioVfxService {
  private ctx: AudioContext | null = null;
  private unlocked = false;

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

  public playMove(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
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
    this.unlock();
    const v = volume * 0.28;
    this.playTone(620, 0.11, pack === 'retro-8bit' ? 'square' : 'triangle', v, 880);
    this.playTone(880, 0.14, 'sine', v * 0.65, 660, 0.06);
  }

  public playCheckmate(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    this.unlock();
    const v = volume * 0.34;
    this.playTone(140, 0.38, 'sawtooth', v * 0.7, 45);
    this.playTone(523.25, 0.14, 'triangle', v * 0.8, 523.25, 0.05);
    this.playTone(659.25, 0.14, 'triangle', v * 0.8, 659.25, 0.15);
    this.playTone(783.99, 0.28, 'triangle', v * 0.9, 783.99, 0.25);
  }

  public playSuccess(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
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
    const v = volume * 0.24;
    this.playTone(210, 0.14, 'sawtooth', v, 145);
    this.playTone(155, 0.18, 'sawtooth', v * 0.85, 110, 0.09);
  }

  public playLevelUp(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
    this.unlock();
    const v = volume * 0.3;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      this.playTone(f, 0.18, 'triangle', v, undefined, idx * 0.09);
    });
  }

  public playTick(pack: SoundPackId, volume: number) {
    if (pack === 'muted' || volume <= 0) return;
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
