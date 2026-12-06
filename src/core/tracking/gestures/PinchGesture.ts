import { fastPinch, fingerReach, landmarkDistance, pinchRatio, PINCH_CLOSE_RATIO, PINCH_RELEASE_RATIO, PINCH_WIDE_OPEN_RATIO } from '../HandGeometry';
import type { PoseLandmark } from '../types';

export type GestureHand = { points: readonly PoseLandmark[]; worldPoints?: readonly PoseLandmark[] };
export const HAND_POINT_MAX_AGE_MS = 400;
export type GestureEdge = 'down' | 'up' | null;

/** One instance per tracked hand. A loss cancels the gesture without a release edge. */
export class PinchGesture {
  private last = -Infinity;
  private openSince = -Infinity;
  private resumeSince = Infinity;
  private candidateSince = -Infinity;
  private candidate = false;
  private armed = false;
  private held = false;
  private fistSince = Infinity;
  private fist = false;
  private previousRatio = Infinity;

  reset(): void {
    this.last = this.openSince = this.candidateSince = -Infinity;
    this.armed = this.held = this.candidate = this.fist = false;
    this.resumeSince = this.fistSince = this.previousRatio = Infinity;
  }

  update(hand: GestureHand, time: number, aspect: number, now = time, resumeHeld = false) {
    const { points, worldPoints } = hand;
    if (points.length !== 21 || !Number.isFinite(time) || !Number.isFinite(now) || time > now + 50 ||
        now - time > HAND_POINT_MAX_AGE_MS || !Number.isFinite(aspect) || aspect <= 0 ||
        points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) { this.reset(); return null; }
    if (time <= this.last) return null;
    if (time - this.last > HAND_POINT_MAX_AGE_MS) this.reset();
    const palm = landmarkDistance(points[5], points[17], aspect);
    const pinch = pinchRatio(points, worldPoints, aspect);
    if (!(palm >= .025 && palm <= .7) || !Number.isFinite(pinch)) { this.reset(); return null; }
    const reach = fingerReach(points, worldPoints, aspect);
    if (this.fist) {
      if (reach > 1.45 && pinch > .58) { this.fist = false; this.fistSince = Infinity; }
    } else if (!this.held && !this.candidate && reach < 1.2 && pinch > .4) {
      this.fistSince = Math.min(this.fistSince, time);
      this.fist = time - this.fistSince >= 55;
    } else this.fistSince = Infinity;

    const ratio = this.fist ? 1 : pinch;
    const previousRatio = this.previousRatio;
    const quickClose = !this.fist && fastPinch(ratio, previousRatio, time - this.last, reach);
    this.last = time;
    this.previousRatio = ratio;
    if (this.fist) { this.armed = false; this.openSince = -Infinity; }
    const closing = this.armed && ratio < .65 && (previousRatio >= .65 || ratio < PINCH_CLOSE_RATIO);
    let edge: GestureEdge = null;
    // Reconnect an already-held object without synthesizing a press on reacquisition.
    if (!this.armed && resumeHeld && !this.fist && ratio < PINCH_CLOSE_RATIO) {
      this.resumeSince = Math.min(this.resumeSince, time);
      if (time - this.resumeSince >= 100) this.armed = this.held = this.candidate = true;
    } else this.resumeSince = Infinity;
    if (!this.armed) {
      if (!this.fist && ratio > .58) {
        if (this.openSince === -Infinity) this.openSince = time;
        this.armed = time - this.openSince >= 160;
      } else this.openSince = -Infinity;
    } else {
      const closed = this.held ? ratio < PINCH_RELEASE_RATIO : quickClose || ratio < PINCH_CLOSE_RATIO;
      if (closed !== this.candidate) { this.candidate = closed; this.candidateSince = time; }
      if (closed !== this.held && ((closed ? quickClose : ratio >= PINCH_WIDE_OPEN_RATIO) ||
          time - this.candidateSince >= (closed ? 20 : 28))) {
        this.held = closed;
        edge = closed ? 'down' : 'up';
      }
    }
    return { held: this.held, edge, armed: this.armed, closing, ratio, reach, fist: this.fist };
  }
}
