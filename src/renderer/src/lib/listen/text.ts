import type { Block, ReflowBook } from '../reflow'

// The words that get read aloud, worked out from the reflow text (see lib/reflow.ts): what's
// spoken, in which pieces, and how to move around in it. Nothing here makes a sound, so it's
// easy to test on its own.

// A place in the reflow text: a block, and a character in that block's text
export type Spot = { block: number; char: number }

// A stretch of a block's text, as character positions (end is one past the last character)
export type TextRange = { start: number; end: number }

// Some text spoken in one go: a few sentences from one block
export type Chunk = { block: number; start: number; end: number }

// Most chunks are a few sentences. Shorter ones make pausing and skipping feel quicker; longer
// ones let the voice flow more naturally. A sentence longer than this is still spoken whole.
const MAX_CHUNK_CHARS = 400

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })

// Short forms ending in a full stop that doesn't end the sentence, like "Mr. Darcy" or
// "J. R. R. Tolkien" (the sentence splitter would otherwise break after them)
const ABBREVIATION =
  /(?:^|[\s(“"‘'])(?:Mr|Mrs|Ms|Dr|St|Mt|Prof|Rev|Capt|Col|Gen|Lt|Sgt|[B-HJ-Z])\.$/

// A block's sentences (headings line by line), without the spaces after them
function sentencesIn(block: Block): TextRange[] {
  if (block.kind === 'image') return []
  // "* * *" scene breaks aren't read out, but a short centred line of words is
  if (block.kind === 'scene' && !/[\p{L}\p{N}]/u.test(block.text)) return []

  const ranges: TextRange[] = []
  const add = (start: number, end: number): void => {
    while (end > start && /\s/.test(block.text[end - 1])) end -= 1
    while (start < end && /\s/.test(block.text[start])) start += 1
    if (end > start) ranges.push({ start, end })
  }
  if (block.kind === 'heading') {
    let start = 0
    for (const line of block.text.split('\n')) {
      add(start, start + line.length)
      start += line.length + 1
    }
    return ranges
  }
  let start = 0
  for (const { index, segment } of sentences.segment(block.text)) {
    const end = index + segment.length
    if (end < block.text.length && ABBREVIATION.test(segment.trimEnd())) continue // carry on
    add(start, end)
    start = end
  }
  if (start < block.text.length) add(start, block.text.length)
  return ranges
}

// Groups sentences into chunks of up to MAX_CHUNK_CHARS (headings stay a line at a time, so the
// voice pauses between "Chapter One" and its title)
function chunksOf(blockIndex: number, block: Block, ranges: TextRange[]): Chunk[] {
  const chunks: Chunk[] = []
  for (const range of ranges) {
    const last = chunks[chunks.length - 1]
    if (last && block.kind !== 'heading' && range.end - last.start <= MAX_CHUNK_CHARS) {
      last.end = range.end
    } else {
      chunks.push({ block: blockIndex, start: range.start, end: range.end })
    }
  }
  return chunks
}

const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/.test(char)

export class NarrationText {
  // Each block's sentences and chunks, worked out the first time they're needed
  private parts = new Map<number, { sentences: TextRange[]; chunks: Chunk[] }>()

  constructor(readonly book: ReflowBook) {}

  get blockCount(): number {
    return this.book.blocks.length
  }

  text(block: number): string {
    return this.book.blocks[block]?.text ?? ''
  }

  private partsOf(index: number): { sentences: TextRange[]; chunks: Chunk[] } {
    let parts = this.parts.get(index)
    if (!parts) {
      const block = this.book.blocks[index]
      const ranges = block ? sentencesIn(block) : []
      parts = { sentences: ranges, chunks: block ? chunksOf(index, block, ranges) : [] }
      this.parts.set(index, parts)
    }
    return parts
  }

  chunks(block: number): Chunk[] {
    return this.partsOf(block).chunks
  }

  // A block's sentences (a heading's lines), in order
  sentences(block: number): TextRange[] {
    return this.partsOf(block).sentences
  }

  // The first word read aloud at or after a spot: the start of the word it's in, or the next
  // word if it's between words. Null if there's nothing more to read.
  settle(spot: Spot): Spot | null {
    for (let block = Math.max(0, spot.block); block < this.blockCount; block += 1) {
      const text = this.text(block)
      const from = block === spot.block ? Math.max(0, spot.char) : 0
      for (const chunk of this.chunks(block)) {
        if (chunk.end <= from) continue
        let char = Math.max(chunk.start, from)
        // Back to the start of this word, or on to the next one
        if (isSpace(text[char])) {
          while (char < chunk.end && isSpace(text[char])) char += 1
        } else {
          while (char > chunk.start && !isSpace(text[char - 1])) char -= 1
        }
        if (char < chunk.end) return { block, char }
      }
    }
    return null
  }

  // The chunk a spot is in (or the next one, if it's between chunks)
  chunkAt(spot: Spot): Chunk | null {
    const settled = this.settle(spot)
    if (!settled) return null
    return this.chunks(settled.block).find((chunk) => settled.char < chunk.end) ?? null
  }

  // The chunk after this one, in the same block or a later one (null at the end of the book)
  after(chunk: Chunk): Chunk | null {
    const same = this.chunks(chunk.block).find((next) => next.start >= chunk.end)
    if (same) return same
    for (let block = chunk.block + 1; block < this.blockCount; block += 1) {
      const first = this.chunks(block)[0]
      if (first) return first
    }
    return null
  }

  // Whether to leave a short silence between two chunks: at a scene break, a picture page, or
  // before and after a heading
  breakBetween(chunk: Chunk, next: Chunk): boolean {
    if (next.block === chunk.block) return false
    const kinds = [chunk.block, next.block].map((block) => this.book.blocks[block]?.kind)
    if (kinds.includes('heading')) return true
    return next.block - chunk.block > 1 // something unspoken in between
  }

  // The word starting at a character (from the voice's report, or to the next space)
  wordAt(block: number, char: number, length?: number): TextRange {
    const text = this.text(block)
    let start = Math.min(Math.max(0, char), text.length)
    while (start < text.length && isSpace(text[start])) start += 1
    let end = start
    if (length && length > 0) end = Math.min(text.length, start + length)
    else while (end < text.length && !isSpace(text[end])) end += 1
    return { start, end }
  }

  // The sentence a character is in (or the nearest one before it)
  sentenceAt(block: number, char: number): TextRange {
    const all = this.partsOf(block).sentences
    let found = all[0] ?? { start: 0, end: 0 }
    for (const sentence of all) {
      if (sentence.start > char) break
      found = sentence
    }
    return found
  }

  // Moves through the spoken text by about this many characters (back if negative), landing on
  // the start of a word. Going back stops at the start of the book; going forward past the end
  // gives null.
  move(spot: Spot, chars: number): Spot | null {
    if (chars >= 0) {
      let left = chars
      for (let block = spot.block; block < this.blockCount; block += 1) {
        const chunks = this.chunks(block)
        if (chunks.length === 0) continue
        const from = Math.max(block === spot.block ? spot.char : 0, chunks[0].start)
        const end = chunks[chunks.length - 1].end
        if (from + left < end) return this.settle({ block, char: from + left })
        left -= Math.max(0, end - from)
      }
      return null
    }
    let left = -chars
    for (let block = spot.block; block >= 0; block -= 1) {
      const chunks = this.chunks(block)
      if (chunks.length === 0) continue
      const begin = chunks[0].start
      const to = Math.min(
        block === spot.block ? spot.char : Infinity,
        chunks[chunks.length - 1].end
      )
      if (to - left > begin) return this.settle({ block, char: to - left })
      left -= Math.max(0, to - begin)
    }
    return this.settle({ block: 0, char: 0 })
  }

  // Characters still to be read from a spot up to (not including) block `end`
  charsUntil(spot: Spot, end: number): number {
    let total = 0
    for (let block = spot.block; block < Math.min(end, this.blockCount); block += 1) {
      for (const chunk of this.chunks(block)) {
        const from = block === spot.block ? Math.max(chunk.start, spot.char) : chunk.start
        total += Math.max(0, chunk.end - from)
      }
    }
    return total
  }
}
