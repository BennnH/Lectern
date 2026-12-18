import type { ReflowBook } from '../../reflow'
import type { ListeningClock } from '../clock'
import type { NarratorEvents, NarratorStatus } from '../narrator'
import { NarrationText, type Chunk, type Spot } from '../text'
import { kokoro, SPEECH_SAMPLE_RATE, type Speech } from './engine'
import { forgetNaturalVoices } from './voices'
import type { SpokenWord } from './worker'

// Reads a book aloud with Kokoro, the natural voice. It works like the Mac-voice narrator (same
// controls, same reports of each word), but Kokoro makes the audio itself: a sentence or a few at
// a time, a little ahead of where you're listening, and the clips are played back to back with
// the right pauses between them. Because the audio is real, pausing freezes it exactly, and
// skipping 10 seconds is exact wherever the audio has already been made.

// The most text read in one go: more sounds more natural, but takes longer to make
const MAX_UNIT_CHARS = 280
// How much audio to keep ready ahead of you (seconds)
const READY_AHEAD = 20
// How much played audio to keep for skipping back (clips)
const KEEP_BEHIND = 6
// Silences (seconds) between sentences read separately, between paragraphs, and at headings and
// scene breaks
const SENTENCE_PAUSE = 0.12
const PARAGRAPH_PAUSE = 0.45
const BREAK_PAUSE = 0.9
// A rough speaking speed to start from (characters a second at normal speed), until measured
const DEFAULT_CHARS_PER_SECOND = 15
// How often the highlight follows the audio (ms)
const TICK_MS = 80

// A clip of made audio: the text it reads (part of one block), when each word is said in it,
// and the silence before it
type Clip = { unit: Chunk; buffer: AudioBuffer; words: SpokenWord[]; pause: number }
// A clip lined up to play: `begins` is when its first sample plays, on the audio clock
type Lined = { clip: Clip; begins: number; source: AudioBufferSourceNode }

export class KokoroNarrator {
  private readonly text: NarrationText
  private status: NarratorStatus = 'ready'
  // Where reading is: the start of the word being said, or the word it carries on from
  private cursor: Spot | null = null
  private rate = 1
  private context: AudioContext | null = null
  // Audio made so far, in reading order, each clip following on from the one before
  private clips: Clip[] = []
  // The next text to make audio for (null at the end of the book)
  private ahead: Chunk | null = null
  private making = false
  private retried = false
  // Clips lined up on the audio clock, in order
  private lined: Lined[] = []
  // Goes up whenever the made audio is thrown away (a new voice or speed, or a jump to
  // somewhere new), so audio that was being made for the old place is ignored when it arrives
  private sequence = 0
  // Goes up whenever playback stops or restarts, so old clips' "ended" events are ignored
  private generation = 0
  private ticker: number | undefined
  // Measured speaking speed (characters a second) at each speed setting
  private speeds = new Map<number, number>()
  private events: NarratorEvents = { onStatus: () => undefined, onSpoken: () => undefined }

  // Kokoro's name for the voice
  private voice = 'bf_emma'
  private disposed = false

  constructor(
    book: ReflowBook,
    private readonly clock: ListeningClock,
    private readonly base: string // where the model and voices are (lectern://kokoro/)
  ) {
    this.text = new NarrationText(book)
  }

  setEvents(events: NarratorEvents): void {
    this.events = events
  }

  setVoice(voice: string): void {
    if (voice === this.voice) return
    this.voice = voice
    this.remake()
  }

  setRate(rate: number): void {
    if (rate === this.rate) return
    this.rate = rate
    this.remake()
  }

  // Starts reading aloud from `from`, or carries on from where it paused
  play(from?: Spot): void {
    if (this.disposed) return
    if (!from && this.status === 'paused' && this.lined.length > 0) return this.resume()
    if (!from && (this.status === 'playing' || this.status === 'starting')) return
    const spot = this.text.settle(from ?? this.cursor ?? { block: 0, char: 0 })
    if (spot) this.startFrom(spot, 'starting')
    else this.finish()
  }

