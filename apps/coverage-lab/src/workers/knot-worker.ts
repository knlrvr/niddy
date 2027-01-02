import { knots } from './knots';

self.onmessage = () => {
  const [name] = Object.entries(knots).sort(([, a], [, b]) => b - a)[0];
  self.postMessage(name);
};
