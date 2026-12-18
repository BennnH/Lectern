import { britishSounds, soundOutWord } from './letters'
import { cardinal, decimal, money, ordinal, roman, time, year } from './numbers'

// Turns text into the sounds Kokoro reads (written in its own phonetic alphabet), and notes where
// each word's sounds are, so they can be lined up with the audio to highlight words as they're
// read.
//
// It follows misaki, Kokoro's own text-to-sounds tool (by hexgrad, Apache licence), and uses its
// British and American pronunciation dictionaries: the same rules for word endings ("-s", "-ed",
// "-ing"), little words ("the" before a vowel), capitals and numbers. Two differences: misaki uses
// a grammar parser to tell "I read" (now) from "I read" (yesterday); this makes a simpler guess
// from the word before. And words the dictionaries don't have are sounded out from their spelling
// (letters.ts) rather than with eSpeak.

// A dictionary entry: the sounds, or for a word that's said differently depending on how it's used
// ("read", "close", "live"), the sounds for each use (keys like VERB, NOUN, VBD for the past tense)
export type Entry = string | Record<string, string | null>

export type Lexicon = {
  british: boolean
  gold: Map<string, Entry> // the main dictionary
  silver: Map<string, Entry> // more words, checked less carefully
}

// The sounds for a stretch of text: `sounds` is what the model reads, and each word says which
// characters of the text it covers (start, end) and which characters of `sounds` are its (from, to)
export type WordSounds = { start: number; end: number; from: number; to: number }
export type Phonemized = { sounds: string; words: WordSounds[] }

const PRIMARY = 'ˈ'
const SECONDARY = 'ˌ'
const VOWELS = new Set('AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ')
const CONSONANTS = new Set('bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ')
const DIPHTHONGS = new Set('AIOQWYʤʧ')
// Vowels after which an American "t" sounds like a soft "d" ("butter")
const US_TAUS = new Set('AIOWYiuæɑəɛɪɹʊʌ')
const SYMBOLS: Record<string, string> = { '%': 'percent', '&': 'and', '+': 'plus', '@': 'at' }

// --- Building the dictionaries ---

const capitalise = (word: string): string =>
  word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()

// Adds "Word" for every "word" and "word" for every "Word", so capitals don't stop a match
function grow(words: Record<string, Entry>): Map<string, Entry> {
  const grown = new Map<string, Entry>()
  for (const [key, value] of Object.entries(words)) {
    if (key.length < 2) continue
    if (key === key.toLowerCase()) {
      if (key !== capitalise(key)) grown.set(capitalise(key), value)
    } else if (key === capitalise(key)) {
      grown.set(key.toLowerCase(), value)
    }
  }
  for (const [key, value] of Object.entries(words)) grown.set(key, value)
  return grown
}

export function makeLexicon(
  gold: Record<string, Entry>,
  silver: Record<string, Entry>,
  british: boolean
): Lexicon {
  return { british, gold: grow(gold), silver: grow(silver) }
}

// --- Stress ---

const hasVowel = (sounds: string): boolean => [...sounds].some((c) => VOWELS.has(c))
const hasStress = (sounds: string): boolean =>
  sounds.includes(PRIMARY) || sounds.includes(SECONDARY)

// Moves each stress mark to just before the vowel it belongs to
function restress(sounds: string): string {
  const chars = [...sounds].map((c, i) => ({ c, at: i }))
  for (const item of chars) {
    if (item.c !== PRIMARY && item.c !== SECONDARY) continue
    const vowel = chars.findIndex((x, k) => k >= item.at && VOWELS.has(x.c))
    if (vowel >= 0) item.at = vowel - 0.5
  }
  return chars
    .sort((a, b) => a.at - b.at)
    .map((x) => x.c)
    .join('')
}

