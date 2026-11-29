import type { Delegate } from './webnn/factory';
import { createTrackingOverlay, type TrackingOverlay } from './TrackingOverlay';
import { createPoseWorker, type PoseWorkerMessage } from "./pose.worker";
import type { PoseFrame } from "./types";
import { sharedCamera, cameraAccessError, claimInference, releaseInference, type CameraLease, type CameraRole } from "./SharedCamera";
import { videoFrameKey } from './videoFrameKey';

export type TrackingStatus = {
  state: "idle" | "loading" | "tracking" | "error";
  message: string;
  delegate?: Delegate;
  accelerator?: "NPU" | "GPU";
  fps?: number;
  inferenceMs?: number;
  latencyMs?: number;
  captureMs?: number;
  inputSize?: string;
  fallbackReason?: string;
  warmingUp?: boolean;
  cameraFps?: number;
  cameraLabel?: string;
};

type Callbacks = {
  onFrame(frame: PoseFrame): void;
  onStatus(status: TrackingStatus): void;
};

type Session = {
  abort: AbortController;
  stream?: MediaStream;
  overlay?: TrackingOverlay;
  lease?: CameraLease;
  worker?: Worker;
  raf?: number;
  videoCallback?: number;
  lastVideoCallbackAt: number;
  useVideoCallbacks: boolean;
  watchdog?: ReturnType<typeof setInterval>;
  running: boolean;
  inFlight: boolean;
  pendingId: number;
  delegate: Delegate;
  accelerator?: "NPU" | "GPU";
  recovering: boolean;
  lastCaptureAt: number;
  lastVideoTime: number;
  decodedFrameNumber: number;
  lastResultAt: number;
  lastVideoAt: number;
  lastStatusAt: number;
  lastFrameTimestamp: number;
  fpsStartedAt: number;
  frameCount: number;
  fps: number;
  clearedStalePose: boolean;
  fallbackReason?: string;
  hasResult: boolean;
  captureMs: number;
  inputSize: string;
  nativeInput?: boolean;
  cameraLabel: string;
};

const STALE_POSE_MS = 600;
const INFERENCE_TIMEOUT_MS = 5000;
const FIRST_ACCELERATED_FRAME_TIMEOUT_MS = 15000;
const INITIALIZATION_TIMEOUT_MS = 45000;

function abortError(): DOMException { return new DOMException("A kamerakövetés leállt.", "AbortError"); }

/** Stop can settle startup even while the browser's permission prompt is open. */
function cancellable<T>(promise: Promise<T>, signal: AbortSignal, timeoutMs?: number): Promise<T> {
  return new Promise((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => { signal.removeEventListener("abort", aborted); clearTimeout(timeout); };
    const aborted = () => { cleanup(); reject(abortError()); };
    if (signal.aborted) { reject(abortError()); return; }
    signal.addEventListener("abort", aborted, { once: true });
    if (timeoutMs) timeout = setTimeout(() => {
      cleanup(); reject(new Error("A kamera vagy a testkövető nem válaszol. Ellenőrizd a kapcsolatot, majd indítsd újra a kamerát."));
    }, timeoutMs);
    promise.then((result) => { cleanup(); resolve(result); }, (error) => { cleanup(); reject(error); });
  });
}

function cameraError(error: unknown): string {
  const accessError = cameraAccessError(error);
  if (accessError) return accessError;
  if (error instanceof Error && error.message.startsWith("A ")) return error.message;
  return "A testkövetőt nem sikerült elindítani. Ellenőrizd az internetkapcsolatot a modell letöltéséhez, és használj friss Safari vagy Chrome böngészőt, bekapcsolt hardveres gyorsítással.";
}

/** Local-only camera input; inference runs in a dedicated worker with no frame queue. */
export class CameraPoseTracker {
  private session?: Session;
  private disposed = false;
  private inputWidth: 320 | 480 | 640 = 640;

  setInputWidth(width: 320 | 480 | 640): void {
    if ([320, 480, 640].includes(width)) this.inputWidth = width;
  }
  private readonly onVisibility = () => {
    if (document.hidden && this.session) {
      this.stop();
      this.callbacks.onStatus({ state: "idle", message: "A kamera leállt, mert az oldal háttérbe került. Az indításhoz kapcsold vissza." });
    }
  };
  private readonly onPageHide = () => this.stop();

