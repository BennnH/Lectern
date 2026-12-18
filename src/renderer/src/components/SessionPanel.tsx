import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { fractionAt, formatDuration, pagesPerHour, type SessionTracker } from '../lib/stats'
import { getSessions } from '../lib/store'
import { EASE_OUT } from '../lib/motion'

type Props = {
  tracker: SessionTracker
  page: number
  total: number
  // While the book is being read aloud: how long the reading has left (seconds), or null
  secondsLeft: ((scope: 'section' | 'book') => number | null) | null
}

// A small live panel showing how the current reading session is going (toggle with I)
export default function SessionPanel({
  tracker,
  page,
  total,
  secondsLeft
}: Props): React.JSX.Element {
  // Re-draw every second so the reading time ticks
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const { session } = tracker
  const start = Math.round(fractionAt(session.startPage, total) * 100)
  const now = Math.round(fractionAt(page, total) * 100)
  const gain = now - start
  const readMs = tracker.liveActiveMs()
  const heardMs = tracker.liveListenedMs()
  const listening = tracker.listening
  const progress: [string, string][] = [
    ['Book page', `${page} of ${total}`],
    ['Progress', `${start}% → ${now}%  (${gain >= 0 ? '+' : ''}${gain}%)`]
  ]

  let rows: [string, string][]
  if (!listening && heardMs === 0) {
    // Just reading, as before
    const pace = pagesPerHour(getSessions(), session.bookId)
    rows = [
      ['Reading', formatDuration(readMs)],
      ['Pages', String(session.pagesRead)],
      ...progress,
      ['Pace', pace ? `${Math.round(pace)} pages / hour` : 'Needs ~10 min'],
      ['Book left', pace ? formatDuration(((total - page) / pace) * 3_600_000) : '—']
    ]
  } else {
    rows = []
    if (readMs > 0 || session.pagesRead > 0) {
      rows.push(['Reading', formatDuration(readMs)], ['Pages read', String(session.pagesRead)])
    }
    rows.push(
      ['Listening', formatDuration(heardMs)],
      ['Pages listened', String(session.pagesListened ?? 0)],
      ...progress
    )
    // How long the reading-aloud has left of the book, at the speed it's going now
    const left = listening && secondsLeft ? secondsLeft('book') : null
    rows.push(['Left to listen', left === null ? '—' : formatDuration(left * 1000)])
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.25, ease: EASE_OUT }}
      className="pointer-events-none absolute top-12 right-6 z-[60] w-64 rounded-2xl bg-neutral-900/85 p-4 ring-1 ring-white/10 backdrop-blur-md"
    >
      <p className="mb-3 text-[11px] font-medium tracking-[0.16em] text-neutral-500 uppercase">
        This session
      </p>
      <dl className="space-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-neutral-500">{label}</dt>
            <dd className="text-right text-neutral-100 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </motion.div>
  )
}
