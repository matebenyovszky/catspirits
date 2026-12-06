import type { PoseFrame } from '../../core/tracking/types';
import { PinchGesture, HAND_POINT_MAX_AGE_MS } from '../../core/tracking/gestures';
import { PINCH_RELEASE_RATIO } from '../../core/tracking/HandGeometry';
export { HAND_POINT_MAX_AGE_MS } from '../../core/tracking/gestures';
export type HandPoint = { x: number; y: number; held: boolean; edge: 'down' | 'up' | null };

type PointerSpace = { width: number; height: number; allowDrag: boolean };
const clamp = (n: number) => Math.max(0, Math.min(1, n));
/** Palm-relative pinch with hysteresis, real-time debounce and open-to-arm.
 * Loss, a changed hand or a long frame gap always cancels the pending click. */
export class HandGesture {
  private last = -Infinity;
  private side?: string;
  private readonly pinch = new PinchGesture();
  private position?: { x: number; y: number };
  private pinchAnchor?: { x: number; y: number };
  private dragBase?: { x: number; y: number };
  private lockAt = 0;
  private pressedAt = 0;
  private releaseUntil = 0;
  private dragSince = -Infinity;
  private dragging = false;
  reset(): void {
    this.pinch.reset(); this.last = -Infinity; this.side = undefined;
    this.position = this.pinchAnchor = this.dragBase = undefined; this.dragging = false;
    this.releaseUntil = this.lockAt = 0; this.dragSince = -Infinity;
  }
  update(frame: PoseFrame, now = performance.now(), space: PointerSpace = { width: 1000, height: 1000, allowDrag: true }): HandPoint | null {
    const points = frame.landmarks, time = frame.timestampMs;
    if (time - this.last > HAND_POINT_MAX_AGE_MS || (this.side && frame.handedness && this.side !== frame.handedness)) this.reset();
    const state = this.pinch.update({ points, worldPoints: frame.worldLandmarks }, time, frame.imageAspectRatio ?? 4/3, now);
    if (!state) { this.reset(); return null; }
    const { held, ratio, edge } = state;
    const dt = Math.min(100, time-this.last); this.last = time; this.side = frame.handedness;
    const target = { x: clamp((1-points[9].x-.16)/.68), y: clamp((points[9].y-.12)/.72) };
    const alpha = 1-Math.exp(-dt/45);
    // Capture the last OPEN-hand cursor position, before closing fingers can
    // perturb the measured palm. Buttons stay anchored through release;
    // dragging is reserved for a sustained, deliberate move on canvas/ranges.
    if (state.closing && !this.pinchAnchor) {
      this.pinchAnchor = { ...(this.position ?? target) }; this.lockAt = time; this.dragging = false; this.dragSince = -Infinity;
    }
    if (edge === 'down') {
      if (this.releaseUntil > 0) { this.pinchAnchor = { ...this.position! }; this.releaseUntil = 0; this.dragging = false; this.dragSince = -Infinity; }
      this.pressedAt = time; this.dragBase = { ...target };
    }
    if (edge === 'up') this.releaseUntil = time + 120;
    if (this.pinchAnchor && !held && edge !== 'up' && time >= this.releaseUntil
      && (this.releaseUntil > 0 || ratio >= .72 || time-this.lockAt > 400)) {
      this.pinchAnchor = this.dragBase = undefined; this.dragging = false; this.releaseUntil = 0;
    }
    if (this.pinchAnchor) {
      if (held && space.allowDrag && ratio < PINCH_RELEASE_RATIO && this.dragBase && time-this.pressedAt >= 200) {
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
    return { ...this.position!, held, edge };
  }
}
