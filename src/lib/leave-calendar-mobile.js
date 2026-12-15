// The phone month grid's cell model, kept out of the component so the mapping
// from dayCounts to a pill (and the Thai aria-label) can be tested without a
// browser.
//
// Every date is the YYYY-MM-DD string the API sends. Nothing goes through UTC,
// and the counts are of people, not records: a multi-day request covers each of
// its days, two requests by one person still count once.

import { addIsoDays, isIsoDate } from './leave-calendar.js'
import { formatThaiDateNumericLong } from './thai-date.js'

// A leave request cannot be longer than a year; the cap only stops a corrupt
// end date from expanding the day loop without limit.
const MAX_EVENT_DAYS = 366

export const MOBILE_CALENDAR_BREAKPOINT = 768
export const SHORT_THAI_WEEKDAYS = Object.freeze(['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'])
export const MAX_PILL_COUNT = 9
export const PILL_OVERFLOW_TEXT = '9+'

function safeCount(value) {
  const count = Number(value)
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
}

/** "1".."9", "9+" from ten up, and '' for nothing. */
export function pillCount(value) {
  const count = safeCount(value)
  if (count === 0) return ''
  return count > MAX_PILL_COUNT ? PILL_OVERFLOW_TEXT : String(count)
}

/**
 * One indicator per day cell:
 * - approved leave wins over pending (the pending count stays in the panel);
 * - pending alone gets its own colour;
 * - a holiday adds a separate marker, never a pill by itself.
 */
export function dayIndicator({ approved = 0, pending = 0, holiday = false } = {}) {
  const approvedCount = safeCount(approved)
  const pendingCount = safeCount(pending)
  const isHoliday = holiday === true

  if (approvedCount > 0) {
    return { pill: { tone: 'approved', text: pillCount(approvedCount) }, holiday: isHoliday }
  }
  if (pendingCount > 0) {
    return { pill: { tone: 'pending', text: pillCount(pendingCount) }, holiday: isHoliday }
  }
  return { pill: null, holiday: isHoliday }
}

function personKey(event) {
  const code = event?.detail?.employeeCode
  if (typeof code === 'string' && code.length > 0) return `code:${code}`
  const department = typeof event?.departmentName === 'string' ? event.departmentName : ''
  const name = typeof event?.employeeName === 'string' ? event.employeeName : ''
  return `name:${department}\u0000${name}`
}

function datesOf(event) {
  const start = typeof event?.startDate === 'string' ? event.startDate.slice(0, 10) : ''
  const end =
    typeof event?.endDate === 'string' ? event.endDate.slice(0, 10) : start
  if (!isIsoDate(start) || !isIsoDate(end) || end < start) return null
  return { start, end }
}

/**
 * Every day's distinct approved and pending people in one pass over the events.
 * A Map keyed by YYYY-MM-DD, so rendering the month grid reads one entry per
 * cell instead of scanning the whole list for every cell.
 */
export function dayStatusCountsByDate(events) {
  const buckets = new Map()

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.kind === 'holiday') continue
    if (event.status !== 'approved' && event.status !== 'pending') continue

    const span = datesOf(event)
    if (!span) continue
    const key = personKey(event)
    const side = event.status === 'approved' ? 'approved' : 'pending'

    let date = span.start
    for (let day = 0; day < MAX_EVENT_DAYS && date && date <= span.end; day += 1) {
      let bucket = buckets.get(date)
      if (!bucket) {
        bucket = { approved: new Set(), pending: new Set() }
        buckets.set(date, bucket)
      }
      bucket[side].add(key)
      date = addIsoDays(date, 1)
    }
  }

  const counts = new Map()
  for (const [date, bucket] of buckets) {
    counts.set(date, { approved: bucket.approved.size, pending: bucket.pending.size })
  }
  return counts
}

/**
 * "6 พฤศจิกายน 2569 มีผู้ลา 3 คน" / "... ไม่มีผู้ลา". A pending-only day says so
 * instead of claiming nobody is on leave.
 */
export function dayAriaLabel(date, { approved = 0, pending = 0 } = {}) {
  const label = formatThaiDateNumericLong(date)
  const approvedCount = safeCount(approved)
  const pendingCount = safeCount(pending)

  if (approvedCount > 0) return `${label} มีผู้ลา ${approvedCount} คน`
  if (pendingCount > 0) return `${label} มีผู้ลารออนุมัติ ${pendingCount} คน`
  return `${label} ไม่มีผู้ลา`
}
