import { openContext, type Context } from './context';
import { Vision } from './vision';
import type { VisionOptions } from './factory';
import type { HandLandmarks, PoseFrame, PoseLandmark } from '../types';

type Request =
  | ({ type: 'init'; assets: string } & VisionOptions)
  | { type: 'frame'; id: number; timestampMs: number; bitmap?: ImageBitmap; videoFrame?: VideoFrame };
let context: Context | undefined;
let hand: Vision | undefined, body: Vision | undefined;
let hands: HandLandmarks[] = [];
let pose: { points: PoseLandmark[]; worldPoints: PoseLandmark[] } = { points: [], worldPoints: [] };
let handTime = -Infinity,
  bodyTime = -Infinity;
let cadence = { handMs: 0, bodyMs: 0 };

self.onmessage = async (event: MessageEvent<Request>) => {
  if (event.source !== null || (event.origin !== '' && event.origin !== self.location.origin)) return;
  const data = event.data;
  if (data?.type !== 'init' && data?.type !== 'frame') return;
  try {
    if (data.type === 'init') {
      if (new URL(data.assets).origin !== self.location.origin) throw new Error('Expected local WebNN models');
      context = await openContext();
      if (data.cadence) cadence = data.cadence;
      [hand, body] = await Promise.all([
        data.hand ? Vision.create(context, 'palm', data.maxHands ?? 1, data.assets) : undefined,
        data.body ? Vision.create(context, 'person', 1, data.assets) : undefined,
      ]);
      const models = [hand, body].filter((v): v is Vision => !!v);
      if (models.every((v) => v.cpuOnly)) throw new Error('WebNN only offered software execution');
      const devices = new Set(models.flatMap((v) => v.devices));
      const accelerator = devices.has('npu') ? 'NPU' : devices.has('gpu') ? 'GPU' : undefined;
      self.postMessage({ type: 'ready', delegate: 'WebNN', accelerator });
      return;
    }
    const image = data.videoFrame ?? data.bitmap;
    if (!image) throw new Error('Missing WebNN camera frame');
    const start = performance.now(),
      time = data.timestampMs;
    if (hand && time - handTime >= cadence.handMs) {
      hands = (await hand.observe(image, time)).hands;
      handTime = time;
    }
    if (body && time - bodyTime >= cadence.bodyMs) {
      pose = (await body.observe(image, time)).body;
      bodyTime = time;
    }
    const first = hands[0];
    const frame: PoseFrame = {
      timestampMs: time,
      inferenceMs: performance.now() - start,
      landmarks: hand ? (first?.points ?? []) : pose.points,
      worldLandmarks: hand ? (first?.worldPoints ?? []) : pose.worldPoints,
      ...(hand
        ? {
            hands,
            handTimestampMs: handTime,
            handedness: first ? (first.side === 'Right' ? 'right' : 'left') : undefined,
            handednessScore: first?.score,
          }
        : {}),
      ...(hand && body
        ? { armLandmarks: pose.points, armWorldLandmarks: pose.worldPoints, armTimestampMs: bodyTime }
        : {}),
    };
    self.postMessage({ type: 'frame', id: data.id, frame });
  } catch (error) {
    context?.destroy();
    context = undefined;
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  } finally {
    if (data.type === 'frame') (data.videoFrame ?? data.bitmap)?.close();
  }
};
