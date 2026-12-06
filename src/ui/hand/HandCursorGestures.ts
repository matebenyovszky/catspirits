import { ActiveGestureHands } from '../../core/tracking/gestures/ActiveGestureHands';
import type { PoseFrame } from '../../core/tracking/types';
import { HandGesture } from './HandGesture';

export class HandCursorGestures {
  private readonly selector = new ActiveGestureHands();
  private readonly gestures = { Left: new HandGesture(), Right: new HandGesture() };

  update(frame: PoseFrame, now: number, space: { width: number; height: number; allowDrag: boolean }) {
    return this.selector.update(frame, (side, hand, active) =>
      this.gestures[side].update(hand, now, { ...space, allowDrag: space.allowDrag && active }),
      side => this.gestures[side].reset());
  }

  reset(): void {
    this.selector.reset(); this.gestures.Left.reset(); this.gestures.Right.reset();
  }
}
