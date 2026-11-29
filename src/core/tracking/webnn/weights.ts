// Offsets are into the two pinned .task files. Reading FP16 weights as bits
// preserves subnormals and signed zero when permuting their axes.
type Span = [offset: number, length: number, itemSize: number];
export type StoredWeight = {
  shape: number[];
  bytes: Span;
  layout?: 'conv' | 'depth' | 'slope';
  segments?: Span;
  indices?: Span;
};
function unsigned(buffer: ArrayBuffer, [offset, count, size]: Span): Uint8Array | Uint16Array | Uint32Array {
  if (size === 1) return new Uint8Array(buffer, offset, count);
  if (offset % size) return unsigned(buffer.slice(offset, offset + count * size), [0, count, size]);
  if (size === 2) return new Uint16Array(buffer, offset, count);
  if (size === 4) return new Uint32Array(buffer, offset, count);
  throw new Error('Invalid sparse weight indices');
}
export function unpackWeight(buffer: ArrayBuffer, spec: StoredWeight) {
  const [offset, bytes] = spec.bytes;
  let bits = unsigned(buffer, [offset, bytes / 2, 2]) as Uint16Array;
  const dims = spec.shape;
  if (spec.segments && spec.indices) {
    const width = dims[dims.length - 1];
    const rows = unsigned(buffer, spec.segments),
      columns = unsigned(buffer, spec.indices);
    const dense = new Uint16Array((rows.length - 1) * width);
    for (let row = 0; row + 1 < rows.length; row++) {
      for (let j = rows[row]; j < rows[row + 1]; j++) dense[row * width + columns[j]] = bits[j];
    }
    bits = dense;
  }
  let shape = dims;
  if (spec.layout === 'conv' || spec.layout === 'depth') {
    const [outer, h, w, inner] = dims;
    const plane = h * w;
    const sorted = new Uint16Array(bits.length);
    for (let o = 0; o < outer; o++)
      for (let c = 0; c < inner; c++) {
        const dest = (o * inner + c) * plane,
          source = o * plane * inner + c;
        for (let i = 0; i < plane; i++) sorted[dest + i] = bits[source + i * inner];
      }
    bits = sorted;
    shape = spec.layout === 'conv' ? [outer, inner, h, w] : [inner, 1, h, w];
  } else if (spec.layout === 'slope') shape = [bits.length, 1, 1];
  return { shape, bits };
}
