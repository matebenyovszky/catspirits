import { compile, graphBuilder, type Context, type Operand } from './context';
import { unpackWeight, type StoredWeight } from './weights';
import palm from './models/palm.json?raw';
import hand from './models/hand.json?raw';
import person from './models/person.json?raw';
import body from './models/body.json?raw';

const files = { palm, hand, person, body };
type Params = StoredWeight & {
  nhwc: boolean;
  sizes: number[];
  axis: number;
  begin: number[];
  end: number[];
  block: number;
  inputShape: number[];
};
type Recipe = {
  input: number;
  size: number;
  outputs: Record<string, number>;
  ops: [string, number, number[], Params][];
};
export async function loadModel(context: Context, name: keyof typeof files, bundle: ArrayBuffer) {
  const recipe: Recipe = JSON.parse(files[name]);
  const b = graphBuilder(context);
  const input = b.input('image', { dataType: 'float16', shape: [1, 3, recipe.size, recipe.size] });
  const operands = new Map<number, Operand>([[recipe.input, input]]);
  for (const [kind, id, ids, p] of recipe.ops) {
    const args = ids.map((i) => operands.get(i)!);
    const [a, filter, bias] = args;
    let value: Operand;
    switch (kind) {
      case 'constant': {
        const { shape, bits } = unpackWeight(bundle, p);
        const values = new Float16Array(bits.buffer, bits.byteOffset, bits.length);
        value = b.constant({ dataType: 'float16', shape }, values);
        break;
      }
      case 'conv':
        value = b.conv2d(a, filter, { ...p, bias });
        break;
      case 'pool':
        value = b.maxPool2d(a, p);
        break;
      case 'relu':
      case 'RELU':
        value = b.relu(a);
        break;
      case 'relu6':
      case 'RELU6':
        value = b.clamp(a, { minValue: 0, maxValue: 6 });
        break;
      case 'PRELU':
        value = b.prelu(a, filter);
        break;
      case 'ADD':
        value = b.add(a, filter);
        break;
      case 'RESHAPE':
        value = b.reshape(p.nhwc ? b.transpose(a, { permutation: [0, 2, 3, 1] }) : a, p.shape);
        break;
      case 'PAD':
        value = b.pad(a, p.begin, p.end);
        break;
      case 'RESIZE_BILINEAR':
        value = b.resample2d(a, { mode: 'linear', axes: [2, 3], sizes: p.sizes });
        break;
      case 'CONCATENATION':
        value = b.concat(args, p.axis);
        break;
      case 'MEAN':
        value = b.reduceMean(a, { axes: [2, 3] });
        break;
      case 'FULLY_CONNECTED':
        value = b.gemm(a, filter, { bTranspose: true, c: bias });
        break;
      case 'LOGISTIC':
        value = b.sigmoid(a);
        break;
      case 'DEPTH_TO_SPACE': {
        const [n, h, w, c] = p.inputShape,
          k = p.block,
          channels = c / (k * k);
        // TFLite interleaves block offsets before output channels.
        if (n !== 1) throw new Error('Expected one camera image');
        const split = b.reshape(a, [k, k, channels, h, w]);
        value = b.reshape(b.transpose(split, { permutation: [2, 3, 0, 4, 1] }), [n, channels, h * k, w * k]);
        break;
      }
      default:
        throw new Error('Unsupported WebNN operation: ' + kind);
    }
    operands.set(id, value);
  }
  const outputs = Object.fromEntries(Object.entries(recipe.outputs).map(([key, id]) => [key, operands.get(id)!]));
  const { dispatch, devices } = await compile(context, b, input, outputs);
  return {
    devices,
    size: recipe.size,
    async run(values: Float16Array) {
      const buffers = await dispatch(values);
      return Object.fromEntries(Object.entries(buffers).map(([k, v]) => [k, new Float16Array(v)]));
    },
  };
}
export type Model = Awaited<ReturnType<typeof loadModel>>;
