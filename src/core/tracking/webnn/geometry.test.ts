import { describe, expect, it } from 'vitest';
import { detectionCrops, fullImage, landmarks, nextCrop, refineBody } from './geometry';

describe('WebNN camera coordinates', () => {
  it('undoes letterboxing on a portrait camera without mirroring twice', () => {
    const image = new Float32Array(63),
      world = new Float32Array(63);
    image.set([112, 112, 22.4]);
    world.set([1, 0, 2]);
    const crop = { ...fullImage(240, 480), angle: Math.PI / 2 };
    const { points, worldPoints } = landmarks(image, world, crop, 240, 480, true);
    expect(points[0]).toMatchObject({ x: 0.5, y: 0.5 });
    expect(points[0].z).toBeCloseTo(0.5);
    expect(worldPoints[0].x).toBeCloseTo(0);
    expect(worldPoints[0].y).toBeCloseTo(1);
  });
  it('drops empty detections and degenerate follow-up crops', () => {
    expect(
      detectionCrops('palm', new Float32Array(2016 * 18), new Float32Array(2016).fill(-20), 640, 480, 2),
    ).toEqual([]);
    expect(
      nextCrop(
        Array.from({ length: 35 }, () => ({ x: 0.5, y: 0.5, z: 0 })),
        640,
        480,
        false,
      ),
    ).toBeUndefined();
  });
  it('reads each body heatmap channel in NCHW order', () => {
    const points = new Float32Array(195).fill(128);
    const heat = new Float32Array(39 * 64 * 64).fill(-20);
    heat[(2 * 64 + 31) * 64 + 34] = 12;
    const refined = refineBody(points, heat);
    expect(refined[10]).toBeCloseTo(136);
    expect(refined[11]).toBeCloseTo(124);
    expect(refined[0]).toBe(128);
  });
});
