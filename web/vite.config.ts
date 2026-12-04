import { cpSync } from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    {
      name: 'copy-excalidraw-fonts',
      apply: 'build',
      closeBundle() {
        const fonts = path.resolve(
          import.meta.dirname,
          'node_modules/@excalidraw/excalidraw/dist/prod/fonts'
        );
        cpSync(fonts, path.resolve(import.meta.dirname, 'dist/excalidraw-assets/fonts'), {
          recursive: true,
        });
      },
    },
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      manifest: false,
      injectManifest: {
        // App shell only: Excalidraw (and its bundled mermaid/locales/fonts) would add ~8MB of
        // lazy chunks, which are fetched on demand instead.
        globPatterns: [
          '*.{html,ico,png,svg}',
          'assets/main-*.{js,css}',
          'assets/preload-helper-*.js',
        ],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@shared': path.resolve(import.meta.dirname, '../shared'),
    },
  },
  server: {
    port: 5273,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/f': 'http://127.0.0.1:8787',
      '/pipe': {
        target: 'http://127.0.0.1:8787',
      },
      '/live': {
        target: 'http://127.0.0.1:8787',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, 'index.html'),
        // Stable filename: referenced by the server-rendered Markdown share page.
        'mermaid-embed': path.resolve(import.meta.dirname, 'src/mermaid-embed.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'mermaid-embed' ? 'mermaid-embed.js' : 'assets/[name]-[hash].js',
      },
    },
  },
});
