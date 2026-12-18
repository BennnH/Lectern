// Numbers written as the words you'd say: "1984" → "nineteen eighty-four", "21st" → "twenty-first",
// "£3.50" → "three pounds and fifty pence". pronounce.ts then looks the words up like any others.
// British English puts "and" in big numbers ("a hundred and five"); American English doesn't.

// prettier-ignore
const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const SCALES: [number, string][] = [
  [1e12, 'trillion'],
  [1e9, 'billion'],
  [1e6, 'million'],
  [1e3, 'thousand']
]

// 1 to 999
function underThousand(n: number, british: boolean): string {
  const words: string[] = []
  if (n >= 100) words.push(`${ONES[Math.floor(n / 100)]} hundred`)
  const rest = n % 100
  if (rest > 0) {
    if (words.length > 0 && british) words.push('and')
    const tens = TENS[Math.floor(rest / 10)]
    words.push(rest < 20 ? ONES[rest] : rest % 10 ? `${tens}-${ONES[rest % 10]}` : tens)
  }
  return words.join(' ')
}

// "0 4 7" → "zero four seven"
export function digits(text: string): string {
  return [...text]
    .filter((c) => c >= '0' && c <= '9')
    .map((c) => ONES[Number(c)])
    .join(' ')
}

export function cardinal(n: number, british: boolean): string {
  if (!Number.isFinite(n)) return ''
  if (n < 0) return `minus ${cardinal(-n, british)}`
  n = Math.floor(n)
  if (n === 0) return 'zero'
  if (n >= 1e15) return digits(String(n)) // too big to say: one digit at a time
  const parts: string[] = []
  let rest = n
  for (const [size, name] of SCALES) {
    if (rest >= size) {
      parts.push(`${underThousand(Math.floor(rest / size), british)} ${name}`)
      rest %= size
    }
  }
  if (rest > 0) {
    // "one thousand and five", but "one thousand, two hundred and five"
    const and = british && parts.length > 0 && rest < 100 ? 'and ' : ''
    parts.push(and + underThousand(rest, british))
  }
  return parts.join(' ')
}

const IRREGULAR_ORDINALS: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth'
}

// 21 → "twenty-first"
export function ordinal(n: number, british: boolean): string {
  return cardinal(n, british).replace(/[a-z]+$/, (last) => {
    if (IRREGULAR_ORDINALS[last]) return IRREGULAR_ORDINALS[last]
    return last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`
  })
}

// How years are read: 1984 → "nineteen eighty-four", 1905 → "nineteen oh five",
// 1900 → "nineteen hundred", 2005 → "two thousand and five", 2026 → "twenty twenty-six"
export function year(n: number, british: boolean): string {
  const high = Math.floor(n / 100)
  const low = n % 100
  if (high === 0 || (high % 10 === 0 && low < 10) || high >= 100) return cardinal(n, british)
  const first = cardinal(high, british)
  if (low === 0) return `${first} hundred`
  if (low < 10) return `${first} oh ${ONES[low]}`
  return `${first} ${cardinal(low, british)}`
}

// "3.14" → "three point one four", ".5" → "point five"
export function decimal(text: string, british: boolean): string {
  const [whole, fraction = ''] = text.replace(/,/g, '').split('.')
  const start = whole ? `${cardinal(Number(whole), british)} ` : ''
  return `${start}point ${digits(fraction)}`.trim()
}

// "10:30" → "ten thirty", "9:05" → "nine oh five", "6:00" → "six o'clock"
export function time(hours: number, minutes: number, british: boolean): string {
  const hour = cardinal(hours, british)
  if (minutes === 0) return `${hour} o'clock`
  if (minutes < 10) return `${hour} oh ${ONES[minutes]}`
  return `${hour} ${cardinal(minutes, british)}`
}

const CURRENCIES: Record<string, { one: string; many: string; small: string; smalls: string }> = {
  '£': { one: 'pound', many: 'pounds', small: 'penny', smalls: 'pence' },
  $: { one: 'dollar', many: 'dollars', small: 'cent', smalls: 'cents' },
  '€': { one: 'euro', many: 'euros', small: 'cent', smalls: 'cents' }
}

// "£3.50" → "three pounds and fifty pence". Null if the amount doesn't look like money (say
// "£3.14159"), so it's read as a plain number instead.
export function money(symbol: string, amount: string, british: boolean): string | null {
  const names = CURRENCIES[symbol]
  if (!names) return null
  const [whole = '', part = ''] = amount.replace(/,/g, '').split('.')
  if (part.length > 2) return null
  const units = Number(whole || 0)
  const small = part ? Number(part.padEnd(2, '0')) : 0
  const said: string[] = []
  if (units > 0 || small === 0) {
    said.push(`${cardinal(units, british)} ${units === 1 ? names.one : names.many}`)
  }
  if (small > 0)
    said.push(`${cardinal(small, british)} ${small === 1 ? names.small : names.smalls}`)
  return said.join(' and ')
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }

// "XIV" → 14. Null if it isn't a properly written Roman numeral.
export function roman(text: string): number | null {
  if (!/^[IVXLCDM]+$/.test(text)) return null
  let total = 0
  for (let i = 0; i < text.length; i += 1) {
    const value = ROMAN[text[i]]
    const next = ROMAN[text[i + 1]] ?? 0
    total += value < next ? -value : value
  }
  // Only accept the standard way of writing it (so "IIII" or "VX" aren't numbers)
  return total > 0 && total < 4000 && toRoman(total) === text ? total : null
}

function toRoman(n: number): string {
  // prettier-ignore
  const table: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
  ]
  let text = ''
  for (const [value, letters] of table) {
    while (n >= value) {
      text += letters
      n -= value
    }
  }
  return text
}
