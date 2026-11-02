import type { RiderRender } from './World';

/** Other riders to render (multiplayer, P7). The provider is set by the multiplayer client. */
let provider: (() => RiderRender[]) | null = null;

export function setOthersProvider(p: (() => RiderRender[]) | null): void {
  provider = p;
}

export function getOthers(): RiderRender[] {
  return provider ? provider() : [];
}
