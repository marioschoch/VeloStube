import type { RiderRender } from './World';

/** Other riders to render (multiplayer). The provider is set by the group ride. */
let provider: (() => RiderRender[]) | null = null;
let selfLane: (() => number) | null = null;

export function setOthersProvider(p: (() => RiderRender[]) | null): void {
  provider = p;
}

export function getOthers(): RiderRender[] {
  return provider ? provider() : [];
}

export function setSelfLaneProvider(p: (() => number) | null): void {
  selfLane = p;
}

/** Lateral position of my avatar (m, + = right). Solo rides keep to the right lane. */
export function getSelfLane(): number {
  return selfLane ? selfLane() : 0.9;
}
