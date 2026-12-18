import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { renderPage, type PdfDoc } from '../lib/pdf'
import type { Block, ReflowBook, Section } from '../lib/reflow'
import type { Spoken } from '../lib/listen/narrator'
import type { TextRange } from '../lib/listen/text'
import { REFLOW_COLOURS, type PageTheme } from '../lib/settings'
import type { ViewHandle } from './PageView'

export type ReflowLocation = {
  block: number // first block visible on screen
  char: number // where in that block's text this screen starts (0 unless it began earlier)
  firstPage: number // the PDF pages this screen's text comes from (for counting pages read)
  lastPage: number
  pageInSection: number // screens in this chapter, at the current text size
  pagesInSection: number
  chapter: boolean // whether the section is a chapter (see Section in lib/reflow.ts)
  byUser: boolean // you turned to this screen (it didn't move to keep up with reading aloud)
}

type Props = {
  ref: React.Ref<ViewHandle>
  book: ReflowBook
  doc: PdfDoc
  startBlock: number
  startChar?: number // where in startBlock's text to open (your saved place)
  startPage?: number // for Go to page: the page to open at, which may be part-way through startBlock
  fontSize: number
  theme: PageTheme
  roomForControls?: boolean // leave space at the bottom for the reading-aloud controls
  onLocationChange: (location: ReflowLocation) => void
}

// Space between one screen of text and the next (px)
const GAP = 64
// Keep lines a comfortable length: about this many font-sizes wide at most
const MAX_LINE_EMS = 34

// The highlights for reading aloud, styled in assets/main.css. The dark theme has its own,
// softer colours.
const HIGHLIGHTS = [
  'lectern-word-light',
  'lectern-sentence-light',
  'lectern-word-dark',
  'lectern-sentence-dark'
]

// The PDF page a block has reached at the start or end of a screen. A paragraph can run
// over several screens and pages, so part-way through, estimate the page from how far
// through the paragraph this screen is.
function pageOnScreen(
  block: Block,
  screens: { first: number; last: number } | undefined,
  screen: number,
  edge: 'start' | 'end'
): number {
  if (!screens) return block.page
  const pageCount = block.endPage - block.page + 1
  const screenCount = screens.last - screens.first + 1
  const screensDone = screen - screens.first + (edge === 'end' ? 1 : 0)
  const share = (pageCount * screensDone) / screenCount
  return block.page + (edge === 'end' ? Math.max(0, Math.ceil(share) - 1) : Math.floor(share))
}

// The screen a page starts on, when it starts part-way through a long paragraph (the
// opposite of pageOnScreen). Otherwise, the paragraph's first screen.
function screenForPage(
  block: Block | undefined,
  screens: { first: number; last: number } | undefined,
  page: number | undefined
): number {
  if (!screens) return 0
  if (!block || page === undefined || page <= block.page) return screens.first
  const share = (page - block.page) / (block.endPage - block.page + 1)
  return screens.first + Math.floor(share * (screens.last - screens.first + 1))
}

// The section (chapter) a block is in
function sectionOf(sections: Section[], block: number): number {
  return Math.max(
    0,
    sections.findIndex((s) => block >= s.start && block < s.end)
  )
}

// A block's text as laid out on screen (null for pictures, or a block that isn't shown)
function textNode(columns: HTMLElement, block: number): Text | null {
  const node = columns.querySelector(`[data-block="${block}"]`)?.firstChild
  return node instanceof Text ? node : null
}

function rangeIn(node: Text, { start, end }: TextRange): Range {
  const range = document.createRange()
  range.setStart(node, Math.min(start, node.length))
  range.setEnd(node, Math.min(Math.max(start, end), node.length))
  return range
}

// Which screen some text starts on (null if it can't be measured)
function screenOf(
  columns: HTMLElement,
  node: Text,
  text: TextRange,
  stride: number
): number | null {
  const rect = rangeIn(node, text).getClientRects()[0]
  if (!rect) return null
  return Math.floor((rect.left - columns.getBoundingClientRect().left + 1) / stride)
}

// Which screen the word at (or after) a character is on
function screenOfChar(
  columns: HTMLElement,
  block: number,
  char: number,
  stride: number
): number | null {
  const node = textNode(columns, block)
  if (!node) return null
  const word = /\S+/.exec(node.data.slice(char))
  if (!word) return null
  const start = char + word.index
  return screenOf(columns, node, { start, end: start + word[0].length }, stride)
}

