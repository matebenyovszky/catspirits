// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HandNavigation } from './HandNavigation';
import { cameraFeed } from '../../core/tracking/CameraFeed';
import { RobotCamera } from '../../core/robot/RobotCamera';
import { handFixture } from '../../core/robot/handFixture';
import type { TrackingStatus } from '../../core/tracking/CameraPoseTracker';
import type { HandLandmarks, PoseFrame } from '../../core/tracking/types';
import { setLanguage } from '../../i18n';

const simulation = vi.hoisted(() => ({
  workers: [] as { onStatus: (status: TrackingStatus) => void; onFrame: (frame: PoseFrame) => void }[],
  open: vi.fn<() => Promise<TrackingStatus>>(), dispose: vi.fn(),
}));
vi.mock('../../core/tracking/CameraPoseTracker', () => ({ CameraPoseTracker: class {
  constructor(_video: HTMLVideoElement, private readonly callbacks: typeof simulation.workers[number]) {
    simulation.workers.push(callbacks);
  }
  setInputWidth() {}
  async start() { this.callbacks.onStatus(await simulation.open()); }
  dispose() { simulation.dispose(); }
} }));
vi.mock('../../core/tracking/hand.worker', () => ({ createHandWorker: vi.fn() }));

let root: HTMLElement;
let nav: HandNavigation;
let hit: Element | null;
const live: TrackingStatus = { state: 'tracking', message: 'ready' };
const denied: TrackingStatus = { state: 'error', message: 'Camera unavailable' };
const settle = async () => { await vi.dynamicImportSettled(); for (let i = 0; i < 8; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.clearAllMocks();
  simulation.workers.length = 0;
  simulation.open.mockReset().mockResolvedValue(live);
  document.body.innerHTML = '<main id="jumper"><button id="route">Menu</button><div data-hand-playfield><button id="action">Action</button></div></main>';
  root = document.querySelector('main')!;
  hit = null;
  setLanguage('en');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('PointerEvent', MouseEvent);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
});
afterEach(() => { nav?.dispose(); cameraFeed.stop(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setLanguage('hu'); });
const dialog = () => document.querySelector<HTMLElement>('.camera-required')!;
const cursor = () => document.querySelector<HTMLElement>('.hand-cursor')!;

function observation(side: 'Left' | 'Right', time: number, closed: boolean): HandLandmarks {
  const x = side === 'Left' ? .72 : .28;
  const points = handFixture(time, closed, x).landmarks;
  return { side, score: .98, points: side === 'Left' ? points.map(point => ({ ...point, x: 2*x - point.x })) : points };
}

function handFrames() {
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  return (visible: readonly ('Left' | 'Right')[], closed?: 'Left' | 'Right', mislabel = false) => {
    time += 60;
    const hands = visible.map(side => observation(side, time, closed === side));
    if (mislabel) hands[0].side = hands[0].side === 'Left' ? 'Right' : 'Left';
    simulation.workers[0].onFrame({ ...handFixture(time), handTimestampMs: time, hands });
  };
}

it('starts automatically and gates every game until the shared camera becomes ready', async () => {
  let accept!: (status: TrackingStatus) => void;
  simulation.open.mockReturnValueOnce(new Promise(resolve => { accept = resolve; }));
  nav = new HandNavigation(root);
  await settle();
  expect(simulation.open).toHaveBeenCalledOnce();
  expect(root.inert).toBe(true);
  expect(dialog().hidden).toBe(false);
  expect(dialog().textContent).toContain('CatSpirits requires a camera');
  const video = document.querySelector('video');
  accept(live);
  await settle();
  expect(root.inert).toBe(false);
  expect(dialog().hidden).toBe(true);
  nav.beforeRouteChange();
  root.innerHTML = '<button>Another game</button>';
  setLanguage('hu');
  nav.refreshLanguage();
  expect(document.querySelectorAll('video')).toHaveLength(1);
  expect(document.querySelector('video')).toBe(video);
  expect(document.querySelector('.hand-caption')!.textContent).toBe('Élő kamera');
  expect(simulation.open).toHaveBeenCalledOnce();
});

it('offers only a camera retry after denial', async () => {
  simulation.open.mockResolvedValueOnce(denied);
  nav = new HandNavigation(root);
  await settle();
  expect(root.inert).toBe(true);
  expect(dialog().textContent).toContain('Camera unavailable');
  const game = new RobotCamera(vi.fn());
  expect(await game.start()).toBe(false);
  expect(simulation.open).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(new Event('pageshow'));
  await settle();
  expect(simulation.open).toHaveBeenCalledOnce();
  const retry = dialog().querySelector('button')!;
  expect(retry.hidden).toBe(false);
  retry.click(); await settle();
  expect(simulation.open).toHaveBeenCalledTimes(2);
  expect(root.inert).toBe(false);
  expect(game.running).toBe(true);
  game.stop();
});

it('releases capture in the background and reuses the same preview element on return', async () => {
  nav = new HandNavigation(root);
  await settle();
  const video = document.querySelector('video');
  window.dispatchEvent(new Event('pagehide'));
  expect(simulation.dispose).toHaveBeenCalledOnce();
  expect(root.inert).toBe(true);
  window.dispatchEvent(new Event('pageshow')); await settle();
  expect(root.inert).toBe(false);
  expect(document.querySelector('video')).toBe(video);
  expect(simulation.open).toHaveBeenCalledTimes(2);
});

it('moves the live camera, cursor and tracking lines into the expanded game and back', async () => {
  nav = new HandNavigation(root);
  await settle();
  const video = document.querySelector('video');
  const overlay = document.querySelector('.tracking-overlay');
  const frame = root.querySelector<HTMLElement>('[data-hand-playfield]')!;
  nav.setFullscreenFrame(frame);
  expect(frame.querySelector('video')).toBe(video);
  expect(frame.querySelector('.tracking-overlay')).toBe(overlay);
  expect(frame.querySelector('.hand-cursor')).toBe(cursor());
  nav.setFullscreenFrame();
  expect(frame.querySelector('video')).toBeNull();
  expect(document.querySelector('video')).toBe(video);
  expect(document.querySelectorAll('video')).toHaveLength(1);
  expect(simulation.open).toHaveBeenCalledOnce();
});

it('hands off the cursor to native play and reserves a pinch over menu controls for the menu', async () => {
  nav = new HandNavigation(root);
  await settle();
  const release = cameraFeed.claimInput();
  const native = vi.fn();
  const off = cameraFeed.onGameHands(native);
  const game = document.querySelector<HTMLButtonElement>('#action')!;
  const menu = document.querySelector<HTMLButtonElement>('#route')!;
  const gameClick = vi.fn(), menuClick = vi.fn();
  game.addEventListener('click', gameClick);
  menu.addEventListener('click', menuClick);
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  const send = (closed: boolean) => { time += 65; simulation.workers[0].onFrame(handFixture(time, closed)); };
  try {
    hit = game;
    for (const closed of [false, false, false, false, true, true, false, false]) send(closed);
    expect(cursor().hidden).toBe(true);
    expect(gameClick).not.toHaveBeenCalled();
    expect(native).toHaveBeenLastCalledWith(expect.objectContaining({ timestampMs: time }));
    hit = menu;
    send(false);
    expect(native).toHaveBeenLastCalledWith(expect.objectContaining({ timestampMs: time }));
    for (const closed of [false, false, false, false, true, false]) send(closed);
    expect(cursor().hidden).toBe(false);
    expect(menuClick).toHaveBeenCalledOnce();
    expect(native).toHaveBeenLastCalledWith(null);
    hit = game;
    send(false);
    expect(cursor().hidden).toBe(true);
    expect(native).toHaveBeenLastCalledWith(expect.objectContaining({ timestampMs: time }));
    release();
    send(false);
    expect(cursor().hidden).toBe(false);
    expect(simulation.open).toHaveBeenCalledOnce();
  } finally {
    release();
    off();
  }
});

it('keeps the right side of an Arcade playfield under hand control and only reserves the Pause button', async () => {
  nav = new HandNavigation(root);
  await settle();
  const board = document.createElement('canvas');
  const pause = document.createElement('button');
  root.append(board, pause);
  board.getBoundingClientRect = () => new DOMRect(100, 160, 700, 400);
  pause.getBoundingClientRect = () => new DOMRect(710, 112, 90, 42);
  const menu = root.querySelector<HTMLButtonElement>('#route')!;
  const menuClick = vi.fn(), receive = vi.fn();
  menu.addEventListener('click', menuClick);
  const release = nav.capturePlayfield({ board, pause, receive });
  const pauseClick = vi.fn(release);
  pause.addEventListener('click', pauseClick);
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  const send = (closed: boolean, y: number) => simulation.workers[0].onFrame(handFixture(time += 65, closed, .19, y));
  try {
    // A sidebar button at the same viewport-relative position must not steal the hand.
    hit = menu;
    for (const closed of [false, false, false, false, true, true, false]) send(closed, .5);
    expect(cursor().hidden).toBe(true);
    expect(menuClick).not.toHaveBeenCalled();
    expect(receive.mock.calls.filter(([sample]) => sample?.action)).toHaveLength(1);
    expect(receive.mock.calls.every(([sample]) => sample?.x > .95 && !sample.overControl)).toBe(true);
    expect(receive.mock.lastCall?.[0].y).toBeCloseTo(.43, 2);

    hit = pause;
    for (const closed of [false, false, false, false, true, false]) send(closed, .10);
    expect(receive).toHaveBeenLastCalledWith(expect.objectContaining({ y: 0, overControl: true, action: false }));
    expect(pauseClick).toHaveBeenCalledOnce();
    expect(cameraFeed.gameOwnsInput).toBe(false);
    hit = menu;
    send(false, .5);
    expect(cursor().hidden).toBe(false);
  } finally {
    release();
  }
});

it('blocks a camera loss with the same dialog and clears the live cursor', async () => {
  nav = new HandNavigation(root);
  await settle();
  simulation.workers[0].onFrame(handFixture(performance.now(), false));
  expect(cursor().hidden).toBe(false);
  simulation.workers[0].onStatus(denied);
  expect(cursor().hidden).toBe(true);
  expect(root.inert).toBe(true);
  expect(document.querySelectorAll('video')).toHaveLength(1);
});


it('sends hover and pinch to a pointer-driven playfield while using its own visible marker', async () => {
  nav = new HandNavigation(root);
  await settle();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-hand-game-cursor', '');
  root.append(canvas);
  const hover = vi.fn(), down = vi.fn(), up = vi.fn();
  canvas.addEventListener('pointermove', hover);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointerup', up);
  hit = canvas;
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  const send = (closed: boolean) => simulation.workers[0].onFrame(handFixture(time += 65, closed));
  for (const closed of [false, false, false, false, true, true, false, false]) send(closed);
  expect(cursor().hidden).toBe(true);
  expect(hover).toHaveBeenCalled();
  expect(down).toHaveBeenCalledOnce();
  expect(up).toHaveBeenCalledOnce();
  canvas.removeAttribute('data-hand-game-cursor');
  send(false);
  expect(cursor().hidden).toBe(false);
});

it('clicks with a mirrored left hand even if its detected side flips during the pinch', async () => {
  nav = new HandNavigation(root);
  await settle();
  hit = root.querySelector('#route');
  const click = vi.fn();
  hit!.addEventListener('click', click);
  const send = handFrames();
  for (let i = 0; i < 5; i++) send(['Left']);
  send(['Left'], 'Left', true);
  send(['Left'], undefined, true);
  send(['Left']);
  expect(click).toHaveBeenCalledOnce();
});

it('lets either hand click at its own position with both hands visible and keeps a held press on its original hand', async () => {
  nav = new HandNavigation(root);
  await settle();
  const left = root.querySelector('#route')!;
  const right = root.querySelector('#action')!;
  const leftClick = vi.fn(), rightClick = vi.fn();
  left.addEventListener('click', leftClick);
  right.addEventListener('click', rightClick);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (x: number) => x < innerWidth / 2 ? left : right });
  const send = handFrames();
  for (let i = 0; i < 5; i++) send(['Right', 'Left']);
  expect(right.classList.contains('hand-hover')).toBe(true);

  send(['Right', 'Left'], 'Left');
  expect(left.classList.contains('hand-hover')).toBe(true);
  send(['Left', 'Right'], 'Right');
  expect(leftClick).toHaveBeenCalledOnce();
  send(['Right', 'Left']);
  expect(rightClick).not.toHaveBeenCalled();

  send(['Left', 'Right'], 'Right');
  send(['Right', 'Left']);
  expect(rightClick).toHaveBeenCalledOnce();
  expect(leftClick).toHaveBeenCalledOnce();

  send(['Right', 'Left'], 'Left');
  expect(cursor().classList.contains('pressed')).toBe(true);
  send(['Right']);
  send(['Right', 'Left'], 'Left');
  send(['Right', 'Left']);
  expect(leftClick).toHaveBeenCalledOnce();
  expect(rightClick).toHaveBeenCalledOnce();
});

