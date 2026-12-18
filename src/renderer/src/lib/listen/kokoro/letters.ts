// Sounds for words the pronunciation dictionaries don't have (mostly names: "Kaladin", "Fitz"),
// worked out from their spelling with letter-to-sound rules. It's a best guess, not a lookup, so
// common words should always come from the dictionaries instead (see pronounce.ts).
//
// The rules are from NRL Report 7948, "Automatic Translation of English Text to Phonetics by Means
// of Letter-to-Sound Rules" (Elovitz, Johnson, McHugh and Shore, 1976), as written out in HeadTTS
// by Mika Suominen (MIT licence).
//
// Each rule reads "before[LETTERS]after=SOUNDS": when LETTERS come next in the word, with the
// right letters before and after them, they're said as SOUNDS. The first rule that fits wins.
// Special symbols in the before and after parts:
//   #  one or more vowels             .  a voiced consonant (B D V G J L M N R W Z)
//   ^  one consonant                  :  any number of consonants, even none
//   +  E, I or Y                      %  one of the endings ER, E, ES, ED, ING, ELY
//   &  S, C, G, Z, X, J, CH or SH     @  T, S, R, D, L, Z, N, J, TH, CH or SH
//   (space)  the start or end of the word
// Sounds are in ARPAbet (the CMU dictionary's alphabet); a 1 marks a stressed vowel.

