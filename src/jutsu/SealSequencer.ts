import { JUTSUS, getJutsuSeals } from './JutsuRegistry';
import type { JutsuDefinition, SealDifficultyMode, SealKey } from '../types';

const MAX_HISTORY = 12;

export interface SealStepOutcome {
  matchedJutsu: JutsuDefinition | null;
  cleared: boolean;
  history: SealKey[];
  /** Number of trailing seals matching the currently guided jutsu's prefix */
  guidedProgress: number;
}

export class SealSequencer {
  private history: SealKey[] = [];
  private mode: SealDifficultyMode = 'quick';
  private guidedJutsu: JutsuDefinition = JUTSUS[0];
  private guidedStep = 0;

  public setMode(mode: SealDifficultyMode): void {
    this.mode = mode;
    this.history = [];
    this.guidedStep = 0;
  }

  public getMode(): SealDifficultyMode {
    return this.mode;
  }

  public setGuidedJutsu(jutsu: JutsuDefinition): void {
    if (this.guidedJutsu.id !== jutsu.id) {
      this.guidedJutsu = jutsu;
      this.guidedStep = this.computeSuffixProgress();
    }
  }

  public getGuidedJutsu(): JutsuDefinition {
    return this.guidedJutsu;
  }

  public getExpectedNextSeal(): SealKey {
    const seq = getJutsuSeals(this.guidedJutsu, this.mode);
    return seq[Math.min(this.guidedStep, seq.length - 1)];
  }

  public getHistory(): SealKey[] {
    return [...this.history];
  }

  public clear(): void {
    this.history = [];
    this.guidedStep = 0;
  }

  public pushSeal(seal: SealKey): SealStepOutcome {
    if (seal === 'gassho') {
      this.history = [];
      this.guidedStep = 0;
      return {
        matchedJutsu: null,
        cleared: true,
        history: [],
        guidedProgress: 0
      };
    }

    this.history.push(seal);
    if (this.history.length > MAX_HISTORY) {
      this.history.shift();
    }

    // 1. Fault-tolerant progression for the currently guided jutsu:
    //    Transitional stray hand poses between seals won't wipe your completed steps!
    const guidedSeq = getJutsuSeals(this.guidedJutsu, this.mode);
    if (seal === guidedSeq[this.guidedStep]) {
      this.guidedStep++;
      if (this.guidedStep >= guidedSeq.length) {
        this.history = [];
        this.guidedStep = 0;
        return {
          matchedJutsu: this.guidedJutsu,
          cleared: false,
          history: [],
          guidedProgress: guidedSeq.length
        };
      }
    }

    // 2. Also allow free-casting ANY other jutsu via clean trailing seal match
    for (const jutsu of JUTSUS) {
      if (jutsu.id === this.guidedJutsu.id) continue;
      const seq = getJutsuSeals(jutsu, this.mode);
      if (this.history.length >= seq.length) {
        const tail = this.history.slice(this.history.length - seq.length);
        if (seq.every((s, idx) => s === tail[idx])) {
          this.history = [];
          this.guidedStep = 0;
          return {
            matchedJutsu: jutsu,
            cleared: false,
            history: [],
            guidedProgress: seq.length
          };
        }
      }
    }

    return {
      matchedJutsu: null,
      cleared: false,
      history: [...this.history],
      guidedProgress: this.guidedStep
    };
  }

  public computeGuidedProgress(): number {
    return this.guidedStep;
  }

  private computeSuffixProgress(): number {
    const seq = getJutsuSeals(this.guidedJutsu, this.mode);
    const maxCheck = Math.min(this.history.length, seq.length - 1);
    for (let len = maxCheck; len >= 1; len--) {
      let ok = true;
      for (let i = 0; i < len; i++) {
        if (this.history[this.history.length - len + i] !== seq[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return len;
    }
    return 0;
  }
}
