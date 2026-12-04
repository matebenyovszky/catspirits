import type { PoseLandmark } from '../tracking/types';
import type { HandLandmarks as Hand } from '../tracking/types';
import { associateHands, type HandMemory, type HandSide } from '../tracking/HandAssociation';

import { fastPinch, fingerReach, pinchRatio, PINCH_CLOSE_RATIO, PINCH_RELEASE_RATIO, PINCH_WIDE_OPEN_RATIO } from '../tracking/HandGeometry';

export type { HandSide } from '../tracking/HandAssociation';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const aimBlend = (elapsed: number) => 1 - Math.exp(-Math.min(100, elapsed) / 43);
type Point = { x: number; y: number };
type Cursor = Point & { held: boolean; edge?: 'down' | 'up'; dragging: boolean };
type Grip = 'pinch' | 'fist';
type HandPosition = { cursor: Cursor; contact: Point; projectedContact: Point; freeAim: Point; grip: Grip | null; steering: boolean };
type Screen = { width: number; height: number };
export type TrackedHand = HandPosition & Pick<Hand, 'points' | 'worldPoints'> & { side: HandSide };
export type HandFrame = {
  time: number;
  aspect: number;
  hands: TrackedHand[];
  cancel: boolean;
  grab?: { dx: number; dy: number; zoom: number };
};
type HandTrack = HandMemory & { gesture: SpatialGesture; time: number; shown: boolean; pinched: boolean };
type PinchPair = { x: number; y: number; gap: number };
const HAND_GRACE_MS = 180;

/** An open hand arms pinch selection and fist steering. Keep the pre-pinch aim through release. */
class SpatialGesture {
  private lastTime = -Infinity;
  private openSince = Infinity;
  private candidateSince = Infinity;
  private candidate: Grip | null = null;
  private grip: Grip | null = null;
  private holdMeasure = 0;
  private armed = false;
  private position?: Point;
  private anchor?: Point;
  private anchorTime = 0;
  private heldSince = 0;
  private dragSince = Infinity;
  private dragOrigin?: Point;
  private dragging = false;
  private releaseUntil = 0;
  private freeAim?: Point;
  private previousRatio = Infinity;

