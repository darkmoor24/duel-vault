import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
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
        globIgnores: ['ocr/**', 'ml/**'],
        clientsClaim: true,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: /\/ocr\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'duel-vault-ocr-v1',
              expiration: {
                maxEntries: 16,
              },
            },
          },
          {
            urlPattern: /\/ml\/.*\.(onnx|bin|wasm|mjs|json)$/,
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
