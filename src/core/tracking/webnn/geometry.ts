import type { PoseLandmark } from '../types';

export type Crop = { x: number; y: number; size: number; angle: number };
export const sigmoid = (n: number) => 1 / (1 + Math.exp(-n));
export const fullImage = (w: number, h: number): Crop => ({ x: w / 2, y: h / 2, size: Math.max(w, h), angle: 0 });
const heading = (dx: number, dy: number) => Math.atan2(dx, -dy);

function anchors(size: number, layers: number[][]) {
  const points: number[][] = [];
  for (const [stride, repeats] of layers) {
    const cells = size / stride;
    for (let y = 0; y < cells; y++)
      for (let x = 0; x < cells; x++)
        for (let n = 0; n < repeats; n++) points.push([(x + 0.5) / cells, (y + 0.5) / cells]);
  }
  return points;
}
const palms = anchors(192, [
  [8, 2],
  [16, 6],
]);
const people = anchors(224, [
  [8, 2],
  [16, 2],
  [32, 6],
]);
function overlap(a: number[], b: number[]) {
  const axis = (i: number) =>
    Math.max(
      0,
      Math.min(a[i] + a[i + 2] / 2, b[i] + b[i + 2] / 2) - Math.max(a[i] - a[i + 2] / 2, b[i] - b[i + 2] / 2),
    );
  const area = axis(0) * axis(1);
  return area / (a[2] * a[3] + b[2] * b[3] - area);
}
export function validCrop(c: Crop, w: number, h: number) {
  return (
    Object.values(c).every(Number.isFinite) &&
    c.size >= 8 &&
    c.size <= 5 * Math.max(w, h) &&
    c.x >= -w &&
    c.x <= 2 * w &&
    c.y >= -h &&
    c.y <= 2 * h
  );
}
export function detectionCrops(
  kind: 'palm' | 'person',
  boxes: ArrayLike<number>,
  scores: ArrayLike<number>,
  w: number,
  h: number,
  limit: number,
) {
  const hand = kind === 'palm',
    grid = hand ? palms : people,
    size = hand ? 192 : 224,
    stride = hand ? 18 : 12;
  const candidates: { box: number[]; weight: number }[] = [];
  for (let i = 0; i < grid.length; i++) {
    const weight = sigmoid(scores[i]);
    if (!(weight >= 0.55)) continue;
    const box = Array.from(
      { length: stride },
      (_, j) => boxes[i * stride + j] / size + (j === 2 || j === 3 ? 0 : grid[i][j % 2]),
    );
    if (box[2] > 0 && box[3] > 0 && box.every(Number.isFinite)) candidates.push({ box, weight });
  }
  candidates.sort((a, b) => b.weight - a.weight);
  const crops: Crop[] = [],
    side = Math.max(w, h);
  while (candidates.length && crops.length < limit) {
    const first = candidates.shift()!,
      box = first.box.map((x) => x * first.weight);
    let total = first.weight;
    for (let i = candidates.length - 1; i >= 0; i--) {
      const other = candidates[i];
      if (overlap(first.box, other.box) <= 0.3) continue;
      total += other.weight;
      for (let j = 0; j < stride; j++) box[j] += other.weight * other.box[j];
      candidates.splice(i, 1);
    }
    const point = (j: number) => (box[j] / total - 0.5) * side + (j % 2 ? h : w) / 2;
    const start = 4,
      end = hand ? 8 : 6;
    const dx = point(end) - point(start),
      dy = point(end + 1) - point(start + 1);
    const angle = heading(dx, dy),
      height = (box[3] / total) * side;
    const crop = hand
      ? {
          x: point(0) + 0.5 * height * Math.sin(angle),
          y: point(1) - 0.5 * height * Math.cos(angle),
          size: (Math.max(box[2], box[3]) / total) * side * 2.6,
          angle,
        }
      : { x: point(4), y: point(5), size: 2.5 * Math.hypot(dx, dy), angle };
    if (validCrop(crop, w, h)) crops.push(crop);
  }
  return crops;
}

