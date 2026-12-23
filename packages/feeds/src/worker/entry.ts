/// <reference lib="webworker" />
import { FeedHost } from './host.ts';
import type { ToHost } from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

const host = new FeedHost((m) => self.postMessage(m));
self.onmessage = (e: MessageEvent<ToHost>) => host.receive(e.data);
