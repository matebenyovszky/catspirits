// A physical press belongs to its device through release. Camera frames remain
// available to motion games while their page-local pointer yields to the mouse.
export class CursorOwnership {
  private native = false;
  private down = new Set<number>();
  private blocked = new Set<number>();
  private ignoreClick = false;
  private nativePoint?: { x: number; y: number };
  private handAnchor?: { x: number; y: number };
  private lastNative = -Infinity;

  physical(event: PointerEvent, handPressed: boolean, now: number): 'block' | 'take' | 'pass' {
    const id = event.pointerId;
    if (event.type === 'pointerdown') {
      this.ignoreClick = handPressed;
      if (handPressed) this.blocked.add(id);
      else this.down.add(id);
    }
    const blocked = this.blocked.has(id);
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      this.blocked.delete(id);
      this.down.delete(id);
      if (this.native) this.lastNative = now;
      return blocked ? 'block' : 'pass';
    }
    if (blocked || handPressed) return 'block';
    const point = { x: event.clientX, y: event.clientY };
    const moved = this.nativePoint
      ? Math.hypot(point.x - this.nativePoint.x, point.y - this.nativePoint.y)
      : Math.hypot(event.movementX || 0, event.movementY || 0);
    if (!this.nativePoint) this.nativePoint = point;
    if (event.type !== 'pointerdown' && moved < 4) return 'pass';
    this.nativePoint = point;
    this.lastNative = now;
    this.native = true;
    this.handAnchor = undefined;
    return 'take';
  }

  blocksClick(detail: number): boolean { return detail > 0 && this.ignoreClick; }

  hand(x: number, y: number, pinch: boolean, now: number): boolean {
    if (!this.native) return true;
    this.handAnchor ??= { x, y };
    if (this.down.size || (!pinch && now - this.lastNative < 160)) {
      this.handAnchor = { x, y };
      return false;
    }
    if (!pinch && Math.hypot(x - this.handAnchor.x, y - this.handAnchor.y) < .065) return false;
    this.native = false;
    return true;
  }

  forgetHand(): void { this.handAnchor = undefined; }
}
