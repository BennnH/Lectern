import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft } from 'lucide-react'
import { closePdf, openPdf, type PdfDoc } from '../lib/pdf'
import { blockForPage, getReflowBook, type ReflowBook } from '../lib/reflow'
import { getProgress, getSessions, saveProgress, saveSession } from '../lib/store'
import {
  MAX_TURN_MS,
  SessionTracker,
  formatDuration,
  fractionAt,
  isWorthKeeping,
  todayTotals,
  weekTotals
} from '../lib/stats'
import { getPalette } from '../lib/palettes'
import { useCommandKeys, type CommandActions, type CommandId } from '../lib/commands'
import { useVoiceCommands } from '../lib/voice/useVoiceCommands'
import { useNarrator } from '../lib/listen/useNarrator'
import type { Spoken } from '../lib/listen/narrator'
import type { Spot } from '../lib/listen/text'
import {
  DEFAULT_READER_SETTINGS,
  FONT_SIZES,
  REFLOW_COLOURS,
  THEMES,
  ZOOM_STEPS,
  getSettings,
  stepThrough,
  updateSettings,
  type ListeningSettings,
  type PageTheme,
  type ReaderSettings,
  type VoiceSettings
} from '../lib/settings'
import { EASE_OUT } from '../lib/motion'
import PageView, { type ViewHandle } from './PageView'
import GoalReached from './GoalReached'
import ListenBar from './ListenBar'
import ReflowView, { type ReflowLocation } from './ReflowView'
import ReaderToolbar from './ReaderToolbar'
import SessionPanel from './SessionPanel'
import ControlsHelp from './ControlsHelp'
import GoToPage from './GoToPage'
import VoiceIndicator from './VoiceIndicator'
import VoicePanel from './VoicePanel'

type Props = {
  book: Book
  listen: boolean // start reading it aloud straight away (the Library's listen button)
  // Called when you leave the book, with the session you just read (if it's worth showing)
  onClose: (session: ReadingSession | null) => void
}

// Hide the controls and cursor after this long without mouse movement (ms)
const IDLE_MS = 2500

const THEME_LABEL: Record<PageTheme, string> = { light: 'Light', sepia: 'Sepia', dark: 'Dark' }

// While a book is being read aloud the microphone hears the reading too, so voice commands only
// do these. Anything a stray word in the book could set off (like "next") waits until you pause.
const VOICE_WHILE_READING_ALOUD: CommandId[] = [
  'listen.pause',
  'listen.back',
  'listen.resume',
  'stats.toggle',
  'book.close'
]

// Your saved place in reflow mode, if there is one
function savedPlace(progress: BookProgress | null): Spot | null {
  if (progress?.block === undefined) return null
  return { block: progress.block, char: progress.char ?? 0 }
}

const samePlace = (a: Spot | null, b: Spot | null): boolean =>
  a === b || (a !== null && b !== null && a.block === b.block && a.char === b.char)

