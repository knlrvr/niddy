import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = (name: string) => fileURLToPath(new URL(`./${name}.html`, import.meta.url));

export default defineConfig({
  build: {
    // niddy maps coverage back to source files through these. They stay in dist/ for the test run;
    // a real deploy would strip them or upload them privately.
    sourcemap: true,
    rollupOptions: { input: { main: page('index'), docs: page('docs'), status: page('status') } },
  },
});
