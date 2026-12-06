import { t } from '../../i18n';
import { cameraFeed } from '../../core/tracking/CameraFeed';
import type { TrackingStatus } from '../../core/tracking/CameraPoseTracker';
import { TrackingOverlay } from '../../core/tracking/TrackingOverlay';
import type { PoseFrame } from '../../core/tracking/types';
import { onTrackingLinesChange, setTrackingLinesEnabled, trackingLinesEnabled } from '../../core/tracking/overlayPreference';
import { HAND_POINT_MAX_AGE_MS } from './HandGesture';
import { HandCursorGestures } from './HandCursorGestures';
import { HandPointer } from './HandPointer';
import { CursorOwnership } from './CursorOwnership';
import './hand.css';

export type PlayfieldHandSample = { x: number; y: number; action: boolean; overControl: boolean; frame: PoseFrame };
type HandPlayfield = {
  board: HTMLCanvasElement;
  pause: HTMLButtonElement;
  acceptsHand?: () => boolean;
  receive: (sample: PlayfieldHandSample | null) => void;
};

export class HandNavigation {
  private readonly panel = document.createElement('aside');
  private readonly preview = document.createElement('div');
  private readonly caption = document.createElement('p');
  private readonly access = document.createElement('section');
  private readonly heading = document.createElement('h1');
  private readonly instruction = document.createElement('p');
  private readonly message = document.createElement('p');
  private readonly retry = document.createElement('button');
  private readonly cursor = document.createElement('div');
  private readonly lines = document.createElement('button');
  private readonly gesture = new HandCursorGestures();
  private readonly pointer = new HandPointer();
  private readonly abort = new AbortController();
  private readonly overlay: TrackingOverlay;
  private readonly unsubscribe: (() => void)[];
  private fullscreenFrame?: HTMLElement;
  private state?: TrackingStatus;
  private lastSeen = -Infinity;
  private raf = 0;
  private lastTick = 0;
  private edgeSince = 0;
  private edgeDirection = 0;
  private held = false;
  private menuWasHit = false;
  private point?: { x: number; y: number };
  private ownership = new CursorOwnership();
  private playfield?: HandPlayfield;

  constructor(private readonly root: HTMLElement) {
    this.panel.className = 'hand-navigation';
    this.preview.className = 'hand-preview';
    this.caption.className = 'hand-caption';
    this.preview.append(cameraFeed.video);
    this.lines.className = 'hand-lines';
    this.lines.type = 'button';
    this.lines.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="m4 11 4 2 1 4 4 3 6-5 M8 13 5 7m6 7L9 3m5 10L14 2m3 12 2-10m0 11 3-6M8 13l3 1 3-1 3 1 2 1"/><path class="off" d="m3 3 18 18"/></svg>';
    this.panel.append(this.preview, this.caption, this.lines);
    this.overlay = new TrackingOverlay(cameraFeed.video);
    this.cursor.className = 'hand-cursor';
    this.cursor.hidden = true;
    this.cursor.setAttribute('aria-hidden', 'true');
    this.access.className = 'camera-required';
    this.access.setAttribute('role', 'dialog');
    this.access.setAttribute('aria-modal', 'true');
    this.heading.id = 'camera-required-title';
    this.access.setAttribute('aria-labelledby', this.heading.id);
    this.message.setAttribute('role', 'status');
    this.retry.type = 'button';
    const prompt = document.createElement('div');
    prompt.append(this.heading, this.instruction, this.message, this.retry);
    this.access.append(prompt);

    const signal = this.abort.signal;
    const capture = { signal, capture: true };
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
      window.addEventListener(type, event => {
        if (!event.isTrusted) return;
        const decision = this.ownership.physical(event, this.pointer.pressed, performance.now());
        if (decision === 'block') { event.preventDefault(); event.stopImmediatePropagation(); }
        if (decision === 'take') this.yieldCursor();
      }, capture);
    }
    window.addEventListener('click', event => {
      if (event.isTrusted && this.ownership.blocksClick(event.detail)) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, capture);
    window.addEventListener('blur', () => { this.ownership = new CursorOwnership(); this.cancel(); }, { signal });
    this.lines.addEventListener('click', () => setTrackingLinesEnabled(!trackingLinesEnabled()), { signal });
    this.access.addEventListener('keydown', event => event.stopPropagation(), { signal });
    this.retry.addEventListener('click', () => {
      window.dispatchEvent(new Event('catspirits-hand-enable'));
      void cameraFeed.start();
    }, { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.suspend();
      else this.resume();
    }, { signal });
    window.addEventListener('pagehide', () => this.suspend(), { signal });
    window.addEventListener('pageshow', () => this.resume(), { signal });
    document.addEventListener('keydown', event => {
      if (!this.access.hidden) {
        if (this.access.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'Tab' && !this.retry.hidden) this.retry.focus();
      } else if (event.key === 'Escape') {
        this.cancel();
        this.pointer.closePopup();
      }
    }, { signal, capture: true });
    this.unsubscribe = [
      onTrackingLinesChange(() => this.refreshLines()),
      cameraFeed.onStatus(status => {
        const lost = this.state?.state === 'tracking' && status.state !== 'tracking';
        this.state = status;
        if (status.state !== 'tracking') { this.cancel(); this.overlay.clear(); }
        this.renderStatus();
        if (lost) window.dispatchEvent(new Event('catspirits-camera-lost'));
      }),
      cameraFeed.onObservation(frame => this.overlay.pose(frame)),
      cameraFeed.onSword(frame => this.overlay.sword(frame)),
      cameraFeed.onOwnership(() => { this.cancel(); this.pointer.closePopup(); }),
      cameraFeed.setNavigator(frame => this.frame(frame)),
    ];
    this.refreshLanguage();
    this.resume();
  }

