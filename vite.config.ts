import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  // onnxruntime-web: usar la variante "extern wasm" (ort.wasm.min.mjs) para
  // que el binario .wasm NO se empaquete en dist/assets (14.8 MB): en
  // runtime se carga desde /ml/ (wasmPaths), copiado por setup:ml.
  resolve: {
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  plugins: [
    react(),
    VitePWA({
      filename: 'sw.js',
      registerType: 'prompt',
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        id: './',
        name: 'Duel Vault',
        short_name: 'Duel Vault',
        description: 'Contador de duelo y gestor físico de mazos offline',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#060e24',
        theme_color: '#060e24',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico}'],
        // 'ocr/**': restos locales del experimento Tesseract (public/ocr/ es
        // gitignored y `git pull` no lo borra). Si la carpeta sigue en
        // local, sus .wasm.js de 3.94 MB superan el limite de precache
        // de Workbox (2 MiB) y rompen el build. Nada del codigo la usa ya.
        globIgnores: ['ml/**', 'ocr/**'],
        clientsClaim: true,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: /\/ml\/.*\.(onnx|bin|wasm|mjs|json|txt)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'duel-vault-ml-v1',
              expiration: {
                maxEntries: 16,
              },
            },
          },
        ],
      },
    }),
  ],
});