  pause(): void {
    if (this.status !== 'playing' && this.status !== 'starting') return
    this.clock.stop()
    void this.context?.suspend()
    window.clearInterval(this.ticker)
    this.setStatus('paused')
  }

  // Jumps this many seconds of listening forward, or back if it's negative
  skip(seconds: number): void {
    if (!this.cursor) return
    const target = this.spotAfter(seconds)
    if (target) this.moveTo(target)
    else this.finish()
  }

  // Moves to a spot, such as the top of a page you turned to. Carries on reading from there if
  // it was reading, otherwise waits there.
  moveTo(spot: Spot): void {
    const settled = this.text.settle(spot)
    if (!settled) return
    if (this.status === 'playing' || this.status === 'starting') {
      this.startFrom(settled, this.status)
      return
    }
    this.unline() // the paused audio is for somewhere else now
    this.cursor = settled
    if (this.status === 'finished') this.setStatus('paused')
    this.report(settled.block, settled.char)
  }

  // Your place, for saving: the start of the sentence being read
  place(): Spot | null {
    if (!this.cursor) return null
    const { block, char } = this.cursor
    return { block, char: this.text.sentenceAt(block, char).start }
  }

  // Seconds of reading left in the chapter (or section) you're in, or in the whole book
  secondsLeft(scope: 'section' | 'book'): number | null {
    const cursor = this.cursor
    if (!cursor) return null
    const section = this.text.book.sections.find(
      (s) => cursor.block >= s.start && cursor.block < s.end
    )
    const end = scope === 'section' && section ? section.end : this.text.blockCount
    return this.text.charsUntil(cursor, end) / this.charsPerSecond()
  }

  // Stops for good (listening is turned off, or the book is closing)
  dispose(): void {
    this.disposed = true
    this.unline()
    this.sequence += 1
    window.clearInterval(this.ticker)
    void this.context?.close()
    this.context = null
  }

  // --- Playing ---

  // Plays from a spot: straight away if its audio is already made, otherwise as soon as it is
  private startFrom(spot: Spot, status: 'starting' | 'playing'): void {
    this.unline()
    this.cursor = spot
    this.report(spot.block, spot.char)
    const context = this.audio()
    void context.resume()

    const index = this.clips.findIndex(
      (clip) =>
        clip.unit.block === spot.block && spot.char >= clip.unit.start && spot.char < clip.unit.end
    )
    if (index >= 0) {
      const clip = this.clips[index]
      const word = clip.words.find((w) => w.end > spot.char)
      this.lineUp(index, word ? Math.max(0, word.at - 0.02) : 0)
      this.setStatus('playing')
    } else {
      this.sequence += 1
      this.clips = []
      this.ahead = this.unitFrom(spot, true)
      this.retried = false
      if (status !== this.status) this.setStatus(status)
    }
    window.clearInterval(this.ticker)
    this.ticker = window.setInterval(() => this.tick(), TICK_MS)
    void this.makeMore()
  }

  private resume(): void {
    void this.audio().resume()
    this.setStatus('playing')
    if (this.secondsQueued() > 0) this.clock.start()
    window.clearInterval(this.ticker)
    this.ticker = window.setInterval(() => this.tick(), TICK_MS)
    void this.makeMore()
  }

  private audio(): AudioContext {
    this.context ??= new AudioContext({ latencyHint: 'playback' })
    return this.context
  }

  // Lines up clips to play from clip `index` (from `offset` seconds into it), then every made
  // clip after it
  private lineUp(index: number, offset: number): void {
    const context = this.audio()
    const begins = context.currentTime + 0.05 - offset
    this.lined.push(this.start(this.clips[index], begins, offset))
    for (const clip of this.clips.slice(index + 1)) this.lineUpNext(clip)
    this.clock.start()
  }

