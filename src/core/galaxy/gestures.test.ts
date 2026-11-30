import { expect, it } from 'vitest';
import { handFixture } from '../robot/handFixture';
import type { HandLandmarks } from '../tracking/types';
import { HandGestures } from './gestures';

function hand(shape: 'open' | 'pinch' | 'fist', side = 'Right'): HandLandmarks {
  const x = side === 'Right' ? .65 : .35;
  const { landmarks: points } = handFixture(0, shape !== 'open', x);
  if (shape === 'fist') points[4].x = x + .08;
  return { side, score: .98, points };
}
const screen = { width: 800, height: 600 };
function session() {
  const gestures = new HandGestures();
  let time = 0;
  return (...hands: HandLandmarks[]) => gestures.update(hands, time += 50, 4 / 3, screen);
}

it('requires an open hand, latches a fist through thumb motion and stops steering as fingers open', () => {
  const frame = session(), fist = hand('fist'), open = hand('open');
  for (let i = 0; i < 5; i++) expect(frame(fist).hands[0].cursor.held).toBe(false);
  for (let i = 0; i < 5; i++) frame(open);
  frame(fist);
  expect(frame(fist).hands[0]).toMatchObject({ grip: 'fist', steering: true, cursor: { edge: 'down' } });
  const thumbAcross = hand('pinch');
  expect(frame(thumbAcross).hands[0]).toMatchObject({ grip: 'fist', contact: { x: 1 - thumbAcross.points[9].x }, cursor: { held: true } });
  expect(frame(open).hands[0]).toMatchObject({ grip: 'fist', steering: false, cursor: { held: true } });
  frame(open);
  expect(frame(open).hands[0]).toMatchObject({ grip: 'fist', cursor: { edge: 'up', held: false } });
  for (let i = 0; i < 5; i++) expect(frame(thumbAcross).hands[0].cursor.edge).toBeUndefined();
});

it('preserves a single pinch click and requires both hands to be armed before two-pinch zoom', () => {
  const frame = session();
  const pair = (shape: 'open' | 'pinch') => frame(hand(shape, 'Left'), hand(shape));
  for (let i = 0; i < 5; i++) expect(pair('pinch').grab).toBeUndefined();
  for (let i = 0; i < 5; i++) pair('open');
  frame(hand('pinch', 'Left'), hand('open'));
  const pressed = frame(hand('pinch', 'Left'), hand('open')).hands.find(h => h.side === 'Left');
  expect(pressed).toMatchObject({ grip: 'pinch', cursor: { edge: 'down' } });
  pair('open'); pair('open');
  expect(pair('open').hands.find(h => h.side === 'Left')).toMatchObject({ grip: 'pinch', cursor: { edge: 'up' } });
  pair('pinch');
  expect(pair('pinch').grab).toMatchObject({ dx: 0, dy: 0, zoom: 1 });
  expect(frame().cancel).toBe(true);
  expect(pair('pinch').cancel).toBe(true);
});
