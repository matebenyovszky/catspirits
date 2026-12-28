import visionRuntimeUrl from '@mediapipe/tasks-vision?url';
import { createPoseImageInput } from './PoseImageInput';

export type CameraAssets = { wasmUrl: string; modelUrl: string; poseModelUrl?: string };
type CameraMain = (
  loadRuntime: () => Promise<typeof import('@mediapipe/tasks-vision')>,
  makeInput: typeof createPoseImageInput,
  assets: CameraAssets,
) => void;

function localUrl(path: string): string {
  const url = new URL(path, document.baseURI);
  if (url.origin !== location.origin) throw new Error('Expected local camera assets');
  return url.href;
}

/** Bind the runtime and model URLs at creation. Worker messages only carry options and frames. */
export function createCameraWorker(main: CameraMain, mode: 'hand' | 'pose', withArm = false): Worker {
  const base = import.meta.env.BASE_URL + 'assets/mediapipe/';
  const pose = localUrl(base + 'pose-lite-v1/pose_landmarker_lite.task');
  const assets: CameraAssets = {
    wasmUrl: localUrl(base + 'runtime-1.1.1/'),
    modelUrl: mode === 'pose' ? pose : localUrl(base + 'hand-full-v1/hand_landmarker.task'),
    ...(withArm ? { poseModelUrl: pose } : {}),
  };
  // The classic worker needs a native dynamic import without Vite's UI helpers.
  const runtime = JSON.stringify(localUrl(visionRuntimeUrl));
  const source = `(${main.toString()})(() => import(${runtime}), ${createPoseImageInput.toString()}, ${JSON.stringify(assets)})`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    return new Worker(url, { name: 'camera-' + mode, type: 'classic' });
  } finally {
    URL.revokeObjectURL(url);
  }
}