export default function Reader({ book, listen, onClose }: Props): React.JSX.Element {
  const viewRef = useRef<ViewHandle>(null)
  const flashTimer = useRef<number | undefined>(undefined)
  const bookKey = `${book.id}:${book.modified}`

  const [doc, setDoc] = useState<PdfDoc | null>(null)
  const [settings, setSettings] = useState<ReaderSettings>(() => getSettings().reader)
  const [page, setPage] = useState(() => getProgress(book.fingerprint)?.page ?? 1)
  // Your place in reflow mode (null = go by the page number instead). While a book is read
  // aloud it's the sentence being read, so you come back to it.
  const [place, setPlace] = useState<Spot | null>(() => savedPlace(getProgress(book.fingerprint)))
  // Records this reading session (created once the PDF has opened)
  const [tracker, setTracker] = useState<SessionTracker | null>(null)
  const [statsOpen, setStatsOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)

  const [goToOpen, setGoToOpen] = useState(false)
  // Goes up by one on every Go to page, so the reflow view lays out again from the new page
  const [jumps, setJumps] = useState(0)

  // Voice commands always start off, and stop when you leave the book
  const [voiceOn, setVoiceOn] = useState(false)
  const [voicePanelOpen, setVoicePanelOpen] = useState(false)
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => getSettings().voice)
  const [reflowBook, setReflowBook] = useState<ReflowBook | null>(null)
  const [preparing, setPreparing] = useState(0)
  const [location, setLocation] = useState<ReflowLocation | null>(null)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Pages read today when last checked, to spot the moment they reach your daily goal
  const pagesToday = useRef<number | null>(null)
  // The same for this week's listening (ms)
  const listenedThisWeek = useRef<number | null>(null)
  // While set, shows a goal-reached banner
  const [goalReached, setGoalReached] = useState<{ title: string; detail: string } | null>(null)

  // Reading aloud ("listening"). It starts off, unless you opened the book to listen to it.
  const [listening, setListening] = useState(listen)
  const [listenSettings, setListenSettings] = useState<ListeningSettings>(
    () => getSettings().listening
  )
  // Set when listening is turned on: once the text and voice are ready, start from your place
  const startReading = useRef(listen)
  // Set by Go to page: the reading-aloud moves to wherever that page turns out to be
  const jumped = useRef(false)

  const total = doc?.numPages ?? 1
  // Scanned PDFs have no text to reflow, so they always show original pages
  const canReflow = reflowBook ? reflowBook.hasText : true
  // Reading aloud always shows reflow text, so the words can be highlighted as they're read
  const mode = (settings.mode === 'reflow' || listening) && canReflow ? 'reflow' : 'original'

  // A short message in the middle of the screen, e.g. "Sepia" or "125%"
  const showFlash = useCallback((message: string) => {
    setFlash(message)
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), 1100)
  }, [])

  // Each word read aloud is highlighted, and your place moves on with each sentence. (Not
  // while Go to page is landing, or the page would be pulled back to the old words.)
  const onSpoken = useCallback((spoken: Spoken) => {
    if (jumped.current) return
    viewRef.current?.follow?.(spoken)
    const sentence = { block: spoken.block, char: spoken.sentence.start }
    setPlace((current) => (samePlace(current, sentence) ? current : sentence))
  }, [])
  const narrator = useNarrator({
    book: listening && reflowBook?.hasText ? reflowBook : null,
    voice: listenSettings.voice,
    rate: listenSettings.rate,
    onSpoken
  })
  const { clock } = narrator
  const reading = narrator.status === 'playing' || narrator.status === 'starting'

  // Open the PDF (and close it again when leaving the reader)
  useEffect(() => {
    let cancelled = false
    let opened: PdfDoc | null = null
    openPdf(book.id)
      .then((loaded) => {
        if (cancelled) {
          closePdf(loaded)
          return
        }
        opened = loaded
        const startPage = Math.min(
          Math.max(1, getProgress(book.fingerprint)?.page ?? 1),
          loaded.numPages
        )
        setDoc(loaded)
        setPage(startPage)
        // Listening time comes from the listening clock, which stops when you pause
        setTracker(new SessionTracker(book, startPage, loaded.numPages, () => clock.now()))
      })
      .catch(() => {
        if (!cancelled) setError('This PDF could not be opened.')
      })
    return () => {
      cancelled = true
      if (opened) closePdf(opened)
    }
  }, [book, clock])

  // Turn the PDF into flowing text the first time reflow mode (or reading aloud) needs it
  useEffect(() => {
    if (!doc || (settings.mode !== 'reflow' && !listening) || reflowBook) return
    let cancelled = false
    getReflowBook(bookKey, doc, (fraction) => {
      if (!cancelled) setPreparing(fraction)
    })
      .then((prepared) => {
        if (cancelled) return
        setReflowBook(prepared)
        if (prepared.hasText) return
        if (listening) {
          setListening(false)
          showFlash('This PDF has no text to read aloud')
        } else {
          showFlash('This PDF has no text to reflow, so showing pages')
        }
      })
      .catch(() => {
        if (cancelled) return
        setReflowBook({ blocks: [], sections: [], totalChars: 1, hasText: false })
        setListening(false)
      })
    return () => {
      cancelled = true
    }
  }, [doc, settings.mode, listening, reflowBook, bookKey, showFlash])

  // Track full screen (it can also be changed with the green button)
  useEffect(() => {
    window.api.isFullscreen().then(setIsFullscreen)
    return window.api.onFullscreenChange(setIsFullscreen)
  }, [])

  // Where you are, as a fraction of the book (by real PDF pages, in both modes)
  const fraction = fractionAt(page, total)

  // Remember settings and progress
  useEffect(() => updateSettings({ reader: settings }), [settings])
  useEffect(() => updateSettings({ voice: voiceSettings }), [voiceSettings])
  useEffect(() => updateSettings({ listening: listenSettings }), [listenSettings])
  useEffect(() => {
    if (!doc) return
    saveProgress(book.fingerprint, {
      page,
      total: doc.numPages,
      block: place?.block,
      char: place?.char,
      percent: fraction,
      lastOpened: Date.now()
    })
  }, [doc, page, place, fraction, book.fingerprint])

  // The PDF pages on screen, for counting pages read: in reflow mode one screen can show text
  // from more than one page
  const screenFirstPage = mode === 'reflow' && location ? location.firstPage : page
  const screenLastPage = mode === 'reflow' && location ? location.lastPage : page

  // Reading and listening are counted separately (see SessionTracker in lib/stats.ts)
  useEffect(() => {
    tracker?.setActivity(listening ? 'listening' : 'reading')
  }, [tracker, listening])

  // Every time the screen changes, count it towards this session (saved as you go)
  useEffect(() => {
    if (!tracker) return
    tracker.turn(screenFirstPage, screenLastPage)
    if (isWorthKeeping(tracker.session)) saveSession(tracker.session)
    // Celebrate if today's pages, or this week's listening, just reached your goal
    const { dailyGoal, weeklyListeningGoal } = getSettings()
    const sessions = getSessions()
    const today = todayTotals(sessions)?.pages ?? 0
    const before = pagesToday.current
    if (dailyGoal !== null && before !== null && before < dailyGoal && today >= dailyGoal) {
      setGoalReached({ title: 'Daily goal reached!', detail: `${today} pages today` })
    }
    pagesToday.current = today
    const heard = weekTotals(sessions, 'listening').activeMs
    const heardBefore = listenedThisWeek.current
    const goalMs = weeklyListeningGoal === null ? null : weeklyListeningGoal * 60_000
    if (goalMs !== null && heardBefore !== null && heardBefore < goalMs && heard >= goalMs) {
      setGoalReached({
        title: 'Weekly listening goal reached!',
        detail: `${formatDuration(heard)} this week`
      })
    }
    listenedThisWeek.current = heard
  }, [tracker, screenFirstPage, screenLastPage, location])

  // The banner goes away by itself
  useEffect(() => {
    if (goalReached === null) return
    const timer = window.setTimeout(() => setGoalReached(null), 4500)
    return () => window.clearTimeout(timer)
  }, [goalReached])

  // Wrap up the session: count the screen you were on, save it, and return it
  const finishSession = useCallback((): ReadingSession | null => {
    if (!tracker) return null
    tracker.finish()
    if (!isWorthKeeping(tracker.session)) return null
    saveSession(tracker.session)
    return { ...tracker.session }
  }, [tracker])

  const close = useCallback(() => {
    const session = finishSession()
    narrator.controls.stop() // straight away, rather than after the closing animation
    onClose(session)
  }, [onClose, finishSession, narrator.controls])

  // Also save the session if the app is closed or reloaded while reading
  useEffect(() => {
    window.addEventListener('beforeunload', finishSession)
    return () => window.removeEventListener('beforeunload', finishSession)
  }, [finishSession])

  const onPageChange = useCallback((newPage: number) => {
    setPage(newPage)
    setPlace(null)
    setLocation(null)
  }, [])

  const onReflowLocation = useCallback(
    (newLocation: ReflowLocation) => {
      setLocation(newLocation)
      const startPage = reflowBook?.blocks[newLocation.block]?.page
      if (startPage) setPage(startPage)
      const top = { block: newLocation.block, char: newLocation.char }
      const moved = newLocation.byUser || jumped.current
      jumped.current = false
      if (!listening) {
        setPlace((current) => (samePlace(current, top) ? current : top))
      } else if (moved) {
        // Turning the page yourself while listening moves the reading-aloud there too
        setPlace(top)
        narrator.controls.moveTo(top)
      }
    },
    [reflowBook, listening, narrator.controls]
  )

  // When listening is turned on, read aloud from your place once the text and voice are ready
  useEffect(() => {
    if (!listening || !startReading.current || narrator.status !== 'ready' || !location) return
    startReading.current = false
    narrator.controls.play(place ?? { block: location.block, char: location.char })
  }, [listening, narrator.status, narrator.controls, location, place])

  // Stop highlighting when reading aloud is turned off
  useEffect(() => {
    if (!listening) viewRef.current?.follow?.(null)
  }, [listening])

  const toggleMode = useCallback(() => {
    if (listening) {
      showFlash('Reading aloud uses reflow text')
      return
    }
    if (settings.mode === 'original' && reflowBook && !reflowBook.hasText) {
      showFlash('This PDF has no text to reflow')
      return
    }
    const newMode = settings.mode === 'reflow' ? 'original' : 'reflow'
    setSettings({ ...settings, mode: newMode })
    showFlash(newMode === 'reflow' ? 'Reflow text' : 'Original pages')
  }, [listening, settings, reflowBook, showFlash])

  const cycleTheme = useCallback(() => {
    const theme = THEMES[(THEMES.indexOf(settings.theme) + 1) % THEMES.length]
    setSettings({ ...settings, theme })
    showFlash(THEME_LABEL[theme])
  }, [settings, showFlash])

  const toggleCrop = useCallback(() => {
    if (mode === 'reflow') return
    setSettings({ ...settings, crop: !settings.crop })
    showFlash(settings.crop ? 'Full page' : 'Margins trimmed')
  }, [mode, settings, showFlash])

  const toggleFit = useCallback(() => {
    if (mode === 'reflow') return
    const fit = settings.fit === 'page' ? 'width' : 'page'
    setSettings({ ...settings, fit, zoom: 1 })
    showFlash(fit === 'width' ? 'Fit to width' : 'Fit to page')
  }, [mode, settings, showFlash])

  // + and − change the text size in reflow mode, and the zoom on original pages
  const resize = useCallback(
    (direction: 1 | -1 | 0) => {
      if (mode === 'reflow') {
        const fontSize =
          direction === 0
            ? DEFAULT_READER_SETTINGS.fontSize
            : stepThrough(FONT_SIZES, settings.fontSize, direction)
        setSettings({ ...settings, fontSize })
        showFlash(`Text size ${fontSize}`)
      } else {
        const zoom = direction === 0 ? 1 : stepThrough(ZOOM_STEPS, settings.zoom, direction)
        setSettings({ ...settings, zoom })
        showFlash(`${Math.round(zoom * 100)}%`)
      }
    },
    [mode, settings, showFlash]
  )

  const toggleFullscreen = useCallback(() => {
    window.api.toggleFullscreen()
  }, [])

  const toggleVoice = useCallback(() => {
    const on = !voiceOn
    setVoiceOn(on)
    if (!on) setVoicePanelOpen(false)
    showFlash(on ? 'Voice commands on' : 'Voice commands off')
  }, [voiceOn, showFlash])

  // --- Reading aloud ---

  const toggleListening = useCallback(() => {
    if (listening) {
      setListening(false)
      showFlash('Stopped reading aloud')
    } else if (reflowBook && !reflowBook.hasText) {
      showFlash('This PDF has no text to read aloud')
    } else {
      startReading.current = true
      setListening(true)
      showFlash('Reading aloud')
    }
  }, [listening, reflowBook, showFlash])

  const playPause = useCallback(() => {
    if (!listening) {
      toggleListening()
    } else if (reading) {
      narrator.controls.pause()
      showFlash('Paused')
    } else if (narrator.status === 'finished') {
      showFlash('That’s the end of the book')
    } else if (narrator.status === 'paused' || narrator.status === 'error') {
      narrator.controls.play()
      showFlash('Reading aloud')
    }
  }, [listening, reading, narrator.status, narrator.controls, toggleListening, showFlash])

  // Saying "read aloud" starts listening, or carries on if it's paused
  const resumeReading = useCallback(() => {
    if (!listening) toggleListening()
    else if (narrator.status === 'paused' || narrator.status === 'error') playPause()
  }, [listening, narrator.status, toggleListening, playPause])

  const pauseReading = useCallback(() => {
    if (reading) playPause()
  }, [reading, playPause])

  // Back or forward about 10 seconds. Skipping forward doesn't count as listening time; going
  // back means you hear that part again, which does.
  const skip = useCallback(
    (seconds: number) => {
      narrator.controls.skip(seconds)
      showFlash(seconds < 0 ? 'Back 10 seconds' : 'Forward 10 seconds')
    },
    [narrator.controls, showFlash]
  )

  const changeRate = useCallback(
    (rate: number) => {
      setListenSettings((current) => ({ ...current, rate }))
      showFlash(`Speed ${rate}×`)
    },
    [showFlash]
  )

  // Jump straight to a page. The pages in between were never on screen, so they don't
  // count as read.
  const goToPage = useCallback(
    (target: number) => {
      setGoToOpen(false)
      setPage(target)
      setPlace(null) // in reflow mode, start from the text on that page
      setLocation(null)
      jumped.current = true
      setJumps((count) => count + 1)
      showFlash(`Page ${target}`)
    },
    [showFlash]
  )
  const closeGoTo = useCallback(() => setGoToOpen(false), [])

  // What each command does in the reader (the keys and voice words live in lib/commands.ts)
  const actions = useMemo<CommandActions>(
    () => ({
      'page.next': () => viewRef.current?.next(),
      'page.prev': () => viewRef.current?.prev(),
      'page.goto': () => setGoToOpen(true),
      'size.bigger': () => resize(1),
      'size.smaller': () => resize(-1),
      'size.reset': () => resize(0),
      'view.mode': toggleMode,
      'view.theme': cycleTheme,
      'view.crop': toggleCrop,
      'view.fit': toggleFit,
      'listen.toggle': toggleListening,
      'listen.playpause': playPause,
      'listen.resume': resumeReading,
      // These only do something while a book is being read aloud
      ...(listening
        ? {
            'listen.back': () => skip(-10),
            'listen.forward': () => skip(10),
            'listen.pause': pauseReading
          }
        : {}),
      'stats.toggle': () => setStatsOpen((open) => !open),
      'book.close': close,
      'voice.toggle': toggleVoice,
      'window.fullscreen': toggleFullscreen,
      'help.toggle': () => setHelpOpen((open) => !open)
    }),
    [
      resize,
      toggleMode,
      cycleTheme,
      toggleCrop,
      toggleFit,
      toggleListening,
      playPause,
      resumeReading,
      listening,
      skip,
      pauseReading,
      close,
      toggleVoice,
      toggleFullscreen
    ]
  )

  // While the controls list is open, ? and Esc just close it (nothing changes behind it)
  const helpActions = useMemo<CommandActions>(
    () => ({
      'help.toggle': () => setHelpOpen(false),
      'book.close': () => setHelpOpen(false)
    }),
    []
  )

  // While Go to page is open, Esc (or saying "library") just closes it
  const goToActions = useMemo<CommandActions>(() => ({ 'book.close': closeGoTo }), [closeGoTo])

  const activeActions = goToOpen ? goToActions : helpOpen ? helpActions : actions
  useCommandKeys(activeActions)

  // Voice runs the same actions as the keys (see lib/voice for how it listens), except while
  // the book is being read aloud
  const voiceActions = useMemo<CommandActions>(() => {
    if (!listening || !reading) return activeActions
    const allowed: CommandActions = {}
    for (const id of VOICE_WHILE_READING_ALOUD) allowed[id] = activeActions[id]
    return allowed
  }, [activeActions, listening, reading])
  const voice = useVoiceCommands({
    enabled: voiceOn,
    noiseFilter: voiceSettings.noiseFilter,
    actions: voiceActions
  })

  // Toolbar buttons run the same commands as the keys
  const runCommand = useCallback((id: CommandId) => actions[id]?.(), [actions])

  // Keep the screen on while you're reading, as turning pages by voice doesn't count
  // as activity to the Mac. If no page has turned for a while (you've wandered off),
  // let it sleep as normal again.
  useEffect(() => {
    window.api.keepScreenOn(true)
    const timer = window.setTimeout(() => window.api.keepScreenOn(false), MAX_TURN_MS)
    return () => window.clearTimeout(timer)
  }, [page, location])
  useEffect(() => {
    return () => {
      window.api.keepScreenOn(false)
    }
  }, [])

  // Show the controls when the mouse moves, hide them when it stops
  useEffect(() => {
    let timer = window.setTimeout(() => setControlsVisible(false), IDLE_MS)
    const onMove = (): void => {
      setControlsVisible(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setControlsVisible(false), IDLE_MS)
    }
    window.addEventListener('mousemove', onMove)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('mousemove', onMove)
    }
  }, [])

  const status =
    mode === 'reflow' && location
      ? `${location.pageInSection} / ${location.pagesInSection} in this ${location.chapter ? 'chapter' : 'section'}`
      : `${page} / ${total}`

  const startBlock =
    reflowBook && reflowBook.blocks.length > 0
      ? Math.min(place?.block ?? blockForPage(reflowBook, page), reflowBook.blocks.length - 1)
      : 0

  return (
    <motion.div
      className={`absolute inset-0 transition-colors duration-300 ${controlsVisible ? '' : 'cursor-none'}`}
      style={{
        backgroundColor: mode === 'reflow' ? REFLOW_COLOURS[settings.theme].background : '#0a0a0a'
      }}
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.35, ease: EASE_OUT }}
    >
      {doc && mode === 'original' && (
        <PageView
          ref={viewRef}
          doc={doc}
          page={page}
          onPageChange={onPageChange}
          settings={settings}
          bookKey={bookKey}
        />
      )}

      {doc && mode === 'reflow' && reflowBook && (
        <ReflowView
          key={`${bookKey}:${jumps}`}
          ref={viewRef}
          book={reflowBook}
          doc={doc}
          startBlock={startBlock}
          startChar={place?.char}
          startPage={place === null ? page : undefined}
          fontSize={settings.fontSize}
          theme={settings.theme}
          roomForControls={listening}
          onLocationChange={onReflowLocation}
        />
      )}

      {doc && mode === 'reflow' && !reflowBook && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-neutral-500">
          <p className="text-sm">Preparing book…</p>
          <div className="h-0.5 w-40 overflow-hidden rounded-full bg-neutral-500/20">
            <div
              className="h-full bg-neutral-500 transition-[width] duration-200"
              style={{ width: `${Math.round(preparing * 100)}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-neutral-400">
          {error}
        </p>
      )}

      <AnimatePresence>
        {flash && (
          <div className="pointer-events-none absolute inset-x-0 top-12 z-[60] flex justify-center">
            <motion.div
              key={flash}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="rounded-full bg-neutral-900/85 px-4 py-1.5 text-sm text-neutral-200 ring-1 ring-white/10 backdrop-blur-md"
            >
              {flash}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {goalReached !== null && (
          <GoalReached
            key="goal"
            title={goalReached.title}
            detail={goalReached.detail}
            colour={getPalette(getSettings().calendarPalette).colour}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {statsOpen && tracker && (
          <SessionPanel
            tracker={tracker}
            page={page}
            total={total}
            secondsLeft={listening ? narrator.controls.secondsLeft : null}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {helpOpen && (
          <ControlsHelp mode={mode} listening={listening} onClose={() => setHelpOpen(false)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {goToOpen && (
          <GoToPage
            firstPage={screenFirstPage}
            lastPage={screenLastPage}
            total={total}
            onGo={goToPage}
            onClose={closeGoTo}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {voiceOn && (
          <VoiceIndicator
            voice={voice}
            controlsVisible={controlsVisible}
            onClick={() => setVoicePanelOpen((open) => !open)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {voiceOn && voicePanelOpen && (
          <VoicePanel
            voice={voice}
            settings={voiceSettings}
            onChangeSettings={setVoiceSettings}
            onClose={() => setVoicePanelOpen(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {listening && !goToOpen && (
          <ListenBar
            key="listen"
            status={narrator.status}
            error={narrator.error}
            note={narrator.note}
            rate={listenSettings.rate}
            visible={controlsVisible || !reading}
            chapter={location?.chapter ?? true}
            secondsLeft={narrator.controls.secondsLeft}
            onPlayPause={playPause}
            onBack={() => skip(-10)}
            onForward={() => skip(10)}
            onRate={changeRate}
            onStop={toggleListening}
            tip={
              narrator.couldBeNatural &&
              listenSettings.naturalVoicesTip &&
              narrator.status !== 'error'
                ? 'Natural voices sound far more lifelike. Download them in Settings → Reading aloud.'
                : null
            }
            onCloseTip={() =>
              setListenSettings((current) => ({ ...current, naturalVoicesTip: false }))
            }
          />
        )}
      </AnimatePresence>

      <motion.button
        type="button"
        onClick={close}
        onMouseDown={(e) => e.preventDefault()}
        animate={{ opacity: controlsVisible ? 1 : 0 }}
        transition={{ duration: 0.25 }}
        className={`app-no-drag absolute top-2 left-20 z-[60] flex items-center gap-1.5 rounded-full bg-neutral-900/85 px-3 py-1 text-sm text-neutral-300 ring-1 ring-white/10 backdrop-blur-md transition-colors hover:text-white ${controlsVisible ? '' : 'pointer-events-none'}`}
      >
        <ArrowLeft size={14} />
        Library
      </motion.button>

      <ReaderToolbar
        visible={controlsVisible || goToOpen}
        mode={mode}
        settings={settings}
        status={status}
        isFullscreen={isFullscreen}
        statsOpen={statsOpen}
        helpOpen={helpOpen}
        voiceOn={voiceOn}
        listening={listening}
        onCommand={runCommand}
      />
    </motion.div>
  )
}
