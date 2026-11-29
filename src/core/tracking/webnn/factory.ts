export type Delegate = 'WebNN' | 'GPU' | 'CPU';
export type VisionOptions = {
  hand?: boolean;
  body?: boolean;
  maxHands?: number;
  cadence?: { handMs: number; bodyMs: number };
};
export function createVisionWorker(options: VisionOptions) {
  const worker = new Worker(new URL('./vision.worker.ts', import.meta.url), {
    type: 'module',
    name: 'camera-webnn',
  });
  const assets = new URL(import.meta.env.BASE_URL + 'assets/mediapipe/', document.baseURI).href;
  worker.postMessage({ type: 'init', ...options, assets });
  return worker;
}
