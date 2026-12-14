import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { gameStores, perScopeCss } from './web/build/plugins';

const BACKEND = process.env.CT_BACKEND_ORIGIN ?? 'http://127.0.0.1:8787';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  if (mode === 'production' && !env.VITE_SERVER_URL) {
    console.warn('\nVITE_SERVER_URL is not set: the build will expect the API on the same origin as the page.\n');
  }
  const proxy = { '/api': { target: BACKEND, ws: true, changeOrigin: true } };
  return {
    root: 'web',
    // Relative base + hash routing works on any static host path.
    base: './',
    envDir: '..',
    plugins: [gameStores(), react()],
    css: { postcss: { plugins: [perScopeCss()] } },
    resolve: {
      // The games' own source lives outside web/; make sure they share one copy of each library.
      dedupe: ['react', 'react-dom', 'zustand', 'framer-motion', 'qrcode', 'canvas-confetti'],
    },
    build: { outDir: '../dist', emptyOutDir: true, sourcemap: false },
    server: { host: true, port: 5173, strictPort: true, proxy, fs: { allow: ['..'] } },
    preview: { host: true, port: 4173, strictPort: true, proxy },
  };
});
