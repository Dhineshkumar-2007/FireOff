import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const BACKEND_URL = process.env.FIREOFF_BACKEND_URL || 'http://127.0.0.1:8000';
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const apiProxy = {
  '/api': {
    target: BACKEND_URL,
    changeOrigin: true,
  },
};

// [MEMBER 3] Offline PWA Configuration
export default defineConfig({
  server: {
    host: true,
    port: 5173,
    cors: { origin: [LOCAL_ORIGIN] },
    proxy: apiProxy,
  },
  preview: {
    host: true,
    port: 4173,
    cors: { origin: [LOCAL_ORIGIN] },
    proxy: apiProxy,
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['**/*'],
      manifest: {
        name: 'Fire OFF',
        short_name: 'Fire OFF',
        description: 'Offline Tactical Survival Co-Pilot for Nilgiri Forest Rangers',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 256 256%22%3E%3Crect width=%22256%22 height=%22256%22 rx=%2248%22 fill=%22%230f172a%22/%3E%3Cpath d=%22M128 36c18 34 54 52 54 96 0 38-24 68-54 88-30-20-54-50-54-88 0-44 36-62 54-96Z%22 fill=%22%23f97316%22/%3E%3Cpath d=%22M128 92c10 18 28 28 28 52 0 20-12 36-28 46-16-10-28-26-28-46 0-24 18-34 28-52Z%22 fill=%22%23fde047%22/%3E%3Cpath d=%22M70 210h116%22 stroke=%22%2322c55e%22 stroke-width=%2212%22 stroke-linecap=%22round%22/%3E%3C/svg%3E',
            sizes: '256x256',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // Cache all app assets so the full experience works in Airplane Mode,
        // including the local satellite JPGs, SRTM DEM/hillshade PNGs, contours
        // and PMTiles archive that back the 2D/3D terrain map.
        globPatterns: [
          '**/*.{js,css,html,ico,png,jpg,jpeg,svg,json,geojson,pmtiles,webmanifest,txt,woff2}',
        ],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            // App shell navigations (SPA) - serve cached index.html offline.
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'vr-pages',
              networkTimeoutSeconds: 2,
              expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // JS/CSS/workers emitted by Vite (including hashed filenames).
            urlPattern: ({ request }) =>
              ['script', 'style', 'worker'].includes(request.destination),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'vr-assets',
              expiration: { maxEntries: 64, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // Step D closed-loop offline state packet (written by offlineSync.js
            // into the shared Cache Storage bucket) - readable offline.
            urlPattern: /\/__offline_state__\/vr-edge-state\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'vr-offline-state-v1',
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // Images/icons/fonts/json (including inline/remote if any appear later).
            urlPattern: ({ request }) =>
              ['image', 'font', 'manifest'].includes(request.destination),
            handler: 'CacheFirst',
            options: {
              cacheName: 'vr-static',
              expiration: { maxEntries: 64, maxAgeSeconds: 60 * 60 * 24 * 60 },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    // Local-only TF.js MLP bundle is intentionally shipped offline; split
    // large vendor libraries so the app shell stays cache-friendly.
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@tensorflow') || id.includes('tfjs')) return 'tfjs';
          if (id.includes('leaflet')) return 'map';
          if (id.includes('lucide-react')) return 'icons';
          if (id.includes('react') || id.includes('scheduler')) return 'react-vendor';
          if (id.includes('qrcode')) return 'qr';
          return 'vendor';
        },
      },
    },
  },
});
