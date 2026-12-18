import { useEffect, useState } from 'react'
import { Check, Download, Volume2 } from 'lucide-react'
import { LISTEN_RATES, getSettings, updateSettings, type ListeningSettings } from '../lib/settings'
import {
  describeVoice,
  loadVoices,
  pickVoice,
  previewVoice,
  readingVoices,
  stopPreview
} from '../lib/listen/voices'
import {
  defaultNaturalVoice,
  describeNaturalVoice,
  findNaturalVoices,
  forgetNaturalVoices,
  naturalVoiceFor,
  naturalVoiceSetting,
  type NaturalVoices
} from '../lib/listen/kokoro/voices'
import { previewNaturalVoice, stopNaturalPreview } from '../lib/listen/kokoro/narrator'
import {
  cancelNaturalVoiceDownload,
  downloadNaturalVoices,
  removeNaturalVoices,
  useNaturalVoiceDownload
} from '../lib/listen/kokoro/download'

const isMac = window.api.platform === 'darwin'
const computer = isMac ? 'Mac' : 'computer'

const SELECT =
  'max-w-64 rounded-lg bg-black/30 px-3 py-1.5 text-sm text-neutral-100 ring-1 ring-white/10 outline-none focus:ring-white/30 disabled:opacity-50'

// The same rounded outline buttons as elsewhere in Settings
const BUTTON =
  'flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-sm text-neutral-300 transition hover:bg-white/5 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent'

