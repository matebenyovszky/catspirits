import { associateHands, type HandMemory, type HandSide } from '../HandAssociation';
import type { PoseFrame } from '../types';

/** Associate observations with anatomical hands, then assign one active gesture owner. */
export class ActiveGestureHands {
  private readonly wrists = new Map<HandSide, HandMemory>();
  private active?: HandSide;
  private held = false;

  update<T extends { held: boolean; edge: 'down' | 'up' | null }>(
    frame: PoseFrame,
    evaluate: (side: HandSide, hand: PoseFrame, active: boolean) => T | null,
    lost: (side: HandSide) => void,
    keepOwner = false,
  ) {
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
      const point = evaluate(side, handFrame, side === this.active);
      if (!point) return [];
      this.wrists.set(side, { wrist, bodyBound: side === bodySide });
      return [{ side, point, frame: handFrame }];
    });
    for (const side of ['Left', 'Right'] as const) {
      if (!this.wrists.has(side)) lost(side);
    }

    const current = samples.find(sample => sample.side === this.active);
    // Let either hand take over with a new pinch. Finish a captured press
    // with its original hand even if the other hand pinches in the meantime.
    const pressing = this.held || current?.point.edge === 'down' ? undefined : samples.find(sample => sample.point.edge === 'down');
    const next = keepOwner && this.active ? current : pressing ?? current ?? samples.find(sample => sample.frame.landmarks === frame.landmarks) ?? samples[0];
    const switched = this.active !== next?.side;
    if (next || !keepOwner) this.active = next?.side;
    this.held = next?.point.held ?? false;
    return next && { ...next, switched };
  }

  reset(): void {
    this.wrists.clear();
    this.active = undefined;
    this.held = false;
  }
}