// Changes how strongly a word is stressed: below -1 takes all stress off, -1 makes it secondary,
// 0 to 1 gives it at least secondary stress, above 1 primary (used for capitals and SHOUTING)
function applyStress(sounds: string | null, stress: number | null): string | null {
  if (sounds === null || stress === null) return sounds
  if (stress < -1) return sounds.replaceAll(PRIMARY, '').replaceAll(SECONDARY, '')
  if (stress === -1 || ((stress === 0 || stress === -0.5) && sounds.includes(PRIMARY))) {
    return sounds.replaceAll(SECONDARY, '').replaceAll(PRIMARY, SECONDARY)
  }
  if ((stress === 0 || stress === 0.5 || stress === 1) && !hasStress(sounds)) {
    return hasVowel(sounds) ? restress(SECONDARY + sounds) : sounds
  }
  if (stress >= 1 && !sounds.includes(PRIMARY) && sounds.includes(SECONDARY)) {
    return sounds.replaceAll(SECONDARY, PRIMARY)
  }
  if (stress > 1 && !hasStress(sounds)) {
    return hasVowel(sounds) ? restress(PRIMARY + sounds) : sounds
  }
  return sounds
}

const stressWeight = (sounds: string): number =>
  [...sounds].reduce((sum, c) => sum + (DIPHTHONGS.has(c) ? 2 : 1), 0)

// --- Looking words up ---

// What comes after a word, which changes how some words are said ("the apple", "to eat")
type Context = { futureVowel: boolean | null; futureTo: boolean }

function parentTag(tag: string | null): string | null {
  if (tag === null) return null
  if (tag.startsWith('VB')) return 'VERB'
  if (tag.startsWith('NN')) return 'NOUN'
  if (tag.startsWith('ADV') || tag.startsWith('RB')) return 'ADV'
  if (tag.startsWith('ADJ') || tag.startsWith('JJ')) return 'ADJ'
  return tag
}

// Spells out letters: "BBC" → "bˌiːbˌiːsˈiː"
function spell(word: string, lex: Lexicon): string | null {
  const letters = [...word].filter((c) => /\p{L}/u.test(c))
  const parts = letters.map((c) => lex.gold.get(c.toUpperCase()))
  if (parts.length === 0 || parts.some((part) => typeof part !== 'string')) return null
  const sounds = applyStress(parts.join(''), 0) ?? ''
  const last = sounds.lastIndexOf(SECONDARY)
  return last < 0 ? sounds : sounds.slice(0, last) + PRIMARY + sounds.slice(last + 1)
}

function isKnown(word: string, lex: Lexicon): boolean {
  if (lex.gold.has(word) || SYMBOLS[word] || lex.silver.has(word)) return true
  if (!/^[A-Za-z]+$/.test(word)) return false
  if (word.length === 1) return true
  if (word === word.toUpperCase() && lex.gold.has(word.toLowerCase())) return true
  return word.slice(1) === word.slice(1).toUpperCase()
}

function lookup(
  word: string,
  tag: string | null,
  stress: number | null,
  ctx: Context | null,
  lex: Lexicon
): string | null {
  let isName = false
  if (word === word.toUpperCase() && !lex.gold.has(word)) {
    word = word.toLowerCase()
    isName = tag === 'NNP'
  }
  let entry = lex.gold.get(word)
  if (entry === undefined && !isName) entry = lex.silver.get(word)
  let sounds: string | null = null
  if (typeof entry === 'string') {
    sounds = entry
  } else if (entry) {
    let use = tag
    if (ctx && ctx.futureVowel === null && 'None' in entry) use = 'None'
    else if (use === null || !(use in entry)) use = parentTag(use)
    sounds = use !== null && use in entry ? entry[use] : (entry.DEFAULT ?? null)
  }
  if (sounds === null || (isName && !sounds.includes(PRIMARY))) {
    const spelt = spell(word, lex)
    if (spelt !== null) return spelt
  }
  return applyStress(sounds, stress)
}

// Word endings, added to the sounds of the word without them

