import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };
import { licenses, pageFiles, precompress } from './vite/plugins.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ mode }) => {
  // A self-contained build that runs from any folder, on simulated data only. See docs/deployment.md.
  const demo = mode === 'demo';
  return {
    base: demo ? './' : '/',
    resolve: { alias: { '~': here('./src') } },
    define: { __DEMO__: JSON.stringify(demo), __VERSION__: JSON.stringify(pkg.version) },
    plugins: [
      react(),
      tailwindcss(),
      pageFiles(here('./src/app/routes.tsx')),
      licenses({
        // The style sheet starts from Tailwind's, and Workbox is in the service worker, which is built on its own.
        more: ['tailwindcss', ...Object.keys(pkg.devDependencies).filter((d) => d.startsWith('workbox-'))],
        files: { 'Archivo (font)': here('./src/assets/archivo-LICENSE.txt') },
      }),
      VitePWA({
        disable: demo,
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'prompt',
        injectRegister: false,
        // The manifest is a plain file in /public, so it can be read and edited like any other.
        manifest: false,
        injectManifest: {
          globPatterns: ['**/*.{js,css,html,woff2,svg,webmanifest}'],
          // The chart engine is large and only needed on the chart page. It is cached on first use.
          globIgnores: ['**/engine-*.js'],
          maximumFileSizeToCacheInBytes: 3_000_000,
        },
      }),
      !demo && precompress(here('./dist')),
    ],
    worker: { format: 'es' },
    build: {
      target: 'es2023',
      outDir: demo ? 'dist-demo' : 'dist',
      sourcemap: !demo,
      chunkSizeWarningLimit: 2000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              // Changes less often than the app, so returning visitors keep it through an update.
              {
                name: 'framework',
                test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
                priority: 3,
              },
              // What every page needs. One file instead of twenty small ones.
              { name: 'start', tags: ['$initial'], priority: 2 },
              // What several pages use, for the same reason.
              { name: 'shared', minShareCount: 3, priority: 0 },
              // Large, and only needed on the chart page. Takes along only what nothing else uses.
              { name: 'engine', test: /@luxalgo[\\/]vela/, priority: 1 },
            ],
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: { '/api': { target: 'http://localhost:8787', changeOrigin: false } },
    },
    preview: { port: 4173 },
  };
});
