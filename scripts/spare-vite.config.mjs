import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { createBookSourcePreviewCsp } from '../src/services/book-source-delivery/sourceUpload.browserPolicy.ts';
import { spareDevMiddleware, sparePreviewMiddleware } from './spare-preview-identity.mjs';

export default defineConfig(({ command, isPreview }) => {
  const previewCsp = command === 'build' || isPreview
    ? createBookSourcePreviewCsp(process.env)
    : undefined;

  return {
    envDir: false,
    preview: previewCsp
      ? {
          headers: {
            'Content-Security-Policy': previewCsp,
          },
        }
      : {},
    plugins: [react(), {
      name: 'spare-preview-identity',
      configurePreviewServer(server) {
        server.middlewares.use(sparePreviewMiddleware(server.config.root));
      },
      configureServer(server) {
        server.middlewares.use(spareDevMiddleware(server.config.root, {
          port: process.env.LUYENTAP_SPARE_PORT ? Number(process.env.LUYENTAP_SPARE_PORT) : null,
        }));
      },
    }],
    resolve: {
      alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) },
    },
    optimizeDeps: {
      include: ['pdfjs-dist'],
      esbuildOptions: { supported: { 'top-level-await': true } },
    },
    build: {
      sourcemap: process.env.LUYENTAP_SPARE_SOURCEMAPS === '1' ? 'hidden' : false,
      minify: 'terser',
      terserOptions: { maxWorkers: 1, compress: { drop_debugger: true } },
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom'],
            'firebase-vendor': ['firebase/app', 'firebase/database', 'firebase/auth'],
            'chart-vendor': ['recharts'],
          },
        },
      },
    },
  };
});
