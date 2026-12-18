// The voices built into the Mac, for reading books aloud. Lectern uses the browser's speech API,
// which hands the words to macOS to speak: no voice or model is downloaded, and nothing is sent
// anywhere. Better voices can be added in System Settings (see ListenOptions.tsx).

// Whether this computer can read aloud at all
export const canSpeak = 'speechSynthesis' in window

// Voices on this computer only (never one that would send the words over the internet)
function localVoices(): SpeechSynthesisVoice[] {
  return canSpeak ? speechSynthesis.getVoices().filter((voice) => voice.localService) : []
}

// The voices, once macOS has listed them (the list can arrive a moment after the app opens)
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const voices = localVoices()
  if (voices.length > 0 || !canSpeak) return Promise.resolve(voices)
  return new Promise((resolve) => {
    const done = (): void => {
      window.clearTimeout(timer)
      speechSynthesis.removeEventListener('voiceschanged', done)
      resolve(localVoices())
    }
    const timer = window.setTimeout(done, 3000)
    speechSynthesis.addEventListener('voiceschanged', done)
  })
}

// macOS's novelty voices (Bubbles, Zarvox…), which nobody wants to hear a book in
const NOVELTY = new Set([
  'Albert',
  'Bad News',
  'Bahh',
  'Bells',
  'Boing',
  'Bubbles',
  'Cellos',
  'Deranged',
  'Good News',
  'Hysterical',
  'Jester',
  'Organ',
  'Pipe Organ',
  'Superstar',
  'Trinoids',
  'Whisper',
  'Wobble',
  'Zarvox'
])

// "Daniel (English (United Kingdom))" → "Daniel"
const baseName = (voice: SpeechSynthesisVoice): string => voice.name.replace(/\s*\(.*$/, '')

// The language part of a language code: "en-GB" → "en"
const languageOf = (code: string): string => code.toLowerCase().split(/[-_]/)[0]

// Voices worth offering for books in your language (and English): no novelty voices, your own
// language first, then by name
export function readingVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const mine = languageOf(navigator.language)
  return voices
    .filter((voice) => !NOVELTY.has(baseName(voice)))
    .filter((voice) => [mine, 'en'].includes(languageOf(voice.lang)))
    .sort(
      (a, b) => rank(a) - rank(b) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name)
    )
}

// Lower is better: your exact language and region, then your language, then English. The Mac's
// higher quality downloads come first within each.
function rank(voice: SpeechSynthesisVoice): number {
  const lang = voice.lang.toLowerCase().replace('_', '-')
  const mine = navigator.language.toLowerCase()
  let score = lang === mine ? 0 : languageOf(lang) === languageOf(mine) ? 10 : 20
  const label = `${voice.voiceURI} ${voice.name}`
  if (/premium/i.test(label)) score -= 3
  else if (/enhanced/i.test(label)) score -= 2
  if (voice.default) score -= 1
  return score
}

// The voice to read with: the one you chose in Settings, or else the best match for your language
export function pickVoice(
  voices: SpeechSynthesisVoice[],
  chosen: string | null
): SpeechSynthesisVoice | null {
  const yours = chosen ? voices.find((voice) => voice.voiceURI === chosen) : undefined
  return yours ?? readingVoices(voices)[0] ?? voices[0] ?? null
}

const languageNames = new Intl.DisplayNames([navigator.language], { type: 'language' })

// "Daniel · British English"
export function describeVoice(voice: SpeechSynthesisVoice): string {
  let language = voice.lang
  try {
    language = languageNames.of(voice.lang.replace('_', '-')) ?? voice.lang
  } catch {
    // Not a language code Intl knows: show it as it is
  }
  return `${voice.name} · ${language}`
}

// Says a short sentence, for trying voices in Settings
export function previewVoice(voice: SpeechSynthesisVoice | null, rate: number): void {
  if (!canSpeak) return
  speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(
    'This is how your books will sound when Lectern reads them aloud.'
  )
  if (voice) {
    utterance.voice = voice
    utterance.lang = voice.lang
  }
  utterance.rate = rate
  speechSynthesis.speak(utterance)
}

export function stopPreview(): void {
  if (canSpeak) speechSynthesis.cancel()
}