// prettier-ignore
const RULES: Record<string, string[]> = {
  A: [
    '[A] =AX', ' [ARE] =AA R', ' [AR]O=AX R', '[AR]#=EH R', ' ^[AS]#=EY S', '[A]WA=AX',
    '[AW]=AO', ' :[ANY]=EH N IY', '[A]^+#=EY', '#:[ALLY]=AX L IY', ' [AL]#=AX L',
    '[AGAIN]=AX G EH N', '#:[AG]E=IH JH', '[A]^+:#=AE', ':[A]^+ =EY', '[A]^%=EY', ' [ARR]=AX R',
    '[ARR]=AE R', ' :[AR] =AA R', '[AR] =ER', '[AR]=AA R', '[AIR]=EH R', '[AI]=EY', '[AY]=EY',
    '[AU]=AO', '#:[AL] =AX L', '#:[ALS] =AX L Z', '[ALK]=AO K', '[AL]^=AO L', ' :[ABLE]=EY B AX L',
    '[ABLE]=AX B AX L', '[ANG]+=EY N JH', '[A]=AE'
  ],
  B: [' [BE]^#=B IH1', '[BEING]=B IH', ' [BOTH] =B OW1 TH', ' [BUS]#=B IH1 Z', '[BUIL]=B IH L', '[B]=B'],
  C: [
    ' [CH]^=K', '^E[CH]=K', '[CH]=CH', ' S[CI]#=S AY1', '[CI]A=SH', '[CI]O=SH', '[CI]EN=SH',
    '[C]+=S', '[CK]=K', '[COM]%=K AH M', '[C]=K'
  ],
  D: [
    '#:[DED] =D IH D', '.E[D] =D', '#^:E[D] =T', ' [DE]^#=D IH1', ' [DO] =D UW1', ' [DOES]=D AH Z',
    ' [DOING]=D UW IH NX', ' [DOW]=D AW1', '[DU]A=JH UW1', '[D]=D'
  ],
  E: [
    '#:[E] =', "'^:[E] =", ' :[E] =IY', '#[ED] =D', '#:[E]D =', '[EV]ER=EH V', '[E]^%=IY',
    '[ERI]#=IY R IY', '[ERI]=EH R IH', '#:[ER]#=ER', '[ER]#=EH R', '[ER]=ER', ' [EVEN]=IY V EH N',
    '#:[E]W=', '@[EW]=UW', '[EW]=Y UW', '[E]O=IY', '#:&[ES] =IH Z', '#:[E]S =', '#:[ELY] =L IY',
    '#:[EMENT]=M EH N T', '[EFUL]=F UH L', '[EE]=IY', '[EARN]=ER N', ' [EAR]^=ER', '[EAD]=EH D',
    '#:[EA] =IY AX', '[EA]SU=EH', '[EA]=IY', '[EIGH]=EY', '[EI]=IY', ' [EYE]=AY', '[EY]=IY',
    '[EU]=Y UW', '[E]=EH'
  ],
  F: ['[FUL]=F UH1 L', '[F]=F'],
  G: [
    '[GIV]=G IH V', ' [G]I^=G', '[GE]T=G EH', 'SU[GGES]=G JH EH S', '[GG]=G', ' B#[G]=G',
    '[G]+=JH', '[GREAT]=G R EY T', '#[GH]=', '[G]=G'
  ],
  H: [' [HAV]=HH AE V', ' [HERE]=HH IY R', ' [HOUR]=AW ER', '[HOW]=HH AW', '[H]#=HH', '[H]='],
  I: [
    ' [IN]=IH N', ' [I] =AY', '[IN]D=AY N', '[IER]=IY ER', '#:R[IED] =IY D', '[IED] =AY D',
    '[IEN]=IY EH N', '[IE]T=AY EH', ' :[I]%=AY', '[I]%=IY', '[IE]=IY', '[I]^+:#=IH', '[IR]#=AY R',
    '[IZ]%=AY Z', '[IS]%=AY Z', '[I]D%=AY', '+^[I]^+=IH', '[I]T%=AY', '#^:[I]^+=IH', '[I]^+=AY',
    '[IR]=ER', '[IGH]=AY', '[ILD]=AY L D', '[IGN] =AY N', '[IGN]^=AY N', '[IGN]%=AY N',
    '[IQUE]=IY K', '[I]=IH'
  ],
  J: ['[J]=JH'],
  K: [' [K]N=', '[K]=K'],
  L: ['[LO]C#=L OW1', 'L[L]=', '#^:[L]%=AX L', '[LEAD]=L IY D', '[L]=L'],
  M: ['[MOV]=M UW V', '[M]=M'],
  N: [
    'E[NG]+=N JH', '[NG]R=NX G', '[NG]#=NX G', '[NGL]%=NX G AX L', '[NG]=NX', '[NK]=NX K',
    ' [NOW] =N AW1', '[N]=N'
  ],
  O: [
    '[OF] =AX V', '[OROUGH]=ER OW', '#:[OR] =ER', '#:[ORS] =ER Z', '[OR]=AO R', ' [ONE]=W AH N',
    '[OW]=OW', ' [OVER]=OW V ER', '[OV]=AH V', '[O]^%=OW', '[O]^EN=OW', '[O]^I#=OW', '[OL]D=OW L',
    '[OUGHT]=AO T', '[OUGH]=AH F', ' [OU]=AW', 'H[OU]S#=AW', '[OUS]=AX S', '[OUR]=AO R',
    '[OULD]=UH D', '^[OU]^L=AH', '[OUP]=UW P', '[OU]=AW', '[OY]=OY', '[OING]=OW IH NX', '[OI]=OY',
    '[OOR]=AO R', '[OOK]=UH K', '[OOD]=UH D', '[OO]=UW', '[O]E=OW', '[O] =OW', '[OA]=OW',
    ' [ONLY]=OW N L IY', ' [ONCE]=W AH N S', "[ON'T]=OW N T", 'C[O]N=AA', '[O]NG=AO',
    ' ^:[O]N=AH', 'I[ON]=AX N', '#:[ON] =AX N', '#^[ON]=AX N', '[O]ST =OW', '[OF]^=AO F',
    '[OTHER]=AH DH ER', '[OSS] =AO S', '#^:[OM]=AH M', '[O]=AA'
  ],
  P: ['[PH]=F', '[PEOP]=P IY1 P', '[POW]=P AW1', '[PUT] =P UH1 T', '[P]=P'],
  Q: ['[QUAR]=K W AO R', '[QU]=K W', '[Q]=K'],
  R: [' [RE]^#=R IY', '[R]=R'],
  S: [
    '[SH]=SH', '#[SION]=ZH AX N', '[SOME]=S AH M', '#[SUR]#=ZH ER', '[SUR]#=SH ER', '#[SU]#=ZH UW',
    '#[SSU]#=SH UW', '#[SED] =Z D', '#[S]#=Z', '[SAID]=S EH D', '^[SION]=SH AX N', '[S]S=',
    '.[S] =Z', '#:.E[S] =Z', '#^:##[S] =Z', '#^:#[S] =S', 'U[S] =S', ' :#[S] =Z', ' [SCH]=S K',
    '[S]C+=', '#[SM]=Z M', "#[SN]'=Z AX N", '[S]=S'
  ],
  T: [
    ' [THE] =DH AX', '[TO] =T UW', '[THAT] =DH AE T', ' [THIS] =DH IH S', ' [THEY]=DH EY',
    ' [THERE]=DH EH R', '[THER]=DH ER', '[THEIR]=DH EH R', ' [THAN] =DH AE N', ' [THEM] =DH EH M',
    '[THESE] =DH IY Z', ' [THEN]=DH EH N', '[THROUGH]=TH R UW', '[THOSE]=DH OW Z',
    '[THOUGH] =DH OW', ' [THUS]=DH AH S', '[TH]=TH', '#:[TED] =T IH D', 'S[TI]#N=CH',
    '[TI]O=SH', '[TI]A=SH', '[TIEN]=SH AX N', '[TUR]#=CH ER', '[TU]A=CH UW', ' [TWO]=T UW', '[T]=T'
  ],
  U: [
    ' [UN]I=Y UW N', ' [UN]=AH N', ' [UPON]=AX P AO N', '@[UR]#=UH R', '[UR]#=Y UH R', '[UR]=ER',
    '[U]^ =AH', '[U]^^=AH', '[UY]=AY', ' G[U]#=', 'G[U]%=', 'G[U]#=W', '#N[U]=Y UW', '@[U]=UW',
    '[U]=Y UW'
  ],
  V: ['[VIEW]=V Y UW', '[V]=V'],
  W: [
    ' [WERE]=W ER', '[WA]S=W AA', '[WA]T=W AA', '[WHERE]=WH EH R', '[WHAT]=WH AA T',
    '[WHOL]=HH OW L', '[WHO]=HH UW', '[WH]=WH', '[WAR]=W AO R', '[WOR]^=W ER', '[WR]=R', '[W]=W'
  ],
  X: [' [X]=S', '[X]=K S'],
  Y: [
    '[YOUNG]=Y AH NX', ' [YOU]=Y UW', ' [YES]=Y EH S', ' [Y]=Y', '#^:[Y] =IY', '#^:[Y]I=IY',
    ' :[Y] =AY', ' :[Y]#=AY', ' :[Y]^+:#=IH', ' :[Y]^#=AY', '[Y]=IH'
  ],
  Z: ['[Z]=Z']
}

