import { associateHands } from '../tracking/HandAssociation';
import { trackingLinesEnabled } from '../tracking/overlayPreference';
import type { PoseFrame, PoseLandmark } from '../tracking/types';
import type { Point2 } from '../tracking/sword/types';
export type HandPoint = Point2 & { id: 'left' | 'right' };
export type HandFrame = {
  timestampMs: number; imageAspectRatio: number; hands: HandPoint[];
  skeletons?: { time: number; left?: PoseLandmark[]; right?: PoseLandmark[] };
};
export const HAND_MAX_AGE_MS = 200;
export const HAND_RADIUS = .035;
export function validHands(frame: HandFrame, now: number): boolean {
  return Number.isFinite(frame.timestampMs) && frame.timestampMs <= now + 5 && now - frame.timestampMs <= HAND_MAX_AGE_MS
    && Number.isFinite(frame.imageAspectRatio) && frame.imageAspectRatio > 0
    && frame.hands.length > 0 && frame.hands.length <= 2 && new Set(frame.hands.map(h => h.id)).size === frame.hands.length
    && frame.hands.every(h => (h.id === 'left' || h.id === 'right') && Number.isFinite(h.x) && Number.isFinite(h.y) && h.x >= 0 && h.x <= 1 && h.y >= 0 && h.y <= 1);
}
/** Wrist hits keep their original scoring position. Attach fingers only when
 * the same capture has a recent detailed hand that agrees with a body wrist. */
export function handsFromPose(pose: PoseFrame, now: number): HandFrame | null {
  const hands: HandPoint[] = [];
  for (const [id, wrist, elbow] of [['left', 15, 13], ['right', 16, 14]] as const) {
    const w = pose.landmarks[wrist], e = pose.landmarks[elbow];
    if (w && e && (w.visibility ?? 0) >= .6 && (e.visibility ?? 0) >= .5
      && [w.x, w.y, e.x, e.y].every(Number.isFinite) && w.x >= 0 && w.x <= 1 && w.y >= 0 && w.y <= 1) hands.push({ id, x: w.x, y: w.y });
  }
  const frame: HandFrame = { timestampMs: pose.timestampMs, imageAspectRatio: pose.imageAspectRatio ?? 0, hands };
  if (!validHands(frame, now)) return null;
  const time = pose.handTimestampMs;
  if (trackingLinesEnabled() && pose.hands?.length && time !== undefined && time <= now + 5
      && now - time <= HAND_MAX_AGE_MS && Math.abs(time - frame.timestampMs) <= 130) {
    for (const { side, observation } of associateHands(pose.hands, pose.landmarks, new Map(), frame.imageAspectRatio)) {
      if (observation.bodySide !== side) continue;
      frame.skeletons ??= { time };
      frame.skeletons[side === 'Left' ? 'left' : 'right'] = observation.hand.points;
    }
  }
  return frame;
}
