import { type Context } from './context';
import { loadModel, type Model } from './model';
import { detectionCrops, fullImage, landmarks, nextCrop, refineBody, type Crop } from './geometry';
import type { HandLandmarks, PoseLandmark } from '../types';

type Image = VideoFrame | ImageBitmap;
class ImageSampler {
  private canvas: OffscreenCanvas;
  private ctx: OffscreenCanvasRenderingContext2D;
  private values: Float16Array;
  private lookup: Float16Array;
  constructor(
    private size: number,
    symmetric: boolean,
  ) {
    this.canvas = new OffscreenCanvas(size, size);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false })!;
    this.values = new Float16Array(size * size * 3);
    this.lookup = Float16Array.from({ length: 256 }, (_, i) => (symmetric ? i / 127.5 - 1 : i / 255));
  }
  sample(image: Image, crop: Crop) {
    const ctx = this.ctx,
      size = this.size,
      plane = size * size;
    ctx.resetTransform();
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, size, size);
    ctx.translate(size / 2, size / 2);
    ctx.scale(size / crop.size, size / crop.size);
    ctx.rotate(-crop.angle);
    ctx.translate(-crop.x, -crop.y);
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, size, size).data;
    for (let i = 0; i < plane; i++) {
      this.values[i] = this.lookup[pixels[i * 4]];
      this.values[plane + i] = this.lookup[pixels[i * 4 + 1]];
      this.values[2 * plane + i] = this.lookup[pixels[i * 4 + 2]];
    }
    return this.values;
  }
}
export class Vision {
  private crops: Crop[] = [];
  private lastDetection = -Infinity;
  private lastFrame = -Infinity;
  private width = 0;
  private height = 0;
  private search: ImageSampler;
  private roi: ImageSampler;
  private constructor(
    private kind: 'palm' | 'person',
    private detector: Model,
    private landmarker: Model,
    private limit: number,
  ) {
    this.search = new ImageSampler(detector.size, kind === 'person');
    this.roi = new ImageSampler(landmarker.size, false);
  }
  get devices() {
    return [...new Set([...this.detector.devices, ...this.landmarker.devices])];
  }
  get cpuOnly() {
    return [this.detector, this.landmarker].every(
      (model) => model.devices.length > 0 && model.devices.every((d) => d === 'cpu'),
    );
  }

  static async create(context: Context, kind: 'palm' | 'person', limit: number, assets: string) {
    const path = kind === 'palm' ? 'hand-full-v1/hand_landmarker.task' : 'pose-lite-v1/pose_landmarker_lite.task';
    const response = await fetch(new URL(path, assets));
    if (!response.ok) throw new Error('WebNN model unavailable: ' + response.status);
    const bundle = await response.arrayBuffer();
    const [detector, landmarker] = await Promise.all([
      loadModel(context, kind, bundle),
      loadModel(context, kind === 'palm' ? 'hand' : 'body', bundle),
    ]);
    return new Vision(kind, detector, landmarker, limit);
  }
  async observe(image: Image, time: number) {
    const w = 'displayWidth' in image ? image.displayWidth : image.width,
      h = 'displayHeight' in image ? image.displayHeight : image.height;
    if (time - this.lastFrame > 600 || w !== this.width || h !== this.height) {
      this.crops = [];
      this.lastDetection = -Infinity;
    }
    this.width = w;
    this.height = h;
    this.lastFrame = time;
    const hand = this.kind === 'palm';
    if (!this.crops.length || (this.crops.length < this.limit && time - this.lastDetection >= 130)) {
      const found = await this.detector.run(this.search.sample(image, fullImage(w, h)));
      this.lastDetection = time;
      for (const crop of detectionCrops(this.kind, found.boxes, found.scores, w, h, this.limit)) {
        if (this.crops.every((c) => Math.hypot(c.x - crop.x, c.y - crop.y) > 0.32 * Math.min(c.size, crop.size)))
          this.crops.push(crop);
        if (this.crops.length >= this.limit) break;
      }
    }
    const following: Crop[] = [],
      hands: HandLandmarks[] = [];
    let body: { points: PoseLandmark[]; worldPoints: PoseLandmark[] } = { points: [], worldPoints: [] };
    for (const crop of this.crops) {
      const output = await this.landmarker.run(this.roi.sample(image, crop));
      if (!Number.isFinite(output.presence[0])) throw new Error('Invalid WebNN presence');
      if (output.presence[0] < 0.55) continue;
      const raw = hand ? output.points : refineBody(output.points, output.heatmap);
      const { points, worldPoints } = landmarks(raw, output.world, crop, w, h, hand);
      const next = nextCrop(points, w, h, hand);
      if (next) following.push(next);
      if (hand) {
        const right = output.side[0];
        hands.push({
          side: right >= 0.5 ? 'Right' : 'Left',
          score: Math.max(right, 1 - right),
          points,
          worldPoints,
        });
      } else body = { points: points.slice(0, 33), worldPoints };
    }
    this.crops = following;
    return { hands, body };
  }
}