  update(hand: Hand, time: number, aspect: number, screen: Screen): HandPosition | undefined {
    const points = hand.points;
    if (time <= this.lastTime) return;
    const ratio = pinchRatio(points, hand.worldPoints, aspect);
    if (!Number.isFinite(ratio)) return;
    const reach = fingerReach(points, hand.worldPoints, aspect);
    const fist = reach < 1.2 && ratio > .40;
    const quickClose = this.candidate !== 'fist' && fastPinch(ratio, this.previousRatio, time - this.lastTime, reach);
    this.previousRatio = ratio;
    // Keep the acquired grip until it releases. A thumb crossing the index
    // during a wrist turn cannot turn an established fist into a click.
    const candidate = this.grip === 'fist' ? (reach < 1.45 ? 'fist' : null)
      : (this.grip === 'pinch' ? ratio < PINCH_RELEASE_RATIO : quickClose || ratio < PINCH_CLOSE_RATIO) ? 'pinch'
      : !this.grip && fist ? 'fist' : null;
    const usePalm = this.grip === 'fist' || candidate === 'fist';
    const contact = usePalm ? { x: 1 - points[9].x, y: points[9].y }
      : { x: 1 - (points[4].x + points[8].x) / 2, y: (points[4].y + points[8].y) / 2 };
    const target = { x: clamp((contact.x - .16) / .68, 0, 1), y: clamp((contact.y - .12) / .72, 0, 1) };
    const alpha = aimBlend(time - this.lastTime);
    this.lastTime = time;
    const previousAim = this.freeAim ?? target;
    this.freeAim = {
      x: previousAim.x + (target.x - previousAim.x) * alpha,
      y: previousAim.y + (target.y - previousAim.y) * alpha,
    };

    if (!this.armed) {
      if (ratio > .64 && !candidate) {
        this.openSince = Math.min(time, this.openSince);
        this.armed = time - this.openSince >= 145;
      } else {
        this.openSince = Infinity;
      }
    }
    if (this.armed && !usePalm && !this.anchor && ratio < .65) {
      this.anchor = this.position ?? target;
      this.anchorTime = time;
    }
    if (candidate !== this.candidate) {
      this.candidateSince = time;
      this.candidate = candidate;
    }
    const previousGrip = this.grip;
    let edge: Cursor['edge'];
    const clearPinchEdge = candidate === 'pinch' ? quickClose : this.grip === 'pinch' && ratio >= PINCH_WIDE_OPEN_RATIO;
    const confirmMs = candidate === 'pinch' ? 20 : this.grip === 'pinch' ? 28 : candidate ? 35 : 85;
    if (this.armed && this.grip !== candidate && (clearPinchEdge || time - this.candidateSince >= confirmMs)) {
      this.grip = candidate;
      edge = candidate ? 'down' : 'up';
      if (candidate) this.holdMeasure = candidate === 'fist' ? reach : ratio;
      if (!candidate && previousGrip === 'fist') {
        this.armed = false;
        this.openSince = Infinity;
      }
    }
    const held = this.grip !== null;
    const measure = this.grip === 'fist' ? reach : ratio;
    const steering = held && this.grip === candidate && measure <= this.holdMeasure + (this.grip === 'fist' ? .22 : .17);
    if (steering) this.holdMeasure += (measure - this.holdMeasure) * .1;
    if (edge) {
      if (held) {
        this.anchor = this.position ?? target;
        this.heldSince = time;
        this.dragOrigin = target;
        this.dragSince = Infinity;
        this.dragging = false;
        this.releaseUntil = 0;
      } else {
        this.releaseUntil = time + 115;
      }
    }

    const dragOrigin = this.dragOrigin;
    if (this.anchor && steering && dragOrigin && time - this.heldSince >= 180) {
      const motion = Math.hypot((target.x - dragOrigin.x) * screen.width, (target.y - dragOrigin.y) * screen.height);
      this.dragSince = motion >= 25 ? Math.min(this.dragSince, time) : Infinity;
      if (!this.dragging && time - this.dragSince >= 65) {
        this.dragging = true;
        this.dragOrigin = target;
      }
    }

    const wasDragging = this.dragging;
    if ((!candidate && !held && time >= this.releaseUntil && (ratio > .72 || this.releaseUntil > 0))
        || (!candidate && !held && !this.releaseUntil && time - this.anchorTime > 380)) {
      this.anchor = undefined;
      this.dragging = false;
    }
    let goal = this.anchor ?? target;
    if (held && this.dragging && this.anchor && this.dragOrigin) {
      goal = {
        x: clamp(this.anchor.x + target.x - this.dragOrigin.x, 0, 1),
        y: clamp(this.anchor.y + target.y - this.dragOrigin.y, 0, 1),
      };
    } else if (wasDragging && !held) {
      goal = this.position ?? goal;
    }
    const position = this.position ?? goal;
    this.position = { x: position.x + (goal.x - position.x) * alpha, y: position.y + (goal.y - position.y) * alpha };
    return {
      cursor: { ...this.position, held, edge, dragging: wasDragging },
      contact,
      projectedContact: target,
      freeAim: this.freeAim,
      grip: this.grip ?? (edge === 'up' ? previousGrip : null),
      steering,
    };
  }
}

export class HandGestures {
  private readonly tracks = new Map<HandSide, HandTrack>();
  private body?: { points: readonly PoseLandmark[]; time: number; aspect: number };
  private lastTime = -Infinity;
  private waitForRelease = false;
  private pair?: PinchPair;

  reset(): void {
    this.tracks.clear();
    this.body = undefined;
    this.lastTime = -Infinity;
    this.waitForRelease = false;
    this.pair = undefined;
  }

