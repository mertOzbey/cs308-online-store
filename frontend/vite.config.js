import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Forward /api to the Express backend so dev needs no CORS setup.
    proxy: {
      // Preserve same-origin cookies and long-lived SSE without a proxy timeout.
      '/api': { target: 'http://localhost:3000', timeout: 0, proxyTimeout: 0 },
    },
  },
})
