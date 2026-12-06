import { validSword, type SwordFrame } from '../tracking/sword/types';

// Absence reserves the wand briefly, but only a fresh measurement can move it.
export class MeadowWandPriority {
  private last = -Infinity;
  private mediaTime?: number;
  private consecutive = 0;
  private acquired = false;

  owns(now: number): boolean { return this.acquired && now - this.last <= 350; }

  observe(frame: SwordFrame | null, now: number): boolean {
    const held = this.owns(now);
    if (!frame || !validSword(frame, now)) {
      this.consecutive = 0;
      return false;
    }
    const stamp = frame.timestampMs;
    if (stamp <= this.last || (frame.mediaTimeMs !== undefined && frame.mediaTimeMs === this.mediaTime)) return false;
    if (stamp - this.last > 180) this.consecutive = 0;
    this.last = stamp;
    this.mediaTime = frame.mediaTimeMs;
    this.acquired = held || ++this.consecutive >= 3;
    return this.acquired;
  }
}
