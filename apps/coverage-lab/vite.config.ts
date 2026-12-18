import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = (name: string) => fileURLToPath(new URL(`./${name}.html`, import.meta.url));

export default defineConfig({
  build: {
    // Source maps stay on disk for the mapper; they are never served to users in a real setup.
    sourcemap: true,
    rollupOptions: {
      input: {
        main: page('index'),
        products: page('products'),
        checkout: page('checkout'),
        help: page('help'),
        widget: page('widget'),
      },
    },
  },
  worker: { format: 'es', rollupOptions: { output: { sourcemap: true } } },
});
