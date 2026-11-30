import type { PoseLandmark } from './types';
import type { Point2 } from './sword/types';

const BODY = [[0,1],[1,2],[2,3],[3,7],[0,4],[4,5],[5,6],[6,8],[9,10],[11,12],[11,13],[13,15],[15,17],[15,19],[15,21],[17,19],[12,14],[14,16],[16,18],[16,20],[16,22],[18,20],[11,23],[12,24],[23,24],[23,25],[25,27],[27,29],[29,31],[27,31],[24,26],[26,28],[28,30],[30,32],[28,32]];
const HAND = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
const TIP_INDICES = [4, 8, 12, 16, 20];

export function skeletonPaths(points: readonly PoseLandmark[], project: (p: Point2) => Point2) {
  const hand = points.length === 21;
  const edges = hand ? HAND : points.length === 33 ? BODY : [];
  if (!edges.length) return { lines: '', dots: '', tips: '' };
  const coordinates = points.map(point => {
    // MediaPipe hands have no per-joint visibility score. Its JS decoder supplies zero.
    if (!point || !(point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1)
        || (!hand && !((point.visibility ?? 1) >= .5))) return '';
    const { x, y } = project(point);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  const dot = (xy: string) => xy ? `M${xy}h.01` : '';
  return {
    lines: edges.map(([a, b]) => coordinates[a] && coordinates[b] ? `M${coordinates[a]}L${coordinates[b]}` : '').join(''),
    dots: coordinates.map(dot).join(''),
    tips: hand ? TIP_INDICES.map(i => dot(coordinates[i])).join('') : '',
  };
}
