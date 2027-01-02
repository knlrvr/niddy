// A shared worker is one worker for every tab, so it belongs to the browser, not to a page. It closes
// when the last page using it does.
import ClockWorker from './workers/clock-worker?sharedworker&inline';

const orders = new SharedWorker(new URL('./workers/orders-worker.ts', import.meta.url), { type: 'module' });
orders.port.onmessage = (event: MessageEvent<number>) => {
  document.getElementById('orders')!.textContent = String(event.data);
};

// This one's code is inside this page's own script.
document.getElementById('start-clock')!.addEventListener('click', () => {
  const clock = new ClockWorker();
  clock.port.onmessage = (event: MessageEvent<string>) => {
    document.getElementById('clock')!.textContent = event.data;
  };
});