  // Lines up a clip to follow the last one lined up (after its pause), or to play now if
  // nothing's playing
  private lineUpNext(clip: Clip): void {
    const context = this.audio()
    const last = this.lined[this.lined.length - 1]
    const soonest = context.currentTime + 0.05
    const begins = last
      ? Math.max(soonest, last.begins + last.clip.buffer.duration + clip.pause)
      : soonest
    this.lined.push(this.start(clip, begins, 0))
  }

  private start(clip: Clip, begins: number, offset: number): Lined {
    const context = this.audio()
    const source = context.createBufferSource()
    source.buffer = clip.buffer
    source.connect(context.destination)
    source.start(begins + offset, offset)
    const lined: Lined = { clip, begins, source }
    const generation = this.generation
    source.onended = () => {
      if (generation === this.generation) this.ended(lined)
    }
    return lined
  }

  // A clip has finished playing. If nothing follows it, the book has ended, or the next audio
  // isn't ready yet (the clock stops until it is: waiting isn't listening).
  private ended(lined: Lined): void {
    if (lined !== this.lined[this.lined.length - 1]) return void this.makeMore()
    if (!this.ahead && !this.making) {
      const words = lined.clip.words
      const last = words[words.length - 1]
      this.cursor = { block: lined.clip.unit.block, char: last?.start ?? lined.clip.unit.start }
      return this.finish()
    }
    this.clock.stop()
    void this.makeMore()
  }

  // Stops all lined-up audio
  private unline(): void {
    this.generation += 1
    for (const lined of this.lined) {
      lined.source.onended = null
      try {
        lined.source.stop()
      } catch {
        // it hadn't started
      }
    }
    this.lined = []
    this.clock.stop()
  }

  // Follows the audio: reports each word as it's said, and tidies away old clips
  private tick(): void {
    const context = this.context
    if (!context || this.lined.length === 0) return
    const now = context.currentTime
    let current = this.lined[0]
    for (const lined of this.lined) if (lined.begins - lined.clip.pause <= now) current = lined
    const offset = now - current.begins
    let word: SpokenWord | null = null
    for (const w of current.clip.words) {
      if (w.at > offset + 0.03) break
      word = w
    }
    if (word) {
      const block = current.clip.unit.block
      if (!this.cursor || this.cursor.block !== block || this.cursor.char !== word.start) {
        this.cursor = { block, char: word.start }
        this.report(block, word.start, word.end - word.start)
      }
    }
    // A clip that ended long enough ago is done with
    while (this.lined.length > 1 && this.lined[0] !== current) this.lined.shift()
    const playing = this.clips.indexOf(current.clip)
    if (playing > KEEP_BEHIND) this.clips.splice(0, playing - KEEP_BEHIND)
  }

  // --- Making audio ---

  // Makes the next clip, and keeps going until there's enough ready ahead
  private async makeMore(): Promise<void> {
    if (this.disposed || this.making || !this.ahead) return
    if (this.status === 'finished' || this.status === 'error') return
    if (this.secondsQueued() + this.secondsMadeNotLined() >= READY_AHEAD) return
    const unit = this.ahead
    const sequence = this.sequence
    this.making = true
    let speech: Speech | null = null
    let problem: unknown = null
    try {
      await kokoro.load(this.base)
      speech = await kokoro.speak(
        this.text.text(unit.block).slice(unit.start, unit.end),
        this.voice,
        this.rate
      )
    } catch (error) {
      problem = error
    } finally {
      this.making = false
    }
    if (sequence !== this.sequence) return void this.makeMore() // made for a place left behind
    if (!speech) {
      if (this.retried) return this.fail(problem)
      this.retried = true
      return void this.makeMore()
    }
    this.retried = false
    this.add(unit, speech)
    void this.makeMore()
  }