// "120 MB"
const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`

// Settings → Reading aloud: the voice and speed books are read in, and the natural voices
export default function ListenOptions(): React.JSX.Element {
  // The same settings as the speed button while listening
  const [listening, setListening] = useState<ListeningSettings>(() => getSettings().listening)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null)
  const [natural, setNatural] = useState<NaturalVoices | null>(null)
  // While a natural voice is loading to be tried (it takes a few seconds the first time)
  const [trying, setTrying] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const download = useNaturalVoiceDownload()

  // The Mac's voices
  useEffect(() => {
    let cancelled = false
    loadVoices().then((found) => {
      if (!cancelled) setVoices(found)
    })
    return () => {
      cancelled = true
      stopPreview()
      stopNaturalPreview()
    }
  }, [])

  // The natural voices, checked again when a download finishes
  useEffect(() => {
    let cancelled = false
    findNaturalVoices().then((found) => {
      if (!cancelled) setNatural(found)
    })
    return () => {
      cancelled = true
    }
  }, [download.status])

  const remove = async (): Promise<void> => {
    setProblem(null)
    await removeNaturalVoices()
    setNatural(await findNaturalVoices())
  }

  const change = (newListening: ListeningSettings): void => {
    setListening(newListening)
    setProblem(null)
    updateSettings({ listening: newListening })
  }

  // A natural voice, unless one of the Mac's voices is chosen (the same rule as when listening)
  const naturals = natural?.ok ? natural.voices : []
  const naturalChosen =
    natural?.ok && (listening.voice === null || listening.voice.startsWith('kokoro:'))
      ? (naturals.find((v) => v.id === naturalVoiceFor(listening.voice)?.id) ??
        defaultNaturalVoice(naturals))
      : null
  const chosen = voices && !naturalChosen ? pickVoice(voices, listening.voice) : null
  const offered = voices ? readingVoices(voices) : []
  // The chosen voice is always in the list, even if it's in another language
  const options = chosen && !offered.includes(chosen) ? [chosen, ...offered] : offered
  const value = naturalChosen ? naturalVoiceSetting(naturalChosen) : (chosen?.voiceURI ?? '')
  const found = voices !== null && natural !== null
  const none = found && naturals.length === 0 && options.length === 0

  const tryIt = (): void => {
    if (naturalChosen && natural?.ok) {
      setTrying(true)
      setProblem(null)
      previewNaturalVoice(natural.base, naturalChosen.id, listening.rate)
        .catch((error: unknown) => {
          setProblem(
            `The voice couldn’t start (${error instanceof Error ? error.message : String(error)}).`
          )
          // In case a file has gone, check again what's there
          forgetNaturalVoices()
          findNaturalVoices().then(setNatural)
        })
        .finally(() => setTrying(false))
    } else {
      previewVoice(chosen, listening.rate)
    }
  }

  // A tip before the privacy note. Without natural voices, the card below offers them, so
  // there's only a tip about the Mac's own voices if this Mac can't run natural ones.
  let hint = ''
  if (natural?.ok) {
    hint = 'The first sentence takes a few seconds while a natural voice loads. '
  } else if (natural?.reason === 'no-gpu') {
    hint = `For a better ${computer} voice, download one marked Premium or Enhanced in System Settings → Accessibility → Spoken Content → System Voice → Manage Voices, then restart Lectern. `
  }

  return (
    <>
      <div className="divide-y divide-white/5 rounded-2xl bg-white/[0.03] ring-1 ring-white/5">
        <div className="flex items-center justify-between gap-4 px-5 py-4">
          <label htmlFor="listen-voice">
            <span className="block text-sm text-neutral-200">Voice</span>
            <span className="block text-xs text-neutral-500">
              {naturals.length > 0
                ? `A natural voice, or one built into your ${computer}.`
                : `One of the voices built into your ${computer}.`}
            </span>
          </label>
          <div className="flex shrink-0 items-center gap-2">
            <select
              id="listen-voice"
              value={value}
              disabled={!found || none}
              onChange={(e) => change({ ...listening, voice: e.target.value })}
              className={SELECT}
            >
              {!found && <option value="">Finding voices…</option>}
              {none && <option value="">No voices found</option>}
              {naturals.length > 0 && (
                <optgroup label="Natural voices">
                  {naturals.map((voice) => (
                    <option key={voice.id} value={naturalVoiceSetting(voice)}>
                      {describeNaturalVoice(voice)}
                    </option>
                  ))}
                </optgroup>
              )}
              {options.length > 0 && (
                <optgroup label={`${isMac ? 'Mac' : 'Computer'} voices`}>
                  {options.map((voice, index) => (
                    <option key={`${voice.voiceURI}-${index}`} value={voice.voiceURI}>
                      {describeVoice(voice)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button
              type="button"
              disabled={(!naturalChosen && !chosen) || trying}
              onClick={tryIt}
              className="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-sm text-neutral-300 transition hover:bg-white/5 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <Volume2 size={14} />
              {trying ? 'Loading…' : 'Try it'}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-5 py-4">
          <label htmlFor="listen-rate">
            <span className="block text-sm text-neutral-200">Speed</span>
            <span className="block text-xs text-neutral-500">
              You can also change it while listening.
            </span>
          </label>
          <select
            id="listen-rate"
            value={listening.rate}
            onChange={(e) => change({ ...listening, rate: Number(e.target.value) })}
            className={SELECT}
          >
            {LISTEN_RATES.map((rate) => (
              <option key={rate} value={rate}>
                {rate === 1 ? 'Normal' : `${rate}×`}
              </option>
            ))}
          </select>
        </div>
      </div>
      {problem && <p className="mt-3 text-xs leading-relaxed text-red-300/90">{problem}</p>}
      <p className="mt-3 text-xs leading-relaxed text-neutral-500">
        {hint}Books are read aloud on this {computer}: what you read is never sent anywhere.
      </p>

      <NaturalVoicesCard natural={natural} onRemove={remove} />
    </>
  )
}

// The natural voices: downloading them (with how it's done), its progress, and removing them
function NaturalVoicesCard({
  natural,
  onRemove
}: {
  natural: NaturalVoices | null
  onRemove: () => Promise<void>
}): React.JSX.Element | null {
  const download = useNaturalVoiceDownload()
  // Remove asks first
  const [removing, setRemoving] = useState<'ask' | 'busy' | null>(null)

  if (natural === null) return null // still checking

  // The card has a description, a button beside it, and sometimes something below
  let details = `Much more lifelike voices, made on this ${computer} by Kokoro, an open speech model. They’re a one-off download of about 340 MB.`
  let action: React.JSX.Element | null = null
  let below: React.JSX.Element | null = null

  if (!natural.ok && natural.reason === 'no-gpu') {
    details = `Much more lifelike voices, made by Kokoro, an open speech model. They need a graphics chip that can run them (with WebGPU), which this ${computer} doesn’t have.`
  } else if (download.status === 'downloading') {
    const fraction = download.total > 0 ? download.done / download.total : 0
    action = (
      <button type="button" onClick={cancelNaturalVoiceDownload} className={BUTTON}>
        Cancel
      </button>
    )
    below = (
      <div className="mt-4 flex items-center gap-3">
        <div
          role="progressbar"
          aria-label="Downloading the natural voices"
          aria-valuenow={Math.round(fraction * 100)}
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10"
        >
          <div
            className="h-full rounded-full bg-emerald-400 transition-[width] duration-200"
            style={{ width: `${fraction * 100}%` }}
          />
        </div>
        <p className="w-32 shrink-0 text-right text-xs text-neutral-400 tabular-nums">
          {download.total > 0
            ? `${megabytes(download.done)} of ${megabytes(download.total)}`
            : 'Starting…'}
        </p>
      </div>
    )
  } else if (natural.ok) {
    details = `${natural.voices.length} voices, made on this ${computer} by Kokoro, an open speech model. Choose one above.`
    if (removing === null) {
      action = (
        <button type="button" onClick={() => setRemoving('ask')} className={BUTTON}>
          Remove…
        </button>
      )
    } else {
      below = (
        <div className="mt-4 flex items-center justify-between gap-4 border-t border-white/5 pt-4">
          <p className="text-xs leading-relaxed text-neutral-400">
            Remove the natural voices? This frees about 345 MB, and books will be read with your{' '}
            {computer}’s own voices. You can download them again at any time.
          </p>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={removing === 'busy'}
              onClick={() => setRemoving(null)}
              className={BUTTON}
            >
              Keep
            </button>
            <button
              type="button"
              disabled={removing === 'busy'}
              onClick={() => {
                setRemoving('busy')
                onRemove().finally(() => setRemoving(null))
              }}
              className="shrink-0 rounded-full border border-red-500/40 px-3 py-1.5 text-sm text-red-300 transition hover:bg-red-500/10 disabled:opacity-40"
            >
              Remove
            </button>
          </div>
        </div>
      )
    }
  } else {
    action = (
      <button type="button" onClick={() => void downloadNaturalVoices()} className={BUTTON}>
        <Download size={14} />
        {download.error ? 'Try again' : 'Download'}
      </button>
    )
  }

  const offerDownload = !natural.ok && natural.reason === 'not-installed'
  return (
    <div className="mt-6 rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-sm text-neutral-200">
            Natural voices
            {natural.ok && (
              <span className="flex items-center gap-1 text-xs text-emerald-400">
                <Check size={13} />
                Downloaded
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-neutral-500">{details}</p>
        </div>
        {action}
      </div>
      {below}
      {download.status === 'idle' && download.error && (
        <p className="mt-3 text-xs leading-relaxed text-red-300/90">
          The download didn’t finish: {download.error}
        </p>
      )}
      {offerDownload && (
        <p className="mt-4 border-t border-white/5 pt-4 text-xs leading-relaxed text-neutral-500">
          Downloading them is the only time Lectern goes online. It fetches the Kokoro model and
          voices from Hugging Face, and pronunciation dictionaries from PyPI. They’re fixed files,
          each checked against a known checksum before it’s used, and they’re data, not programs.
          Nothing about you or your books is sent, and once they’re downloaded, books are read aloud
          offline.
        </p>
      )}
    </div>
  )
}
