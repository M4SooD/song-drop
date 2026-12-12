import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'the-song-drop',
    entrypoint: './worker/index.ts',
    compatibilityDate: '2026-12-12',
    workersDev: true,
    placement: {
      mode: 'smart',
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*', '/d/t/*'],
    },
    observability: {
      enabled: true,
      headSamplingRate: 1,
      issues: {
        enabled: true,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.2,
      },
    },
    env: {
      ASSETS: bindings.assets(),
      SONGDROP_KV: bindings.kv({
        id: '3402749afe6a437386e6133bbbf1e605',
      }),
    },
  },
});
