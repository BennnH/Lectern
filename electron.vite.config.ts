import { readFileSync, readdirSync } from 'fs'
import { join, resolve } from 'path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The open-source packages that end up inside Lectern (not the tools that only build it).
// Their licences are shown in Settings → About. If the app starts using another package, add it here.
const BUNDLED_PACKAGES = [
  '@electron-toolkit/utils',
  '@fontsource-variable/inter',
  '@fontsource-variable/literata',
  '@lichess-org/vosk-browser',
  'framer-motion',
  'lucide-react',
  'motion',
  'motion-dom',
  'motion-utils',
  'onnxruntime-web',
  'pdfjs-dist',
  'react',
  'react-dom',
  'scheduler',
  'tailwindcss'
]

type Licence = { name: string; version: string; licence: string; text: string }

// A package's own licence file (LICENSE, LICENCE.md…), if it has one
function licenceFile(dir: string): string | null {
  const file = readdirSync(dir).find((name) => /^licen[cs]e/i.test(name))
  return file ? readFileSync(join(dir, file), 'utf8').trim() : null
}

function collectLicences(): Licence[] {
  // The full Apache 2.0 licence, for things under it that don't come with a copy
  const apache = licenceFile(resolve('node_modules/pdfjs-dist')) ?? ''

  const packages = BUNDLED_PACKAGES.map((name) => {
    const dir = resolve('node_modules', name)
    const info = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const text = licenceFile(dir) ?? (info.license === 'Apache-2.0' ? apache : '')
    return { name, version: info.version, licence: info.license, text }
  })

  // The speech model for voice commands (downloaded by scripts/voice-model.sh)
  const voiceModel = {
    name: 'Vosk small US English model',
    version: '0.15',
    licence: 'Apache-2.0',
    text: `Copyright 2020 Alpha Cephei Inc\n\n${apache}`
  }
  // The natural voices and their pronunciation dictionaries (downloaded from Settings, see
  // src/main/kokoroDownload.ts)
  const kokoro = {
    name: 'Kokoro 82M speech model and voices (ONNX, by onnx-community)',
    version: '1.0',
    licence: 'Apache-2.0',
    text: `Kokoro-82M by hexgrad, converted to ONNX by onnx-community.\n\n${apache}`
  }
  const misaki = {
    name: 'misaki pronunciation dictionaries',
    version: '0.9.4',
    licence: 'Apache-2.0',
    text: `misaki by hexgrad.\n\n${apache}`
  }
  const rules = {
    name: 'Letter-to-sound rules (NRL Report 7948), as written out in HeadTTS',
    version: '1.4',
    licence: 'MIT',
    text: `Copyright (c) 2025 Mika Suominen\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`
  }
  return [...packages, voiceModel, kokoro, misaki, rules]
}

// Lets the app `import('virtual:licences')` to get the list above. "Virtual" because there's no
// such file: the licences are read from node_modules while the app is built.
function licences(): Plugin {
  const id = 'virtual:licences'
  return {
    name: 'lectern-licences',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load: (module) =>
      module === `\0${id}` ? `export default ${JSON.stringify(collectLicences())}` : null
  }
}

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss(), licences()],
    // The natural voice's worker (lib/listen/kokoro/worker.ts) is a module, like the rest of the
    // page, and ONNX Runtime finds its own files, so Vite leaves it as it is
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['onnxruntime-web'] }
  }
})
