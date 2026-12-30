/** What the governor wants changed: render resolution first, the quality preset only when that is not enough. */
export interface FrameAdvice {
  scale?: number;
  downgrade?: boolean;
}

/**
 * FPS meter and governor (SPEC §9.5). Below `target` it lowers the render resolution step by step; at the lowest
 * resolution, `holdSec` seconds below `threshold` ask for the next lower preset. With room to spare it raises the
 * resolution again, more cautiously every time that turned out to be too much.
 */
export class FpsMeter {
  fps = 60;
  /** Average CPU time spent in update+render per frame (ms). */
  frameMs = 0;
  private frames = 0;
  private acc = 0;
  private cpuAcc = 0;
  private lowFor = 0;
  private goodFor = 0;
  private patience = 6;
  private raised = false;

  constructor(
    private readonly threshold = 45,
    private readonly holdSec = 5,
    private readonly target = 53,
  ) {}

  /** Call once per frame with the frame delta and the measured CPU cost; advice comes about once a second. */
  tick(dtSec: number, cpuMs = 0, scale = 1, minScale = 1): FrameAdvice | null {
    this.frames++;
    this.acc += dtSec;
    this.cpuAcc += cpuMs;
    if (this.acc < 1) return null;
    this.fps = this.frames / this.acc;
    this.frameMs = this.cpuAcc / this.frames;
    const sec = this.acc;
    this.frames = 0;
    this.acc = 0;
    this.cpuAcc = 0;
    if (this.fps < this.target) {
      this.goodFor = 0;
      if (scale > minScale + 0.005) {
        if (this.raised) this.patience = Math.min(120, this.patience * 2);
        this.raised = false;
        // pixels scale with the square: aim for the target directly instead of creeping there
        const want = scale * Math.sqrt(this.fps / 60);
        return { scale: Math.max(minScale, Math.min(scale - 0.05, want)) };
      }
      this.lowFor = this.fps < this.threshold ? this.lowFor + sec : 0;
      if (this.lowFor < this.holdSec) return null;
      this.lowFor = 0;
      return { downgrade: true };
    }
    this.lowFor = 0;
    this.goodFor += sec;
    if (scale < 1 && this.fps > 57 && this.goodFor > this.patience) {
      this.goodFor = 0;
      this.raised = true;
      return { scale: Math.min(1, scale + 0.06) };
    }
    return null;
  }

  reset(): void {
    this.lowFor = 0;
    this.goodFor = 0;
    this.frames = 0;
    this.acc = 0;
    this.cpuAcc = 0;
  }
}
