import { skeletonPaths } from '../../core/tracking/skeletonPaths';
import { trackingLinesEnabled } from '../../core/tracking/overlayPreference';
import type { PoseLandmark } from '../../core/tracking/types';

type Point = Pick<PoseLandmark, 'x' | 'y'>;
const NS = 'http://www.w3.org/2000/svg';

/** Passive drawing in the existing cursor's coordinate system. The active aim
 * stays anchored during a click while the fingers can still be seen closing. */
export class HandSkeleton {
  private readonly paths: SVGPathElement[];
  private lastDraw = -Infinity;

  constructor(marker: HTMLElement) {
    const svg = marker.ownerDocument.createElementNS(NS, 'svg');
    svg.classList.add('hand-skeleton');
    svg.setAttribute('viewBox', '-64 -64 128 128');
    svg.setAttribute('aria-hidden', 'true');
    this.paths = ['bones', 'joints', 'tips'].map(name => {
      const path = marker.ownerDocument.createElementNS(NS, 'path');
      path.classList.add(name);
      svg.append(path);
      return path;
    });
    marker.prepend(svg);
  }

  draw(points: readonly PoseLandmark[], anchor: Point, aspect: number, time: number): void {
    if (!trackingLinesEnabled() || time - this.lastDraw < 32) return;
    this.lastDraw = time;
    const span = (a: Point, b: Point) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
    const palm = Math.max(span(points[5], points[17]), span(points[0], points[9]));
    const scale = 31 / Math.max(.025, palm);
    const paths = skeletonPaths(points, p => ({ x: (anchor.x - p.x) * aspect * scale, y: (p.y - anchor.y) * scale }));
    this.paths[0].setAttribute('d', paths.lines);
    this.paths[1].setAttribute('d', paths.dots);
    this.paths[2].setAttribute('d', paths.tips);
  }
}
