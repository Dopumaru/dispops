import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [react()],
  root: __dirname,
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(__dirname, 'index.html'),
    },
    // Preserva caracteres UTF-8 (acentos, emojis) no bundle em vez de escapar para \uXXXX
    modulePreload: { polyfill: false },
  },
  esbuild: {
    charset: 'utf8',
  },
})
