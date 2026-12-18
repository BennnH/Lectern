import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import Splash from './components/Splash'
import Home from './components/Home'
import Reader from './components/Reader'
import SessionRecap from './components/SessionRecap'
import { getSessions, importOldProgress, loadStore, saveSession } from './lib/store'
import { loadSettings } from './lib/settings'
import { isWorthKeeping } from './lib/stats'
import type { PageId } from './lib/pages'

// Home is the sidebar and its pages; the reader takes over the whole window. `listen` opens the
// book reading it aloud.
type Screen =
  { name: 'splash' } | { name: 'home' } | { name: 'reader'; book: Book; listen: boolean }

const isMac = window.api.platform === 'darwin'

function App(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>({ name: 'splash' })
  const [page, setPage] = useState<PageId>('library')
  const [books, setBooks] = useState<Book[] | null>(null)
  const [folder, setFolder] = useState<LibraryFolder | null>(null)
  // The session to show a recap card for (when you leave the reader)
  const [recap, setRecap] = useState<ReadingSession | null>(null)

  // Lists the PDFs in your library folder
  const refresh = useCallback((): void => {
    Promise.all([window.api.listBooks(), window.api.libraryFolder()])
      .then(([found, where]) => {
        importOldProgress(found)
        setBooks(found)
        setFolder(where)
      })
      .catch(() => setBooks([]))
  }, [])

  // Files dragged onto the window do nothing, except PDFs dropped on the Library page, which
  // handles them first (see Library.tsx). Without this the window would open the file itself.
  useEffect(() => {
    const ignore = (e: DragEvent): void => {
      if (e.defaultPrevented) return // the Library page is taking it
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', ignore)
    window.addEventListener('drop', ignore)
    return () => {
      window.removeEventListener('dragover', ignore)
      window.removeEventListener('drop', ignore)
    }
  }, [])

  // While the splash is showing: load your saved data and settings, then the library.
  // The library is refreshed whenever you come back to the window (e.g. after adding PDFs).
  useEffect(() => {
    Promise.all([loadStore(), loadSettings()])
      .catch(() => undefined)
      .then(() => {
        // If you quit while reading last time, show that session's recap now
        const unseen = getSessions().filter((s) => !s.seen && isWorthKeeping(s))
        if (unseen.length > 0) setRecap(unseen[unseen.length - 1])
        refresh()
      })
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const finishSplash = useCallback(() => {
    setScreen((current) => (current.name === 'splash' ? { name: 'home' } : current))
  }, [])
  const openBook = useCallback(
    (book: Book) => setScreen({ name: 'reader', book, listen: false }),
    []
  )
  const listenToBook = useCallback(
    (book: Book) => setScreen({ name: 'reader', book, listen: true }),
    []
  )
  const closeBook = useCallback((session: ReadingSession | null) => {
    setScreen({ name: 'home' })
    if (session) setRecap(session)
  }, [])

  // Closing the recap marks it (and any older unseen ones) as seen
  const dismissRecap = useCallback(() => {
    for (const session of getSessions()) {
      if (!session.seen) saveSession({ ...session, seen: true })
    }
    setRecap(null)
  }, [])
  const openFolder = useCallback(() => {
    window.api.openLibraryFolder()
  }, [])

  return (
    <div className="relative h-full overflow-hidden">
      {/* macOS: an invisible strip along the top so you can drag the window */}
      {isMac && <div className="app-drag fixed inset-x-0 top-0 z-50 h-10" />}

      <AnimatePresence mode="wait">
        {screen.name === 'splash' && <Splash key="splash" onDone={finishSplash} />}
        {screen.name === 'home' && (
          <Home
            key="home"
            page={page}
            onNavigate={setPage}
            books={books}
            folder={folder}
            onOpenBook={openBook}
            onListenToBook={listenToBook}
            onOpenFolder={openFolder}
            onLibraryChange={refresh}
          />
        )}
        {screen.name === 'reader' && (
          <Reader
            key={`reader-${screen.book.id}`}
            book={screen.book}
            listen={screen.listen}
            onClose={closeBook}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {recap && screen.name === 'home' && (
          <SessionRecap key={recap.id} session={recap} onDone={dismissRecap} />
        )}
      </AnimatePresence>
    </div>
  )
}

export default App
