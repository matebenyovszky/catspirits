import { associateHands, type HandMemory, type HandSide } from '../../core/tracking/HandAssociation';
import type { PoseFrame } from '../../core/tracking/types';
import { HandGesture } from './HandGesture';

/** One cursor with independent pinch history for each visible hand. */
export class HandCursorGestures {
  private readonly gestures = { Left: new HandGesture(), Right: new HandGesture() };
  private readonly wrists = new Map<HandSide, HandMemory>();
  private active?: HandSide;
  private held = false;

  update(frame: PoseFrame, now: number, space: { width: number; height: number; allowDrag: boolean }) {
    const hands = frame.hands?.length ? frame.hands : [{
      side: frame.handedness === 'left' ? 'Left' : frame.handedness === 'right' ? 'Right' : '',
      score: frame.handednessScore ?? .5,
      points: frame.landmarks, worldPoints: frame.worldLandmarks,
    }];
    const body = Math.abs(frame.timestampMs - (frame.armTimestampMs ?? -Infinity)) <= 180 ? frame.armLandmarks ?? [] : [];
    const matches = associateHands(hands, body, this.wrists, frame.imageAspectRatio ?? 4 / 3);
    this.wrists.clear();
    const samples = matches.flatMap(({ side, observation }) => {
      const { hand, wrist, bodySide } = observation;
      const handFrame: PoseFrame = {
        ...frame, landmarks: hand.points, worldLandmarks: hand.worldPoints ?? [],
        handedness: side === 'Left' ? 'left' : 'right', handednessScore: hand.score,
      };
      const point = this.gestures[side].update(handFrame, now, {
        ...space, allowDrag: space.allowDrag && side === this.active,
      });
      if (!point) return [];
      this.wrists.set(side, { wrist, bodyBound: side === bodySide });
      return [{ side, point, frame: handFrame }];
    });
    for (const side of ['Left', 'Right'] as const) {
      if (!this.wrists.has(side)) this.gestures[side].reset();
    }

    const current = samples.find(sample => sample.side === this.active);
    // Let either hand take over with a new pinch. Finish a captured press
    // with its original hand even if the other hand pinches in the meantime.
    const pressing = this.held || current?.point.edge === 'down' ? undefined : samples.find(sample => sample.point.edge === 'down');
    const next = pressing ?? current ?? samples.find(sample => sample.frame.landmarks === frame.landmarks) ?? samples[0];
    const switched = this.active !== next?.side;
    this.active = next?.side;
    this.held = next?.point.held ?? false;
    return next && { ...next, switched };
  }

  reset(): void {
    this.gestures.Left.reset();
    this.gestures.Right.reset();
    this.wrists.clear();
    this.active = undefined;
    this.held = false;
  }
}