export function landmarks(
  raw: ArrayLike<number>,
  world: ArrayLike<number>,
  crop: Crop,
  w: number,
  h: number,
  hand: boolean,
) {
  const c = Math.cos(crop.angle),
    s = Math.sin(crop.angle);
  const size = hand ? 224 : 256,
    stride = hand ? 3 : 5;
  const points: PoseLandmark[] = [],
    worldPoints: PoseLandmark[] = [];
  for (let i = 0; i < (hand ? 21 : 35); i++) {
    const j = i * stride,
      x = (raw[j] / size - 0.5) * crop.size,
      y = (raw[j + 1] / size - 0.5) * crop.size;
    const visibility = hand ? {} : { visibility: sigmoid(raw[j + 3]) };
    points.push({
      x: (crop.x + c * x - s * y) / w,
      y: (crop.y + s * x + c * y) / h,
      z: ((raw[j + 2] / size) * crop.size) / w / (hand ? 0.4 : 1),
      ...visibility,
    });
    if (hand || i < 33)
      worldPoints.push({
        x: c * world[i * 3] - s * world[i * 3 + 1],
        y: s * world[i * 3] + c * world[i * 3 + 1],
        z: world[i * 3 + 2],
        ...visibility,
      });
  }
  if (![...points, ...worldPoints].every((p) => Number.isFinite(p.x + p.y + p.z)))
    throw new Error('Invalid WebNN landmarks');
  return { points, worldPoints };
}

export function nextCrop(points: PoseLandmark[], w: number, h: number, hand: boolean): Crop | undefined {
  let crop: Crop;
  if (hand) {
    // Estimate the palm orientation from wrist and MCPs, independent of curled fingertips.
    const wrist = points[0],
      dx = ((points[5].x + 2 * points[9].x + points[13].x) / 4 - wrist.x) * w;
    const dy = ((points[5].y + 2 * points[9].y + points[13].y) / 4 - wrist.y) * h;
    const angle = heading(dx, dy),
      c = Math.cos(angle),
      s = Math.sin(angle);
    const palm = [0, 1, 2, 3, 5, 6, 9, 10, 13, 14, 17, 18].map((i) => points[i]);
    const xs = palm.map((p) => c * p.x * w + s * p.y * h),
      ys = palm.map((p) => -s * p.x * w + c * p.y * h);
    const width = Math.max(...xs) - Math.min(...xs),
      height = Math.max(...ys) - Math.min(...ys);
    const x = Math.min(...xs) + 0.5 * width,
      y = Math.min(...ys) + 0.4 * height;
    crop = { x: c * x - s * y, y: s * x + c * y, size: 2 * Math.max(width, height), angle };
  } else {
    const a = points[33],
      b = points[34],
      dx = (b.x - a.x) * w,
      dy = (b.y - a.y) * h;
    crop = { x: a.x * w, y: a.y * h, size: 2.5 * Math.hypot(dx, dy), angle: heading(dx, dy) };
  }
  return validCrop(crop, w, h) ? crop : undefined;
}

/** The body heatmap has NCHW layout in the WebNN graph. Refine within 7x7 of each prediction. */
export function refineBody(points: ArrayLike<number>, heat: ArrayLike<number>) {
  const refined = Float32Array.from(points);
  for (let i = 0; i < 35; i++) {
    const col = Math.trunc(points[i * 5] / 4),
      row = Math.trunc(points[i * 5 + 1] / 4);
    if (col < 0 || col >= 64 || row < 0 || row >= 64) continue;
    let total = 0,
      peak = 0,
      wx = 0,
      wy = 0;
    for (let y = Math.max(0, row - 3); y <= Math.min(63, row + 3); y++)
      for (let x = Math.max(0, col - 3); x <= Math.min(63, col + 3); x++) {
        const weight = sigmoid(heat[(i * 64 + y) * 64 + x]);
        total += weight;
        wx += x * weight;
        wy += y * weight;
        peak = Math.max(peak, weight);
      }
    if (peak >= 0.5 && total > 0) {
      refined[i * 5] = (4 * wx) / total;
      refined[i * 5 + 1] = (4 * wy) / total;
    }
  }
  return refined;
}
