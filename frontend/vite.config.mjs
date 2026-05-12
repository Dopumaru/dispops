import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Plugin que decodifica escapes unicode \uXXXX de volta para UTF-8 no bundle final
function preserveUtf8() {
  return {
    name: 'preserve-utf8',
    renderChunk(code) {
      const decoded = code.replace(/\\u([0-9a-fA-F]{4})/g, (match, hex) => {
        const cp = parseInt(hex, 16)
        // Só decodifica caracteres printable acima do ASCII (128+), preserva surrogates e controles
        if (cp >= 128 && (cp < 0xD800 || cp > 0xDFFF)) {
          return String.fromCodePoint(cp)
        }
        return match
      })
      return { code: decoded, map: null }
    }
  }
}

export default defineConfig({
  plugins: [react()],
  root: __dirname,
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(__dirname, 'index.html'),
      plugins: [preserveUtf8()],
    },
  },
  esbuild: {
    charset: 'utf8',
  },
})
