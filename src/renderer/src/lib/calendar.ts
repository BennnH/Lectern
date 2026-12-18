import { dayKey, startOfWeek, type DayTotals } from './stats'

// The reading calendar: a year of days laid out like GitHub's contribution graph.
// Each column is a week (oldest on the left) and each row a day, Monday at the top.

export const WEEKS = 53
// Shades for reading days. 0 is a day with no reading; 1–4 get brighter.
export const LEVELS = 4

export type CalendarDay = {
  key: string // "2026-11-14"
  date: Date
  pages: number
  activeMs: number
  level: number // 0 = no reading, 1–4 = how big a reading day it was
  future: boolean // later this week (not happened yet)
}

export type MonthLabel = { week: number; label: string }

// What makes a day brighter: pages for reading, time for listening
export type Measure = (day: { pages: number; activeMs: number }) => number

const byPages: Measure = (day) => day.pages

export type Calendar = {
  weeks: CalendarDay[][] // weeks[week][day], day 0 = Monday … 6 = Sunday
  months: MonthLabel[] // where each month starts, for the labels along the top
  totals: { pages: number; days: number; activeMs: number }
}

// Turns an amount (pages read, or time listened) into a shade. Each day is ranked against
// your other days, so the brightest quarter are your biggest days. Ranking (rather than
// comparing with your single best day) stops one huge day making every other day look faint.
export function levelScale(amounts: number[]): (amount: number) => number {
  const sorted = amounts.filter((a) => a > 0).sort((a, b) => a - b)
  return (amount) => {
    if (amount <= 0 || sorted.length === 0) return 0
    // How many days had this much or less
    let rank = 0
    while (rank < sorted.length && sorted[rank] <= amount) rank += 1
    return Math.max(1, Math.ceil((LEVELS * rank) / sorted.length))
  }
}

// Builds the last 53 weeks, ending with the current week
export function buildCalendar(
  days: Map<string, DayTotals>,
  measure: Measure = byPages,
  today = new Date()
): Calendar {
  const todayKey = dayKey(today.getTime())
  const cursor = startOfWeek(today)
  cursor.setDate(cursor.getDate() - (WEEKS - 1) * 7)

  // First pass: every day's totals
  const weeks: CalendarDay[][] = []
  for (let week = 0; week < WEEKS; week += 1) {
    const column: CalendarDay[] = []
    for (let day = 0; day < 7; day += 1) {
      const key = dayKey(cursor.getTime())
      const totals = days.get(key)
      column.push({
        key,
        date: new Date(cursor),
        pages: totals?.pages ?? 0,
        activeMs: totals?.activeMs ?? 0,
        // A day you read without finishing a page still counts (like streaks do)
        level: totals ? 1 : 0,
        future: key > todayKey
      })
      cursor.setDate(cursor.getDate() + 1)
    }
    weeks.push(column)
  }

  // Second pass: shades, now that every reading day in view is known
  const shown = weeks.flat().filter((d) => !d.future && d.level > 0)
  const scale = levelScale(shown.map(measure))
  for (const day of shown) day.level = Math.max(1, scale(measure(day)))

  return {
    weeks,
    months: monthLabels(weeks),
    totals: {
      pages: shown.reduce((sum, d) => sum + d.pages, 0),
      days: shown.length,
      activeMs: shown.reduce((sum, d) => sum + d.activeMs, 0)
    }
  }
}

// A label above the week each month starts in (and the first column, if there's room)
function monthLabels(weeks: CalendarDay[][]): MonthLabel[] {
  const name = (date: Date): string => date.toLocaleDateString(undefined, { month: 'short' })
  const labels: MonthLabel[] = []
  weeks.forEach((column, week) => {
    const first = column.find((d) => d.date.getDate() === 1)
    if (first) labels.push({ week, label: name(first.date) })
  })
  if (labels.length === 0 || labels[0].week >= 3) {
    labels.unshift({ week: 0, label: name(weeks[0][0].date) })
  }
  return labels
}
