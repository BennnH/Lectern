// Counts time spent listening to a book read aloud. It only runs while the voice is actually
// reading: pausing stops it, and skipping forward doesn't add to it (going back just means you
// hear that part again, which does count). The reading stats use it instead of the wall clock
// while you're listening (see SessionTracker in lib/stats.ts).
export class ListeningClock {
  private total = 0
  private since: number | null = null

  start(): void {
    if (this.since === null) this.since = performance.now()
  }

  stop(): void {
    if (this.since === null) return
    this.total += performance.now() - this.since
    this.since = null
  }

  // Listening time so far, in ms
  now(): number {
    return this.total + (this.since === null ? 0 : performance.now() - this.since)
  }
}