// For a paragraph that started on an earlier screen: where its text carries on, on this screen
function firstCharOnScreen(
  columns: HTMLElement,
  block: number,
  screen: number,
  stride: number
): number {
  const node = textNode(columns, block)
  if (!node) return 0
  const words = [...node.data.matchAll(/\S+/g)]
  // The first word on this screen or later (words are in order, so halve the search each time)
  let low = 0
  let high = words.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    const { index, 0: word } = words[middle]
    const at = screenOf(columns, node, { start: index, end: index + word.length }, stride)
    if (at !== null && at >= screen) high = middle
    else low = middle + 1
  }
  return words[low]?.index ?? 0
}

// Marks the word being read aloud and its sentence. Highlights like these don't change the
// page's text, so it's quick enough to do for every word.
function paintSpoken(columns: HTMLElement | null, spoken: Spoken | null, theme: PageTheme): void {
  if (!('highlights' in CSS)) return
  for (const name of HIGHLIGHTS) CSS.highlights.delete(name)
  const node = columns && spoken ? textNode(columns, spoken.block) : null
  if (!node || !spoken) return
  const tone = theme === 'dark' ? 'dark' : 'light'
  CSS.highlights.set(`lectern-sentence-${tone}`, new Highlight(rangeIn(node, spoken.sentence)))
  CSS.highlights.set(`lectern-word-${tone}`, new Highlight(rangeIn(node, spoken.word)))
}

