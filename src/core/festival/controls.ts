import { clipBlade, swordToScreen, SWORD_MAX_AGE_MS, validSword, type SwordFrame } from '../tracking/sword/types';
import type { PoseFrame } from '../tracking/types';
import { HAND_POINT_MAX_AGE_MS } from '../tracking/gestures';
import type { PlayfieldHandSample } from '../../ui/hand/HandNavigation';
import type { FestivalInput } from './types';

export const neutral = (): FestivalInput => ({ x: .5, y: .5, angle: 0, action: false });
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const HALF_TURN = Math.PI / 2;

/** Signed slope of an undirected segment. Swapping its ends keeps it level. */
export function horizontalAngle(x: number, y: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return 0;
  if (x === 0) return HALF_TURN;
  return Math.atan(y / x);
}

/** A few noisy pixels at vertical must not throw the ferry from full left to full right. */
function stableSlope(dx: number, dy: number, previous: number): number {
  const angle = horizontalAngle(dx, dy);
  if (Math.abs(angle) > HALF_TURN - .09 && Math.abs(previous) > HALF_TURN - .2) {
    return Math.sign(previous) * Math.abs(angle);
  }
  return angle;
}

/** Actions are latched between camera and display frames and consumed exactly once. */
export class FestivalControls {
  private source: 'hand' | 'wand' | 'pair' | null = null;
  private observed = -Infinity;
  private last = -Infinity;
  private mediaTime: number | undefined;
  private side?: string;
  private lastAction = -Infinity;
  private anchor = { x: .5, y: .5 };
  private anchorTime = 0;
  private settled = false;
  private input = neutral();
  trackVersion = 0;
  handOverControl = false;

  reset(): void {
    this.observed = -Infinity;
    this.mediaTime = undefined;
    this.invalidate();
  }

  private invalidate(): void {
    this.source = null;
    this.last = this.lastAction = -Infinity;
    this.side = undefined;
    this.settled = false;
    this.input = neutral();
    this.handOverControl = false;
  }

  sword(frame: SwordFrame | null, now: number, dwell: boolean, aim: 'tip' | 'center' = 'tip'): void {
    if (!frame) { this.invalidate(); return; }
    const stamp = frame.timestampMs;
    if (Number.isFinite(stamp) && stamp <= this.observed) return;
    if (!Number.isFinite(now) || !validSword(frame, now)) { this.invalidate(); return; }
    this.observed = stamp;
    const segment = clipBlade(swordToScreen(frame));
    if (!segment) { this.invalidate(); return; }
    const { base, tip } = segment;
    const dx = (tip.x - base.x) * frame.imageAspectRatio;
    const dy = tip.y - base.y;
    if (Math.hypot(dx, dy) < .02) { this.invalidate(); return; }

    const media = Number.isFinite(frame.mediaTimeMs) ? frame.mediaTimeMs : undefined;
    // Duplicate presented images are not new movement, even if delivery timestamps differ.
    if (media !== undefined && media === this.mediaTime) return;
    const mediaGap = media !== undefined && this.mediaTime !== undefined ? media - this.mediaTime : 0;
    const newTrack = this.source !== 'wand' || stamp - this.last > SWORD_MAX_AGE_MS || mediaGap < 0 || mediaGap > 180;
    if (newTrack) this.trackVersion++;
    const moved = Math.hypot((tip.x - this.anchor.x) * frame.imageAspectRatio, tip.y - this.anchor.y);
    const age = stamp - this.anchorTime;
    let trigger = false;
    if (newTrack || moved > (dwell ? .045 : .09)) {
      trigger = !newTrack && !dwell && age <= 230 && stamp - this.lastAction > 290;
      this.anchor = tip;
      this.anchorTime = stamp;
      this.settled = false;
    } else if (dwell && !this.settled && age >= 480) {
      trigger = true;
      this.settled = true;
    } else if (!dwell && age > 230) {
      this.anchor = tip;
      this.anchorTime = stamp;
    }
    if (trigger) this.lastAction = stamp;
    this.input = {
      x: aim === 'center' ? (base.x + tip.x) / 2 : tip.x,
      y: aim === 'center' ? (base.y + tip.y) / 2 : tip.y,
      angle: stableSlope(dx, dy, newTrack ? 0 : this.input.angle),
      action: (!newTrack && this.input.action) || trigger,
    };
    this.last = stamp;
    this.mediaTime = media;
    this.source = 'wand';
  }

