import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'

// The functions the UI is allowed to call in the main process
const api = {
  platform: process.platform, // 'darwin' on a Mac
  appVersion: () => ipcRenderer.invoke('app:version'),

  listBooks: () => ipcRenderer.invoke('library:list'),
  readBook: (id: string) => ipcRenderer.invoke('library:read', id),
  openLibraryFolder: () => ipcRenderer.invoke('library:open-folder'),
  libraryFolder: () => ipcRenderer.invoke('library:folder'),
  chooseLibraryFolder: () => ipcRenderer.invoke('library:choose-folder'),
  useDefaultLibraryFolder: () => ipcRenderer.invoke('library:use-default-folder'),

  // Files dropped on the Library: main gets where they are on disk, and copies in the PDFs
  addBooks: (files: File[]) =>
    ipcRenderer.invoke(
      'library:add',
      files.map((file) => webUtils.getPathForFile(file))
    ),

  loadData: () => ipcRenderer.invoke('data:load'),
  saveProgress: (bookId: string, progress: BookProgress) =>
    ipcRenderer.invoke('data:save-progress', bookId, progress),
  saveSession: (session: ReadingSession) => ipcRenderer.invoke('data:save-session', session),

  dataLocation: () => ipcRenderer.invoke('data:location'),
  showDataFile: () => ipcRenderer.invoke('data:show-file'),
  exportData: (format: DataExportFormat) => ipcRenderer.invoke('data:export', format),
  clearData: (scope: DataClearScope) => ipcRenderer.invoke('data:clear', scope),
  importData: () => ipcRenderer.invoke('data:import'),

  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (settings: SavedSettings) => ipcRenderer.invoke('settings:save', settings),

  voiceModel: () => ipcRenderer.invoke('voice:model'),
  microphoneAccess: () => ipcRenderer.invoke('voice:microphone-access'),
  kokoroVoices: () => ipcRenderer.invoke('kokoro:voices'),
  downloadKokoro: () => ipcRenderer.invoke('kokoro:download'),
  cancelKokoroDownload: () => ipcRenderer.invoke('kokoro:cancel'),
  removeKokoro: () => ipcRenderer.invoke('kokoro:remove'),
  // Calls back as the natural voices download; returns a function that stops listening
  onKokoroProgress: (callback: (progress: { done: number; total: number }) => void) => {
    const listener = (_event: IpcRendererEvent, progress: { done: number; total: number }): void =>
      callback(progress)
    ipcRenderer.on('kokoro:progress', listener)
    return () => {
      ipcRenderer.removeListener('kokoro:progress', listener)
    }
  },

  keepScreenOn: (on: boolean) => ipcRenderer.invoke('window:keep-screen-on', on),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  isFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  // Calls back whenever full screen changes; returns a function that stops listening
  onFullscreenChange: (callback: (isFullscreen: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, value: boolean): void => callback(value)
    ipcRenderer.on('window:fullscreen-changed', listener)
    return () => {
      ipcRenderer.removeListener('window:fullscreen-changed', listener)
    }
  }
}

// The page gets window.api and nothing else
contextBridge.exposeInMainWorld('api', api)
