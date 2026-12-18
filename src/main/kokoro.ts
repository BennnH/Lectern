import { app, ipcMain, type WebContents } from 'electron'
import { createReadStream, existsSync, readdirSync, statSync } from 'fs'
import { rm } from 'fs/promises'
import { join } from 'path'
import { Readable } from 'stream'
import { downloadAll, type Progress } from './kokoroDownload'

// The natural reading voice (Kokoro): a speech model, its voices, and the pronunciation
// dictionaries it reads with.
//
// They aren't part of the app. You download them from Settings (see kokoroDownload.ts, the
// only time Lectern goes online), and they're kept with your reading data in
// ~/Library/Application Support/Lectern/kokoro. The reader loads them from
// lectern://kokoro/<file>, which this file serves straight from that folder. Only Kokoro's own
// files are served.

const BASE = 'lectern://kokoro/'
const DICTIONARIES = ['gb_gold', 'gb_silver', 'us_gold', 'us_silver'].map(
  (name) => `dictionaries/${name}.json`
)
const VOICE_FILE = /^voices\/[a-z]{2}_[a-z]+\.bin$/

const kokoroDir = (): string => join(app.getPath('appData'), 'Lectern', 'kokoro')

// The voices installed (as Kokoro names them, e.g. bf_emma), if the model and dictionaries are too
function installedVoices(): string[] {
  const dir = kokoroDir()
  const complete = ['model.onnx', ...DICTIONARIES].every((file) => existsSync(join(dir, file)))
  if (!complete) return []
  try {
    return readdirSync(join(dir, 'voices'))
      .filter((file) => VOICE_FILE.test(`voices/${file}`))
      .map((file) => file.replace(/\.bin$/, ''))
  } catch {
    return []
  }
}

// The file for a lectern://kokoro/ address, if it's one of Kokoro's
function fileFor(url: URL): { path: string; type: string } | null {
  const name = decodeURIComponent(url.pathname).replace(/^\//, '')
  const path = join(kokoroDir(), name)
  if (name === 'model.onnx' || VOICE_FILE.test(name)) {
    return { path, type: 'application/octet-stream' }
  }
  if (DICTIONARIES.includes(name)) return { path, type: 'application/json' }
  return null
}

// The response for a lectern://kokoro/ address (see the protocol handler in voice.ts)
export function kokoroResponse(url: URL): Response {
  const file = fileFor(url)
  if (!file || !existsSync(file.path)) return new Response('Not found', { status: 404 })
  const body = Readable.toWeb(createReadStream(file.path)) as ReadableStream
  return new Response(body, {
    headers: {
      'Content-Type': file.type,
      'Content-Length': String(statSync(file.path).size),
      'Access-Control-Allow-Origin': '*'
    }
  })
}

type DownloadResult = { ok: boolean; cancelled?: boolean; error?: string }

// The download in progress, if there is one
let download: { result: Promise<DownloadResult>; controller: AbortController } | null = null

// Downloads the natural voices, sending progress to the window as it goes
function startDownload(window: WebContents): Promise<DownloadResult> {
  const controller = new AbortController()
  let sent = 0
  const report = (progress: Progress): void => {
    // A few times a second is plenty
    const now = Date.now()
    if (now - sent < 150 && progress.done < progress.total) return
    sent = now
    if (!window.isDestroyed()) window.send('kokoro:progress', progress)
  }
  const result = downloadAll(kokoroDir(), report, controller.signal)
    .then((): DownloadResult => ({ ok: true }))
    .catch((error: unknown): DownloadResult => {
      if (controller.signal.aborted) return { ok: false, cancelled: true }
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    })
    .finally(() => {
      download = null
    })
  download = { result, controller }
  return result
}

export function registerKokoroHandlers(): void {
  // Tidies away a download that was cut short when Lectern last quit
  rm(`${kokoroDir()}.partial`, { recursive: true, force: true }).catch(() => {})

  ipcMain.handle('kokoro:voices', () => ({ base: BASE, voices: installedVoices() }))

  // Starts the download (or, if it's already going, waits for that one)
  ipcMain.handle('kokoro:download', (event) => download?.result ?? startDownload(event.sender))

  ipcMain.handle('kokoro:cancel', () => {
    download?.controller.abort()
  })

  // Deletes the downloaded voices (they can be downloaded again)
  ipcMain.handle('kokoro:remove', async () => {
    if (download) return
    await rm(kokoroDir(), { recursive: true, force: true })
  })
}
