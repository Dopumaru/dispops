import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'
import { execSync } from 'child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Hash curto do commit atual, embutido no bundle em tempo de build — mostrado
// no rodapé da sidebar pra confirmar qual deploy está no ar de verdade (ver
// App.jsx). GIT_SHA (env var) tem prioridade — é como o Dockerfile da
// EasyPanel repassa o commit, já que a imagem final não inclui .git
// (propósito, pra não vazar histórico/reduzir tamanho da imagem). Sem essa
// env var, tenta git direto (funciona em dev local); se nada disso rolar,
// cai pra 'dev' em vez de quebrar o build.
function getBuildSha() {
  if (process.env.GIT_SHA) return process.env.GIT_SHA.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', { cwd: __dirname }).toString().trim()
  } catch {
    return 'dev'
  }
}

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
  define: {
    __BUILD_SHA__:  JSON.stringify(getBuildSha()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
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
