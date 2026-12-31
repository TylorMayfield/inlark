import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { pdfAssets } from './vite.pdf-assets'

/** Deliberately does not import the web demo's network-backed avatar middleware. */
export default defineConfig({
  root: fileURLToPath(new URL('./src/renderer', import.meta.url)),
  base: './',
  resolve: { alias: { '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    pdfAssets(),
    {
      name: 'tauri-native-csp',
      // The Electron meta tag does not allow the native IPC origin. A separate policy
      // is applied by the Tauri host and by the loopback development server.
      transformIndexHtml: {
        order: 'pre',
        handler: (html) =>
          html.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*\/?>/i, ''),
      },
    },
  ],
  define: { __INLARK_TAURI_PREVIEW__: 'true' },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    headers: {
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http: asset: http://asset.localhost; font-src 'self'; frame-src 'self' blob:; media-src 'self' data: blob: asset: http://asset.localhost; connect-src 'self' ipc: http://ipc.localhost ws://127.0.0.1:1420; object-src 'none'; base-uri 'none'",
    },
    fs: { allow: [fileURLToPath(new URL('../..', import.meta.url))] },
  },
  build: {
    outDir: fileURLToPath(new URL('./dist/tauri', import.meta.url)),
    emptyOutDir: true,
    target: ['chrome105', 'safari15'],
  },
})
