import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/ws': {
        target: process.env.VITE_API_URL || 'http://localhost:3000',
        ws: true,
      },
    },
  },
})
