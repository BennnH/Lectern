// The natural voices: Kokoro's English voices, which you can download in Settings (see
// src/main/kokoroDownload.ts). Grades are Kokoro's own, from how much and how good the
// recordings each voice was trained on were. Emma and Heart are the best British and American
// voices.

export type NaturalVoice = {
  id: string // Kokoro's name for it, e.g. 'bf_emma'
  name: string
  british: boolean
  grade: string
}

export const NATURAL_VOICES: NaturalVoice[] = [
  { id: 'bf_emma', name: 'Emma', british: true, grade: 'B-' },
  { id: 'bf_isabella', name: 'Isabella', british: true, grade: 'C' },
  { id: 'bm_george', name: 'George', british: true, grade: 'C' },
  { id: 'bm_fable', name: 'Fable', british: true, grade: 'C' },
  { id: 'af_heart', name: 'Heart', british: false, grade: 'A' },
  { id: 'af_bella', name: 'Bella', british: false, grade: 'A-' },
  { id: 'af_nicole', name: 'Nicole', british: false, grade: 'B-' },
  { id: 'af_aoede', name: 'Aoede', british: false, grade: 'C+' },
  { id: 'af_kore', name: 'Kore', british: false, grade: 'C+' },
  { id: 'af_sarah', name: 'Sarah', british: false, grade: 'C+' },
  { id: 'am_michael', name: 'Michael', british: false, grade: 'C+' },
  { id: 'am_fenrir', name: 'Fenrir', british: false, grade: 'C+' },
  { id: 'am_puck', name: 'Puck', british: false, grade: 'C+' }
]

// In Settings, a natural voice is saved as "kokoro:bf_emma", so it can't be mistaken for one of
// the Mac's voices
const PREFIX = 'kokoro:'

export const naturalVoiceSetting = (voice: NaturalVoice): string => PREFIX + voice.id

export function naturalVoiceFor(setting: string | null): NaturalVoice | null {
  if (!setting?.startsWith(PREFIX)) return null
  return NATURAL_VOICES.find((voice) => PREFIX + voice.id === setting) ?? null
}

// "Emma · British English"
export function describeNaturalVoice(voice: NaturalVoice): string {
  return `${voice.name} · ${voice.british ? 'British' : 'American'} English`
}

// What this computer has: the natural voices, if it can run them and they're downloaded
export type NaturalVoices =
  | { ok: true; base: string; voices: NaturalVoice[] }
  | { ok: false; reason: 'no-gpu' | 'not-installed' }

let checked: Promise<NaturalVoices> | null = null

// Checked once (until they're downloaded or removed): whether the Mac's graphics chip can run
// the model (WebGPU; without one, the natural voices would be far too slow), and whether
// they've been downloaded
export function findNaturalVoices(): Promise<NaturalVoices> {
  checked ??= (async (): Promise<NaturalVoices> => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
    const adapter = await gpu?.requestAdapter().catch(() => null)
    if (!adapter) return { ok: false, reason: 'no-gpu' }
    const installed = await window.api.kokoroVoices()
    const voices = NATURAL_VOICES.filter((voice) => installed.voices.includes(voice.id))
    if (voices.length === 0) return { ok: false, reason: 'not-installed' }
    return { ok: true, base: installed.base, voices }
  })().catch(() => ({ ok: false, reason: 'not-installed' }) as const)
  return checked
}

// After the natural voices are downloaded or removed, so the next check sees it
export function forgetNaturalVoices(): void {
  checked = null
}

// The natural voice to use when none is chosen: Emma for British English, otherwise Heart
export function defaultNaturalVoice(voices: NaturalVoice[]): NaturalVoice | null {
  const british = /-(GB|IE|AU|NZ|ZA|IN)$/i.test(navigator.language)
  const preferred = british ? 'bf_emma' : 'af_heart'
  return voices.find((voice) => voice.id === preferred) ?? voices[0] ?? null
}
