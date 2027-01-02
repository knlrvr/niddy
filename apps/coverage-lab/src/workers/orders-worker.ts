import { openOrders } from './orders-data';

declare const self: SharedWorkerGlobalScope;

self.onconnect = (event) => event.ports[0].postMessage(openOrders.length);