// Shows the book as flowing text, laid out into screen-sized pages with CSS columns.
// Changing the font size re-wraps the text, like a Kindle.
export default function ReflowView({
  ref,
  book,
  doc,
  startBlock,
  startChar,
  startPage,
  fontSize,
  theme,
  roomForControls = false,
  onLocationChange
}: Props): React.JSX.Element {
  const areaRef = useRef<HTMLDivElement>(null)
  const columnsRef = useRef<HTMLDivElement>(null)
  // Where to land after the next layout: a block (optionally a character, or a page part-way
  // through it), or the start/end of a section
  const target = useRef<{
    block?: number
    char?: number
    page?: number
    edge?: 'start' | 'end'
  } | null>({
    block: startBlock,
    char: startChar,
    page: startPage
  })
  // The text at the top of the current screen
  const currentBlock = useRef(startBlock)
  const currentChar = useRef(startChar ?? 0)
  // Which screen each block starts and ends on
  const blockPages = useRef(new Map<number, { first: number; last: number }>())
  const requestedImages = useRef(new Set<number>())
  // After a re-layout, the screen we're about to jump to (until React has caught up)
  const expectedIndex = useRef<number | null>(null)
  // Set when you turn the page yourself, until the reader has been told where you are
  const userTurn = useRef(false)
  // The words being read aloud (null when not listening)
  const spokenRef = useRef<Spoken | null>(null)

  const [area, setArea] = useState({ width: 0, height: 0 })
  const [section, setSection] = useState(() => sectionOf(book.sections, startBlock))
  const [pageIndex, setPageIndex] = useState(0)
  const [pageCount, setPageCount] = useState(1)
  const [animate, setAnimate] = useState(false)
  const [fontReady, setFontReady] = useState(false)
  const [images, setImages] = useState<Record<number, string>>({})
  const [layoutVersion, setLayoutVersion] = useState(0)

  const pageWidth = Math.min(area.width, Math.round(fontSize * MAX_LINE_EMS))
  const pageHeight = area.height
  const stride = pageWidth + GAP
  const { start, end, chapter } = book.sections[section]
  const colours = REFLOW_COLOURS[theme]

  // Measure the space available (and again whenever the window resizes)
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    let timer: number | undefined
    const observer = new ResizeObserver(([entry]) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        setArea({
          width: Math.floor(entry.contentRect.width),
          height: Math.floor(entry.contentRect.height)
        })
      }, 60)
    })
    observer.observe(el)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [])

  // Pages can only be counted once the reading font has loaded
  useEffect(() => {
    let alive = true
    const ready = (): void => {
      if (alive) setFontReady(true)
    }
    document.fonts.load(`${fontSize}px "Literata Variable"`).then(ready, ready)
    return () => {
      alive = false
    }
  }, [fontSize])

  // Draw picture pages (covers, maps) for the current section
  useEffect(() => {
    for (const block of book.blocks.slice(start, end)) {
      if (block.kind !== 'image' || requestedImages.current.has(block.page)) continue
      requestedImages.current.add(block.page)
      renderPage(doc, block.page, {
        maxWidth: 800,
        maxHeight: 1100,
        fit: 'page',
        zoom: 1,
        crop: null
      })
        .then(({ canvas }) => {
          const url = canvas.toDataURL('image/jpeg', 0.9)
          setImages((current) => ({ ...current, [block.page]: url }))
        })
        .catch(() => undefined)
    }
  }, [book.blocks, doc, start, end])

  // After the text is laid out: count the pages and find which page each block starts on
  useLayoutEffect(() => {
    const columns = columnsRef.current
    if (!columns || pageWidth <= 0 || pageHeight <= 0 || !fontReady) return

    const count = Math.max(1, Math.round((columns.scrollWidth + GAP) / stride))
    const origin = columns.getBoundingClientRect().left
    const pageAt = (left: number): number => Math.floor((left - origin + 1) / stride)
    const pages = new Map<number, { first: number; last: number }>()
    columns.querySelectorAll<HTMLElement>('[data-block]').forEach((el) => {
      // A paragraph split across screens has one rectangle per screen
      const rects = el.getClientRects()
      if (rects.length === 0) return
      pages.set(Number(el.dataset.block), {
        first: pageAt(rects[0].left),
        last: pageAt(rects[rects.length - 1].left)
      })
    })
    blockPages.current = pages

    // Stay on the same text after a font or window size change (while reading aloud, the word
    // being read)
    const shown = book.sections[section]
    const spoken = spokenRef.current
    const goal =
      target.current ??
      (spoken && spoken.block >= shown.start && spoken.block < shown.end
        ? { block: spoken.block, char: spoken.word.start }
        : { block: currentBlock.current, char: currentChar.current })
    target.current = null
    let index = 0
    if (goal.edge === 'end') index = count - 1
    else if (goal.block !== undefined && goal.char !== undefined)
      index =
        screenOfChar(columns, goal.block, goal.char, stride) ?? pages.get(goal.block)?.first ?? 0
    else if (goal.block !== undefined)
      index = screenForPage(book.blocks[goal.block], pages.get(goal.block), goal.page)

    // Jump straight there (no slide animation) after a re-layout
    const newIndex = Math.min(Math.max(0, index), count - 1)
    expectedIndex.current = newIndex
    setAnimate(false)
    setPageCount(count)
    setPageIndex(newIndex)
    setLayoutVersion((version) => version + 1)
  }, [section, fontSize, pageWidth, pageHeight, stride, fontReady, book.blocks, book.sections])

  // Keep the reading-aloud highlight on the right words when the chapter or theme changes,
  // and clear it when the view closes
  useEffect(() => {
    paintSpoken(columnsRef.current, spokenRef.current, theme)
  }, [section, theme])
  useEffect(() => () => paintSpoken(null, null, 'light'), [])

  // Tell the reader which text is on screen (for saving progress)
  useEffect(() => {
    if (blockPages.current.size === 0) return // not laid out yet
    // Mid-way through a re-layout the screen number is out of date: wait for the jump
    if (expectedIndex.current !== null) {
      if (pageIndex !== expectedIndex.current) return
      expectedIndex.current = null
    }
    // The first and last blocks showing on this screen (blocks are in reading order)
    let block = -1
    let lastBlock = start
    for (const [index, pages] of blockPages.current) {
      if (pages.first > pageIndex) break // this block and the rest start on later screens
      if (block === -1 && pages.last >= pageIndex) block = index
      lastBlock = index
    }
    if (block === -1) block = start
    // A paragraph carried over from the screen before: where its text picks up on this one
    const columns = columnsRef.current
    const started = blockPages.current.get(block)?.first ?? pageIndex
    const char =
      columns && started < pageIndex ? firstCharOnScreen(columns, block, pageIndex, stride) : 0
    currentBlock.current = block
    currentChar.current = char
    const firstPage = pageOnScreen(
      book.blocks[block],
      blockPages.current.get(block),
      pageIndex,
      'start'
    )
    const lastPage = pageOnScreen(
      book.blocks[lastBlock],
      blockPages.current.get(lastBlock),
      pageIndex,
      'end'
    )
    onLocationChange({
      block,
      char,
      firstPage,
      lastPage: Math.max(firstPage, lastPage),
      pageInSection: pageIndex + 1,
      pagesInSection: pageCount,
      chapter,
      byUser: userTurn.current
    })
    userTurn.current = false
  }, [pageIndex, pageCount, start, chapter, layoutVersion, onLocationChange, book.blocks, stride])

  const next = (): void => {
    if (pageIndex < pageCount - 1) {
      userTurn.current = true
      setAnimate(true)
      setPageIndex(pageIndex + 1)
    } else if (section < book.sections.length - 1) {
      userTurn.current = true
      target.current = { edge: 'start' }
      setSection(section + 1)
    }
  }

  const prev = (): void => {
    if (pageIndex > 0) {
      userTurn.current = true
      setAnimate(true)
      setPageIndex(pageIndex - 1)
    } else if (section > 0) {
      userTurn.current = true
      target.current = { edge: 'end' }
      setSection(section - 1)
    }
  }

  // Reading aloud: highlight the word being said and keep it on screen, sliding to the next
  // screen (or chapter) when the reading gets there
  const follow = (spoken: Spoken | null): void => {
    spokenRef.current = spoken
    const columns = columnsRef.current
    paintSpoken(columns, spoken, theme)
    // You've just turned the page: stay there (the reading moves to it next)
    if (!spoken || !columns || userTurn.current) return
    const wanted = sectionOf(book.sections, spoken.block)
    if (wanted !== section) {
      target.current = { block: spoken.block, char: spoken.word.start }
      setSection(wanted)
      return
    }
    if (blockPages.current.size === 0) return // not laid out yet: the layout will find it
    const screen = screenOfChar(columns, spoken.block, spoken.word.start, stride)
    if (screen !== null && screen !== pageIndex && screen >= 0 && screen < pageCount) {
      setAnimate(true)
      setPageIndex(screen)
    }
  }

  useImperativeHandle(ref, () => ({ next, prev, follow }))

  // Click the right half of the screen to go forward, the left half to go back
  const onAreaClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (e.clientX - rect.left > rect.width / 2) next()
    else prev()
  }

  return (
    <div
      ref={areaRef}
      onClick={onAreaClick}
      className={`absolute inset-x-10 top-14 flex items-center justify-center ${roomForControls ? 'bottom-32' : 'bottom-14'}`}
    >
      <div className="relative overflow-hidden" style={{ width: pageWidth, height: pageHeight }}>
        <motion.div
          key={section}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
        >
          <div
            ref={columnsRef}
            lang="en"
            className="font-serif"
            style={{
              height: pageHeight,
              columnWidth: pageWidth,
              columnGap: GAP,
              columnFill: 'auto',
              fontSize,
              lineHeight: 1.6,
              color: colours.text,
              hyphens: 'auto',
              transform: `translateX(${-pageIndex * stride}px)`,
              transition: animate ? 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none'
            }}
          >
            {book.blocks.slice(start, end).map((block, i) => {
              const index = start + i
              const previous = book.blocks[index - 1]
              if (block.kind === 'image') {
                return (
                  <div
                    key={index}
                    data-block={index}
                    className="flex items-center justify-center"
                    style={{ height: pageHeight, breakBefore: 'column', breakAfter: 'column' }}
                  >
                    {images[block.page] && (
                      <img
                        src={images[block.page]}
                        alt=""
                        draggable={false}
                        className="max-h-full max-w-full rounded-sm shadow-lg"
                      />
                    )}
                  </div>
                )
              }
              if (block.kind === 'heading') {
                return (
                  <h2
                    key={index}
                    data-block={index}
                    className="mt-[1.2em] mb-[1.4em] text-center text-[1.3em] leading-snug whitespace-pre-line"
                    style={{ breakAfter: 'avoid' }}
                  >
                    {block.text}
                  </h2>
                )
              }
              if (block.kind === 'scene') {
                return (
                  <p key={index} data-block={index} className="my-[1em] text-center">
                    {block.text}
                  </p>
                )
              }
              // Book-style paragraphs: indented, except straight after a heading or break
              const indent = previous?.kind === 'paragraph'
              return (
                <p
                  key={index}
                  data-block={index}
                  className="text-justify"
                  style={{ textIndent: indent ? '1.4em' : 0, orphans: 2, widows: 2 }}
                >
                  {block.text}
                </p>
              )
            })}
          </div>
        </motion.div>
      </div>
    </div>
  )
}
