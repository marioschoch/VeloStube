/** Web Worker: builds a route's terrain off the main thread (requests, PNG decoding, packing). */
import { buildTerrain, type BuildPhase, type TrackPoint } from './build';

export interface BuildRequest {
  type: 'build';
  routeId: string;
  track: TrackPoint[];
}

export type BuildMessage =
  | { type: 'progress'; fraction: number; phase: BuildPhase }
  | { type: 'done'; bytes: Uint8Array }
  | { type: 'error'; message: string };

const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<BuildRequest>) => void) | null;
  postMessage(message: BuildMessage, transfer?: Transferable[]): void;
};

scope.onmessage = (ev) => {
  const { routeId, track } = ev.data;
  buildTerrain(track, {
    routeId,
    onProgress: (fraction, phase) => scope.postMessage({ type: 'progress', fraction, phase }),
  }).then(
    (bytes) => scope.postMessage({ type: 'done', bytes }, [bytes.buffer]),
    (err: unknown) =>
      scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) }),
  );
};