// What the special symbols in a rule stand for, as regular expression parts
const CONTEXT: Record<string, string> = {
  '#': '[AEIOUY]+',
  '.': '[BDVGJLMNRWZ]',
  '^': '[BCDFGHJKLMNPQRSTVWXZ]',
  ':': '[BCDFGHJKLMNPQRSTVWXZ]*',
  '+': '[EIY]',
  '%': '(?:ER|E|ES|ED|ING|ELY)',
  '&': '(?:[SCGZXJ]|CH|SH)',
  '@': '(?:[TSRDLZNJ]|TH|CH|SH)',
  ' ': '\\b'
}

// ARPAbet sounds in Kokoro's alphabet (as Kokoro's American English dictionary writes them)
// prettier-ignore
const SOUNDS: Record<string, string> = {
  AA: 'ɑ', AE: 'æ', AH: 'ʌ', AO: 'ɔ', AW: 'W', AX: 'ə', AY: 'I', EH: 'ɛ', ER: 'ɜɹ', EY: 'A',
  IH: 'ɪ', IY: 'i', OW: 'O', OY: 'Y', UH: 'ʊ', UW: 'u', B: 'b', CH: 'ʧ', D: 'd', DH: 'ð', F: 'f',
  G: 'ɡ', HH: 'h', JH: 'ʤ', K: 'k', L: 'l', M: 'm', N: 'n', NX: 'ŋ', P: 'p', R: 'ɹ', S: 's',
  SH: 'ʃ', T: 't', TH: 'θ', V: 'v', W: 'w', WH: 'w', Y: 'j', Z: 'z', ZH: 'ʒ'
}

