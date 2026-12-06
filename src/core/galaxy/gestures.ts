import type { PoseLandmark } from '../tracking/types';
import type { HandLandmarks as Hand } from '../tracking/types';
import { associateHands, type HandMemory, type HandSide } from '../tracking/HandAssociation';

import { PinchGesture, TwoHandZoom } from '../tracking/gestures';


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
const HAND_GRACE_MS = 180;

/** An open hand arms pinch selection and fist steering. Keep the pre-pinch aim through release. */
class SpatialGesture {
  private lastTime = -Infinity;
  private readonly pinch = new PinchGesture();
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


  update(hand: Hand, time: number, aspect: number, screen: Screen): HandPosition | undefined {
    const points = hand.points;
    if (time <= this.lastTime) return;
    const pinch = this.pinch.update(hand, time, aspect);
    if (!pinch) return;
    const {ratio, reach} = pinch;
    if (pinch.armed) this.armed = true;
    // Keep an established steering fist through small changes in thumb position.
    const fist = this.grip === 'fist' ? reach < 1.45 : this.armed && !this.grip && reach < 1.2 && ratio > .4;
    const candidate: Grip | null = this.grip === 'fist' ? (fist ? 'fist' : null)
      : pinch.held ? 'pinch' : fist ? 'fist' : null;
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
    const fistTransition = this.grip === 'fist' || candidate === 'fist';
    if (fistTransition && this.armed && this.grip !== candidate && time-this.candidateSince >= (candidate ? 35 : 85)) {
      this.grip = candidate;
      edge = candidate ? 'down' : 'up';
      this.pinch.reset();
      if (!candidate) this.armed = false;
    } else if (!fistTransition && pinch.edge) {
      this.grip = pinch.held ? 'pinch' : null;
      edge = pinch.edge;
    }
    if (edge === 'down') this.holdMeasure = this.grip === 'fist' ? reach : ratio;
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
  private readonly zoom = new TwoHandZoom();

  reset(): void {
    this.tracks.clear();
    this.body = undefined;
    this.lastTime = -Infinity;
    this.zoom.reset();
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
      const continuous = nearby && (previous.time === previousFrame || this.zoom.captured);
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
    const pair = this.zoom.update(held, time, aspect, screen, [...this.tracks.values()].some(track => track.pinched));
    return { time, aspect, hands: found, ...pair, cancel: pair.cancel || gapReset || !found.length };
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
