import { ActiveGestureHands } from '../tracking/gestures/ActiveGestureHands';
import type { PoseFrame } from '../tracking/types';
import { RobotPinchInput } from './RobotPinchInput';

/** Keep each hand's grip and depth calibration independent. An occupied gripper retains its owner. */
export class RobotGestureHands {
  private readonly selector = new ActiveGestureHands();
  private readonly hands = { Left: new RobotPinchInput('hand'), Right: new RobotPinchInput('hand') };

  update(frame: PoseFrame | null, now: number, holding: boolean) {
    if (!frame) { this.rearm(); return; }
    return this.selector.update(frame, (side, sample) => {
      const state = this.hands[side].update(sample, now, holding);
      if (!state) return null;
      const edge = state.grip === 'closed' ? 'down' : state.grip === 'open' ? 'up' : null;
      return { ...state, held: state.armed && state.closed, edge } as const;
    }, side => this.hands[side].rearm(), holding);
  }

  reset(): void { this.selector.reset(); this.hands.Left.reset(); this.hands.Right.reset(); }
  rearm(): void { this.hands.Left.rearm(); this.hands.Right.rearm(); }
  calibrateDepth(): void { this.hands.Left.calibrateDepth(); this.hands.Right.calibrateDepth(); }
  setGesture(mode: 'hand' | 'pinch'): void { this.hands.Left.setGesture(mode); this.hands.Right.setGesture(mode); }
}