  private mount(container: Element): void { container.append(this.panel, this.cursor, this.access); }

  beforeRouteChange(): void {
    this.setFullscreenFrame();
  }

  capturePlayfield(playfield: HandPlayfield): () => void {
    const release = cameraFeed.claimInput();
    this.playfield = playfield;
    return () => {
      if (this.playfield === playfield) this.playfield = undefined;
      release();
    };
  }

  setFullscreenFrame(frame?: HTMLElement): void {
    this.cancel();
    this.pointer.closePopup();
    this.fullscreenFrame = frame;
    this.mount(frame ?? document.body);
    this.renderStatus();
  }

  refreshLanguage(): void {
    this.mount(this.fullscreenFrame ?? document.body);
    this.panel.setAttribute('aria-label', t('Kamera előnézet'));
    this.heading.textContent = t('A CatSpiritshez kamera szükséges.');
    this.instruction.textContent = t('Engedélyezd a kamerát a böngészőben. A kézkurzor automatikusan elindul, a képed az eszközödön marad.');
    this.retry.textContent = t('Kamera újraindítása');
    this.refreshLines();
    this.renderStatus();
  }

  private refreshLines(): void {
    const enabled = trackingLinesEnabled();
    this.lines.setAttribute('aria-pressed', String(enabled));
    this.lines.setAttribute('aria-label', t('Követési vonalak'));
    this.lines.title = t(enabled ? 'Követési vonalak elrejtése' : 'Követési vonalak megjelenítése');
  }

  private renderStatus(): void {
    const state = this.state;
    if (!state) return;
    const live = state.state === 'tracking';
    const newlyBlocked = !live && this.access.hidden;
    const newlyReady = live && !this.access.hidden;
    this.root.inert = !live && !this.root.contains(this.access);
    this.access.hidden = live;
    this.retry.hidden = state.state === 'loading';
    this.caption.textContent = live && state.delegate
      ? [t('Élő kamera'), state.delegate, state.accelerator].filter(Boolean).join(' · ')
      : t(live ? 'Élő kamera' : 'Kamera');
    this.lines.hidden = !live;
    this.panel.dataset.live = String(live);
    if (!live) this.message.textContent = t(state.message);
    if (document.hidden || !this.access.isConnected) return;
    if (newlyReady && this.access.contains(document.activeElement)) {
      this.root.tabIndex = -1;
      this.root.focus({ preventScroll: true });
    } else if (newlyBlocked && !this.retry.hidden) {
      this.retry.focus();
    }
  }

  private resume(): void {
    if (!document.hidden && this.state?.state !== 'error') void cameraFeed.start();
  }

  private suspend(): void {
    // Preserve a denied permission until the player chooses to retry.
    if (this.state?.state !== 'error') cameraFeed.stop();
    this.cancel();
  }

