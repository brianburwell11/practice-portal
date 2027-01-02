/// <reference lib="webworker" />
/**
 * The score worker: the sheet music engine off the page's main thread, so
 * loading, laying out, transposing and drawing a score never freeze the page.
 * One worker for each open score, stopped when it's closed; see
 * `scoreHost.ts` for what it does and `scoreClient.ts` for the page's side.
 */
import { createScoreHost } from './scoreHost';
import type { ToHost } from './scoreProtocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const host = createScoreHost((msg, transfer) => scope.postMessage(msg, transfer));
scope.onmessage = (e: MessageEvent<ToHost>) => host.receive(e.data);
