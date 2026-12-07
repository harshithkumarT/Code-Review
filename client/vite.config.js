import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      // Socket.io (WebSocket upgrade + polling fallback) for real-time notifications.
      '/socket.io': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    // Advanced Code Splitting & Rollup Vendor Chunking
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          // CodeMirror is only reached through React.lazy (LazyCodeEditor). Leave it
          // unassigned so the bundler keeps it in the lazy chunk graph; naming a manual
          // chunk for it lets shared deps (React) get hoisted into that chunk, which
          // then becomes part of the initial download.
          if (/[\\/]node_modules[\\/](@codemirror|@lezer|@uiw|codemirror|crelt|style-mod|w3c-keyname|@marijn)[\\/]/.test(id)) {
            return undefined;
          }
          if (/[\\/]node_modules[\\/](socket\.io-client|socket\.io-parser|engine\.io-client|engine\.io-parser|@socket\.io)[\\/]/.test(id)) {
            return 'vendor-realtime';
          }
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) {
            return 'vendor-react';
          }
          if (id.includes('lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('axios') || id.includes('react-hook-form')) {
            return 'vendor-utils';
          }
          return 'vendor-misc';
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },
});
