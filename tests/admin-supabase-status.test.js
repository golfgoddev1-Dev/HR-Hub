import { describe, expect, it, vi } from 'vitest'
import {
  ACTIVE_WINDOW_MS,
  REFRESH_SECONDS,
  SERVICES,
  readStatus,
  startAutoRefresh,
} from '../src/lib/admin-supabase-status.js'

function fakeWindow() {
  const listeners = new Map()
  return {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
    fire: (type) => listeners.get(type)?.(),
    count: () => listeners.size,
  }
}

describe('startAutoRefresh', () => {
  it('checks at once and every REFRESH_SECONDS while visible, and stops when told', async () => {
    vi.useFakeTimers()
    const check = vi.fn()
    const win = fakeWindow()
    const stop = startAutoRefresh(check, { doc: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, win })
    expect(check).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(REFRESH_SECONDS * 1000)
    expect(check).toHaveBeenCalledTimes(2)
    stop()
    expect(win.count()).toBe(0)
    await vi.advanceTimersByTimeAsync(REFRESH_SECONDS * 1000 * 3)
    expect(check).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('stops checking when nobody touched the page, so an idle session can expire', async () => {
    vi.useFakeTimers()
    expect(ACTIVE_WINDOW_MS).toBeLessThan(15 * 60 * 1000)
    const check = vi.fn()
    const win = fakeWindow()
    const stop = startAutoRefresh(check, { doc: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, win, now: () => Date.now() })
    await vi.advanceTimersByTimeAsync(ACTIVE_WINDOW_MS + REFRESH_SECONDS * 1000)
    const callsWhileIdle = check.mock.calls.length
    await vi.advanceTimersByTimeAsync(REFRESH_SECONDS * 1000 * 5)
    expect(check.mock.calls.length).toBe(callsWhileIdle)
    win.fire('pointerdown')
    await vi.advanceTimersByTimeAsync(REFRESH_SECONDS * 1000)
    expect(check.mock.calls.length).toBe(callsWhileIdle + 1)
    stop()
    vi.useRealTimers()
  })
})

const reply = (state = 'ok') => ({
  ok: true,
  checkedAt: '2026-12-23T05:00:00.000Z',
  services: SERVICES.map((s) => ({ key: s.key, state, ms: 42 })),
})

describe('readStatus', () => {
  it('reads a full reply', () => {
    expect(readStatus(reply()).services.auth).toEqual({ state: 'ok', ms: 42 })
  })

  it('reads the hourly counts, and treats a missing or broken usage block as off', () => {
    const withUsage = { ...reply(), usage: { state: 'ok', totals: { auth: 3, realtime: 1, rest: 15 }, series: [{ auth: 1, realtime: 0, rest: 5 }, { auth: 2, realtime: 1, rest: 10 }] } }
    const read = readStatus(withUsage).usage
    expect(read.totals.rest).toBe(15)
    expect(read.bars.auth).toEqual([1, 2])
    expect(readStatus(reply()).usage).toEqual({ state: 'off' })
    expect(readStatus({ ...reply(), usage: { state: 'error', status: 403 } }).usage).toEqual({ state: 'error', status: 403 })
  })

  it('rejects anything unusable instead of showing zeros', () => {
    expect(readStatus(null)).toBeNull()
    expect(readStatus({ ...reply(), ok: false })).toBeNull()
    expect(readStatus(reply('toString'))).toBeNull()
    expect(readStatus({ ...reply(), services: reply().services.slice(1) })).toBeNull()
    const bad = reply()
    bad.services[0].ms = -1
    expect(readStatus(bad)).toBeNull()
  })
})
