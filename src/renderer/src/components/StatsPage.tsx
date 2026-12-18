import { useMemo, useState } from 'react'
import { motion } from 'motion/react'
import { BookOpen, Headphones, Target } from 'lucide-react'
import { buildCalendar, type Calendar } from '../lib/calendar'
import { getPalette } from '../lib/palettes'
import { getSettings, updateSettings } from '../lib/settings'
import {
  currentStreak,
  formatDuration,
  longestStreak,
  todayTotals,
  totalsByDay,
  weekTotals,
  type Activity
} from '../lib/stats'
import { getSessions } from '../lib/store'
import GoalCard from './GoalCard'
import { PageLayout, Stat } from './Page'
import ReadingCalendar from './ReadingCalendar'
import PalettePicker from './PalettePicker'
import Swatches from './Swatches'

const days = (n: number): string => `${n} ${n === 1 ? 'day' : 'days'}`

// Whole minutes, for the listening goal: "45 min", "1 h 5 m"
const minutes = (n: number): string => (n < 60 ? `${n} min` : formatDuration(n * 60_000))

const TABS: { id: Activity; label: string; icon: typeof BookOpen }[] = [
  { id: 'reading', label: 'Reading', icon: BookOpen },
  { id: 'listening', label: 'Listening', icon: Headphones }
]

// Switches the page between reading and listening, with one highlight that slides between them
function Tabs({
  value,
  onChange
}: {
  value: Activity
  onChange: (tab: Activity) => void
}): React.JSX.Element {
  return (
    <div role="tablist" className="flex rounded-full bg-white/[0.04] p-1 ring-1 ring-white/5">
      {TABS.map(({ id, label, icon: Icon }) => {
        const active = id === value
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition-colors ${
              active ? 'text-white' : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            {active && (
              <motion.span
                layoutId="stats-tab"
                className="absolute inset-0 rounded-full bg-white/10"
                transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
              />
            )}
            <Icon size={14} className="relative" />
            <span className="relative">{label}</span>
          </button>
        )
      })}
    </div>
  )
}

type Summary = { calendar: Calendar; current: number; longest: number }

// Your reading (or listening) over the last year: headline numbers, a goal and the calendar
export default function StatsPage(): React.JSX.Element {
  const [tab, setTab] = useState<Activity>('reading')

  // Worked out once each time you open the page
  const stats = useMemo(() => {
    const sessions = getSessions()
    const summary = (activity: Activity): Summary => ({
      // Reading days are brighter for more pages, listening days for more time
      calendar: buildCalendar(
        totalsByDay(sessions, activity),
        activity === 'listening' ? (day) => day.activeMs : undefined
      ),
      current: currentStreak(sessions, activity),
      longest: longestStreak(sessions, activity)
    })
    return {
      reading: summary('reading'),
      listening: summary('listening'),
      pagesToday: todayTotals(sessions)?.pages ?? 0,
      minutesThisWeek: Math.floor(weekTotals(sessions, 'listening').activeMs / 60_000)
    }
  }, [])
  const listening = tab === 'listening'
  const { calendar, current, longest } = stats[tab]

  const [goals, setGoals] = useState(() => {
    const { dailyGoal, weeklyListeningGoal } = getSettings()
    return { dailyGoal, weeklyListeningGoal }
  })
  const changeGoals = (change: Partial<typeof goals>): void => {
    setGoals({ ...goals, ...change })
    updateSettings(change)
  }

  const [paletteId, setPaletteId] = useState(() => getSettings().calendarPalette)
  // A colour scheme being tried out in the picker (shown until you press Done or Cancel)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const palette = getPalette(previewId ?? paletteId)

  const choosePalette = (id: string): void => {
    setPaletteId(id)
    updateSettings({ calendarPalette: id })
  }

  let note = 'Brighter squares are days you read more pages.'
  if (listening) {
    note =
      calendar.totals.days === 0
        ? 'Listen to a book read aloud and today will light up.'
        : 'Brighter squares are days you listened for longer.'
  } else if (calendar.totals.days === 0) {
    note = 'Read a few pages and today will light up.'
  }

  return (
    <PageLayout
      title="Stats"
      subtitle={`Your ${listening ? 'listening' : 'reading'} over the last year`}
      wide
      actions={<Tabs value={tab} onChange={setTab} />}
    >
      <div className="mb-8 grid grid-cols-2 gap-6 lg:grid-cols-4">
        {listening ? (
          <>
            <Stat
              value={
                calendar.totals.activeMs > 0 ? formatDuration(calendar.totals.activeMs) : '0 min'
              }
              label="listened in the last year"
            />
            <Stat value={days(calendar.totals.days)} label="with some listening" />
          </>
        ) : (
          <>
            <Stat value={calendar.totals.pages.toLocaleString()} label="pages in the last year" />
            <Stat value={days(calendar.totals.days)} label="with some reading" />
          </>
        )}
        <Stat value={days(current)} label="current streak" />
        <Stat value={days(longest)} label="longest streak" />
      </div>

      {listening ? (
        <GoalCard
          key="listening"
          goal={goals.weeklyListeningGoal}
          done={stats.minutesThisWeek}
          colour={palette.colour}
          icon={Headphones}
          format={minutes}
          text={{
            set: 'Set a weekly listening goal',
            hint: 'Choose how many minutes of listening to aim for each week.',
            name: 'Weekly goal',
            unit: 'minutes a week',
            progress: 'this week',
            placeholder: '120'
          }}
          onChange={(weeklyListeningGoal) => changeGoals({ weeklyListeningGoal })}
        />
      ) : (
        <GoalCard
          key="reading"
          goal={goals.dailyGoal}
          done={stats.pagesToday}
          colour={palette.colour}
          icon={Target}
          text={{
            set: 'Set a daily reading goal',
            hint: 'Choose how many pages to aim for each day.',
            name: 'Daily goal',
            unit: 'pages a day',
            progress: 'pages today',
            placeholder: '50'
          }}
          onChange={(dailyGoal) => changeGoals({ dailyGoal })}
        />
      )}

      <div className="rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/5">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-[11px] font-medium tracking-[0.16em] text-neutral-500 uppercase">
            {listening ? 'Listening calendar' : 'Reading calendar'}
          </h2>
          <PalettePicker value={paletteId} onPreview={setPreviewId} onChange={choosePalette} />
        </div>

        <ReadingCalendar calendar={calendar} palette={palette} listening={listening} />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-500">
          <p>{note}</p>
          <span className="flex items-center gap-2">
            Less
            <Swatches palette={palette} size={10} />
            More
          </span>
        </div>
      </div>
    </PageLayout>
  )
}
