import { highTide } from './clock-data';

declare const self: SharedWorkerGlobalScope;

self.onconnect = (event) => event.ports[0].postMessage(`High tide at ${highTide.north}`);
