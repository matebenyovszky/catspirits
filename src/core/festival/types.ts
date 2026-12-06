export type FestivalId = 'jungle' | 'ferry' | 'herd' | 'build' | 'paint' | 'rover' | 'glider';
export type FestivalInput = { x: number; y: number; angle: number; action: boolean; beatPhase?: number };
export type FestivalCue = 'correct' | 'wrong' | 'grab' | null;
export interface FestivalGame {
  readonly showsOwnAim?: boolean;
  readonly steps?: number;
  readonly falls?: number;
  score: number;
  won: boolean;
  lost: boolean;
  /** Drop unfinished input when a camera track changes, keeping round progress. */
  resetInput?(): void;
  update(dt: number, input: FestivalInput): FestivalCue;
  draw(ctx: CanvasRenderingContext2D, width: number, height: number, showAim?: boolean): void;
}
