import { useSyncExternalStore } from 'react'
import { kokoro } from './engine'
import { stopNaturalPreview } from './narrator'
import { forgetNaturalVoices } from './voices'

// Downloading and removing the natural voices, from Settings. The main process does the work
// (see src/main/kokoroDownload.ts); this keeps track of it for the page. A download carries on
// if you leave Settings, so its progress is kept here rather than in the Settings card.

export type DownloadState =
  | { status: 'idle'; error: string | null } // error: why the last download failed
  | { status: 'downloading'; done: number; total: number } // in bytes (total is 0 until known)

let state: DownloadState = { status: 'idle', error: null }
const listeners = new Set<() => void>()

function setState(next: DownloadState): void {
  state = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// The download's progress, for a component (it re-draws as it changes)
export function useNaturalVoiceDownload(): DownloadState {
  return useSyncExternalStore(subscribe, () => state)
}

// Downloads the natural voices. Once they're installed, books are read with them, unless you've
// chosen one of the Mac's voices in Settings.
export async function downloadNaturalVoices(): Promise<void> {
  if (state.status === 'downloading') return
  setState({ status: 'downloading', done: 0, total: 0 })
  const stopListening = window.api.onKokoroProgress(({ done, total }) => {
    if (state.status === 'downloading') setState({ status: 'downloading', done, total })
  })
  let error: string | null = null
  try {
    const result = await window.api.downloadKokoro()
    if (!result.ok && !result.cancelled) error = result.error ?? 'The download didn’t finish.'
  } catch {
    error = 'The download didn’t finish.'
  } finally {
    stopListening()
  }
  forgetNaturalVoices()
  setState({ status: 'idle', error })
}

export function cancelNaturalVoiceDownload(): void {
  void window.api.cancelKokoroDownload()
}

// Deletes the natural voices (they can be downloaded again)
export async function removeNaturalVoices(): Promise<void> {
  stopNaturalPreview()
  kokoro.unload()
  await window.api.removeKokoro()
  forgetNaturalVoices()
}
