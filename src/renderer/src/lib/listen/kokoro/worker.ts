// Runs Kokoro, the natural reading voice, in a background worker so the page stays smooth while
// it works. The page sends it text; it sends back the audio and when each word is said.
//
// How a sentence becomes speech:
//   text → sounds (pronounce.ts) → the model's numbers (tokens.ts)
//   → the Kokoro model, on the Mac's graphics chip (ONNX Runtime with WebGPU)
//   → 24,000 samples a second of audio, plus how long each sound lasts (for word timings)
// The model, voices and dictionaries are files on this computer, downloaded from Settings
// (served at lectern://kokoro/, see src/main/kokoro.ts). The worker itself can't reach the
// internet: nothing you read is sent anywhere.

import * as ort from 'onnxruntime-web/webgpu'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { makeLexicon, phonemize, type Entry, type Lexicon, type Phonemized } from './pronounce'
import { MAX_SOUNDS, toTokens } from './tokens'

export type WorkerRequest =
  | { type: 'load'; base: string } // base: where the files are, e.g. 'lectern://kokoro/'
  | { type: 'speak'; id: number; text: string; voice: string; speed: number }

// A word in the audio: which characters of the text it is, and when it's said (seconds)
export type SpokenWord = { start: number; end: number; at: number; until: number }

export type WorkerReply =
  | { type: 'loaded'; device: 'webgpu' | 'wasm' }
  | { type: 'load-failed'; error: string }
  | { type: 'speech'; id: number; samples: Float32Array; words: SpokenWord[] }
  | { type: 'speech-failed'; id: number; error: string }

export const SAMPLE_RATE = 24_000
// The model's durations count frames of 600 samples (25 ms)
const SAMPLES_PER_FRAME = 600
// Each voice is 510 sets of 256 numbers, one set for each length of sentence
const STYLE_SIZE = 256
const STYLES = 510

// The model's LSTM layers run on the processor rather than the graphics chip, where they're
// quicker (the same choice as HeadTTS)
const CPU_NODES = [
  '/encoder/text_encoder/lstm/LSTM',
  '/encoder/predictor/text_encoder/lstms.0/LSTM',
  '/encoder/predictor/text_encoder/lstms.2/LSTM',
  '/encoder/predictor/text_encoder/lstms.4/LSTM',
  '/encoder/predictor/lstm/LSTM',
  '/encoder/shared/LSTM'
]

// The worker's own globals, without TypeScript's worker types (which clash with the page's)
const scope = self as unknown as {
  postMessage(message: WorkerReply, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerRequest>) => void): void
}
const post = (message: WorkerReply, transfer: Transferable[] = []): void =>
  scope.postMessage(message, transfer)

let base = ''
let session: ort.InferenceSession | null = null
let loading: Promise<void> | null = null
const voices = new Map<string, Promise<Float32Array>>()
const lexicons = new Map<boolean, Promise<Lexicon>>()
// One sentence at a time, in the order asked
let queue: Promise<void> = Promise.resolve()

scope.addEventListener('message', (event) => {
  const request = event.data
  if (request.type === 'load') {
    loading ??= load(request.base)
  } else {
    queue = queue.then(() => speak(request))
  }
})

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

async function fetchFile(file: string): Promise<Response> {
  const response = await fetch(base + file)
  if (!response.ok) throw new Error(`couldn’t open ${file}`)
  return response
}

async function load(where: string): Promise<void> {
  base = where
  ort.env.wasm.wasmPaths = { wasm: wasmUrl }
  ort.env.wasm.numThreads = 1 // threads need a set-up Lectern doesn't use, and the GPU does the work
  ort.env.logLevel = 'error'
  try {
    const model = new Uint8Array(await (await fetchFile('model.onnx')).arrayBuffer())
    let device: 'webgpu' | 'wasm' = 'webgpu'
    // Only real errors in the console, not ONNX Runtime's notes about where each step runs
    const quiet = { logSeverityLevel: 3 } as const
    try {
      session = await ort.InferenceSession.create(model, {
        ...quiet,
        executionProviders: [{ name: 'webgpu', forceCpuNodeNames: CPU_NODES }]
      })
    } catch {
      // No usable graphics chip: the processor works too, just slowly
      device = 'wasm'
      session = await ort.InferenceSession.create(model, { ...quiet, executionProviders: ['wasm'] })
    }
    if (!session.outputNames.includes('waveform') || !session.inputNames.includes('style')) {
      throw new Error('model.onnx isn’t the Kokoro model Lectern expects')
    }
    // The first run on the graphics chip prepares its programs, which takes a moment. Doing it
    // now means the first real sentence starts sooner.
    await run([50, 83, 54, 156, 31], new Float32Array(STYLE_SIZE * STYLES), 1)
    post({ type: 'loaded', device })
  } catch (error) {
    session = null
    loading = null
    post({ type: 'load-failed', error: describe(error) })
  }
}

