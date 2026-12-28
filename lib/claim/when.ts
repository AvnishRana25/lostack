import { offsetMinutes } from '../zones'

/** Reads the day and time out of a statement. Where the words allow more than one reading, all of them are kept: nobody should be failed over an ambiguity. */

export type When = {
  /** Every day it could mean, as YYYY-MM-DD, the likeliest first. Empty if none was given. */
  dates: string[]
  /** Every time it could mean, 24-hour, in the caller's timezone. */
  times: string[]
  /** The zone it named, in its own words. */
  zone?: string
  /** “Tuesday the 28th” when the 28th is a Monday. */
  impossible: boolean
  /** There's a number in it that might be a day or a time, and nothing here could read it. */
  leftover: boolean
  /** The words that weren't part of a day or a time. */
  rest: string
}
export type Moment = { today: string; timezone: string }

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const UNITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
]
const ORDINALS = [
  '',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
  'twentieth',
]
/** A zone has to be next to a time, or say that it's one. “10 AM Eastern” is, and “Pacific Dental”, “a CT scan” and “Mt Sinai” aren't. */
const zone = (words: string, short: string) =>
  new RegExp(
    `(?<=(?:\\d|am|pm|noon|midday) ?)(?:${words}|${short})(?= time| standard| daylight| slot| appointment| booking| on\\b| for\\b| with\\b| today| tomorrow| (?:mon|tue|wed|thu|fri|sat|sun)|\\s*[.,!?]|\\s*$)(?: standard| daylight)?(?: time)?|\\b(?:${words})(?: standard| daylight)? time\\b`,
  )
const ZONES: [RegExp, string[]][] = [
  [zone('eastern|new york', 'et|est|edt'), ['America/New_York']],
  [zone('central', 'ct|cst|cdt'), ['America/Chicago']],
  [zone('mountain', 'mt|mst|mdt'), ['America/Denver']],
  [zone('pacific', 'pt|pst|pdt'), ['America/Los_Angeles']],
  [/\b(?:utc|gmt)\b(?: time)?/, ['UTC']],
  [/\b(?:london|uk) time\b/, ['Europe/London']],
  [/\b(?:india|indian standard) time\b/, ['Asia/Kolkata']],
  [/\bist\b/, ['Asia/Kolkata', 'Europe/Dublin', 'Asia/Jerusalem']],
]

/** Cities, by the last part of their official zone name: “Paris time”, “in Tokyo”. */
const CITIES = new Map<string, string>([
  ...Intl.supportedValuesOf('timeZone').map((zone): [string, string] => [zone.split('/').at(-1)!.replaceAll('_', ' ').toLowerCase(), zone]),
  ['mumbai', 'Asia/Kolkata'],
  ['delhi', 'Asia/Kolkata'],
  ['bangalore', 'Asia/Kolkata'],
  ['san francisco', 'America/Los_Angeles'],
  ['seattle', 'America/Los_Angeles'],
  ['california', 'America/Los_Angeles'],
  ['boston', 'America/New_York'],
  ['miami', 'America/New_York'],
  ['texas', 'America/Chicago'],
])
const YOURS =
  /\b(your|local|our|clinic|office|appointment|booking|arrival|check-?in|opening|the|that|this|same|any|first|next|on|in|at|of|start|some|which|what|a|long|short|day|night|lunch|spare|free|business|real|no|more|enough|good|great|perfect|right|requested|original|new|scheduled|confirmed|preferred|usual) time\b/

/** Only the ones that name one day. “Christmas” by itself can be a week. */
const HOLIDAYS: Record<string, [month: number, day: number]> = {
  "new year's eve": [12, 31],
  "new year's day": [1, 1],
  'christmas eve': [12, 24],
  'christmas day': [12, 25],
}
const HOLIDAY = new RegExp(`\\b(?:${Object.keys(HOLIDAYS).join('|')})\\b`)

const pad = (n: number) => String(n).padStart(2, '0')
const DAY_MS = 86_400_000
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
const isReal = (date: string) => !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date)

