import type { SpokenWord, WorkerReply, WorkerRequest } from './worker'

// The page's side of the natural voice: starts the background worker that runs Kokoro (worker.ts)
// and turns its replies into promises. There's one for the whole app, so the model (326 MB) is
// loaded once, the first time you listen, and stays ready until Lectern quits (or the natural
// voices are removed).

export type Speech = {
  samples: Float32Array // 24,000 a second
  words: SpokenWord[]
}

export const SPEECH_SAMPLE_RATE = 24_000

type Waiting = { resolve: (speech: Speech) => void; reject: (error: Error) => void }

class KokoroEngine {
  private worker: Worker | null = null
  private loading: Promise<void> | null = null
  private ready = false
  private nextId = 1
  private waiting = new Map<number, Waiting>()

  // Whether the model has finished loading
  get loaded(): boolean {
    return this.ready
  }

  // Loads the model from `base` (once; later calls get the same promise)
  load(base: string): Promise<void> {
    this.loading ??= new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      worker.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
        const reply = event.data
        if (reply.type === 'loaded') {
          this.ready = true
          resolve()
        } else if (reply.type === 'load-failed') {
          this.stop(new Error(reply.error))
          reject(new Error(reply.error))
        } else {
          const waiting = this.waiting.get(reply.id)
          this.waiting.delete(reply.id)
          if (reply.type === 'speech')
            waiting?.resolve({ samples: reply.samples, words: reply.words })
          else waiting?.reject(new Error(reply.error))
        }
      })
      worker.addEventListener('error', (event) => {
        const error = new Error(event.message || 'The natural voice stopped working')
        this.stop(error)
        reject(error)
      })
      worker.postMessage({ type: 'load', base } satisfies WorkerRequest)
      this.worker = worker
    })
    return this.loading
  }

  // The audio for some text, read by a voice (e.g. 'bf_emma') at a speed (1 is normal)
  speak(text: string, voice: string, speed: number): Promise<Speech> {
    const worker = this.worker
    if (!worker) return Promise.reject(new Error('The natural voice isn’t loaded'))
    const id = this.nextId++
    return new Promise<Speech>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      worker.postMessage({ type: 'speak', id, text, voice, speed } satisfies WorkerRequest)
    })
  }

  // Frees the model's memory (when the natural voices are removed)
  unload(): void {
    this.stop(new Error('The natural voices were removed'))
  }

  // Gives up on the worker (after an error), so the next load starts afresh
  private stop(error: Error): void {
    this.worker?.terminate()
    this.worker = null
    this.loading = null
    this.ready = false
    for (const waiting of this.waiting.values()) waiting.reject(error)
    this.waiting.clear()
  }
}

export const kokoro = new KokoroEngine()