  update(hands: readonly Hand[], time: number, aspect: number, screen: Screen, body?: readonly PoseLandmark[]): HandFrame {
    const gapReset = time - this.lastTime > 320;
    if (gapReset) this.reset();
    const previousFrame = this.lastTime;
    this.lastTime = time;
    if (body) this.body = { points: body, time, aspect };
    const pose = this.body;
    const freshBody = pose && time - pose.time <= 130 && Math.abs(pose.aspect - aspect) < .04 ? pose.points : [];
    for (const [side, track] of this.tracks) if (time - track.time > HAND_GRACE_MS) this.tracks.delete(side);

    const found: TrackedHand[] = [];
    const matches = associateHands(hands, freshBody, this.tracks, aspect);
    for (const { side, observation } of matches) {
      const { hand, wrist, bodySide } = observation;
      const previous = this.tracks.get(side);
      const nearby = previous && Math.hypot((previous.wrist.x - wrist.x) * aspect, previous.wrist.y - wrist.y) < .24;
      const continuous = nearby && (previous.time === previousFrame || this.waitForRelease);
      const gesture = continuous ? previous.gesture : new SpatialGesture();
      const state = gesture.update(hand, time, aspect, screen);
      if (!state) continue;
      const bodyBound = bodySide === side || !!(nearby && previous.bodyBound);
      // An unsupported second detection must survive a second frame before it gets a cursor.
      const shown = matches.length === 1 || bodyBound || !!(nearby && (previous.shown || previous.time === previousFrame));
      this.tracks.set(side, { gesture, wrist, bodyBound, time, shown, pinched: state.cursor.held && state.grip === 'pinch' });
      if (shown) found.push({ side, points: hand.points, worldPoints: hand.worldPoints, ...state });
    }

    const held = found.filter(hand => hand.cursor.held && hand.grip === 'pinch');
    if (held.length === 2) {
      this.waitForRelease = true;
      if (held.some(hand => !hand.steering)) {
        this.pair = undefined;
        return { time, aspect, hands: found, cancel: true };
      }
      const [first, second] = held;
      const centerX = (first.projectedContact.x + second.projectedContact.x) * screen.width / 2;
      const centerY = (first.projectedContact.y + second.projectedContact.y) * screen.height / 2;
      const gap = Math.max(.047, Math.hypot((second.contact.x - first.contact.x) * aspect, second.contact.y - first.contact.y));
      const previous = this.pair ?? { x: centerX, y: centerY, gap };
      const dx = centerX - previous.x, dy = centerY - previous.y;
      const pan = Math.hypot(dx, dy) >= 2.5 ? aimBlend(time - previousFrame) : 0;
      const nextGap = .57 * previous.gap + .43 * gap;
      const zoom = Math.abs(nextGap - previous.gap) > .003 ? clamp(nextGap / previous.gap, .84, 1.18) : 1;
      this.pair = { x: previous.x + dx * pan, y: previous.y + dy * pan, gap: previous.gap * zoom };
      return { time, aspect, hands: found, cancel: true, grab: { dx: dx * pan, dy: dy * pan, zoom } };
    }
    if (this.waitForRelease) {
      // Resume with a fresh baseline on reacquisition to avoid a jump across missing frames.
      this.pair = undefined;
      if (!held.length && ![...this.tracks.values()].some(track => track.pinched)) this.waitForRelease = false;
      return { time, aspect, hands: found, cancel: true };
    }
    return { time, aspect, hands: found, cancel: gapReset || !found.length };
  }
}

export class TorsoLean {
  private baseline?: number;
  private calibrationStart = 0;
  private samples: number[] = [];

  reset(): void {
    this.baseline = undefined;
    this.samples = [];
  }

  update(points: readonly PoseLandmark[], time: number): { tracked: boolean; calibrated: boolean; yaw: number } {
    const left = points[11], right = points[12];
    const width = left && right ? Math.abs(left.x - right.x) : 0;
    if (!(width > .065) || !left || !right || (left.visibility ?? 0) < .55 || (right.visibility ?? 0) < .55) {
      this.samples = [];
      return { tracked: false, calibrated: this.baseline !== undefined, yaw: 0 };
    }
    const middle = (left.x + right.x) * .5;
    if (this.baseline === undefined) {
      if (!this.samples.length || Math.abs(middle - this.samples[0]) > .055) {
        this.calibrationStart = time;
        this.samples = [];
      }
      this.samples.push(middle);
      if (time - this.calibrationStart >= 820 && this.samples.length >= 5) {
        this.baseline = this.samples.reduce((sum, sample) => sum + sample, 0) / this.samples.length;
        this.samples = [];
      }
      return { tracked: true, calibrated: this.baseline !== undefined, yaw: 0 };
    }
    const lean = (this.baseline - middle) / width;
    const offset = Math.sign(lean) * Math.max(0, Math.abs(lean) - .06);
    return { tracked: true, calibrated: true, yaw: clamp(offset * .70, -.30, .30) };
  }
}
