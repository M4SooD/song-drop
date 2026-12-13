import path from 'node:path';
import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const isTest = Boolean(process.env.VITEST);

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(!isTest ? [cloudflare()] : [])],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: false,
    modulePreload: {
      // Only preload critical initial-route bundles in <head> so lazy player/modal chunks never saturate cold boot
      resolveDependencies(_filename, deps) {
        return deps.filter(
          (dep) =>
            dep.endsWith('.css') || dep.includes('vendor-react') || dep.includes('vendor-data'),
        );
      },
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/react-router/') ||
            id.includes('\\node_modules\\react\\') ||
            id.includes('\\node_modules\\react-dom\\') ||
            id.includes('\\node_modules\\react-router\\')
          ) {
            return 'vendor-react';
          }
          if (
            id.includes('/node_modules/@tanstack/react-query/') ||
            id.includes('/node_modules/zustand/') ||
            id.includes('/node_modules/idb/') ||
            id.includes('\\node_modules\\@tanstack\\react-query\\') ||
            id.includes('\\node_modules\\zustand\\') ||
            id.includes('\\node_modules\\idb\\')
          ) {
            return 'vendor-data';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: [
      'tests/unit/**/*.test.ts',
      'tests/unit/**/*.test.tsx',
      'tests/integration/**/*.test.ts',
      'tests/integration/**/*.test.tsx',
    ],
    setupFiles: ['tests/unit/setup.ts'],
    globals: false,
  },
});