function addS(lex: Lexicon, stem: string | null): string | null {
  if (!stem) return null
  const last = stem[stem.length - 1]
  if ('ptkfθ'.includes(last)) return `${stem}s`
  if ('szʃʒʧʤ'.includes(last)) return `${stem}${lex.british ? 'ɪ' : 'ᵻ'}z`
  return `${stem}z`
}

function stemS(
  word: string,
  tag: string | null,
  stress: number | null,
  ctx: Context,
  lex: Lexicon
): string | null {
  if (word.length < 3 || !word.endsWith('s')) return null
  let stem: string
  if (!word.endsWith('ss') && isKnown(word.slice(0, -1), lex)) {
    stem = word.slice(0, -1)
  } else if (
    (word.endsWith("'s") || (word.length > 4 && word.endsWith('es') && !word.endsWith('ies'))) &&
    isKnown(word.slice(0, -2), lex)
  ) {
    stem = word.slice(0, -2)
  } else if (word.length > 4 && word.endsWith('ies') && isKnown(`${word.slice(0, -3)}y`, lex)) {
    stem = `${word.slice(0, -3)}y`
  } else {
    return null
  }
  return addS(lex, lookup(stem, tag, stress, ctx, lex))
}

function addEd(lex: Lexicon, stem: string | null): string | null {
  if (!stem) return null
  const last = stem[stem.length - 1]
  if ('pkfθʃsʧ'.includes(last)) return `${stem}t`
  if (last === 'd') return `${stem}${lex.british ? 'ɪ' : 'ᵻ'}d`
  if (last !== 't') return `${stem}d`
  if (lex.british || stem.length < 2) return `${stem}ɪd`
  if (US_TAUS.has(stem[stem.length - 2])) return `${stem.slice(0, -1)}ɾᵻd`
  return `${stem}ᵻd`
}

function stemEd(
  word: string,
  tag: string | null,
  stress: number | null,
  ctx: Context,
  lex: Lexicon
): string | null {
  if (word.length < 4 || !word.endsWith('d')) return null
  let stem: string
  if (!word.endsWith('dd') && isKnown(word.slice(0, -1), lex)) {
    stem = word.slice(0, -1)
  } else if (
    word.length > 4 &&
    word.endsWith('ed') &&
    !word.endsWith('eed') &&
    isKnown(word.slice(0, -2), lex)
  ) {
    stem = word.slice(0, -2)
  } else {
    return null
  }
  return addEd(lex, lookup(stem, tag, stress, ctx, lex))
}

function addIng(lex: Lexicon, stem: string | null): string | null {
  if (!stem) return null
  const last = stem[stem.length - 1]
  if (lex.british) {
    if (last === 'ə' || last === 'ː') return null
  } else if (stem.length > 1 && last === 't' && US_TAUS.has(stem[stem.length - 2])) {
    return `${stem.slice(0, -1)}ɾɪŋ`
  }
  return `${stem}ɪŋ`
}

function stemIng(
  word: string,
  tag: string | null,
  stress: number | null,
  ctx: Context,
  lex: Lexicon
): string | null {
  if (word.length < 5 || !word.endsWith('ing')) return null
  let stem: string
  if (word.length > 5 && isKnown(word.slice(0, -3), lex)) {
    stem = word.slice(0, -3)
  } else if (isKnown(`${word.slice(0, -3)}e`, lex)) {
    stem = `${word.slice(0, -3)}e`
  } else if (
    word.length > 5 &&
    /([bcdgklmnprstvxz])\1ing$|cking$/.test(word) &&
    isKnown(word.slice(0, -4), lex)
  ) {
    stem = word.slice(0, -4)
  } else {
    return null
  }
  return addIng(lex, lookup(stem, tag, stress, ctx, lex))
}

