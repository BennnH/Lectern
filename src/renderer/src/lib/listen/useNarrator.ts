import { useEffect, useMemo, useState } from 'react'
import type { ReflowBook } from '../reflow'
import { ListeningClock } from './clock'
import { kokoro } from './kokoro/engine'
import { KokoroNarrator } from './kokoro/narrator'
import {
  defaultNaturalVoice,
  findNaturalVoices,
  naturalVoiceFor,
  type NaturalVoices
} from './kokoro/voices'
import { Narrator, type NarratorStatus, type Spoken } from './narrator'
import type { Spot } from './text'
import { canSpeak, loadVoices, pickVoice } from './voices'

// Reading aloud for the reader: while `book` is set, a narrator is ready to read it with the
// voice and speed from Settings. Turning listening off (book = null) stops it.
//
// There are two kinds of voice. The natural voices (Kokoro) are used when they're installed and
// the Mac can run them, unless you've chosen one of the Mac's own voices in Settings. The Mac's
// voices are the fallback.

export type NarratorControls = {
  play: (from?: Spot) => void
  pause: () => void
  skip: (seconds: number) => void
  moveTo: (spot: Spot) => void
  stop: () => void
  place: () => Spot | null
  secondsLeft: (scope: 'section' | 'book') => number | null
}

export type NarratorState = {
  status: NarratorStatus | 'off'
  error: string | null
  // What's happening while it starts, if it's worth saying ("Loading the voice…")
  note: string | null
  // Reading with a Mac voice only because the natural voices haven't been downloaded (this Mac
  // could run them, and no Mac voice has been chosen in Settings)
  couldBeNatural: boolean
  controls: NarratorControls
  // Listening time while this book has been open (only counts while it's actually reading)
  clock: ListeningClock
}

type Options = {
  book: ReflowBook | null // the book to read aloud, or null when you're not listening
  voice: string | null // the voice chosen in Settings (null for the best match)
  rate: number
  onSpoken: (spoken: Spoken) => void
}

const NO_VOICES =
  'No voices were found. Add one in System Settings → Accessibility → Spoken Content → System Voice.'

type AnyNarrator = Narrator | KokoroNarrator

export function useNarrator({ book, voice, rate, onSpoken }: Options): NarratorState {
  const [clock] = useState(() => new ListeningClock())
  // The Mac's voices and the natural voices, looked up the first time you listen
  const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null)
  const [natural, setNatural] = useState<NaturalVoices | null>(null)
  // The latest status from the narrator (and which narrator it came from)
  const [report, setReport] = useState<{
    narrator: AnyNarrator
    status: NarratorStatus
    error: string | null
  } | null>(null)

  useEffect(() => {
    if (!book || (voices && natural)) return
    let cancelled = false
    Promise.all([loadVoices(), findNaturalVoices()]).then(([found, naturals]) => {
      if (cancelled) return
      setVoices(found)
      setNatural(naturals)
    })
    return () => {
      cancelled = true
    }
  }, [book, voices, natural])

  // A natural voice, unless one of the Mac's voices is chosen (a chosen natural voice that isn't
  // installed is swapped for the default one)
  const naturalVoice =
    natural?.ok && (voice === null || voice.startsWith('kokoro:'))
      ? (natural.voices.find((v) => v.id === naturalVoiceFor(voice)?.id) ??
        defaultNaturalVoice(natural.voices))
      : null
  const base = natural?.ok ? natural.base : null
  const kind = natural === null ? null : naturalVoice && base ? 'natural' : 'system'
  const usable = canSpeak && voices !== null && voices.length > 0

  // One narrator for as long as you're listening to this book (and with the same kind of voice)
  const narrator = useMemo<AnyNarrator | null>(() => {
    if (!book) return null
    if (kind === 'natural' && base) return new KokoroNarrator(book, clock, base)
    if (kind === 'system' && usable) return new Narrator(book, clock)
    return null
  }, [book, kind, base, usable, clock])

  // It reports its status and each word it reads (always to the latest onSpoken)
  useEffect(() => {
    narrator?.setEvents({
      onStatus: (status, error) => setReport({ narrator, status, error: error ?? null }),
      onSpoken
    })
  }, [narrator, onSpoken])

  useEffect(() => {
    return () => narrator?.dispose()
  }, [narrator])

  const naturalId = naturalVoice?.id ?? null
  useEffect(() => {
    if (narrator instanceof KokoroNarrator && naturalId) narrator.setVoice(naturalId)
    else if (narrator instanceof Narrator && voices) narrator.setVoice(pickVoice(voices, voice))
  }, [narrator, naturalId, voices, voice])

  useEffect(() => {
    narrator?.setRate(rate)
  }, [narrator, rate])

  const controls = useMemo<NarratorControls>(
    () => ({
      play: (from) => narrator?.play(from),
      pause: () => narrator?.pause(),
      skip: (seconds) => narrator?.skip(seconds),
      moveTo: (spot) => narrator?.moveTo(spot),
      stop: () => narrator?.dispose(),
      place: () => narrator?.place() ?? null,
      secondsLeft: (scope) => narrator?.secondsLeft(scope) ?? null
    }),
    [narrator]
  )

  let status: NarratorState['status'] = 'off'
  let error: string | null = null
  if (book && kind === 'system' && !usable) {
    status = 'error'
    error = NO_VOICES
  } else if (narrator) {
    const mine = report?.narrator === narrator ? report : null
    status = mine?.status ?? 'ready'
    error = mine?.error ?? null
  } else if (book) {
    status = 'starting' // still looking for voices
  }
  // The natural voice takes a few seconds to load the first time
  const note =
    status === 'starting' && narrator instanceof KokoroNarrator && !kokoro.loaded
      ? 'Loading the voice…'
      : null

  const couldBeNatural =
    kind === 'system' &&
    (voice === null || voice.startsWith('kokoro:')) &&
    natural?.ok === false &&
    natural.reason === 'not-installed'

  return { status, error, note, couldBeNatural, controls, clock }
}
