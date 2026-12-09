import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const isGhPages = process.env.GITHUB_ACTIONS === 'true';
const base = isGhPages ? '/chess-quest/' : '/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png', 'assets/characters/*.webp', 'stockfish/*', 'sounds/**/*.mp3'],
      manifest: {
        name: 'ChessQuest — Геймифицированная шахматная арена',
        short_name: 'ChessQuest',
        description: 'Диагностика, адаптивные задачи Lichess, уроки, лабиринт и боссы для роста Elo',
        theme_color: '#0B0F17',
        background_color: '#0B0F17',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: base,
        scope: base,
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,wasm,mp3}'],
        globIgnores: ['**/data/puzzles/shard-*.json'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/data\/puzzles\/.*\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'chessquest-puzzles-v1',
              expiration: {
                maxEntries: 60,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
            },
          },
          {
            urlPattern: /\/data\/(lessons-catalog|eco-openings|events\/.*)\.json$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'chessquest-content-v1',
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/__tests__/**/*.test.ts', 'src/__tests__/**/*.test.tsx'],
  },
});
