import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  publicDir: 'assets', // models, sounds and data are served from the top: /models/kart.glb
  build: { outDir: 'dist', chunkSizeWarningLimit: 4000 },
})
