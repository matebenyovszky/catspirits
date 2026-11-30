import { expect, it } from 'vitest';
import { RobotPinchInput } from '../robot/RobotPinchInput';
import { handFixture } from '../robot/handFixture';
import { HandGesture } from '../../ui/hand/HandGesture';
import { fingerReach, pinchRatio } from './HandGeometry';
import type { PoseLandmark } from './types';

function worldFrom(points: PoseLandmark[]) {
  return points.map(p => ({ x: (p.x - .5) * .7, y: (p.y - .5) * .7, z: 0 }));
}

it('keeps overlapping fingertips apart in depth in both page and robot pinch control', () => {
  const cursor = new HandGesture(), robot = new RobotPinchInput();
  for (let time = 0; time <= 500; time += 40) {
    const frame = handFixture(time);
    if (time > 200) frame.landmarks[8].x = frame.landmarks[4].x + .01;
    frame.worldLandmarks = worldFrom(frame.landmarks);
    if (time > 200) frame.worldLandmarks[8].z = .09;
    expect(cursor.update(frame, time)?.held).toBe(false);
    expect(robot.update(frame, time, false)?.closed).toBe(false);
  }
  for (let time = 540; time <= 700; time += 40) {
    const frame = handFixture(time);
    frame.landmarks[8].x = frame.landmarks[4].x + .01;
    frame.worldLandmarks = worldFrom(frame.landmarks);
    const point = cursor.update(frame, time);
    const gripper = robot.update(frame, time, false);
    if (time === 700) {
      expect(point?.held).toBe(true);
      expect(gripper).toMatchObject({ armed: true, closed: true });
    }
  }
});

it('distinguishes extended fingers pointing into the camera from a fist using metric landmarks', () => {
  const input = new RobotPinchInput('hand');
  const folded = handFixture(0, true).landmarks;
  const open = worldFrom(handFixture(0).landmarks);
  // Rotate the open hand so its fingers extend mainly along z.
  const rotated = open.map(p => ({ x: p.x, y: 0, z: p.y }));
  expect(fingerReach(folded, rotated, 4 / 3)).toBeGreaterThan(1.45);
  expect(fingerReach(folded, [], 4 / 3)).toBeLessThan(1.2);
  const grips = [];
  for (let time = 0; time <= 400; time += 40) {
    const frame = handFixture(time, true);
    frame.worldLandmarks = time < 200 ? rotated : worldFrom(folded);
    const state = input.update(frame, time, false);
    if (state?.grip) grips.push(state.grip);
    if (time === 160) expect(state).toMatchObject({ armed: true, closed: false });
  }
  expect(grips).toEqual(['closed']);
});

it('falls back to aspect-corrected image depth when the metric palm or fingertips are invalid', () => {
  const points = handFixture(0, true).landmarks;
  const invalid = worldFrom(points);
  invalid[17] = invalid[5];
  expect(pinchRatio(points, invalid, 1.5)).toBeCloseTo(pinchRatio(points, [], 1.5));
  invalid[17] = { x: .05, y: 0, z: 0 };
  invalid[8].z = NaN;
  expect(fingerReach(points, invalid, 1.5)).toBeCloseTo(fingerReach(points, [], 1.5));
  points[8].z = .15;
  expect(pinchRatio(points, [], 1.5)).toBeGreaterThan(.76);
});
