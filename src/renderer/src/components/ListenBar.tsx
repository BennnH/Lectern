import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { Pause, Play, RotateCcw, RotateCw, Sparkles, X } from 'lucide-react'
import { shortcut, type CommandId } from '../lib/commands'
import { LISTEN_RATES } from '../lib/settings'
import { formatDuration } from '../lib/stats'
import type { NarratorState } from '../lib/listen/useNarrator'
import { EASE_OUT } from '../lib/motion'

type Props = {
  status: NarratorState['status']
  error: string | null
  note: string | null // what's happening while it starts ("Loading the voice…")
  rate: number
  visible: boolean
  chapter: boolean // whether you're in a chapter (rather than a stretch of a book without headings)
  secondsLeft: (scope: 'section' | 'book') => number | null
  onPlayPause: () => void
  onBack: () => void
  onForward: () => void
  onRate: (rate: number) => void
  onStop: () => void
  tip: string | null // a suggestion shown above the controls, until it's closed
  onCloseTip: () => void
}

// Button tooltip with the command's key, e.g. "Back 10 seconds (,)"
function hint(label: string, id: CommandId): string {
  const key = shortcut(id)
  return key ? `${label} (${key})` : label
}

// A round arrow with "10" in it, like a podcast app's skip buttons
function SkipButton({
  label,
  forward = false,
  onClick
}: {
  label: string
  forward?: boolean
  onClick: () => void
}): React.JSX.Element {
  const Arrow = forward ? RotateCw : RotateCcw
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      // Stops the button keeping keyboard focus, so Space still turns the page
      onMouseDown={(e) => e.preventDefault()}
      className="relative flex h-9 w-9 items-center justify-center rounded-full text-neutral-300 transition-colors hover:bg-white/10 hover:text-white"
    >
      <Arrow size={22} strokeWidth={1.5} />
      <span className="absolute pt-px text-[8px] font-semibold tabular-nums">10</span>
    </button>
  )
}

function Divider(): React.JSX.Element {
  return <div className="mx-1 h-5 w-px bg-white/10" />
}

// The controls shown while a book is read aloud: back and forward 10 seconds, play and pause,
// speed, how long is left of the chapter, and stop. Like the toolbar, they fade away while it's
// reading and you're not moving the mouse, and stay put while it's paused. A tip can sit above
// them (about the natural voices).
export default function ListenBar({
  status,
  error,
  note,
  rate,
  visible,
  chapter,
  secondsLeft,
  onPlayPause,
  onBack,
  onForward,
  onRate,
  onStop,
  tip,
  onCloseTip
}: Props): React.JSX.Element {
  // Re-draw every few seconds so the time left counts down
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!visible) return
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 5000)
    return () => window.clearInterval(timer)
  }, [visible])

  const reading = status === 'playing' || status === 'starting'
  const left = secondsLeft('section')
  let message = ''
  if (status === 'error') message = error ?? 'Reading aloud stopped.'
  else if (status === 'off' || status === 'ready' || status === 'starting') {
    message = note ?? 'Starting…'
  } else if (status === 'finished') message = 'The end of the book'
  else if (left !== null) {
    message = `${formatDuration(left * 1000)} left in this ${chapter ? 'chapter' : 'section'}`
  }

  const nextRate = LISTEN_RATES[(LISTEN_RATES.indexOf(rate) + 1) % LISTEN_RATES.length]
  const PlayIcon = reading ? Pause : Play

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: visible ? 1 : 0, y: visible ? 0 : 8 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.25, ease: EASE_OUT }}
      className={`app-no-drag absolute inset-x-0 bottom-[4.25rem] z-[60] flex flex-col items-center gap-2 ${visible ? '' : 'pointer-events-none'}`}
    >
      {tip && (
        <div className="flex items-center gap-2 rounded-full bg-neutral-900/85 py-1 pr-1 pl-3.5 text-xs text-neutral-300 shadow-xl ring-1 shadow-black/30 ring-white/10 backdrop-blur-md">
          <Sparkles size={13} className="shrink-0 text-emerald-300" />
          <p>{tip}</p>
          <button
            type="button"
            title="Close"
            aria-label="Close tip"
            onClick={onCloseTip}
            onMouseDown={(e) => e.preventDefault()}
            className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-500 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={13} />
          </button>
        </div>
      )}
      <div className="flex items-center gap-1 rounded-full bg-neutral-900/85 py-1.5 pr-2 pl-2 shadow-xl ring-1 shadow-black/30 ring-white/10 backdrop-blur-md">
        <SkipButton label={hint('Back 10 seconds', 'listen.back')} onClick={onBack} />
        <button
          type="button"
          title={hint(reading ? 'Pause' : 'Read aloud', 'listen.playpause')}
          aria-label={reading ? 'Pause' : 'Read aloud'}
          onClick={onPlayPause}
          onMouseDown={(e) => e.preventDefault()}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-neutral-950 transition hover:bg-neutral-200"
        >
          <PlayIcon size={16} fill="currentColor" className={reading ? '' : 'translate-x-px'} />
        </button>
        <SkipButton
          label={hint('Forward 10 seconds', 'listen.forward')}
          forward
          onClick={onForward}
        />

        <Divider />

        <button
          type="button"
          title={`Speed (next: ${nextRate}×)`}
          onClick={() => onRate(nextRate)}
          onMouseDown={(e) => e.preventDefault()}
          className="w-12 rounded-full py-1 text-center text-xs text-neutral-300 tabular-nums transition-colors hover:bg-white/10 hover:text-white"
        >
          {rate}×
        </button>

        <Divider />

        <p
          title={message}
          className={`px-2 text-xs tabular-nums ${
            status === 'error'
              ? 'max-w-72 leading-snug text-red-300'
              : 'max-w-56 truncate text-neutral-400'
          }`}
        >
          {message}
        </p>

        <button
          type="button"
          title={hint('Stop reading aloud', 'listen.toggle')}
          aria-label="Stop reading aloud"
          onClick={onStop}
          onMouseDown={(e) => e.preventDefault()}
          className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X size={15} />
        </button>
      </div>
    </motion.div>
  )
}
