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
      '/api': 'http://localhost:3000',
    },
  },
})
