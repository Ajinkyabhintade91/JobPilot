import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // 5173 by default (the worker's default CORS_ORIGINS expects it); PORT
    // lets tooling run a second copy when another app already holds 5173
    port: Number(process.env.PORT) || 5173,
  },
})
