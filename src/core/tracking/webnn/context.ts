/// <reference lib="es2025.float16" />
// Only the WebNN surface used by the camera workers. Older Chromium builds
// expose deviceType; newer WebNN revisions let the platform place the graph.
type DataType = 'float16';
export type Descriptor = { dataType: DataType; shape: number[] };
export type Operand = Descriptor;
type Options = Record<string, unknown>;
interface Graph {
  devices?: string[];
  destroy(): void;
}
interface Tensor {
  destroy(): void;
}
export interface Context {
  accelerated?: boolean;
  destroy(): void;
  createTensor(desc: Descriptor & { writable?: boolean; readable?: boolean }): Promise<Tensor>;
  writeTensor(tensor: Tensor, values: ArrayBufferView): void;
  dispatch(graph: Graph, inputs: Record<string, Tensor>, outputs: Record<string, Tensor>): void;
  readTensor(tensor: Tensor, destination: ArrayBuffer): Promise<void | ArrayBuffer>;
}
interface Builder {
  input(name: string, desc: Descriptor): Operand;
  constant(desc: Descriptor, values: ArrayBufferView): Operand;
  conv2d(a: Operand, filter: Operand, options: Options): Operand;
  maxPool2d(a: Operand, options: Options): Operand;
  prelu(a: Operand, slope: Operand): Operand;
  add(a: Operand, b: Operand): Operand;
  relu(a: Operand): Operand;
  sigmoid(a: Operand): Operand;
  clamp(a: Operand, options: Options): Operand;
  transpose(a: Operand, options: Options): Operand;
  reshape(a: Operand, shape: number[]): Operand;
  concat(inputs: Operand[], axis: number): Operand;
  resample2d(a: Operand, options: Options): Operand;
  reduceMin(a: Operand, options: Options): Operand;
  reduceMean(a: Operand, options: Options): Operand;
  gemm(a: Operand, b: Operand, options: Options): Operand;
  pad(a: Operand, begin: number[], end: number[]): Operand;
  build(outputs: Record<string, Operand>): Promise<Graph>;
}
export function graphBuilder(context: Context): Builder {
  const { MLGraphBuilder } = globalThis as typeof globalThis & { MLGraphBuilder: new (c: Context) => Builder };
  return new MLGraphBuilder(context);
}
export async function openContext(): Promise<Context> {
  const ml = (navigator as Navigator & { ml?: { createContext(options: Options): Promise<Context> } }).ml;
  if (!ml || typeof Float16Array === 'undefined') throw new Error('WebNN FP16 unavailable');
  const context = await ml.createContext({ deviceType: 'npu', accelerated: true, powerPreference: 'low-power' });
  if (context.accelerated === false) {
    context.destroy();
    throw new Error('WebNN acceleration unavailable');
  }
  return context;
}

/** Allocate graph I/O once per worker. Retiring the context releases every graph and tensor. */
export async function compile(
  context: Context,
  builder: Builder,
  input: Operand,
  outputs: Record<string, Operand>,
) {
  const graph = await builder.build(outputs);
  const source = await context.createTensor({ shape: input.shape, dataType: input.dataType, writable: true });
  const targets: Record<string, Tensor> = {};
  const buffers: Record<string, ArrayBuffer> = {};
  for (const [key, op] of Object.entries(outputs)) {
    const bytesPerElement = Float16Array.BYTES_PER_ELEMENT;
    buffers[key] = new ArrayBuffer(op.shape.reduce((a, b) => a * b, bytesPerElement));
    targets[key] = await context.createTensor({ shape: op.shape, dataType: op.dataType, readable: true });
  }
  const dispatch = async (values: ArrayBufferView) => {
    context.writeTensor(source, values);
    context.dispatch(graph, { image: source }, targets);
    await Promise.all(
      Object.entries(targets).map(async ([key, tensor]) => {
        // Recent WebNN writes directly into the reusable buffer. Earlier APIs
        // ignore the destination argument and return a newly allocated buffer.
        const returned = await context.readTensor(tensor, buffers[key]);
        if (returned) buffers[key] = returned;
      }),
    );
    return buffers;
  };
  return { dispatch, devices: graph.devices ?? [] };
}
