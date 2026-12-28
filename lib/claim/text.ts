import { FILLERS, IF, POLITE } from './lexicon'

/** Turns what an agent said into plain statements, so that the rest of the parser never deals with punctuation or contractions. */

export type Clause = {
  /** Tidy, and with politeness taken out. */
  text: string
  /** The sentence it came from, as it was said. Names can only be told by their capitals. */
  spoken: string
  sentence: number
  question: boolean
  /** The rest of this clause's sentence depends on a condition. */
  conditional: boolean
  /** What was said just before it in the same sentence. “Let me go ahead | and get that booked” is one intention. */
  before: string
  /** Its sentence ends in a real question, not just in “okay?”. “Booked for Monday, is that what you're after?” */
  asked: boolean
}

const APOSTROPHE_LESS: Record<string, string> = {
  youre: 'you are',
  dont: 'do not',
  cant: 'can not',
  wont: 'will not',
  wasnt: 'was not',
  isnt: 'is not',
  arent: 'are not',
  didnt: 'did not',
  doesnt: 'does not',
  couldnt: 'could not',
  wouldnt: 'would not',
  youve: 'you have',
  havent: 'have not',
  hasnt: 'has not',
  im: 'i am',
  ive: 'i have',
  weve: 'we have',
  thats: 'that is',
  theres: 'there is',
  cannot: 'can not',
}