  private add(unit: Chunk, speech: Speech): void {
    const context = this.audio()
    const buffer = context.createBuffer(1, Math.max(1, speech.samples.length), SPEECH_SAMPLE_RATE)
    buffer.getChannelData(0).set(speech.samples)
    const previous = this.clips[this.clips.length - 1]?.unit
    const clip: Clip = {
      unit,
      buffer,
      words: speech.words.map((w) => ({
        ...w,
        start: w.start + unit.start,
        end: w.end + unit.start
      })),
      pause: this.pauseBetween(previous, unit)
    }
    this.clips.push(clip)
    this.ahead = this.unitFrom({ block: unit.block, char: unit.end }, false)
    this.learnSpeed(unit.end - unit.start, buffer.duration)

    if (this.status !== 'playing' && this.status !== 'starting' && this.lined.length === 0) return
    if (this.lined.length === 0) {
      this.lineUp(this.clips.length - 1, 0) // the first clip: play it now
      if (this.status === 'starting') this.setStatus('playing')
    } else {
      this.lineUpNext(clip)
      if (this.status === 'playing') this.clock.start()
    }
  }

  // Throws away the made audio (for a new voice or speed) and carries on from the word being read
  private remake(): void {
    const reading = this.status === 'playing' || this.status === 'starting'
    this.unline()
    this.sequence += 1
    this.clips = []
    if (reading && this.cursor) this.startFrom(this.cursor, this.status as 'starting' | 'playing')
  }

  // The next stretch to read from a spot: the rest of its sentence, then following sentences in
  // the same block while they fit. When starting, just one sentence, so the audio starts sooner.
  private unitFrom(spot: Spot, first: boolean): Chunk | null {
    const settled = this.text.settle(spot)
    if (!settled) return null
    const sentences = this.text.sentences(settled.block)
    let i = sentences.findIndex((s) => settled.char < s.end)
    if (i < 0) return null
    const start = settled.char
    let end = sentences[i].end
    while (!first && i + 1 < sentences.length && sentences[i + 1].end - start <= MAX_UNIT_CHARS) {
      i += 1
      end = sentences[i].end
    }
    return { block: settled.block, start, end }
  }

  private pauseBetween(previous: Chunk | undefined, unit: Chunk): number {
    if (!previous) return 0
    if (previous.block === unit.block) return SENTENCE_PAUSE
    return this.text.breakBetween(previous, unit) ? BREAK_PAUSE : PARAGRAPH_PAUSE
  }

  // Seconds of audio lined up and still to play
  private secondsQueued(): number {
    const context = this.context
    const last = this.lined[this.lined.length - 1]
    if (!context || !last) return 0
    return Math.max(0, last.begins + last.clip.buffer.duration - context.currentTime)
  }

  // Seconds of audio made but not lined up yet (while starting, or paused before it started)
  private secondsMadeNotLined(): number {
    const last = this.lined[this.lined.length - 1]
    const after = last ? this.clips.indexOf(last.clip) + 1 : 0
    return this.clips.slice(after).reduce((sum, clip) => sum + clip.buffer.duration, 0)
  }