it('forwards a left pinch and its aim to the Arcade playfield even when the right hand was active', async () => {
  nav = new HandNavigation(root);
  await settle();
  const board = document.createElement('canvas'), pause = document.createElement('button');
  root.append(board, pause);
  board.getBoundingClientRect = () => new DOMRect(100, 160, 700, 400);
  pause.getBoundingClientRect = () => new DOMRect(100, 30, 90, 42);
  const receive = vi.fn();
  const release = nav.capturePlayfield({ board, pause, receive });
  const send = handFrames();
  try {
    for (let i = 0; i < 5; i++) send(['Right', 'Left']);
    send(['Right', 'Left'], 'Left');
    expect(receive).toHaveBeenLastCalledWith(expect.objectContaining({
      x: expect.closeTo(.177, 2), action: true, frame: expect.objectContaining({ handedness: 'left' }),
    }));

    send(['Right']);
    expect(receive).toHaveBeenLastCalledWith(expect.objectContaining({
      x: expect.closeTo(.823, 2), action: false, frame: expect.objectContaining({ handedness: 'right' }),
    }));
  } finally { release(); }
});

it('keeps measured finger lines in the camera preview and shares its switch with fullscreen', async () => {
  nav = new HandNavigation(root);
  await settle();
  const toggle = document.querySelector<HTMLButtonElement>('.hand-lines')!;
  const video = document.querySelector('video')!;
  video.getClientRects = () => [{}] as unknown as DOMRectList;
  Object.defineProperties(video, {
    clientWidth: { value: 160 }, clientHeight: { value: 120 },
  });
  const observation = handFixture(performance.now());
  simulation.workers[0].onFrame({
    ...observation, handTimestampMs: observation.timestampMs,
    hands: [{ side: 'Right', score: .99, points: observation.landmarks }],
  });
  expect(cursor().querySelector('svg')).toBeNull();
  const tips = document.querySelector('.hand-navigation .tracking-overlay [data-tracking-part="tips"]');
  expect(tips?.getAttribute('d')?.match(/M/g)).toHaveLength(5);
  expect(document.querySelectorAll('.hand-cursor')).toHaveLength(1);
  expect(toggle.getAttribute('aria-label')).toBe('Tracking lines');
  try {
    toggle.click();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(tips?.getAttribute('d')).toBe('');
    expect(localStorage.getItem('catspirits-tracking-lines')).toBe('off');
    nav.setFullscreenFrame(root);
    expect(root.querySelector('.hand-lines')).toBe(toggle);
    expect(simulation.open).toHaveBeenCalledOnce();
  } finally {
    toggle.click();
  }
});
