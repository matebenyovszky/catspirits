import { compile, graphBuilder, openContext, type Context } from '../webnn/context';

/** Each 1x1 filter tests a foil colour boundary on the original RGBA bytes.
 * Reduce each colour's tests to one label per pixel; the CPU fits the rings. */
async function classifier(context: Context, width: number, height: number) {
  const b = graphBuilder(context),
    shape = [1, height, width, 4];
  const image = b.input('image', { dataType: 'float16', shape });
  const rgb = b.transpose(image, { permutation: [0, 3, 1, 2] });
  const channels = (rows: number[][], offsets: number[]) => {
    const filter = b.constant(
      { dataType: 'float16', shape: [rows.length, 4, 1, 1] },
      new Float16Array(rows.flat()),
    );
    const bias = b.constant({ dataType: 'float16', shape: [rows.length] }, new Float16Array(offsets));
    const margins = b.conv2d(rgb, filter, { bias });
    return b.clamp(b.reduceMin(margins, { axes: [1] }), { minValue: 0, maxValue: 1 });
  };
  const alpha = [0, 0, 0, 1];
  const pink = channels(
    [[1, 0, 0, 0], [0, 0, 1, 0], [5, -7, 0, 0], [0, -21, 20, 0], [10, 0, -7, 0], alpha],
    [-65, -35, -75, -100, 0, -127],
  );
  const green = channels([[0, 1, 0, 0], [-27, 20, 0, 0], [0, 5, -6, 0], alpha], [-60, -300, -50, -127]);
  const mask = b.add(pink, b.add(green, green));
  return compile(context, b, image, { mask });
}

/** Compile off the tracking path. If the backend stalls or rejects a graph,
 * the worker can process that same frame through its normal colour detector. */
export class WebNNFoil {
  private context?: Context;
  private dispatch?: Awaited<ReturnType<typeof classifier>>['dispatch'];
  backend = 'WebNN';
  private input?: Float16Array;
  private mask?: Uint8Array;
  private dimensions = '';
  private generation = 0;
  private failed = false;
  ready(width: number, height: number) {
    if (this.failed || !globalThis.navigator || !('ml' in navigator)) return false;
    const dimensions = width + 'x' + height;
    if (dimensions !== this.dimensions) {
      this.reset();
      this.dimensions = dimensions;
      const version = this.generation;
      void this.initialize(version, width, height);
    }
    return !!this.dispatch;
  }
  private async initialize(version: number, width: number, height: number) {
    try {
      const context = await openContext();
      if (version !== this.generation) {
        context.destroy();
        return;
      }
      this.context = context;
      const { dispatch, devices } = await classifier(context, width, height);
      if (version !== this.generation) return;
      if (devices.length && devices.every((d) => d === 'cpu')) {
        this.disable();
        return;
      }
      this.backend = devices.includes('npu') ? 'WebNN · NPU' : devices.includes('gpu') ? 'WebNN · GPU' : 'WebNN';
      this.input = new Float16Array(width * height * 4);
      this.mask = new Uint8Array(width * height);
      this.dispatch = dispatch;
    } catch (error) {
      if (version === this.generation) {
        console.debug('WebNN foil unavailable', error);
        this.disable();
      }
    }
  }
  async labels(pixels: Uint8ClampedArray) {
    if (!this.dispatch || !this.input || !this.mask) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.input.set(pixels);
      const result = await Promise.race([
        this.dispatch(this.input),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('WebNN foil timeout')), 500);
        }),
      ]);
      this.mask.set(new Float16Array(result.mask));
      return this.mask;
    } catch {
      this.disable();
    } finally {
      clearTimeout(timer);
    }
  }
  private reset() {
    this.generation++;
    this.context?.destroy();
    this.context = undefined;
    this.dispatch = undefined;
    this.input = undefined;
    this.mask = undefined;
  }
  private disable() {
    this.failed = true;
    this.reset();
  }
}