// Little words whose sound depends on what comes next, and a few others
function specialCase(
  word: string,
  tag: string | null,
  stress: number | null,
  ctx: Context,
  lex: Lexicon
): string | null | undefined {
  if (SYMBOLS[word]) return lookup(SYMBOLS[word], null, null, ctx, lex)
  // Initials such as "U.S."
  const bare = word.replace(/^\.+|\.+$/g, '')
  if (bare.includes('.') && /^\p{L}+$/u.test(word.replaceAll('.', ''))) {
    if (Math.max(...word.split('.').map((part) => part.length)) < 3) return spell(word, lex)
  }
  if (word === 'a' || word === 'A') return tag === 'DT' ? 'ɐ' : 'ˈA'
  if (word === 'am' || word === 'Am' || word === 'AM') {
    if (ctx.futureVowel === null || word !== 'am' || (stress !== null && stress > 0)) {
      return typeof lex.gold.get('am') === 'string' ? (lex.gold.get('am') as string) : null
    }
    return 'ɐm'
  }
  if (word === 'an' || word === 'An' || word === 'AN') return 'ɐn'
  if (word === 'I' && tag === 'PRP') return `${SECONDARY}I`
  if ((word === 'by' || word === 'By' || word === 'BY') && parentTag(tag) === 'ADV') return 'bˈI'
  if (word === 'to' || word === 'To' || (word === 'TO' && tag === 'TO')) {
    if (ctx.futureVowel === null)
      return typeof lex.gold.get('to') === 'string' ? (lex.gold.get('to') as string) : 'tə'
    return ctx.futureVowel ? 'tʊ' : 'tə'
  }
  if (word === 'in' || word === 'In' || (word === 'IN' && tag !== 'NNP')) {
    return (ctx.futureVowel === null || tag !== 'IN' ? PRIMARY : '') + 'ɪn'
  }
  if (word === 'the' || word === 'The' || (word === 'THE' && tag === 'DT')) {
    return ctx.futureVowel === true ? 'ði' : 'ðə'
  }
  if (/^vs\.?$/i.test(word)) return lookup('versus', null, null, ctx, lex)
  if (word === 'used' || word === 'Used' || word === 'USED') {
    const used = lex.gold.get('used')
    if (used && typeof used === 'object') return (ctx.futureTo ? used.VBD : used.DEFAULT) ?? null
  }
  return undefined
}

function getWord(
  word: string,
  tag: string | null,
  stress: number | null,
  ctx: Context,
  lex: Lexicon
): string | null {
  const special = specialCase(word, tag, stress, ctx, lex)
  if (special !== undefined) return special
  const lower = word.toLowerCase()
  if (
    word.length > 1 &&
    /^\p{L}+$/u.test(word.replaceAll("'", '')) &&
    word !== lower &&
    (tag !== 'NNP' || word.length > 7) &&
    !lex.gold.has(word) &&
    !lex.silver.has(word) &&
    (word === word.toUpperCase() || word.slice(1) === word.slice(1).toLowerCase()) &&
    (lex.gold.has(lower) ||
      lex.silver.has(lower) ||
      stemS(lower, tag, stress, ctx, lex) !== null ||
      stemEd(lower, tag, stress, ctx, lex) !== null ||
      stemIng(lower, tag, stress, ctx, lex) !== null)
  ) {
    word = lower
  }
  if (isKnown(word, lex)) return lookup(word, tag, stress, ctx, lex)
  if (word.endsWith("s'") && isKnown(`${word.slice(0, -2)}'s`, lex)) {
    return lookup(`${word.slice(0, -2)}'s`, tag, stress, ctx, lex)
  }
  if (word.endsWith("'") && isKnown(word.slice(0, -1), lex)) {
    return lookup(word.slice(0, -1), tag, stress, ctx, lex)
  }
  return (
    stemS(word, tag, stress, ctx, lex) ??
    stemEd(word, tag, stress, ctx, lex) ??
    stemIng(word, tag, stress ?? 0.5, ctx, lex)
  )
}

