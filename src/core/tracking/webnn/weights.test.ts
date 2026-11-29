import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unpackWeight, type StoredWeight } from './weights';

const reference = {
  palm: '32719180ed094de2daa27706a64e7b2788725b0ad99bf78acc787448ca47fca0',
  hand: '34fcda269c68e3b6c2fd7a674e03c40725ddfde99fd0bb965886d8e78aac3281',
  person: '3f1f7000ff67854a2fd7f564dbebd2def539c0f8f746c8e5a6546589a5a160b0',
  body: '3528392293e8765ba400948dbb36028585d8359384146362b1546778d871743d',
};
describe('WebNN model weights', () => {
  it.each(Object.entries(reference))('reproduces the reference FP16 filter bytes for %s', (name, expected) => {
    const source =
      name === 'hand' || name === 'palm' ? 'hand-full-v1/hand_landmarker' : 'pose-lite-v1/pose_landmarker_lite';
    const file = readFileSync(new URL('../../../../public/assets/mediapipe/' + source + '.task', import.meta.url));
    const bundle = Uint8Array.from(file).buffer;
    const recipe = JSON.parse(readFileSync(new URL('./models/' + name + '.json', import.meta.url), 'utf8'));
    const hash = createHash('sha256');
    for (const [op, , , spec] of recipe.ops as [string, number, number[], StoredWeight][]) {
      if (op !== 'constant') continue;
      const { bits, shape } = unpackWeight(bundle, spec);
      expect(bits.length).toBe(shape.reduce((a, b) => a * b, 1));
      hash.update(new Uint8Array(bits.buffer, bits.byteOffset, bits.byteLength));
    }
    expect(hash.digest('hex')).toBe(expected);
  });
});
