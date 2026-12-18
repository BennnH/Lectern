import type { ReflowBook } from '../reflow'
import type { ListeningClock } from './clock'
import { NarrationText, type Chunk, type Spot, type TextRange } from './text'

// Reads a book aloud with a voice built into the Mac, a few sentences at a time, and reports each
// word as it's spoken so the reader can highlight it and turn the page. Pausing, skipping back or
// forward and changing the voice or speed all work the same way: stop the voice, then start again
// from the right word.

// What's being read right now (positions in the block's text), for highlighting
export type Spoken = { block: number; word: TextRange; sentence: TextRange }

// ready: hasn't started yet. starting: waiting for the voice to begin. finished: reached the end.
export type NarratorStatus = 'ready' | 'starting' | 'playing' | 'paused' | 'finished' | 'error'

export type NarratorEvents = {
  onStatus: (status: NarratorStatus, error?: string) => void
  onSpoken: (spoken: Spoken) => void
}

// A rough speaking speed to start from, in characters a second at normal speed. It's replaced by
// the voice's real speed as it reads, so skipping 10 seconds soon matches what you hear.
const DEFAULT_CHARS_PER_SECOND = 15
// A short silence at scene breaks and around headings (ms)
const BREAK_MS = 600
// How long to wait for the voice to start before trying again, once (ms)
const START_TIMEOUT_MS = 4000

export class Narrator {
  private readonly text: NarrationText
  private status: NarratorStatus = 'ready'
  // Where reading is: the start of the word being spoken, or the word it carries on from
  private cursor: Spot | null = null
  private voice: SpeechSynthesisVoice | null = null
  private rate = 1
  // The voice's measured speed (characters a second) at each speed setting used so far
  private speeds = new Map<number, number>()
  // The utterance being spoken. Holding on to it stops it being garbage-collected part-way
  // through, which can stop its events arriving.
  private utterance: SpeechSynthesisUtterance | null = null
  // Goes up whenever speech is stopped or restarted, so events from older speech are ignored
  private generation = 0
  private timer: number | undefined
  private watchdog: number | undefined
  private retried = false
  private events: NarratorEvents = { onStatus: () => undefined, onSpoken: () => undefined }

  constructor(
    book: ReflowBook,
    private readonly clock: ListeningClock
  ) {
    this.text = new NarrationText(book)
  }

  // Who to tell about status changes and each word spoken
  setEvents(events: NarratorEvents): void {
    this.events = events
  }

  setVoice(voice: SpeechSynthesisVoice | null): void {
    if (voice === this.voice) return
    this.voice = voice
    this.restart()
  }

  setRate(rate: number): void {
    if (rate === this.rate) return
    this.rate = rate
    this.restart()
  }

  // Starts reading aloud from `from`, or carries on from where it paused
  play(from?: Spot): void {
    if (!from && (this.status === 'playing' || this.status === 'starting')) return
    const spot = this.text.settle(from ?? this.cursor ?? { block: 0, char: 0 })
    if (spot) this.speak(spot, 'starting')
    else this.finish()
  }

  pause(): void {
    if (this.status !== 'playing' && this.status !== 'starting') return
    this.silence()
    this.setStatus('paused')
  }

  // Jumps about this many seconds of reading forward, or back if it's negative
  skip(seconds: number): void {
    if (!this.cursor) return
    const chars = Math.round(this.charsPerSecond() * Math.abs(seconds))
    const target = this.text.move(this.cursor, seconds < 0 ? -chars : chars)
    if (target) this.moveTo(target)
    else this.finish()
  }

