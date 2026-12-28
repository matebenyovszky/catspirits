import visionRuntimeUrl from '@mediapipe/tasks-vision?url';
import { createPoseImageInput } from './PoseImageInput';

export type CameraAssets = { wasmUrl: string; modelUrl: string; poseModelUrl?: string };
type CameraMain = (
  loadRuntime: () => Promise<typeof import('@mediapipe/tasks-vision')>,
  makeInput: typeof createPoseImageInput,
  assets: CameraAssets,
) => void;

// The first message configures the dedicated worker before its normal handler takes over.
// Treat asset locations as data and resolve every URL against the worker's own origin.
function bootstrap(main: CameraMain, makeInput: typeof createPoseImageInput, load: (url: string) => Promise<typeof import('@mediapipe/tasks-vision')>) {
  self.onmessage = (event: MessageEvent<CameraAssets & { runtimeUrl: string }>) => {
    if (event.source !== null || (event.origin !== '' && event.origin !== self.location.origin)) return;
    const { runtimeUrl, ...assets } = event.data;
    const urls = [runtimeUrl, assets.wasmUrl, assets.modelUrl];
    if (assets.poseModelUrl !== undefined) urls.push(assets.poseModelUrl);
    for (const path of urls) {
      const url = new URL(path);
      if (url.origin !== self.location.origin || !['https:', 'http:'].includes(url.protocol)) {
        throw new Error('Expected local camera assets');
      }
    }
    main(() => load(runtimeUrl), makeInput, assets);
  };
}

export function createCameraWorker(main: CameraMain, mode: 'hand' | 'pose', withArm = false): Worker {
  const localUrl = (path: string) => new URL(path, document.baseURI).href;
  const base = import.meta.env.BASE_URL + 'assets/mediapipe/';
  const pose = localUrl(base + 'pose-lite-v1/pose_landmarker_lite.task');
  const assets: CameraAssets = {
    wasmUrl: localUrl(base + 'runtime-1.1.1/'),
    modelUrl: mode === 'pose' ? pose : localUrl(base + 'hand-full-v1/hand_landmarker.task'),
    ...(withArm ? { poseModelUrl: pose } : {}),
  };
  // The classic worker needs a native dynamic import without Vite's UI helpers.
  const source = `(${bootstrap.toString()})(${main.toString()}, ${createPoseImageInput.toString()}, url => import(url))`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const worker = new Worker(url, { name: 'camera-' + mode, type: 'classic' });
    worker.postMessage({ ...assets, runtimeUrl: localUrl(visionRuntimeUrl) });
    return worker;
  } finally {
    URL.revokeObjectURL(url);
  }
}
