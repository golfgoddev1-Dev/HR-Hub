// The Supabase status screen: the one read-only endpoint, the four services in
// reading order, and how a reply is read. A failed or malformed reply is null,
// so the page says it could not check instead of showing zeros.

import { createApprovalPoll } from './approval-count.js'

export const SUPABASE_STATUS_URL = '/api/admin/supabase-status'

export const SUPABASE_STATUS_ERROR = 'ตรวจสถานะไม่สำเร็จ กรุณาลองใหม่'

/** Automatic re-check while the page is open, visible and in use. */
export const REFRESH_SECONDS = 50
// Must stay below the Worker's SESSION_IDLE_MS (15 min): each check refreshes the
// session, so an unattended page must stop checking or it would never sign out.
export const ACTIVE_WINDOW_MS = 10 * 60 * 1000
const INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart']

export const SERVICES = [
  { key: 'postgres', title: 'Postgres', note: 'ฐานข้อมูลที่เก็บข้อมูลพนักงานและใบลา' },
  { key: 'auth', title: 'Auth', note: 'บริการยืนยันตัวตนของ Supabase', usage: 'auth' },
  { key: 'realtime', title: 'Realtime', note: 'ช่องทางข้อมูลสดของ Supabase', usage: 'realtime' },
  { key: 'gateway', title: 'API Gateway', note: 'ทางเข้า Data API ที่ระบบเรียกใช้', usage: 'rest' },
]

/** Wording and icon; the colour pair is chosen in the page by the state name. */
export const STATES = {
  ok: { label: 'ปกติ', icon: 'check_circle' },
  slow: { label: 'ตอบช้า', icon: 'pending' },
  down: { label: 'ไม่ตอบสนอง', icon: 'error' },
}

/**
 * Checks now and every REFRESH_SECONDS while the tab is visible (the shared
 * poll timer), but only while someone has touched the page in the last
 * ACTIVE_WINDOW_MS. Returns the function that stops it.
 */
export function startAutoRefresh(check, { doc = globalThis.document, win = globalThis.window, now = Date.now } = {}) {
  let lastInput = now()
  const mark = () => {
    lastInput = now()
  }
  const poll = createApprovalPoll({
    check: () => (now() - lastInput < ACTIVE_WINDOW_MS ? check() : undefined),
    doc,
    win,
    intervalMs: REFRESH_SECONDS * 1000,
  })
  for (const type of INPUT_EVENTS) win?.addEventListener?.(type, mark, { passive: true })
  poll.start()
  return () => {
    poll.stop()
    for (const type of INPUT_EVENTS) win?.removeEventListener?.(type, mark)
  }
}

const count = (value) => (Number.isFinite(value) && value >= 0 ? value : 0)

/** Request counts of the last hour: { state: 'ok', totals, bars } | { state: 'error', status } | { state: 'off' }. */
function readUsage(raw) {
  if (raw?.state === 'error') return { state: 'error', status: Number.isInteger(raw.status) ? raw.status : 0 }
  if (raw?.state !== 'ok' || !Array.isArray(raw.series)) return { state: 'off' }
  const totals = {}
  const bars = {}
  for (const meta of SERVICES) {
    if (!meta.usage) continue
    totals[meta.usage] = count(raw.totals?.[meta.usage])
    bars[meta.usage] = raw.series.map((bucket) => count(bucket?.[meta.usage]))
  }
  return { state: 'ok', totals, bars }
}

/** { checkedAt, services: { postgres: {state, ms}, ... } } or null when unusable. */
export function readStatus(payload) {
  if (payload === null || typeof payload !== 'object' || payload.ok !== true) return null
  if (typeof payload.checkedAt !== 'string' || !Array.isArray(payload.services)) return null
  const services = {}
  for (const meta of SERVICES) {
    const item = payload.services.find((entry) => entry?.key === meta.key)
    if (!item || !Object.hasOwn(STATES, item.state) || !Number.isInteger(item.ms) || item.ms < 0) return null
    services[meta.key] = { state: item.state, ms: item.ms }
  }
  return { checkedAt: payload.checkedAt, services, usage: readUsage(payload.usage) }
}
