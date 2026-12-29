import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

// En dev, onnxruntime-web carga el glue WASM con import() dinámico desde
// wasmPaths ('/ml/ort-wasm-simd-threaded.mjs'). Vite reescribe ese import
// con ?import y su transform middleware rechaza archivos de /public
// ("should not be imported from source code"), rompiendo el OCR al abrir
// la cámara. Este plugin sirve /ml/* directo desde public/ml/ antes de
// que Vite lo intente transformar. Solo afecta al dev server
// (configureServer no corre en build); en producción los archivos se
// sirven tal cual desde dist/ml/.
function serveMlAssets(): Plugin {
  return {
    name: 'serve-ml-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = req.url?.split('?')[0] ?? '';
        if (!urlPath.startsWith('/ml/')) return next();
        const file = path.join(process.cwd(), 'public', urlPath);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        const ext = path.extname(file);
        const type =
          ext === '.mjs' || ext === '.js'
            ? 'text/javascript'
            : ext === '.wasm'
              ? 'application/wasm'
              : ext === '.json'
                ? 'application/json'
                : ext === '.txt'
                  ? 'text/plain'
                  : 'application/octet-stream';
        res.setHeader('Content-Type', type);
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base: './',
  server: {
    // ngrok genera un subdominio nuevo en cada túnel
    // (xxxx.ngrok-free.app): permitirlos todos para que
    // `npm run dev:https` no sea bloqueado por el host check de Vite
    // ("Blocked request. This host is not allowed").
    allowedHosts: ['.ngrok-free.app'],
  },
  // onnxruntime-web: usar la variante "extern wasm" (ort.wasm.min.mjs) para
  // que el binario .wasm NO se empaquete en dist/assets (14.8 MB): en
  // runtime se carga desde /ml/ (wasmPaths), copiado por setup:ml.
  resolve: {
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  plugins: [
    serveMlAssets(),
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
              // v3: incluye card_catalog.json. Sube la versión cada vez
              // que cambien los assets de public/ml/; CacheFirst seguiría
              // sirviendo los viejos si el nombre no cambia.
              cacheName: 'duel-vault-ml-v3',
              expiration: {
                maxEntries: 16,
              },
            },
          },
          {
            // Ilustraciones opcionales del catálogo: solo se cachean las
            // que la app realmente muestra (resultados vistos, ficha o
            // cartas en mazos). Nunca se precarga el catálogo completo.
            urlPattern: /\/images\/cards_small\/.*\.(?:jpg|png)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'duel-vault-card-images-v1',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 24 * 180,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
});
