// Workers made from a blob: their code is inside this page's own script, so they have no URL in the
// build. Vite makes the first. The second puts its code together as it runs.
import KnotWorker from './workers/knot-worker?worker&inline';

const knots = new KnotWorker();
knots.onmessage = (event: MessageEvent<string>) => {
  document.getElementById('strongest')!.textContent = event.data;
};
knots.postMessage('strongest');
document.getElementById('stop')!.addEventListener('click', () => knots.terminate());

document.getElementById('make')!.addEventListener('click', () => {
  const code = `postMessage(${JSON.stringify(`made at ${location.pathname}`)})`;
  const made = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  made.onmessage = (event: MessageEvent<string>) => {
    document.getElementById('made')!.textContent = event.data;
  };
});