  private frame(frame: PoseFrame): boolean {
    if (!cameraFeed.running) return false;
    const field = this.playfield;
    if (field?.acceptsHand && !field.acceptsHand() && !this.pointer.pressed) { this.cancel(); return true; }
    const bounds = field?.board.getBoundingClientRect();
    if (field && (!bounds?.width || !bounds.height)) { this.cancel(); return true; }
    // Include the pause strip in the same projection as the board.
    const top = field && bounds && !field.pause.hidden
      ? Math.min(bounds.top, field.pause.getBoundingClientRect().top + 1)
      : bounds?.top ?? 0;
    const width = bounds?.width ?? innerWidth;
    const height = bounds ? bounds.bottom - top : innerHeight;
    const selected = this.gesture.update(frame, performance.now(), {
      width, height, allowDrag: !field && this.pointer.canDrag,
    });
    if (!selected) { this.cancel(); return !!field; }
    const { point: sample, switched } = selected;
    if (switched) this.ownership.forgetHand();
    const handControlsUI = this.ownership.hand(sample.x, sample.y, sample.edge === 'down', performance.now());
    if (!handControlsUI && !field) return false;
    if (switched) {
      this.pointer.leave();
      this.held = this.menuWasHit = false;
      this.edgeDirection = 0;
    }
    const game = cameraFeed.gameOwnsInput;
    this.point = {
      x: bounds ? bounds.left + sample.x * width : sample.x * (innerWidth - 1),
      y: top + sample.y * (bounds ? height : height - 1),
    };
    const { x, y } = this.point;
    const pressed = this.pointer.pressed;
    // Inside a captured playfield only the pause control is a DOM target.
    const hit = handControlsUI && this.pointer.move(x, y, !game, field?.pause);
    this.cursor.classList.toggle('target', hit);
    if (this.held && !sample.held && sample.edge !== 'up') this.pointer.cancel();
    if (handControlsUI && sample.edge === 'down' && (!game || (hit && (field || switched || this.menuWasHit)))) this.pointer.down();
    if (sample.edge === 'up') this.pointer.up();
    // A click may synchronously start a camera game and transfer input.
    if (game !== cameraFeed.gameOwnsInput || field !== this.playfield) return true;
    // Native play owns its aim. A pointer-driven game can also supply its own
    // marker without giving up hover or pinch events from the hand cursor.
    const menuOwnsInput = game && (hit || pressed);
    this.cursor.hidden = game ? !menuOwnsInput : this.pointer.usesGameCursor;
    document.documentElement.toggleAttribute('data-hand-cursor', handControlsUI && (!game || menuOwnsInput || !!field));
    if (!this.cursor.hidden) {
      this.cursor.style.transform = `translate3d(${x}px,${y}px,0)`;
    }
    this.held = sample.held;
    this.menuWasHit = hit;
    this.cursor.classList.toggle('pressed', sample.held && (!game || hit || pressed));
    this.lastSeen = performance.now();
    this.tick();
    if (field && bounds) {
      field.receive({
        x: sample.x, y: Math.max(0, Math.min(1, (y - bounds.top) / bounds.height)),
        action: !menuOwnsInput && sample.edge === 'down', overControl: menuOwnsInput, frame: selected.frame,
      });
      return true;
    }
    // Hover alone cannot interrupt raw hand tracking in other camera games.
    return game && (pressed || this.pointer.pressed);
  }

  private tick(): void {
    if (this.raf || document.hidden) return;
    this.lastTick = performance.now();
    const run = (now: number) => {
      this.raf = 0;
      if (document.hidden || now - this.lastSeen > HAND_POINT_MAX_AGE_MS) { this.cancel(); return; }
      if (this.point && !this.held && !cameraFeed.gameOwnsInput) {
        const direction = this.point.y < 40 ? -1 : this.point.y > innerHeight - 40 ? 1 : 0;
        if (direction !== this.edgeDirection) { this.edgeDirection = direction; this.edgeSince = now; }
        if (direction && now - this.edgeSince > 650) {
          this.pointer.scroll(direction * Math.min(40, now - this.lastTick) * .45);
          this.pointer.move(this.point.x, this.point.y);
        }
      } else this.edgeDirection = 0;
      this.lastTick = now;
      this.raf = requestAnimationFrame(run);
    };
    this.raf = requestAnimationFrame(run);
  }

  private yieldCursor(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.pointer.leave();
    this.cursor.hidden = true;
    this.point = undefined;
    this.menuWasHit = false;
    this.edgeDirection = 0;
    document.documentElement.removeAttribute('data-hand-cursor');
  }

  private cancel(): void {
    this.yieldCursor();
    this.ownership.forgetHand();
    this.gesture.reset();
    this.held = this.menuWasHit = false;
    this.playfield?.receive(null);
  }

  dispose(): void {
    this.abort.abort();
    this.unsubscribe.forEach(release => release());
    this.suspend();
    this.overlay.dispose();
    this.pointer.dispose();
    this.panel.remove();
    this.access.remove();
    this.cursor.remove();
    this.root.inert = false;
  }
}