  // Moves to a spot, such as the top of a page you turned to. Carries on reading from there if
  // it was reading, otherwise waits there.
  moveTo(spot: Spot): void {
    const settled = this.text.settle(spot)
    if (!settled) return
    if (this.status === 'playing' || this.status === 'starting') {
      this.speak(settled, this.status)
      return
    }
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

  // Stops speaking for good (listening is turned off, or the book is closing)
  dispose(): void {
    this.silence()
  }

  // --- Speaking ---

  // Speaks from a spot to the end of its chunk, then carries on with the next chunk
  private speak(spot: Spot, status: 'starting' | 'playing'): void {
    this.silence()
    const chunk = this.text.chunkAt(spot)
    if (!chunk) return this.finish()

    const start = Math.max(spot.char, chunk.start)
    const words = this.text.text(chunk.block).slice(start, chunk.end)
    const generation = this.generation
    const current = (): boolean => generation === this.generation
    let startedAt: number | null = null

    const utterance = new SpeechSynthesisUtterance(words)
    if (this.voice) {
      utterance.voice = this.voice
      utterance.lang = this.voice.lang
    }
    utterance.rate = this.rate

    utterance.onstart = () => {
      if (!current()) return
      window.clearTimeout(this.timer)
      startedAt = performance.now()
      this.retried = false
      this.clock.start()
      if (this.status !== 'playing') this.setStatus('playing')
      this.watch(words.length)
    }
    // The voice reports each word just before it says it
    utterance.onboundary = (event) => {
      if (!current() || event.name !== 'word') return
      const char = start + event.charIndex
      this.cursor = { block: chunk.block, char }
      this.report(chunk.block, char, event.charLength)
      this.watch(chunk.end - char)
    }
    utterance.onend = () => {
      if (!current()) return
      this.utterance = null
      if (startedAt !== null) this.learnSpeed(words.length, performance.now() - startedAt)
      this.next(chunk)
    }
    utterance.onerror = (event) => {
      // Stopping the voice ourselves reports these, and they're expected
      if (!current() || event.error === 'interrupted' || event.error === 'canceled') return
      this.fail(`The voice stopped (${event.error}).`)
    }

    this.cursor = { block: chunk.block, char: start }
    this.utterance = utterance
    if (status !== this.status) this.setStatus(status)
    this.report(chunk.block, start)

    // If the voice doesn't start, try once more, then give up
    this.timer = window.setTimeout(() => {
      if (!current()) return
      if (this.retried) return this.fail('The voice didn’t start.')
      this.retried = true
      this.speak({ block: chunk.block, char: start }, status)
    }, START_TIMEOUT_MS)
    speechSynthesis.speak(utterance)
  }

  // On to the next few sentences, with a short silence first at a break
  private next(chunk: Chunk): void {
    const following = this.text.after(chunk)
    if (!following) {
      this.cursor = { block: chunk.block, char: chunk.start }
      return this.finish()
    }
    const spot = { block: following.block, char: following.start }
    // No pause while the window is hidden: Chromium slows timers right down then, and the
    // pause could stretch to a minute of silence
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
    if (hidden || !this.text.breakBetween(chunk, following)) return this.speak(spot, 'playing')

    this.silence()
    this.cursor = spot
    const generation = this.generation
    this.timer = window.setTimeout(() => {
      if (generation === this.generation) this.speak(spot, 'playing')
    }, BREAK_MS)
  }

  // Starts the current sentence again with a new voice or speed, from the word being spoken
  private restart(): void {
    if ((this.status === 'playing' || this.status === 'starting') && this.cursor) {
      this.speak(this.cursor, this.status)
    }
  }

  // If the voice goes quiet part-way (it can get stuck, say after the Mac sleeps), carry on
  // from the last word heard rather than sitting there in silence
  private watch(charsLeft: number): void {
    window.clearTimeout(this.watchdog)
    const generation = this.generation
    const expectedMs = (charsLeft / this.charsPerSecond()) * 1000
    this.watchdog = window.setTimeout(
      () => {
        if (generation !== this.generation || this.status !== 'playing' || !this.cursor) return
        this.speak(this.cursor, 'playing')
      },
      Math.max(15_000, expectedMs * 2.5 + 5000)
    )
  }

  // Stops any speech (its events are ignored from now on), and the listening clock with it
  private silence(): void {
    this.generation += 1
    window.clearTimeout(this.timer)
    window.clearTimeout(this.watchdog)
    this.clock.stop()
    if (this.utterance) speechSynthesis.cancel()
    this.utterance = null
  }

  private finish(): void {
    this.silence()
    this.setStatus('finished')
  }

  private fail(message: string): void {
    this.silence()
    this.setStatus('error', message)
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

  // Learns how fast this voice really reads, from a stretch it has just finished
  private learnSpeed(chars: number, ms: number): void {
    if (ms < 1500 || chars < 20) return // too short to tell
    const measured = chars / (ms / 1000)
    const known = this.speeds.get(this.rate)
    this.speeds.set(this.rate, known === undefined ? measured : known * 0.7 + measured * 0.3)
  }
}