  // Where you'd be after this many seconds more (or less) of listening: exact within the audio
  // already made, an estimate beyond it
  private spotAfter(seconds: number): Spot | null {
    const context = this.context
    const now = context?.currentTime ?? 0
    let index = -1
    let t = 0 // seconds into clip `index`
    const playingLine = this.lined.find(
      (lined) => now >= lined.begins && now < lined.begins + lined.clip.buffer.duration
    )
    if (playingLine) {
      index = this.clips.indexOf(playingLine.clip)
      t = now - playingLine.begins
    } else if (this.cursor) {
      const cursor = this.cursor
      index = this.clips.findIndex(
        (c) =>
          c.unit.block === cursor.block && cursor.char >= c.unit.start && cursor.char < c.unit.end
      )
      t = index >= 0 ? (this.clips[index].words.find((w) => w.start >= cursor.char)?.at ?? 0) : 0
    }
    if (index < 0 || !this.cursor) {
      const chars = Math.round(this.charsPerSecond() * Math.abs(seconds))
      return this.cursor ? this.text.move(this.cursor, seconds < 0 ? -chars : chars) : null
    }

    t += seconds
    while (t >= this.clips[index].buffer.duration && index + 1 < this.clips.length) {
      t -= this.clips[index].buffer.duration + this.clips[index + 1].pause
      index += 1
      t = Math.max(0, t)
    }
    while (t < 0 && index > 0) {
      t += this.clips[index].pause + this.clips[index - 1].buffer.duration
      index -= 1
    }
    const clip = this.clips[index]
    if (t < 0) {
      // Before the earliest audio kept: estimate back from its start
      const chars = Math.round(this.charsPerSecond() * -t)
      return this.text.move({ block: clip.unit.block, char: clip.unit.start }, -chars)
    }
    if (t >= clip.buffer.duration) {
      // After the latest audio made: estimate on from its end
      const chars = Math.round(this.charsPerSecond() * (t - clip.buffer.duration))
      return this.text.move({ block: clip.unit.block, char: clip.unit.end }, chars)
    }
    let word = clip.words[0]
    for (const w of clip.words) {
      if (w.at > t) break
      word = w
    }
    return { block: clip.unit.block, char: word?.start ?? clip.unit.start }
  }

  // --- Reporting ---

  private finish(): void {
    this.unline()
    window.clearInterval(this.ticker)
    this.setStatus('finished')
  }

  private fail(error: unknown): void {
    this.unline()
    window.clearInterval(this.ticker)
    const reason = error instanceof Error ? error.message : String(error)
    // Settings checks again whether they're all there (in case a file has gone)
    forgetNaturalVoices()
    this.setStatus(
      'error',
      `The natural voice stopped (${reason}). Try again, or see Settings → Reading aloud.`
    )
  }

  private setStatus(status: NarratorStatus, error?: string): void {
    this.status = status
    this.events.onStatus(status, error)
  }

  private report(block: number, char: number, length?: number): void {
    this.events.onSpoken({
      block,
      word: this.text.wordAt(block, char, length),
      sentence: this.text.sentenceAt(block, char)
    })
  }

  // --- Speed ---

  private charsPerSecond(): number {
    const measured = this.speeds.get(this.rate)
    if (measured !== undefined) return measured
    return (this.speeds.get(1) ?? DEFAULT_CHARS_PER_SECOND) * this.rate
  }

  private learnSpeed(chars: number, seconds: number): void {
    if (seconds < 1.5 || chars < 20) return // too short to tell
    const measured = chars / seconds
    const known = this.speeds.get(this.rate)
    this.speeds.set(this.rate, known === undefined ? measured : known * 0.7 + measured * 0.3)
  }
}

// --- Trying a voice in Settings ---

let preview: { context: AudioContext; id: number } | null = null
let previewId = 0

// Reads a sentence with a natural voice. Resolves when it starts playing (or is cancelled).
export async function previewNaturalVoice(
  base: string,
  voice: string,
  rate: number
): Promise<void> {
  stopNaturalPreview()
  const id = ++previewId
  await kokoro.load(base)
  const speech = await kokoro.speak(
    'This is how your books will sound when they’re read aloud.',
    voice,
    rate
  )
  if (id !== previewId) return
  const context = new AudioContext()
  const buffer = context.createBuffer(1, speech.samples.length, SPEECH_SAMPLE_RATE)
  buffer.getChannelData(0).set(speech.samples)
  const source = context.createBufferSource()
  source.buffer = buffer
  source.connect(context.destination)
  source.onended = () => {
    if (preview?.id === id) stopNaturalPreview()
  }
  source.start()
  preview = { context, id }
}

export function stopNaturalPreview(): void {
  previewId += 1
  void preview?.context.close()
  preview = null
}