  private role: CameraRole;
  constructor(private readonly video: HTMLVideoElement, private readonly callbacks: Callbacks, private readonly workerFactory = createPoseWorker, private readonly options: { role?: CameraRole; maxFps?: number; overlay?: boolean } = {}) {
    this.role = options.role ?? 'game';
  }

  setGameplayActive(active: boolean): void {
    if (this.role !== 'game' && this.role !== 'game-preview') return;
    this.role = active ? 'game' : 'game-preview';
    this.session?.lease?.setRole(this.role);
  }

  /** Optional owned stream is for reproducible, local video/canvas benchmarks. */
  async start(source?: MediaStream): Promise<void> {
    if (this.disposed) return;
    this.cleanup();
    const now = performance.now();
    const session: Session = {
      abort: new AbortController(), running: false, inFlight: false, pendingId: 0,
      lastVideoCallbackAt: now, useVideoCallbacks: true, decodedFrameNumber: 0,
      delegate: "GPU", recovering: false, lastCaptureAt: -Infinity, lastVideoTime: -1,
      lastResultAt: now, lastVideoAt: now, lastStatusAt: 0, lastFrameTimestamp: -1,
      fpsStartedAt: now, frameCount: 0, fps: 0, clearedStalePose: false, hasResult: false,
      captureMs: 0, inputSize: "", cameraLabel: "",
    };
    this.session = session;
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onPageHide);
    this.callbacks.onStatus({ state: "loading", message: "Kamera indítása…" });
    try {
      if (!globalThis.isSecureContext || (!source && !navigator.mediaDevices?.getUserMedia)) throw new Error("A kamerához HTTPS-kapcsolat vagy localhost szükséges. Nyisd meg az oldalt biztonságos címen.");
      if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") throw new Error("A böngésző nem támogatja a háttérben futó kamerakövetést. Frissítsd a Safari vagy Chrome böngészőt.");
      if (document.hidden) throw new Error("A kamera indításához hozd előtérbe ezt az oldalt.");
      const lease = source ? undefined : sharedCamera.claim(this.role);
      session.lease = lease;
      const acquisition = (source ? Promise.resolve(source) : lease!.ready).then((stream) => {
        // A cancelled permission request may resolve after a new session starts.
        if (!this.isCurrent(session)) { if (source) stream.getTracks().forEach((track) => track.stop()); throw abortError(); }
        session.stream = stream;
        return stream;
      });
      session.stream = await cancellable(acquisition, session.abort.signal);
      if (!this.isCurrent(session)) return;
      session.cameraLabel = session.stream.getVideoTracks?.()[0]?.label ?? "ismeretlen kamera";
      for (const track of session.stream.getTracks()) {
        track.addEventListener("ended", () => {
          if (this.isCurrent(session)) this.fail(session, "A kamera kapcsolata megszakadt. Csatlakoztasd újra, majd kapcsold be a kamerakövetést.");
        }, { signal: session.abort.signal });
      }
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.srcObject = session.stream;
      await cancellable(this.video.play(), session.abort.signal, 15000);
      if (!this.isCurrent(session)) return;
      if (this.options.overlay !== false) session.overlay = createTrackingOverlay(this.video);
      this.callbacks.onStatus({ state: "loading", message: `${session.cameraLabel} megnyitva. Testkövető modell betöltése…`, cameraLabel: session.cameraLabel });
      const preferred = 'ml' in navigator ? 'WebNN' : 'GPU';
      await this.startAvailableWorker(session, preferred);
      if (!this.isCurrent(session)) return;
      session.running = true;
      session.lastResultAt = session.lastVideoAt = performance.now();
      session.fpsStartedAt = session.lastResultAt;
      session.watchdog = setInterval(() => this.watchdog(session), 250);
      this.callbacks.onStatus({ state: "tracking", message: "A testkövető bemelegszik…", delegate: session.delegate, accelerator: session.accelerator, warmingUp: true });
      this.schedule(session);
    } catch (error) {
      if (this.isCurrent(session)) this.fail(session, cameraError(error));
    }
  }

  stop(): void {
    this.cleanup();
    this.callbacks.onStatus({ state: "idle", message: "A kamera ki van kapcsolva." });
  }

  dispose(): void { this.stop(); this.disposed = true; }

  private isCurrent(session: Session): boolean { return this.session === session && !session.abort.signal.aborted; }

  private async startAvailableWorker(session: Session, first: Delegate): Promise<void> {
    const order: Delegate[] = ['WebNN', 'GPU', 'CPU'];
    for (const delegate of order.slice(order.indexOf(first))) {
      if (!this.isCurrent(session)) return;
      try { await this.initializeWorker(session, delegate); return; }
      catch (error) {
        if (delegate === 'CPU' || !this.isCurrent(session)) throw error;
        session.fallbackReason = error instanceof Error ? error.message : String(error);
        console.warn(`Camera tracking: ${delegate} unavailable.`, error);
      }
    }
  }

  private async initializeWorker(session: Session, delegate: Delegate): Promise<void> {
    session.worker?.terminate();
    releaseInference(session);
    session.inFlight = false;
    session.hasResult = false;
    const worker = this.workerFactory(delegate);
    session.worker = worker;
    session.delegate = delegate;
    session.accelerator = undefined;
    let ready = false;
    const initialized = new Promise<void>((resolve, reject) => {
      const failed = (error: unknown) => {
        if (!ready) reject(error);
        else if (this.isCurrent(session) && session.worker === worker) {
          console.warn("Camera tracking: worker failed.", error);
          void this.recover(session, error instanceof Error ? error.message : String(error));
        }
      };
      worker.onerror = (event) => { event.preventDefault(); failed(new Error(event.message)); };
      worker.onmessageerror = () => failed(new Error("A testkövető üzenete nem olvasható."));
      worker.onmessage = (event: MessageEvent<PoseWorkerMessage>) => {
        if (!this.isCurrent(session) || session.worker !== worker) return;
        const result = event.data;
        if (result.type === "ready") { session.accelerator = result.accelerator; ready = true; resolve(); }
        else if (result.type === "input-error" && result.id === session.pendingId) {
          session.nativeInput = false; session.inFlight = false; releaseInference(session);
          this.captureLatest(session, performance.now());
        }
        else if (result.type === "error") failed(new Error(result.message));
        else if (result.type === "frame" && result.id === session.pendingId) this.receiveFrame(session, result.frame);
      };
    });
    try { await cancellable(initialized, session.abort.signal, INITIALIZATION_TIMEOUT_MS); }
    catch (error) { worker.terminate(); throw error; }
  }

  private schedule(session: Session): void {
    if (!this.isCurrent(session)) return;
    const nextFrame = (now: number, metadata?: VideoFrameCallbackMetadata) => {
      session.raf = session.videoCallback = undefined;
      // A callback signals a newly presented frame. Use that signal rather
      // than mediaTime: live-stream timestamp/statistics support differs
      // across WebKit versions. Completion still cannot reuse this frame.
      if (metadata) session.decodedFrameNumber++;
      if (metadata) session.lastVideoCallbackAt = performance.now();
      this.schedule(session);
      this.captureLatest(session, now);
    };
    // Wake only for decoded camera frames, not every 3D render. Keep rAF as a
    // compatibility path, still skipping duplicates and allowing one in-flight frame.
    if (session.useVideoCallbacks && typeof this.video.requestVideoFrameCallback === "function" && this.video.getClientRects().length > 0) {
      session.videoCallback = this.video.requestVideoFrameCallback(nextFrame);
    } else {
      session.raf = requestAnimationFrame(nextFrame);
    }
  }

  private captureLatest(session: Session, now: number): void {
    // Process only a fresh decoded frame, with one inference in flight.
    if (!this.isCurrent(session) || !session.running || session.inFlight
      || this.video.readyState < 2 || !this.video.videoWidth) return;
    const key = session.useVideoCallbacks && session.videoCallback !== undefined
      ? session.decodedFrameNumber : videoFrameKey(this.video);
    if (key === session.lastVideoTime) return;
    session.lastVideoAt = now;
    const maxFps = this.options.maxFps ?? (this.role === 'navigation' ? (sharedCamera.hasGame ? 12 : 24) : Infinity);
    if (now - session.lastCaptureAt < 1000 / maxFps || !claimInference(session)) return;
    session.lastVideoTime = key;
    session.lastCaptureAt = now;
    session.inFlight = true;
    void this.capture(session, now);
  }

  private async capture(session: Session, timestampMs: number): Promise<void> {
    const worker = session.worker;
    try {
      const scale = Math.min(1, this.inputWidth / this.video.videoWidth, this.inputWidth * 0.75 / this.video.videoHeight);
      // Preserve native camera storage until the worker's GPU upload boundary.
      // A rejected native source falls back once to the established bitmap path.
      if (session.nativeInput !== false && typeof VideoFrame !== 'undefined') {
        let videoFrame: VideoFrame | undefined;
        try {
          videoFrame = new VideoFrame(this.video, { timestamp: Math.round(timestampMs * 1000) });
          const width = Math.max(1, Math.round(this.video.videoWidth * scale));
          const height = Math.max(1, Math.round(this.video.videoHeight * scale));
          session.captureMs = performance.now() - timestampMs;
          session.inputSize = `${width}×${height}`;
          worker!.postMessage({ type: 'frame', id: ++session.pendingId, timestampMs, videoFrame, width, height }, [videoFrame]);
          return;
        } catch { videoFrame?.close(); session.nativeInput = false; }
      }
      const bitmap = scale === 1 ? await createImageBitmap(this.video) : await createImageBitmap(this.video, {
        resizeWidth: Math.max(1, Math.round(this.video.videoWidth * scale)),
        resizeHeight: Math.max(1, Math.round(this.video.videoHeight * scale)), resizeQuality: "low"
      });
      if (!this.isCurrent(session) || session.worker !== worker || !session.running) { bitmap.close(); return; }
      if (performance.now() - timestampMs > STALE_POSE_MS) { bitmap.close(); session.inFlight = false; releaseInference(session); return; }
      session.captureMs = performance.now() - timestampMs;
      session.inputSize = `${Math.round(this.video.videoWidth * scale)}×${Math.round(this.video.videoHeight * scale)}`;
      try {
        worker!.postMessage({ type: "frame", id: ++session.pendingId, timestampMs, bitmap }, [bitmap]);
      } catch (error) { bitmap.close(); throw error; }
    } catch (error) {
      if (this.isCurrent(session) && session.worker === worker) this.fail(session, cameraError(error));
    }
  }

  private receiveFrame(session: Session, frame: PoseFrame): void {
    session.inFlight = false; releaseInference(session);
    // Even a stale first result proves the GPU finished its cold-start work.
    session.hasResult = true;
    const now = performance.now();
    if (frame.timestampMs <= session.lastFrameTimestamp || now - frame.timestampMs > STALE_POSE_MS) {
      this.captureLatest(session, now);
      return;
    }
    session.lastResultAt = now;
    session.lastFrameTimestamp = frame.timestampMs;
    session.clearedStalePose = false;
    session.frameCount++;
    if (now - session.fpsStartedAt >= 1000) {
      session.fps = session.frameCount * 1000 / (now - session.fpsStartedAt);
      session.frameCount = 0;
      session.fpsStartedAt = now;
    }
    frame.imageAspectRatio = this.video.videoWidth / this.video.videoHeight;
    session.overlay?.pose(frame);
    if (this.role === 'game-hand') sharedCamera.publishHand(frame);
    this.callbacks.onFrame(frame);
    if (now - session.lastStatusAt >= 500) {
      session.lastStatusAt = now;
      this.callbacks.onStatus({
        state: "tracking", delegate: session.delegate, accelerator: session.accelerator, fps: session.fps, inferenceMs: frame.inferenceMs,
        latencyMs: now - frame.timestampMs, fallbackReason: session.fallbackReason,
        captureMs: session.captureMs, inputSize: session.inputSize,
        cameraFps: session.stream?.getVideoTracks?.()[0]?.getSettings?.().frameRate,
        cameraLabel: session.cameraLabel,
        warmingUp: false,
        message: frame.landmarks.length || frame.armLandmarks?.length ? "A kamera követi a mozgásodat." : "Nem látok követhető testpontokat. Nézz a kamerába, és ellenőrizd a megvilágítást."
      });
    }
    // If inference took >33 ms, a newer video frame may already be decoded.
    // Consume that latest frame now instead of waiting another camera tick
    // (which otherwise quantizes ~40 ms inference down to ~15 FPS at 30 Hz).
    // Still one in-flight frame, no queue, and no duplicate video timestamps.
    this.captureLatest(session, now);
  }

  private watchdog(session: Session): void {
    if (!this.isCurrent(session) || !session.running) return;
    const now = performance.now();
    // Some browsers throttle compositor callbacks for display:none video.
    // Hiding the preview must not pause camera processing or trip the watchdog.
    if (session.videoCallback !== undefined && (this.video.getClientRects().length === 0 || now - session.lastVideoCallbackAt >= 500)) {
      this.video.cancelVideoFrameCallback(session.videoCallback);
      session.videoCallback = undefined;
      // An offscreen/clipped preview can have a layout box but no compositor
      // callbacks. Fall back for this session; decoded-frame dedup stays active.
      if (now - session.lastVideoCallbackAt >= 500) session.useVideoCallbacks = false;
      this.schedule(session);
    }
    if (now - session.lastResultAt > STALE_POSE_MS && !session.clearedStalePose) {
      this.clearPose(session);
      this.callbacks.onStatus({ state: "tracking", delegate: session.delegate, accelerator: session.accelerator, warmingUp: !session.hasResult,
        message: session.hasResult ? "Nincs friss kamerakép; a mozgásvezérlés szünetel." : "A testkövető bemelegszik…" });
    }
    // Initial GPU shader/model setup can exceed the steady-state watchdog.
    // Give only the first GPU frame extra time; never apply that old pose.
    const timeout = session.delegate !== "CPU" && !session.hasResult ? FIRST_ACCELERATED_FRAME_TIMEOUT_MS : INFERENCE_TIMEOUT_MS;
    if (session.inFlight && now - session.lastCaptureAt > timeout) void this.recover(session, `${session.delegate} inference did not respond within ${timeout / 1000} seconds.`);
    else if (!session.inFlight && now - session.lastVideoAt > INFERENCE_TIMEOUT_MS) this.fail(session, `${session.cameraLabel || "A kamera"} nem küld friss képet. Ellenőrizd a kamerát, majd indítsd újra a követést.`);
  }

  private async recover(session: Session, reason: string): Promise<void> {
    if (!this.isCurrent(session) || session.recovering) return;
    if (session.delegate === "CPU") {
      this.fail(session, "A testkövetés leállt. Indítsd újra a kamerát; ha ismétlődik, frissítsd a böngészőt és kapcsold be a hardveres gyorsítást.");
      return;
    }
    session.recovering = true;
    session.fallbackReason = reason;
    session.running = false;
    this.clearPose(session);
    const next = session.delegate === 'WebNN' ? 'GPU' : 'CPU';
    this.callbacks.onStatus({ state: "loading", delegate: next, message: `A kamerakövetés újraindul (${next})…` });
    try {
      await this.startAvailableWorker(session, next);
      if (!this.isCurrent(session)) return;
      session.lastResultAt = session.lastVideoAt = performance.now();
      session.fpsStartedAt = session.lastResultAt;
      session.frameCount = session.fps = 0;
      session.running = true;
      session.recovering = false;
      this.callbacks.onStatus({ state: "tracking", delegate: session.delegate, accelerator: session.accelerator, warmingUp: true, message: `A kamerakövetés ${session.delegate}-módban folytatódik.` });
    } catch (error) { if (this.isCurrent(session)) this.fail(session, cameraError(error)); }
  }

  private clearPose(session: Session): void {
    session.clearedStalePose = true;
    session.overlay?.clear();
    const empty = { timestampMs: performance.now(), landmarks: [], worldLandmarks: [], inferenceMs: 0 };
    if (this.role === 'game-hand') sharedCamera.publishHand(empty);
    this.callbacks.onFrame(empty);
  }

  private fail(session: Session, message: string): void {
    if (!this.isCurrent(session)) return;
    this.cleanup();
    this.callbacks.onStatus({ state: "error", message });
  }

  private cleanup(): void {
    const session = this.session;
    this.session = undefined;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onPageHide);
    if (!session) return;
    session.abort.abort();
    session.overlay?.dispose();
    if (session.raf !== undefined) cancelAnimationFrame(session.raf);
    if (session.videoCallback !== undefined) this.video.cancelVideoFrameCallback(session.videoCallback);
    clearInterval(session.watchdog);
    session.worker?.terminate();
    releaseInference(session);
    if (session.lease) session.lease.release();
    else session.stream?.getTracks().forEach((track) => track.stop());
    this.video.pause();
    this.video.srcObject = null;
    this.clearPose(session);
  }
}
