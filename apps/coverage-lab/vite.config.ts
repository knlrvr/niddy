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
        stock: page('stock'),
        partners: page('partners'),
        partner: page('partner'),
        inline: page('inline'),
        orders: page('orders'),
        events: page('events'),
        // The service worker must be served from the site root to control every page, so it
        // keeps a fixed name: /sw.js.
        sw: fileURLToPath(new URL('./src/sw.ts', import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  worker: { format: 'es', rollupOptions: { output: { sourcemap: true } } },
});