function voice(id: string): Promise<Float32Array> {
  let found = voices.get(id)
  if (!found) {
    found = fetchFile(`voices/${id}.bin`)
      .then((response) => response.arrayBuffer())
      .then((buffer) => {
        const data = new Float32Array(buffer)
        if (data.length !== STYLE_SIZE * STYLES) throw new Error(`The voice ${id} looks damaged`)
        return data
      })
    found.catch(() => voices.delete(id))
    voices.set(id, found)
  }
  return found
}

// British voices (names starting with b) use the British dictionary, the others the American one
function lexicon(british: boolean): Promise<Lexicon> {
  let found = lexicons.get(british)
  if (!found) {
    const accent = british ? 'gb' : 'us'
    const read = (name: string): Promise<Record<string, Entry>> =>
      fetchFile(`dictionaries/${accent}_${name}.json`).then((response) => response.json())
    found = Promise.all([read('gold'), read('silver')]).then(([gold, silver]) =>
      makeLexicon(gold, silver, british)
    )
    found.catch(() => lexicons.delete(british))
    lexicons.set(british, found)
  }
  return found
}

// One run of the model: the audio, and when each sound starts (seconds). times[0] is the start
// marker, times[i] the i-th sound, and the last entry is the end.
async function run(
  ids: number[],
  style: Float32Array,
  speed: number
): Promise<{ samples: Float32Array; times: number[] }> {
  if (!session) throw new Error('The voice isn’t loaded')
  const tokens = [0, ...ids, 0] // 0 marks the start and the end
  const index = Math.min(Math.max(tokens.length - 2, 0), STYLES - 1) * STYLE_SIZE
  const feeds = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
    style: new ort.Tensor('float32', style.slice(index, index + STYLE_SIZE), [1, STYLE_SIZE]),
    speed: new ort.Tensor('float32', new Float32Array([speed]), [1])
  }
  const outputs = await session.run(feeds)
  const samples = new Float32Array(outputs.waveform.data as Float32Array)
  const durations = outputs.durations
    ? Array.from(outputs.durations.data as ArrayLike<number | bigint>, Number)
    : tokens.map(() => 1) // no timings in this model: share the time out evenly
  for (const output of Object.values(outputs)) output.dispose?.()

  // Scale the frame counts to the audio's real length, in case they don't quite add up
  const frames = durations.reduce((sum, d) => sum + d, 0)
  const secondsPerFrame =
    frames > 0 ? samples.length / frames / SAMPLE_RATE : SAMPLES_PER_FRAME / SAMPLE_RATE
  const times: number[] = []
  let t = 0
  for (const d of durations) {
    times.push(t)
    t += d * secondsPerFrame
  }
  times.push(t)
  return { samples, times }
}

type Piece = { sounds: string; words: { start: number; end: number; from: number; to: number }[] }

// Splits sounds that are too long for one run of the model, between words (after punctuation if
// possible)
function pieces(phonemized: Phonemized): Piece[] {
  const { sounds, words } = phonemized
  const all = toTokens(sounds)
  if (all.ids.length <= MAX_SOUNDS) return [{ sounds, words }]
  const result: Piece[] = []
  let first = 0 // first word of the piece being built
  while (first < words.length) {
    // The first piece also takes anything before its first word, such as an opening quote
    const from = first === 0 ? 0 : words[first].from
    let last = first
    let cut = -1 // the best word to end the piece on
    while (last < words.length && all.before[words[last].to] - all.before[from] <= MAX_SOUNDS - 8) {
      if (/[,;:.!?—…]/.test(sounds[words[last].to] ?? '')) cut = last
      last += 1
    }
    const end =
      last >= words.length ? words.length - 1 : cut > first ? cut : Math.max(first, last - 1)
    const to = end + 1 < words.length ? words[end + 1].from : sounds.length
    result.push({
      sounds: sounds.slice(from, to).trimEnd(),
      words: words
        .slice(first, end + 1)
        .map((w) => ({ ...w, from: w.from - from, to: w.to - from }))
    })
    first = end + 1
  }
  return result
}

async function speak(request: Extract<WorkerRequest, { type: 'speak' }>): Promise<void> {
  try {
    await loading
    const [style, lex] = await Promise.all([
      voice(request.voice),
      lexicon(request.voice.startsWith('b'))
    ])
    const parts: Float32Array[] = []
    const words: SpokenWord[] = []
    let offset = 0
    for (const piece of pieces(phonemize(request.text, lex))) {
      const { ids, before } = toTokens(piece.sounds)
      if (ids.length === 0) continue
      const { samples, times } = await run(ids, style, request.speed)
      for (const word of piece.words) {
        words.push({
          start: word.start,
          end: word.end,
          at: offset + times[1 + before[word.from]],
          until: offset + times[1 + before[word.to]]
        })
      }
      parts.push(samples)
      offset += samples.length / SAMPLE_RATE
    }
    const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0))
    let at = 0
    for (const part of parts) {
      samples.set(part, at)
      at += part.length
    }
    post({ type: 'speech', id: request.id, samples, words }, [samples.buffer])
  } catch (error) {
    post({ type: 'speech-failed', id: request.id, error: describe(error) })
  }
}