/** “January first”, “the first of January”, “on the first at 10”. Not “the first one in”. */
const FIRST_OF_A_MONTH = new RegExp(
  `(?<=\\b(?:${MONTHS.join('|')}) (?:the )?)first\\b|\\bfirst(?= of (?:${MONTHS.join('|')})\\b)|(?<=\\b(?:on|for) the )first(?=\\s*$| at\\b)`,
  'g',
)
/** Numbers written out, as speech-to-text and careful speakers do. */
function digits(text: string): string {
  let out = text
    .replace(/\btwenty[- ](\w+)\b/g, (all, unit: string) =>
      UNITS.indexOf(unit) > 0 && UNITS.indexOf(unit) < 10
        ? String(20 + UNITS.indexOf(unit))
        : ORDINALS.indexOf(unit) > 0 && ORDINALS.indexOf(unit) < 10
          ? `${20 + ORDINALS.indexOf(unit)}th`
          : all,
    )
    .replace(/\bthirty[- ]first\b/g, '31st')
    .replace(/\bthirtieth\b/g, '30th')
  out = out
    .replace(/\b(\w+) hundred(?: hours)?\b/g, (all, h: string) => (UNITS.indexOf(h) > 6 ? `${UNITS.indexOf(h)}:00` : all))
    .replace(/\b([01]\d|2[0-3])([0-5]\d) hours\b/g, '$1:$2')
  out = out
    .replace(/\bhalf past (\w+)/g, (all, h: string) => clock(h, 30) ?? all)
    .replace(/\bhalf (?!an |a |of |the |hour)(\w+)/g, (all, h: string) => clock(h, 30) ?? all)
    .replace(/\bquarter past (\w+)/g, (all, h: string) => clock(h, 15) ?? all)
    .replace(/\bquarter to (\w+)/g, (all, h: string) => clock(h, -15) ?? all)
  out = out.replace(
    /\b(\w+)[- ](thirty|fifteen|forty[- ]five|o'?clock|o clock)\b/g,
    (all, h: string, m: string) => (/clock/.test(m) ? clock(h, 0) : clock(h, m === 'thirty' ? 30 : m === 'fifteen' ? 15 : 45)) ?? all,
  )
  out = out.replace(FIRST_OF_A_MONTH, '1st')
  out = out.replace(/\b[a-z]+\b/g, (word) =>
    ORDINALS.indexOf(word) > 3 ? `${ORDINALS.indexOf(word)}th` : UNITS.indexOf(word) > 1 ? String(UNITS.indexOf(word)) : word,
  )
  return out.replace(
    /\b(\d{1,2}(?::\d\d)?) (?:o'?clock )?in the (morning|afternoon|evening)\b/g,
    (_, time: string, part: string) => `${time} ${part === 'morning' ? 'am' : 'pm'}`,
  )
}
function clock(word: string, minutes: number): string | null {
  const hour = /^\d{1,2}$/.test(word) ? Number(word) : UNITS.indexOf(word)
  if (hour < 1 || hour > 12) return null
  return minutes < 0 ? `${hour === 1 ? 12 : hour - 1}:${60 + minutes}` : `${hour}:${pad(minutes)}`
}

/** “At 10:30 rather than 10”: the other time is when it isn't. */
const RATHER_THAN = new RegExp(
  `\\b(?:rather than|instead of) (?:at |on |for )?(?:the )?(?:${DAYS.join('|')}|\\d{1,2}(?::\\d\\d)?(?: ?[ap]m)?(?:st|nd|rd|th)?)\\b`,
  'g',
)

export function whenIn(clause: string, { today, timezone }: Moment): When {
  const text = digits(clause).replace(RATHER_THAN, ' ')
  const { dates, impossible, rest } = datesIn(text, today)
  const local = timesIn(rest)
  const found = zoneIn(text)
  const left = without(
    rest.replace(CLOCKS, ' ').replace(/^\s*\d{1,2}(?= sharp| on the dot|\s*(?:on)?\s*(?:with\b|$))/, ' '),
    found && found !== 'unknown' ? found[0] : '',
  )
  // A time on a clock we don't know can't be compared with anything.
  if (found === 'unknown') return { dates, times: [SEVERAL], impossible, leftover: false, rest: left }
  const times = found && local.length ? local.flatMap((time) => found[1].map((from) => convert(dates[0] ?? today, time, from, timezone))) : local
  return { dates, times: [...new Set(times)], impossible, leftover: MAYBE_A_TIME.test(left), rest: left, ...(found ? { zone: found[0] } : {}) }
}
const without = (text: string, part: string) => (part ? text.replace(part, ' ') : text)

/** A short number that isn't a count, a price or part of a reference. */
const MAYBE_A_TIME =
  /(?<![\d:#$£€.-])\b\d{1,2}(?::\d\d)?\b(?![\d:-])(?!\s*(?:minutes?|mins?|hours?|days?|weeks?|months?|people|guests?|persons?|dollars?|attempts?|times|seconds?|%))/

function zoneIn(text: string): [name: string, zones: string[]] | 'unknown' | null {
  const known = ZONES.find(([name]) => name.test(text))
  if (known) return [known[0].exec(text)![0].trim(), known[1]]
  const city =
    /\b(?:in |over in )?([a-z]+(?: [a-z]+)?) time\b/.exec(text) ??
    /\d ?(?:am|pm)?(?: in the (?:morning|afternoon|evening))? (?:over )?in ([a-z]+(?: [a-z]+)?)\b/.exec(text)
  if (!city || YOURS.test(city[0]) || /^(the|a|total|person|advance|your|our)\b/.test(city[1]!)) return null
  const words = city[1]!.split(' ')
  const name = [city[1]!, words.at(-1)!, words[0]!].find((n) => CITIES.has(n)) ?? words.at(-1)!
  return CITIES.has(name) ? [name, [CITIES.get(name)!]] : / time\b/.test(city[0]) && !YOURS.test(` ${name} time`) ? 'unknown' : null
}

/** The same instant, on the caller's own clock. The day may change too, but nobody books around midnight, and the time alone shows a mistake. */
function convert(date: string, time: string, from: string, to: string): string {
  const minutes =
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) - offsetMinutes({ date, time, timezone: from }) + offsetMinutes({ date, time, timezone: to })
  const wrapped = ((minutes % 1440) + 1440) % 1440
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`
}

function datesIn(text: string, today: string): { dates: string[]; impossible: boolean; rest: string } {
  let rest = text
  const take = (pattern: RegExp) => {
    const match = pattern.exec(rest)
    if (match) rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`
    return match
  }
  /** The next time this day and month come round, unless a year was said. */
  const upcoming = (month: number, day: number, year?: number) => {
    const inYear = (y: number) => `${y}-${pad(month)}-${pad(day)}`
    const now = Number(today.slice(0, 4))
    return year ? inYear(year) : inYear(now) >= today ? inYear(now) : inYear(now + 1)
  }
  const yearOf = (y?: string) => (y ? Number(y.length === 2 ? `20${y}` : y) : undefined)
  const months = MONTHS.map((m) => (m === 'may' ? 'may' : `${m.slice(0, 3)}(?:${m.slice(3)}|t)?`)).join('|')
  const monthOf = (name: string) => MONTHS.findIndex((m) => m.startsWith(name.slice(0, 3))) + 1

  let named: string[] = []
  const holiday = take(HOLIDAY)
  const away = !holiday && take(/\bin (\d{1,2}) days\b|\b(\d{1,2}) days from (?:now|today)\b/)
  const iso = take(/\b(\d{4})-(\d\d)-(\d\d)\b/)
  const monthFirst = !iso && take(new RegExp(`\\b(${months}) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?: (\\d{4}))?`))
  const dayFirst = !iso && !monthFirst && take(new RegExp(`\\b(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${months})\\b(?: (\\d{4}))?`))
  const slashes = !iso && !monthFirst && !dayFirst && take(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/)
  const dayOnly =
    !iso &&
    !monthFirst &&
    !dayFirst &&
    !slashes &&
    take(/\b(?:the )?(\d{1,2})(?:st|nd|rd|th)\b(?! (?:floor|street|avenue|one|time|try|attempt|patient|visit|person)\b)/)
  if (holiday) named = [upcoming(...HOLIDAYS[holiday[0]]!)]
  else if (away) named = [shift(today, Number(away[1] ?? away[2]))]
  else if (iso) named = [iso[0]]
  else if (monthFirst) named = [upcoming(monthOf(monthFirst[1]!), Number(monthFirst[2]), yearOf(monthFirst[3]))]
  else if (dayFirst) named = [upcoming(monthOf(dayFirst[2]!), Number(dayFirst[1]), yearOf(dayFirst[3]))]
  else if (slashes) {
    const [a, b, y] = [Number(slashes[1]), Number(slashes[2]), yearOf(slashes[3])]
    named = [a <= 12 ? upcoming(a, b, y) : '', b <= 12 ? upcoming(b, a, y) : '']
  } else if (dayOnly) {
    const day = pad(Number(dayOnly[1]))
    const month = today.slice(0, 7)
    const next = shift(`${month}-28`, 5).slice(0, 7)
    named = [`${month}-${day}` >= today ? `${month}-${day}` : `${next}-${day}`]
  }
  named = [...new Set(named)].filter(isReal)

  const day = take(
    new RegExp(
      `\\b(next |this |coming )?(${DAYS.map((d) => `${d.slice(0, 3)}(?:${d.slice(3)}${d === 'tuesday' ? '|s' : d === 'thursday' ? '|rs?' : ''})?`).join('|')})\\b`,
    ),
  )
  if (day) {
    const wanted = DAYS.findIndex((d) => d.startsWith(day[2]!.slice(0, 3)))
    if (named.length) return { dates: named.filter((d) => weekday(d) === wanted), impossible: !named.some((d) => weekday(d) === wanted), rest }
    const soon = shift(today, (wanted - weekday(today) + 7) % 7 || 7)
    // “Next Monday” said on a Friday can mean this coming one, or the one after.
    return { dates: day[1] === 'next ' ? [soon, shift(soon, 7)] : [soon], impossible: false, rest }
  }
  if (named.length) return { dates: named, impossible: false, rest }
  if (take(/\bday after tomorrow\b/)) return { dates: [shift(today, 2)], impossible: false, rest }
  if (take(/\btomorrow\b/)) return { dates: [shift(today, 1)], impossible: false, rest }
  if (take(/\b(today|tonight|this (morning|afternoon|evening))\b/)) return { dates: [today], impossible: false, rest }
  return { dates: [], impossible: false, rest }
}

const CLOCKS =
  /\b(\d{1,2}):(\d\d)\s*(am|pm)?\b|\b(\d{1,2})\s*(am|pm)\b|\b(?:at|for|is)\s+(\d{1,2})\b(?![:\d])(?!\s*(?:am\b|pm\b|minutes?|mins?|hours?|days?|people|guests?|weeks?|dollars?|%|\/))/g

/** Appointments happen by day, so a bare “2” is 14:00. “10 pm” is taken at its word. */
function timesIn(text: string): string[] {
  const read = (h: string, m: string | undefined, half: string | undefined, tail: string): string[] => {
    const [hour, minute] = [Number(h), Number(m ?? 0)]
    if (hour > 23 || minute > 59) return []
    const part = half ?? (/^\s*in the morning/.test(tail) ? 'am' : /^\s*(in the (afternoon|evening)|at night)/.test(tail) ? 'pm' : undefined)
    if (part && hour <= 12) return [`${pad((hour % 12) + (part === 'pm' ? 12 : 0))}:${pad(minute)}`]
    if (hour > 12 || hour === 0 || (h.length === 2 && h.startsWith('0'))) return [`${pad(hour)}:${pad(minute)}`]
    return hour < 7 ? [`${pad(hour + 12)}:${pad(minute)}`, `${pad(hour)}:${pad(minute)}`] : [`${pad(hour)}:${pad(minute)}`]
  }
  const found: string[][] = []
  // When to arrive, or how long it takes, isn't when it is. And “not 10” is when it isn't.
  const skip = (before: string) =>
    /\bnot (?:at |for )?$/.test(before) ||
    /\b(arrive|come in|be here|show up|check in|get here|call|ring|open|opens|close|closes|before|until|by|lasts?|takes?|about)\s*(at|by|from|for)?\s*(around|about)?\s*$/.test(
      before,
    )
  for (const m of text.matchAll(CLOCKS)) {
    if (skip(text.slice(0, m.index))) continue
    const tail = text.slice(m.index + m[0].length)
    const times = m[1] ? read(m[1], m[2], m[3], tail) : m[4] ? read(m[4], undefined, m[5], tail) : read(m[6]!, undefined, undefined, tail)
    if (times.length) found.push(times)
  }
  const alone = /^\s*(\d{1,2})(?: sharp| on the dot)?\s*(?:on)?\s*(?:with\b.*)?$/.exec(text)
  if (!found.length && alone) found.push(read(alone[1]!, undefined, undefined, ''))
  if (/\b(noon|midday)\b/.test(text)) found.push(['12:00'])
  if (/\bmidnight\b/.test(text)) found.push(['00:00'])
  // “From 10 to 10:30” starts at 10. Anything else with two times is for the caller of this to notice.
  if (found.length === 2 && /\b(from|between)\b/.test(text)) return found[0]!
  return found.length > 1 && new Set(found.map((f) => f[0])).size > 1 ? found.flat().concat(SEVERAL) : (found[0] ?? [])
}
/** Does it name any day or time at all? */
export const namesATime = (text: string) => new RegExp(`\\d|\\b(?:${DAYS.join('|')}|noon|midday|today|tomorrow)\\b`).test(digits(text))
/** Marks that more than one time was given. Never a real time. */
export const SEVERAL = 'several'