// A word's sounds from the dictionaries (null if they don't have it)
function dictionarySounds(
  text: string,
  tag: string | null,
  ctx: Context,
  lex: Lexicon
): string | null {
  const word = text.replace(/[‘’]/g, "'").normalize('NFKC')
  const stress = word === word.toLowerCase() ? null : word === word.toUpperCase() ? 2 : 0.5
  return getWord(word, tag, stress, ctx, lex)
}

// A word's sounds: from the dictionaries, or else sounded out from its spelling. Hyphenated words
// that aren't in the dictionaries are said part by part ("half-finished").
function wordSounds(text: string, tag: string | null, ctx: Context, lex: Lexicon): string {
  const known = dictionarySounds(text, tag, ctx, lex)
  if (known !== null) return known
  const parts = text.split(/[-‐]/).filter(Boolean)
  if (parts.length > 1) {
    const sounds = parts.map(
      (part) => dictionarySounds(part, null, ctx, lex) ?? soundOutWord(part, lex.british)
    )
    return joinParts(sounds)
  }
  // "Kaladin's": sound out the name, then add the "s"
  const owner = text.match(/^(.+)['’]s$/)
  if (owner) return addS(lex, wordSounds(owner[1], tag, ctx, lex)) ?? ''
  const guessed = soundOutWord(text, lex.british)
  return /^[A-Z]{2,5}$/.test(text) ? (spell(text, lex) ?? guessed) : guessed
}

// Joins the parts of a compound word, keeping the strongest stress on just one of them
function joinParts(parts: string[]): string {
  const stressed = parts
    .map((sounds, i) => ({ primary: sounds.includes(PRIMARY), weight: stressWeight(sounds), i }))
    .filter((part) => parts[part.i])
  const primaries = stressed.filter((part) => part.primary).length
  if (stressed.length >= 2 && primaries > Math.floor((stressed.length + 1) / 2)) {
    const weakest = [...stressed]
      .sort((a, b) => Number(a.primary) - Number(b.primary) || a.weight - b.weight || a.i - b.i)
      .slice(0, Math.floor(stressed.length / 2))
    for (const part of weakest) parts[part.i] = applyStress(parts[part.i], -0.5) ?? parts[part.i]
  }
  return parts.join('')
}

// --- Numbers ---

// The sounds of number words ("twenty-one" → each word looked up)
function numberWordSounds(words: string, lex: Lexicon): string {
  return words
    .split(/[^a-z']+/)
    .filter((word) => word && (lex.british || word !== 'and'))
    .map((word) => lookup(word, null, word === 'point' ? -2 : null, null, lex) ?? '')
    .filter(Boolean)
    .join(' ')
}

const ORDINAL_ENDINGS = new Set(['st', 'nd', 'rd', 'th'])

function numberSounds(text: string, lex: Lexicon): string {
  const british = lex.british
  const time24 = text.match(/^(\d{1,2}):(\d{2})$/)
  if (time24) return numberWordSounds(time(Number(time24[1]), Number(time24[2]), british), lex)
  const range = text.match(/^(\d+)[-–](\d+)$/)
  if (range) {
    // "5-10" → "five to ten" ("to" said weakly, as in speech)
    const end = numberSounds(range[2], lex)
    const to = VOWELS.has(end.replace(/^[ˈˌ]/, '')[0]) ? 'tʊ' : 'tə'
    return `${numberSounds(range[1], lex)} ${to} ${end}`
  }
  const parts = text.match(
    /^([£$€])?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(st|nd|rd|th|s|['’]s)?(%)?$/
  )
  if (!parts) return ''
  const [, currency, amount, suffix, percent] = parts
  let words: string
  const plain = amount.replace(/,/g, '')
  if (currency && money(currency, amount, british)) {
    words = money(currency, amount, british) as string
  } else if (suffix && ORDINAL_ENDINGS.has(suffix) && /^\d+$/.test(plain)) {
    words = ordinal(Number(plain), british)
  } else if (/^\d{4}$/.test(amount) && !percent) {
    words = year(Number(amount), british)
  } else if (plain.includes('.')) {
    words = decimal(plain, british)
  } else {
    words = cardinal(Number(plain), british)
  }
  let sounds = numberWordSounds(words, lex)
  if (suffix === 's' || suffix === "'s" || suffix === '’s') sounds = addS(lex, sounds) ?? sounds
  if (percent) sounds += ` ${lookup('percent', null, null, null, lex) ?? ''}`
  return sounds
}

// --- Reading a whole piece of text ---

type Kind = 'word' | 'number' | 'initials' | 'symbol' | 'stop' | 'quote' | 'bracket' | 'space'
type Token = { kind: Kind; text: string; start: number; end: number; sounds: string }

const TOKEN = new RegExp(
  [
    String.raw`(?<number>\d{1,2}:\d{2}(?!\d)|\d+[-–]\d+(?![\d.])|[£$€]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:st|nd|rd|th|s|['’]s)?%?)`,
    String.raw`(?<initials>(?:\p{L}\.){2,})`,
    String.raw`(?<word>\p{L}[\p{L}\p{M}]*(?:['’‐-]\p{L}[\p{L}\p{M}]*)*)`,
    String.raw`(?<stop>\.{3}|…|—|–|-{2,}|(?<=\s)-(?=\s)|[;:,.!?])`,
    String.raw`(?<quote>["“”«»„'‘’])`,
    String.raw`(?<bracket>[()[\]{}])`,
    String.raw`(?<symbol>[%&+@])`,
    String.raw`(?<space>\s+|.)`
  ].join('|'),
  'gsu'
)

// Short forms whose full stop isn't the end of a sentence ("No." only counts before a number)
const ABBREVIATIONS = new Set(['Mr', 'Mrs', 'Ms', 'Dr', 'St', 'Esq', 'etc', 'Etc', 'vs', 'Prof'])
// Words that put a Roman numeral after them: "Chapter IV" → "Chapter four"
const NUMBERED = new Set(['chapter', 'book', 'part', 'volume', 'act', 'scene', 'section', 'canto'])
// For guessing how a word is used from the word before it (see guessTag)
const SUBJECTS = new Set(['i', 'you', 'we', 'they', 'he', 'she', 'it', 'who', 'that'])
const BASE_VERB = new Set([
  'to', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'do', 'does',
  'did', "don't", "doesn't", "didn't", "won't", "wouldn't", "can't", "couldn't", "shouldn't",
  "mustn't", "let's", 'please', "i'll", "you'll", "we'll", "they'll", "he'll", "she'll"
]) // prettier-ignore
const HAVE = new Set([
  'had',
  'has',
  'have',
  "'ve",
  "'d",
  'having',
  "i've",
  "you've",
  "we've",
  "they've"
])
const BE = new Set([
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'am',
  "'s",
  "it's",
  "that's"
])

// Words that often follow a command at the start of a sentence: "Close the door", "Read it"
const OBJECTS = new Set([
  'the', 'a', 'an', 'it', 'this', 'that', 'these', 'those', 'them', 'me', 'him', 'her', 'us',
  'my', 'your', 'his', 'our', 'their', 'up', 'down', 'out', 'on', 'off'
]) // prettier-ignore

// A rough guess at how a word is being used, from the words around it. It only matters for the
// few hundred words said differently by use ("I read it" vs "a good read", "a close call" vs
// "close the door"), and only picks between their dictionary entries.
function guessTag(
  previous: Token | null,
  sentenceStart: boolean,
  next: Token | undefined
): string | null {
  if (!previous) {
    const following = next?.text.toLowerCase()
    return sentenceStart && following && OBJECTS.has(following) ? 'VB' : null
  }
  const word = previous.text.replace(/[‘’]/g, "'").toLowerCase()
  if (BASE_VERB.has(word)) return 'VB' // "to read", "will close"
  if (HAVE.has(word)) return 'VBN' // "had read"
  if (BE.has(word)) return 'JJ' // "was close", "is read"
  if (SUBJECTS.has(word)) return 'VBD' // "she read", "they live"
  // A name in the middle of a sentence is likely to be who's doing it: "Fitz read the note"
  if (!sentenceStart && /^\p{Lu}\p{Ll}+$/u.test(previous.text)) return 'VBD'
  return null
}

function tokenise(text: string): Token[] {
  const tokens: Token[] = []
  for (const match of text.matchAll(TOKEN)) {
    const groups = match.groups ?? {}
    const kind = (Object.keys(groups).find((key) => groups[key] !== undefined) ?? 'space') as Kind
    tokens.push({
      kind,
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
      sounds: ''
    })
  }
  return tokens
}

const isLetter = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c)

// Works out what each quote mark is: an opening quote, a closing one, or an apostrophe
// ("the dogs' bowls"), which isn't read out
function placeQuotes(text: string, tokens: Token[]): void {
  let singleOpen = 0
  let doubleOpen = false
  for (const token of tokens) {
    if (token.kind !== 'quote') continue
    const before = text[token.start - 1]
    const after = text[token.end]
    const q = token.text
    if (q === '“' || q === '«' || q === '„') {
      token.sounds = '“'
    } else if (q === '”' || q === '»') {
      token.sounds = '”'
    } else if (q === '"') {
      token.sounds = doubleOpen ? '”' : '“'
      doubleOpen = !doubleOpen
    } else if (q === '‘' || (isLetter(after) && !isLetter(before))) {
      token.sounds = '“'
      singleOpen += 1
    } else if (singleOpen > 0) {
      token.sounds = '”'
      singleOpen -= 1
    } else {
      token.sounds = '' // an apostrophe at the end of a word
    }
  }
}

export function phonemize(text: string, lex: Lexicon): Phonemized {
  const tokens = tokenise(text)
  placeQuotes(text, tokens)

  // Full stops that belong to a short form ("Mr.") aren't read as the end of a sentence
  for (let i = 1; i < tokens.length; i += 1) {
    const previous = tokens[i - 1]
    if (tokens[i].text !== '.' || previous.kind !== 'word') continue
    const next = tokens.slice(i + 1).find((t) => t.kind !== 'space')
    const numbered = previous.text === 'No' && next?.kind === 'number'
    if (ABBREVIATIONS.has(previous.text) || numbered) {
      tokens[i].kind = 'space'
      tokens[i].text = ''
      previous.end = tokens[i].end
      previous.text += '.'
    }
  }

  // Guess how each word is used, from the word before it
  const tags = new Map<Token, string | null>()
  let previous: Token | null = null
  let sentenceStart = true
  tokens.forEach((token, i) => {
    if (token.kind === 'stop' && /[.!?…]/.test(token.text)) {
      previous = null
      sentenceStart = true
    } else if (token.kind === 'word') {
      const next = tokens.slice(i + 1).find((t) => t.kind !== 'space')
      let tag = guessTag(previous, sentenceStart, next)
      if (token.text === 'I') tag = 'PRP'
      else if (token.text === 'A' && (!next || next.kind === 'stop'))
        tag = null // "plan A."
      else if (/^(a|an|the)$/i.test(token.text)) tag = 'DT'
      else if (/^in$/i.test(token.text)) tag = 'IN'
      tags.set(token, tag)
      previous = token
      sentenceStart = false
    } else if (token.kind === 'number') {
      previous = token
      sentenceStart = false
    }
  })

  // Sounds for each word, last to first, because some depend on the next word
  let ctx: Context = { futureVowel: null, futureTo: false }
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i]
    if (token.kind === 'stop') {
      token.sounds = stopSounds(token.text)
      ctx = { futureVowel: null, futureTo: false }
      continue
    }
    if (token.kind === 'bracket') {
      token.sounds = '([{'.includes(token.text) ? '(' : ')'
      continue
    }
    if (token.kind === 'quote' || token.kind === 'space') continue

    token.sounds = tokenSounds(tokens, i, tags.get(token) ?? null, ctx, lex)
    ctx = nextContext(ctx, token)
  }
  return assemble(tokens)
}

function stopSounds(stop: string): string {
  if (stop === '...' || stop === '…') return '…'
  if (stop === '–' || stop.startsWith('-')) return '—'
  return stop
}

function tokenSounds(
  tokens: Token[],
  i: number,
  tag: string | null,
  ctx: Context,
  lex: Lexicon
): string {
  const token = tokens[i]
  if (token.kind === 'number') return numberSounds(token.text, lex)
  if (token.kind === 'initials') return spell(token.text, lex) ?? ''
  if (token.kind === 'symbol') return lookup(SYMBOLS[token.text], null, null, ctx, lex) ?? ''

  const word = token.text
  if (word === 'St.') {
    // "St. Ives" is a saint; "Baker St." is a street (and may end the sentence)
    const capital = (t: Token | undefined): boolean => !!t && /^\p{Lu}/u.test(t.text)
    const next = tokens.slice(i + 1).find((t) => t.kind !== 'space')
    const before = tokens.slice(0, i).filter((t) => t.kind !== 'space')
    const previous = before[before.length - 1]
    if (capital(previous) && previous.kind === 'word') {
      const street = lookup('street', null, 0.5, ctx, lex) ?? ''
      return capital(next) ? `${street}.` : street
    }
    return lookup(capital(next) ? 'saint' : 'street', null, 0.5, ctx, lex) ?? ''
  }
  // Roman numerals in headings: "Chapter IV", or a heading that's just "XII"
  const number = roman(word)
  if (number !== null) {
    const before = tokens.slice(0, i).filter((t) => t.kind === 'word')
    const last = before[before.length - 1]?.text.toLowerCase()
    const alone = tokens.every((t) => t === token || t.kind === 'space' || t.kind === 'stop')
    if ((last && NUMBERED.has(last)) || (alone && word !== 'I')) {
      return numberWordSounds(cardinal(number, lex.british), lex)
    }
  }
  const sounds = wordSounds(word, tag, ctx, lex)
  return lex.british ? britishOnly(sounds) : sounds
}

// Makes sure British sounds don't contain American-only symbols (which could come from a
// sounded-out word)
function britishOnly(sounds: string): string {
  return /[Oᵻɾ]/.test(sounds) ? britishSounds(sounds) : sounds
}

function nextContext(ctx: Context, token: Token): Context {
  let futureVowel = ctx.futureVowel
  for (const c of token.sounds) {
    if (VOWELS.has(c)) {
      futureVowel = true
      break
    }
    if (CONSONANTS.has(c)) {
      futureVowel = false
      break
    }
  }
  return { futureVowel, futureTo: /^(to|To|TO)$/.test(token.text) }
}

// Puts the sounds together, with a space wherever the text had space between words
function assemble(tokens: Token[]): Phonemized {
  let sounds = ''
  const words: WordSounds[] = []
  let pendingSpace = false
  for (const token of tokens) {
    if (token.kind === 'space') {
      if (token.text) pendingSpace = true
      continue
    }
    if (!token.sounds) continue
    if (pendingSpace && sounds) sounds += ' '
    pendingSpace = false
    const from = sounds.length
    sounds += token.sounds
    if (
      token.kind === 'word' ||
      token.kind === 'number' ||
      token.kind === 'initials' ||
      token.kind === 'symbol'
    ) {
      words.push({ start: token.start, end: token.end, from, to: sounds.length })
    }
  }
  return { sounds, words }
}
