import type { PoseFrame } from '../../core/tracking/types';
import { fastPinch, fingerReach, landmarkDistance, pinchRatio, PINCH_CLOSE_RATIO, PINCH_RELEASE_RATIO, PINCH_WIDE_OPEN_RATIO } from '../../core/tracking/HandGeometry';
export type HandPoint = { x: number; y: number; held: boolean; edge: 'down' | 'up' | null };
export const HAND_POINT_MAX_AGE_MS = 400;
type PointerSpace = { width: number; height: number; allowDrag: boolean };
const clamp = (n: number) => Math.max(0, Math.min(1, n));
/** Palm-relative pinch with hysteresis, real-time debounce and open-to-arm.
 * Loss, a changed hand or a long frame gap always cancels the pending click. */
export class HandGesture {
  private last = -Infinity;
  private side?: string;
  private openSince = -Infinity;
  private candidateSince = -Infinity;
  private candidate = false;
  private armed = false;
  private held = false;
  private position?: { x: number; y: number };
  private pinchAnchor?: { x: number; y: number };
  private dragBase?: { x: number; y: number };
  private lockAt = 0;
  private pressedAt = 0;
  private releaseUntil = 0;
  private dragSince = -Infinity;
  private dragging = false;
  private fistSince = Infinity;
  private fist = false;
  private previousRatio = Infinity;
  reset(): void { this.last = this.openSince = this.candidateSince = -Infinity; this.armed = this.held = this.candidate = false; this.side = undefined; this.position = this.pinchAnchor = this.dragBase = undefined; this.dragging = false; this.previousRatio = Infinity; this.fistSince = Infinity; this.fist = false; this.releaseUntil = 0; this.dragSince = -Infinity; }
  update(frame: PoseFrame, now = performance.now(), space: PointerSpace = { width: 1000, height: 1000, allowDrag: true }): HandPoint | null {
    const points = frame.landmarks, time = frame.timestampMs;
    if (points.length !== 21 || !Number.isFinite(time) || !Number.isFinite(now) || now - time > HAND_POINT_MAX_AGE_MS ||
      time > now + 50 || time <= this.last || points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) { this.reset(); return null; }
    if (time - this.last > HAND_POINT_MAX_AGE_MS || (this.side && frame.handedness && this.side !== frame.handedness)) this.reset();
    const elapsed = time - this.last;
    const dt = Math.min(100, elapsed); this.last = time; this.side = frame.handedness;
    const aspect = frame.imageAspectRatio ?? 4 / 3;
    const palm = landmarkDistance(points[5], points[17], aspect);
    const pinch = pinchRatio(points, frame.worldLandmarks, aspect);
    if (!(palm >= .025 && palm <= .7) || !Number.isFinite(pinch)) { this.reset(); return null; }
    const reach = fingerReach(points, frame.worldLandmarks, aspect);
    if (this.fist) {
      if (reach > 1.45 && pinch > .58) { this.fist = false; this.fistSince = Infinity; }
    } else if (!this.held && !this.candidate && reach < 1.2 && pinch > .4) {
      this.fistSince = Math.min(this.fistSince, time);
      this.fist = time - this.fistSince >= 55;
    } else {
      this.fistSince = Infinity;
    }
    // The thumb can cross the index while turning a fist. Wait for a real open
    // hand before another click; the player can keep moving the pointer.
    const ratio = this.fist ? 1 : pinch;
    const quickClose = !this.fist && fastPinch(ratio, this.previousRatio, elapsed, reach);
    if (this.fist) { this.armed = false; this.openSince = -Infinity; }
    const target = { x: clamp((1-points[9].x-.16)/.68), y: clamp((points[9].y-.12)/.72) };
    const alpha = 1-Math.exp(-dt/45);
    // Capture the last OPEN-hand cursor position, before closing fingers can
    // perturb the measured palm. Buttons stay anchored through release;
    // dragging is reserved for a sustained, deliberate move on canvas/ranges.
    if (this.armed && !this.pinchAnchor && ratio < .65 && (this.previousRatio >= .65 || ratio < PINCH_CLOSE_RATIO)) {
      this.pinchAnchor = { ...(this.position ?? target) }; this.lockAt = time; this.dragging = false; this.dragSince = -Infinity;
    }
    this.previousRatio = ratio;
    let edge: HandPoint['edge'] = null;
    if (!this.armed) {
      if (!this.fist && ratio > .58) { if (this.openSince === -Infinity) this.openSince = time; if (time-this.openSince >= 160) this.armed = true; }
      else this.openSince = -Infinity;
    } else {
      const closed = this.held ? ratio < PINCH_RELEASE_RATIO : quickClose || ratio < PINCH_CLOSE_RATIO;
      if (closed !== this.candidate) {
        this.candidate = closed;
        this.candidateSince = time;
      }
      const clearEdge = closed ? quickClose : ratio >= PINCH_WIDE_OPEN_RATIO;
      if (closed !== this.held && (clearEdge || time - this.candidateSince >= (closed ? 20 : 28))) {
        this.held = closed;
        edge = closed ? 'down' : 'up';
      }
    }
    if (edge === 'down') {
      if (this.releaseUntil > 0) { this.pinchAnchor = { ...this.position! }; this.releaseUntil = 0; this.dragging = false; this.dragSince = -Infinity; }
      this.pressedAt = time; this.dragBase = { ...target };
    }
    if (edge === 'up') this.releaseUntil = time + 120;
    if (this.pinchAnchor && !this.held && edge !== 'up' && time >= this.releaseUntil
      && (this.releaseUntil > 0 || ratio >= .72 || time-this.lockAt > 400)) {
      this.pinchAnchor = this.dragBase = undefined; this.dragging = false; this.releaseUntil = 0;
    }
    if (this.pinchAnchor) {
      if (this.held && space.allowDrag && ratio < PINCH_RELEASE_RATIO && this.dragBase && time-this.pressedAt >= 200) {
        const dx=(target.x-this.dragBase.x)*space.width, dy=(target.y-this.dragBase.y)*space.height;
        if (!this.dragging) {
          if (Math.hypot(dx,dy) >= 24) {
            if (this.dragSince === -Infinity) this.dragSince = time;
            if (time-this.dragSince >= 80) { this.dragging = true; this.dragBase = { ...target }; }
          } else this.dragSince = -Infinity;
        }
        if (this.dragging) {
          const goal = { x: clamp(this.pinchAnchor.x+target.x-this.dragBase.x), y: clamp(this.pinchAnchor.y+target.y-this.dragBase.y) };
          this.position = { x: this.position!.x+(goal.x-this.position!.x)*alpha, y: this.position!.y+(goal.y-this.position!.y)*alpha };
        }
      }
      if (!this.dragging) this.position = { ...this.pinchAnchor };
    } else this.position = this.position ? { x: this.position.x+(target.x-this.position.x)*alpha, y: this.position.y+(target.y-this.position.y)*alpha } : target;
    return { ...this.position!, held: this.held, edge };
  }
}