  hand(sample: PlayfieldHandSample | null, now: number): void {
    if (!sample) { this.invalidate(); return; }
    const { frame, x, y, action, overControl } = sample;
    const stamp = frame.timestampMs;
    if (Number.isFinite(stamp) && stamp <= this.observed) return;
    const aspect = frame.imageAspectRatio ?? 4/3;
    if (!Number.isFinite(stamp) || !Number.isFinite(now) || stamp > now + 50 || now - stamp > HAND_POINT_MAX_AGE_MS ||
        !Number.isFinite(aspect) || aspect <= 0) { this.invalidate(); return; }
    this.observed = stamp;
    const continuousHand = this.source === 'hand' && stamp - this.last <= HAND_POINT_MAX_AGE_MS;
    const newTrack = !continuousHand || (!!this.side && !!frame.handedness && this.side !== frame.handedness);
    if (newTrack) {
      this.invalidate();
      this.trackVersion++;
    }
    const [index, pinky] = [frame.landmarks[5], frame.landmarks[17]];
    this.input = {
      x, y,
      angle: stableSlope((index.x - pinky.x) * aspect, pinky.y - index.y, this.input.angle),
      action: continuousHand && !overControl && (this.input.action || action),
    };
    this.handOverControl = overControl;
    this.last = stamp;
    this.side = frame.handedness;
    this.source = 'hand';
  }

  twoHands(frame: PoseFrame | null, now: number): void {
    if (!frame) { this.invalidate(); return; }
    const stamp = frame.handTimestampMs ?? frame.timestampMs;
    if (stamp <= this.observed) return;
    const hands = frame.hands, aspect = frame.imageAspectRatio;
    if (!Number.isFinite(stamp) || !Number.isFinite(now) || stamp > now + 50 || now - stamp > HAND_POINT_MAX_AGE_MS ||
        !aspect || !Number.isFinite(aspect) || aspect <= 0) { this.invalidate(); return; }
    this.observed = stamp;
    if (hands?.length !== 2) { this.invalidate(); return; }
    const a = hands[0].points[9], b = hands[1].points[9];
    if (!a || !b || ![a.x, a.y, b.x, b.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
      this.invalidate(); return;
    }
    // Mirror both palms once. The midpoint and undirected slope survive detector reordering.
    const dx = (a.x - b.x) * aspect, dy = b.y - a.y;
    if (Math.hypot(dx, dy) < .08) { this.invalidate(); return; }
    if (this.source !== 'pair' || stamp - this.last > HAND_POINT_MAX_AGE_MS) this.trackVersion++;
    this.input = { x: 1 - (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      angle: stableSlope(dx, dy, this.source === 'pair' ? this.input.angle : 0), action: false };
    this.source = 'pair';
    this.handOverControl = false;
    this.last = stamp;
  }

  pointer(x: number, y: number, angle: number, action = false): void {
    if (![x,y,angle].every(Number.isFinite)) return;
    this.input = { x: clamp(x), y: clamp(y), angle, action: action || this.input.action };
  }

  read(now: number, camera: boolean): FestivalInput | null {
    if (camera) {
      if (!this.source) return null;
      const maxAge = this.source === 'wand' ? SWORD_MAX_AGE_MS : HAND_POINT_MAX_AGE_MS;
      if (!Number.isFinite(now) || now - this.last > maxAge) {
        this.invalidate();
        return null;
      }
    }
    const snapshot = { ...this.input };
    this.input.action = false;
    return snapshot;
  }
}
