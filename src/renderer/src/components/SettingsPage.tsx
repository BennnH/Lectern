import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import { ArrowUpRight, ScrollText } from 'lucide-react'
import { shortcut } from '../lib/commands'
import appIcon from '../../../../resources/icon.png'
import LibrarySettings from './LibrarySettings'
import LicencesDialog from './LicencesDialog'
import ListenOptions from './ListenOptions'
import ShortcutSettings from './ShortcutSettings'
import VoiceOptions from './VoiceOptions'
import { PageLayout, Section } from './Page'

const isMac = window.api.platform === 'darwin'

const GITHUB_URL = 'https://github.com/BennnH/Lectern'

// The same rounded outline buttons as on the Data page
const BUTTON =
  'flex items-center gap-2 rounded-full border border-white/10 px-4 py-1.5 text-sm text-neutral-300 transition hover:bg-white/5 hover:text-white'

// Your preferences, and information about Lectern
export default function SettingsPage({
  onLibraryChange
}: {
  onLibraryChange: () => void // after choosing another library folder
}): React.JSX.Element {
  const [version, setVersion] = useState('')
  const voiceKey = shortcut('voice.toggle') // null if you've removed its keys
  const listenKey = shortcut('listen.toggle')
  const [showLicences, setShowLicences] = useState(false)

  useEffect(() => {
    window.api.appVersion().then(setVersion)
  }, [])

  return (
    <PageLayout title="Settings">
      <Section
        title="Library"
        description="The folder Lectern shows your PDFs from. Only PDFs directly inside it are shown, not ones in folders within it."
      >
        <LibrarySettings onChange={onLibraryChange} />
      </Section>

      <Section
        title="Voice"
        description={`Turn on voice commands in a book with ${voiceKey ? `${voiceKey} or ` : ''}the mic button, then say these words on their own.`}
      >
        <VoiceOptions />
      </Section>

      <Section
        title="Reading aloud"
        description={`Lectern can read your books aloud, highlighting each word and turning the pages as it goes. Start it in a book with ${listenKey ? `${listenKey} or ` : ''}the headphones button, or from the headphones on a book's cover.`}
      >
        <ListenOptions />
      </Section>

      <Section
        title="Keyboard shortcuts"
        description="The keys you use while reading. Page-turner remotes and foot pedals usually send the arrow keys, Page Up and Down or Space, which already work. If yours sends something else, add it here."
      >
        <ShortcutSettings />
      </Section>

      <Section title="About">
        <div className="rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/5">
          <div className="flex items-center gap-4">
            <img src={appIcon} alt="" className="-m-1.5 h-16 w-16" />
            <div>
              <p className="font-serif text-xl tracking-tight text-neutral-100">Lectern</p>
              <p className="text-sm text-neutral-500 tabular-nums">
                {version && `Version ${version}`}
              </p>
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-neutral-400">
            A PDF reader with offline voice commands for hands-free reading, plus reading stats.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-white/5 pt-4">
            {/* Opens in your browser (see setWindowOpenHandler in src/main/index.ts) */}
            <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={BUTTON}>
              <ArrowUpRight size={15} />
              GitHub
            </a>
            <button type="button" onClick={() => setShowLicences(true)} className={BUTTON}>
              <ScrollText size={15} />
              Open-source licences
            </button>
            <p className="ml-auto text-xs text-neutral-500">© 2026 Ben Hardy · MIT licence</p>
          </div>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-neutral-500">
          Lectern works offline. Your books, reading data and voice never leave this{' '}
          {isMac ? 'Mac' : 'computer'}. The only time it goes online is if you download the natural
          voices, under Reading aloud.
        </p>
      </Section>

      {/* Drawn at the top level of the page, so it covers the whole window */}
      {createPortal(
        <AnimatePresence>
          {showLicences && <LicencesDialog key="licences" onClose={() => setShowLicences(false)} />}
        </AnimatePresence>,
        document.body
      )}
    </PageLayout>
  )
}
