import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  root: path.resolve(process.cwd()),
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
      '/internal': 'http://localhost:3000',
    }
  },
  build: {
    outDir: path.resolve(process.cwd(), 'dist'),
    emptyOutDir: true,
  }
})
