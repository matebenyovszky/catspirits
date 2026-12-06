import { fingerReach } from '../HandGeometry';
import type { GestureHand } from './PinchGesture';

export type HandPosture = 'open' | 'closed';

/** Whole-hand pose, independent of the distance between thumb and index finger. */
export class HandClosure {
  private last = -Infinity;
  private candidate: HandPosture | null = null;
  private since = 0;
  private samples = 0;
  private posture: HandPosture | null = null;

  reset(): void {
    this.last = -Infinity; this.candidate = this.posture = null; this.samples = 0;
  }

  update(hand: GestureHand, time: number, aspect: number) {
    if (!Number.isFinite(time) || !(aspect > 0) || !Number.isFinite(aspect) || hand.points.length !== 21 ||
        ![8,12,16,20].every(i => { const p=hand.points[i]; return p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1; })) {
      this.reset(); return null;
    }
    if (time <= this.last) return null;
    if (time - this.last > 250) this.reset();
    const reach = fingerReach(hand.points, hand.worldPoints, aspect);
    if (!Number.isFinite(reach)) { this.reset(); return null; }
    this.last = time;
    const candidate = reach < 1.2 ? 'closed' : reach > 1.45 ? 'open' : null;
    if (!candidate || candidate !== this.candidate) {
      this.candidate = candidate; this.since = time; this.samples = 0;
    }
    const previous = this.posture;
    if (candidate && ++this.samples >= 3 && time - this.since >= 100) this.posture = candidate;
    return { candidate, posture: this.posture, changed: previous !== null && previous !== this.posture };
  }
}
