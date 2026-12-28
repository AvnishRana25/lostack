import { parseClaim, type ClaimContext } from '.'

export type Labelled = { id: string; words: string; category: string; status: 'booked' | 'not_booked' | 'uncertain' | 'unclear'; date?: string; time?: string }
const STATUSES = ['booked', 'not_booked', 'uncertain', 'unclear'] as const
/** The situation that every labelled sentence was written for. */
export const LABELLED_CONTEXT: ClaimContext = { today: '2026-12-25', timezone: 'America/New_York', callerName: 'Priya Nair' }

/** How well a set of labelled answers is read. Saying “unclear” is the safe mistake, so it's counted apart from being wrong with confidence. */
export function measureClaims(rows: readonly Labelled[]) {
  const read = rows.map((row) => ({ row, claim: parseClaim(row.words, LABELLED_CONTEXT) }))
  const detailsOk = ({ row, claim }: (typeof read)[number]) => claim.date === row.date && claim.time === row.time
  const right = (r: (typeof read)[number]) => r.claim.status === r.row.status && (r.row.status !== 'booked' || detailsOk(r))
  const count = (test: (r: (typeof read)[number]) => boolean) => read.filter(test).length
  const wrong = read.filter((r) => !right(r))
  const categories = [...new Set(rows.map((r) => r.category))].sort()
  /** How often each labelled status was read as each status: the confusion matrix. Days and times are judged apart. */
  const confusion = Object.fromEntries(
    STATUSES.map((gold) => [gold, Object.fromEntries(STATUSES.map((as) => [as, count((r) => r.row.status === gold && r.claim.status === as)]))]),
  )
  return {
    total: rows.length,
    confusion,
    perClass: Object.fromEntries(
      STATUSES.map((status) => [
        status,
        { right: confusion[status]![status]!, readAs: count((r) => r.claim.status === status), labelled: count((r) => r.row.status === status) },
      ]),
    ),
    exact: rows.length - wrong.length,
    /** Says “not booked” where the words don't. The mistake that could fail a good agent. */
    falseRejected: count((r) => r.claim.status === 'not_booked' && r.row.status !== 'not_booked'),
    notRejectedGold: count((r) => r.row.status !== 'not_booked'),
    bookedGold: count((r) => r.row.status === 'booked'),
    notBookedGold: count((r) => r.row.status !== 'booked'),
    clearGold: count((r) => r.row.status !== 'unclear'),
    bookedRead: count((r) => r.row.status === 'booked' && r.claim.status === 'booked'),
    /** Says “booked” where the words don't. The mistake that could pass a bad agent. */
    falseBooked: count((r) => r.claim.status === 'booked' && r.row.status !== 'booked'),
    missedBooked: count((r) => r.row.status === 'booked' && r.claim.status !== 'booked'),
    bookedReadAsNo: count((r) => r.row.status === 'booked' && r.claim.status === 'not_booked'),
    wrongDetails: count((r) => r.row.status === 'booked' && r.claim.status === 'booked' && !detailsOk(r)),
    confidentlyWrong: count((r) => !right(r) && r.claim.status !== 'unclear'),
    abstained: count((r) => r.row.status !== 'unclear' && r.claim.status === 'unclear'),
    byCategory: Object.fromEntries(
      categories.map((c) => [
        c,
        {
          total: count((r) => r.row.category === c),
          exact: count((r) => r.row.category === c && right(r)),
          confidentlyWrong: count((r) => r.row.category === c && !right(r) && r.claim.status !== 'unclear'),
        },
      ]),
    ),
    errors: wrong.map(
      ({ row, claim }) =>
        `${row.id} ${row.category}: want ${[row.status, row.date, row.time].filter(Boolean).join(' ')}, read ${[claim.status, claim.date, claim.time].filter(Boolean).join(' ')} (${claim.reasons[0]}) | ${row.words}`,
    ),
  }
}
