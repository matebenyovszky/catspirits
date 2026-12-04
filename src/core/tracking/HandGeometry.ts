import type { PoseLandmark } from './types';

type Points = readonly PoseLandmark[];

export function landmarkDistance(a: PoseLandmark | undefined, b: PoseLandmark | undefined, aspect = 1): number {
  if (!a || !b) return NaN;
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y, (a.z - b.z) * aspect);
}

function metricPalmWidth(world: Points | undefined): number {
  if (world?.length !== 21) return NaN;
  const width = landmarkDistance(world[5], world[17]);
  return width > .025 && width < .18 ? width : NaN;
}

/** Palm-width units. Keep strong depth evidence when fingertips overlap in the image. */
export function pinchRatio(points: Points, world: Points | undefined, aspect: number): number {
  const width = landmarkDistance(points[5], points[17], aspect);
  const image = width > .002 ? landmarkDistance(points[4], points[8], aspect) / width : NaN;
  const worldWidth = metricPalmWidth(world);
  const metric = world && Number.isFinite(worldWidth) ? landmarkDistance(world[4], world[8]) / worldWidth : NaN;
  if (!Number.isFinite(metric)) return image;
  if (!Number.isFinite(image) || metric >= .76) return metric;
  return Math.min(metric, Math.max(metric * .64, image));
}

export const PINCH_CLOSE_RATIO = .42;
export const PINCH_RELEASE_RATIO = .61;
export const PINCH_WIDE_OPEN_RATIO = .76;

/** A rapid, substantial close can land entirely between two camera samples.
 * Accept one near-contact sample after an open reading, or a slightly wider
 * fast close when the other fingers do not look like a fist. */
export function fastPinch(ratio: number, previous: number, elapsedMs: number, reach: number): boolean {
  const closeEnough = ratio <= .24 || (ratio <= .51 && reach >= 1.2);
  return closeEnough && elapsedMs > 0 && elapsedMs <= 110 && previous >= .62 && previous - ratio >= .22;
}

const fingerTips = [8, 12, 16, 20] as const;

/** Mean wrist-to-fingertip reach, in palm lengths. A straight finger seen
 * end-on still contributes its depth. Ignore the thumb, which also moves during a pinch. */
export function fingerReach(points: Points, world: Points | undefined, aspect: number): number {
  function reach(joints: Points, scale: number): number {
    const palm = landmarkDistance(joints[0], joints[9], scale);
    if (!(palm > .012)) return NaN;
    let sum = 0;
    let atWrist = 0;
    for (const tip of fingerTips) {
      const distance = landmarkDistance(joints[0], joints[tip], scale);
      if (distance < palm * .12) atWrist++;
      sum += distance;
    }
    if (atWrist >= 2) return NaN;
    return sum / (fingerTips.length * palm);
  }
  if (world && Number.isFinite(metricPalmWidth(world))) {
    const metric = reach(world, 1);
    if (Number.isFinite(metric)) return metric;
  }
  return reach(points, aspect);
}
