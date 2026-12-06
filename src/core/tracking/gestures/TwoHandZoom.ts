type Point = { x: number; y: number };
export type ZoomContact = { contact: Point; projectedContact?: Point; steering?: boolean };
type Screen = { width: number; height: number };
type ZoomFrame = { cancel: boolean; grab?: { dx: number; dy: number; zoom: number } };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Pass the currently pinched contacts. Distances use camera coordinates, pan uses viewport pixels.
 * A captured pair consumes single-hand clicks until both pinches have ended. */
export class TwoHandZoom {
  private pair?: { x: number; y: number; gap: number };
  private waiting = false;
  private time = -Infinity;
  get captured(): boolean { return this.waiting; }

  reset(): void { this.pair = undefined; this.waiting = false; this.time = -Infinity; }

  update(held: readonly ZoomContact[], time: number, aspect: number, screen: Screen, missingPinch = false): ZoomFrame {
    if (!Number.isFinite(time) || time <= this.time) return { cancel: this.waiting };
    if (time - this.time > 320) this.pair = undefined;
    const dt = time - this.time;
    this.time = time;
    const wasCaptured = this.waiting;
    if (held.length !== 2) {
      this.pair = undefined;
      if (!held.length && !missingPinch) this.waiting = false;
      return { cancel: wasCaptured };
    }
    this.waiting = true;
    if (!held.every(hand => hand.steering !== false && [hand.contact, hand.projectedContact ?? hand.contact].every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))
        || ![aspect, screen.width, screen.height].every(n => Number.isFinite(n) && n > 0)) {
      this.pair = undefined; return { cancel: true };
    }
    const [a,b] = held;
    const pa = a.projectedContact ?? a.contact, pb = b.projectedContact ?? b.contact;
    const x = (pa.x + pb.x) * screen.width / 2;
    const y = (pa.y + pb.y) * screen.height / 2;
    const gap = Math.max(.047, Math.hypot((b.contact.x-a.contact.x)*aspect, b.contact.y-a.contact.y));
    const previous = this.pair ?? { x, y, gap };
    const dx = x-previous.x, dy = y-previous.y;
    const pan = Math.hypot(dx,dy) >= 2.5 ? 1-Math.exp(-Math.min(100,dt)/43) : 0;
    const nextGap = .57 * previous.gap + .43 * gap;
    const zoom = Math.abs(nextGap-previous.gap) > .003 ? clamp(nextGap/previous.gap,.84,1.18) : 1;
    this.pair = { x: previous.x+dx*pan, y: previous.y+dy*pan, gap: previous.gap*zoom };
    return { cancel:true, grab:{ dx:dx*pan, dy:dy*pan, zoom } };
  }
}