type Rule = { pattern: RegExp; length: number; sounds: string }

function compile(rule: string): Rule {
  const open = rule.indexOf('[')
  const close = rule.indexOf(']')
  const equals = rule.indexOf('=')
  const context = (part: string): string =>
    [...part].map((c) => CONTEXT[c] ?? c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('')
  const letters = rule.slice(open + 1, close)
  // The letter being read is the only lower case one in the word, so a rule can only fit there
  const pattern = new RegExp(
    context(rule.slice(0, open)) +
      letters[0].toLowerCase() +
      letters.slice(1) +
      context(rule.slice(close + 1, equals))
  )
  const sounds = rule
    .slice(equals + 1)
    .split(' ')
    .filter(Boolean)
    .map((sound) => {
      const stressed = sound.endsWith('1')
      const base = SOUNDS[sound.replace(/\d$/, '')] ?? ''
      return stressed ? `ˈ${base}` : base
    })
    .join('')
  return { pattern, length: letters.length, sounds }
}

let compiled: Map<string, Rule[]> | null = null

function rules(): Map<string, Rule[]> {
  compiled ??= new Map(Object.entries(RULES).map(([letter, list]) => [letter, list.map(compile)]))
  return compiled
}

const VOWELS = 'AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ'

// Marks the stressed vowel, unless a rule already did: the first vowel that isn't a weak "uh"
function stress(sounds: string): string {
  if (sounds.includes('ˈ')) return sounds
  const vowels = [...sounds].map((c, i) => (VOWELS.includes(c) ? i : -1)).filter((i) => i >= 0)
  if (vowels.length === 0) return sounds
  const strong = vowels.find((i) => sounds[i] !== 'ə') ?? vowels[0]
  return `${sounds.slice(0, strong)}ˈ${sounds.slice(strong)}`
}

// American sounds made British: no "r" after a vowel ("car" → "kɑː"), and British vowels
// ("go" → "ɡQ" rather than "ɡO")
export function britishSounds(sounds: string): string {
  const R_VOWELS: Record<string, string> = {
    ɑ: 'ɑː',
    ɔ: 'ɔː',
    ɜ: 'ɜː',
    ə: 'ə',
    ɪ: 'ɪə',
    ɛ: 'ɛː',
    ʊ: 'ʊə',
    O: 'ɔː',
    I: 'Iə',
    W: 'Wə',
    A: 'ɛː'
  }
  let out = ''
  for (let i = 0; i < sounds.length; i += 1) {
    const c = sounds[i]
    // The next sound after any stress mark
    const next = sounds[i + 1] === 'ˈ' || sounds[i + 1] === 'ˌ' ? sounds[i + 2] : sounds[i + 1]
    const previous = out[out.length - 1] ?? ''
    if (c === 'ɹ' && R_VOWELS[previous] && !(next && VOWELS.includes(next))) {
      out = out.slice(0, -1) + R_VOWELS[previous]
      continue
    }
    out += c
  }
  return out
    .replace(/O/g, 'Q')
    .replace(/ᵻ/g, 'ɪ')
    .replace(/ɾ/g, 't')
    .replace(/æ/g, 'a') // "cat"
    .replace(/ɑ(?!ː)/g, 'ɒ') // "lot"
    .replace(/ɔ(?!ː)/g, 'ɔː') // "thought"
    .replace(/([iu])(?!ː|$)/g, '$1ː') // long "ee" and "oo", except at the very end ("happy")
}

// A best guess at how to say a word from its letters
export function soundOutWord(word: string, british: boolean): string {
  const letters = word.toUpperCase().replace(/[^A-Z']/g, '')
  const table = rules()
  let sounds = ''
  let i = 0
  while (i < letters.length) {
    const letter = letters[i]
    const marked = letters.slice(0, i) + letter.toLowerCase() + letters.slice(i + 1)
    const rule = table.get(letter)?.find((r) => r.pattern.test(marked))
    if (rule) {
      sounds += rule.sounds
      i += rule.length
    } else {
      i += 1 // an apostrophe, or a letter with no rules
    }
  }
  sounds = stress(sounds)
  return british ? britishSounds(sounds) : sounds
}