const SHORT = 'mon|tues?|wed|thurs?|fri|sat|sun|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|mr|mrs|ms|dr'
/** Straight quotes, and no dots except the ones that end a sentence. “10 a.m. Monday” is one sentence. “At 10 a.m. See you!” is two. */
const undot = (words: string) =>
  words
    .normalize('NFKC')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/\bno, (?=thank you|thanks)/gi, '')
    .replace(/(?<=\d:\d\d) hours\b/g, '') // “No, thank you for waiting!” isn't an answer. “10:00 hours” is a time
    .replace(/\b([AP]) M\b/g, '$1M')
    .replace(/(?<=\d )([ap]) m\b/g, '$1m') // speech-to-text spells it out: “ten A M”
    .replace(
      /\b([ap])\.\s?m\.(?=\s+(?!(?:Eastern|Central|Mountain|Pacific|New York|London|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December)\b|[A-Z][a-z']+(?: [A-Z][a-z']+)? time\b)[A-Z][a-z']+\b|\s*$)/g,
      '$1m.',
    )
    .replace(/\b([ap])\.\s?m\b\.?/gi, (_, half: string, offset: number, all: string) => `${half}m${all.slice(offset).match(/^[ap]m\./i) ? '.' : ''}`)
    .replace(/(\d)\.(\d\d)\b(?!\.\d)/g, '$1:$2')
    .replace(new RegExp(`\\b(${SHORT})\\.`, 'gi'), '$1')

/** Lower case, with contractions written out. */
export function tidy(words: string): string {
  return undot(words)
    .replace(/[–—]/g, ' - ')
    .toLowerCase()
    .replace(/\bcan't\b/g, 'can not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bain't\b/g, 'is not')
    .replace(/n't\b/g, ' not')
    .replace(/'re\b/g, ' are')
    .replace(/'m\b/g, ' am')
    .replace(/'ve\b/g, ' have')
    .replace(/'ll\b/g, ' will')
    .replace(/\blet's\b/g, 'let us')
    .replace(/\b(it|that|there|everything|he|she|what|who|here|appointment|booking|reservation|slot|name|all)'s\b/g, '$1 is')
    .replace(/'d\b/g, ' would')
    .replace(/\bin (the|our) book\b(?!s)/g, 'in $1 books')
    .replace(/\brebooked\b/g, 'moved')
    .replace(/\buh huh\b/g, 'yes')
    .replace(/\bgonna\b/g, 'going to')
    .replace(/\bgotta\b/g, 'have to')
    .replace(/\bwanna\b/g, 'want to')
    .replace(/\b[a-z]+\b/g, (word) => APOSTROPHE_LESS[word] ?? word)
}

/** Whole words only: “no” isn't in “now”. */
export const has = (text: string, phrases: readonly string[]) => phrases.some((p) => at(text, p) >= 0)
export function at(text: string, phrase: string, from = 0): number {
  for (let i = text.indexOf(phrase, from); i >= 0; i = text.indexOf(phrase, i + 1)) {
    const [before, after] = [text[i - 1], text[i + phrase.length]]
    if (!isLetter(before) && !isLetter(after)) return i
  }
  return -1
}
/** Where the first of these begins, and which one it is. Longer phrases win a tie. */
export function first(text: string, phrases: readonly string[], from = 0): { index: number; phrase: string } | null {
  return phrases.reduce<{ index: number; phrase: string } | null>((best, phrase) => {
    const index = at(text, phrase, from)
    const better = index >= 0 && (!best || index < best.index || (index === best.index && phrase.length > best.phrase.length))
    return better ? { index, phrase } : best
  }, null)
}
const isLetter = (c: string | undefined) => c !== undefined && /[a-z0-9'-]/.test(c)

const QUESTION_START =
  /^(is|are|am|was|were|do|does|did|can|could|would|will|shall|should|may|have|has|what|when|where|which|who|how|why|want|anything|any|or|okay|ok|right|alright|all right|correct|yes|sound|sounds)\b/

const DAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?'
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*'
/** Commas that belong to a date or a name, and so don't end a statement: “Monday, December 28, at 10”, “your booking, Priya, is confirmed”. */
const joined = (text: string, callerName: string) =>
  text
    .replace(new RegExp(`\\b(${DAY}),(?= (?:the )?(?:${MONTH}|\\d))`, 'g'), '$1')
    .replace(new RegExp(`\\b(${MONTH} \\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}),(?= (?:\\d{4}|at|from)\\b)`, 'g'), '$1')
    .replace(new RegExp(`\\b(${MONTH} \\d{1,2}(?:st|nd|rd|th)? \\d{4}|\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH} \\d{4}),(?= (?:at|is|has|from)\\b)`, 'g'), '$1')
    .replace(
      new RegExp(
        `, (?:(?:mr|mrs|ms|miss) )?(?:${
          callerName
            .toLowerCase()
            .split(' ')
            .map((n) => n.replace(/[^\p{L}-]/gu, ''))
            .filter(Boolean)
            .join('|') || '-'
        }),(?= (?:is|has|was|for|on|at)\\b)`,
        'g',
      ),
      '',
    )

/** Politeness with a verb in it: “no need to apologise”, “don't panic”. */
const POLITE_VERBS = /\b(?:there is )?no need to \w+\b|\b(?:please )?do not (?:worry|apologi[sz]e|panic|stress|fret|hesitate|be sorry)\b/g

/** Speech-to-text leaves out the full stops. In a long stretch without any pause, these begin a new statement. */
const LONG_STRETCH = 14
const withPauses = (text: string) =>
  /[,.;!?](?=\s)/.test(text) || text.split(' ').length < LONG_STRETCH ? text : text.replace(/ (?=(?:we will|please|thanks|thank you|see you) )/g, ' , ')

const SMALL_TAG = /^(okay|ok|alright|all right)$/

/** Sentences, then the statements inside them. A comma or a “but” starts a new one. */
export function clausesOf(words: string, callerName: string): Clause[] {
  const spoken = undot(words).split(/(?<=[.!?;])\s+(?=\S)|\n+/)
  return spoken.flatMap((said, sentence) => {
    let text = withPauses(joined(tidy(said).trim(), callerName)).replace(POLITE_VERBS, ' , ')
    const asks = /\?\W*$/.test(text)
    for (const polite of POLITE) for (let i = at(text, polite); i >= 0; i = at(text, polite)) text = `${text.slice(0, i)} , ${text.slice(i + polite.length)}`
    const parts = text
      .replace(/[.!?;]+\s*$/, '')
      .split(/,|\.\s|!|\s-\s|\b(?:but|however|although|though|because|so|and)\b/)
      .map((p) =>
        p
          .replace(/["“”()]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .filter(Boolean)
    return parts.flatMap((raw, i): Clause[] => {
      const part = withoutFillers(raw)
      if (!part) return []
      const last = i === parts.length - 1
      // “You're booked, okay?” still says something. “Would you like 9, or 10?” and “Booked in for which day, sorry?” don't.
      const question = asks && (last || QUESTION_START.test(withoutFillers(parts[0]!)) || /\b(which|what|who|how)\b/.test(raw))
      const leads = i > 0 && IF.some((word) => parts[i - 1]!.startsWith(`${word} `))
      return [
        { text: part, spoken: said, sentence, question, conditional: leads, before: i > 0 ? parts[i - 1]! : '', asked: asks && !SMALL_TAG.test(parts.at(-1)!) },
      ]
    })
  })
}

function withoutFillers(text: string): string {
  const filler = FILLERS.find((f) => text === f || (text.startsWith(`${f} `) && !/^(so|right|now|sure|look) (that|as|you are welcome)\b/.test(text)))
  return filler ? withoutFillers(text.slice(filler.length).trim()) : text
}
