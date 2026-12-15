// The one deferral helper: the scene and GSAP wait for the first painted frame
// and then for an idle moment. An unmounted component can cancel the wait.
import { describe, expect, it, vi } from 'vitest'

import { FCP_DEADLINE_MS, afterFirstPaint } from '../src/lib/after-first-paint.js'

function frameWindow() {
  const frames = []
  return {
    frames,
    win: {
      requestAnimationFrame: (callback) => {
        frames.push(callback)
        return frames.length
      },
      cancelAnimationFrame: vi.fn(),
    },
  }
}

describe('afterFirstPaint', () => {
  function observerSpy() {
    const observers = []
    class FakeObserver {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }
      observe() {}
      disconnect() {}
    }
    return { observers, FakeObserver }
  }

  it('waits for the first-contentful-paint entry, then an idle callback', () => {
    const { observers, FakeObserver } = observerSpy()
    const idle = []
    const win = {
      PerformanceObserver: FakeObserver,
      performance: { getEntriesByName: () => [] },
      requestIdleCallback: (callback, options) => {
        idle.push({ callback, options })
        return 7
      },
      cancelIdleCallback: vi.fn(),
    }
    const run = vi.fn()

    afterFirstPaint(run, win)
    expect(observers).toHaveLength(1)
    expect(run).not.toHaveBeenCalled()

    observers[0].callback({ getEntries: () => [{ name: 'first-paint' }] })
    expect(run).not.toHaveBeenCalled()

    observers[0].callback({ getEntries: () => [{ name: 'first-contentful-paint' }] })
    expect(idle[0].options).toEqual({ timeout: 1200 })
    expect(run).not.toHaveBeenCalled()

    idle[0].callback()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('schedules anyway when the paint entry never arrives', () => {
    const { observers, FakeObserver } = observerSpy()
    const timers = []
    const idle = []
    const clearTimeout = vi.fn()
    const win = {
      PerformanceObserver: FakeObserver,
      performance: { getEntriesByName: () => [] },
      setTimeout: (callback, ms) => {
        timers.push({ callback, ms })
        return 11
      },
      clearTimeout,
      requestIdleCallback: (callback, options) => {
        idle.push({ callback, options })
        return 7
      },
      cancelIdleCallback: vi.fn(),
    }
    const run = vi.fn()

    afterFirstPaint(run, win)
    expect(timers).toHaveLength(1)
    expect(timers[0].ms).toBe(FCP_DEADLINE_MS)
    expect(run).not.toHaveBeenCalled()

    timers[0].callback()
    expect(run).not.toHaveBeenCalled()
    idle[0].callback()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('clears the deadline when the paint entry arrives or the wait is cancelled', () => {
    const { observers, FakeObserver } = observerSpy()
    const clearTimeout = vi.fn()
    const win = {
      PerformanceObserver: FakeObserver,
      performance: { getEntriesByName: () => [] },
      setTimeout: () => 11,
      clearTimeout,
      requestIdleCallback: () => 7,
      cancelIdleCallback: vi.fn(),
    }

    afterFirstPaint(vi.fn(), win)
    observers[0].callback({ getEntries: () => [{ name: 'first-contentful-paint' }] })
    expect(clearTimeout).toHaveBeenCalledWith(11)

    const stop = afterFirstPaint(vi.fn(), win)
    stop()
    expect(clearTimeout).toHaveBeenCalledTimes(2)
  })

  it('waits two frames, then an idle callback with a timeout', () => {
    const { frames, win } = frameWindow()
    const idle = []
    const cancelIdle = vi.fn()
    win.requestIdleCallback = (callback, options) => {
      idle.push({ callback, options })
      return 7
    }
    win.cancelIdleCallback = cancelIdle
    const run = vi.fn()

    const stop = afterFirstPaint(run, win)
    expect(frames).toHaveLength(1)
    expect(run).not.toHaveBeenCalled()

    frames[0]()
    expect(frames).toHaveLength(2)
    expect(run).not.toHaveBeenCalled()

    frames[1]()
    expect(idle[0].options).toEqual({ timeout: 1200 })
    expect(run).not.toHaveBeenCalled()

    idle[0].callback()
    expect(run).toHaveBeenCalledTimes(1)

    stop()
    expect(cancelIdle).toHaveBeenCalledWith(7)
  })

  it('runs after two frames when idle callbacks are missing', () => {
    const { frames, win } = frameWindow()
    const run = vi.fn()

    afterFirstPaint(run, win)
    frames[0]()
    expect(run).not.toHaveBeenCalled()

    frames[1]()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('falls back to a timer, and does nothing without a window', () => {
    const timers = []
    const win = {
      setTimeout: (callback) => {
        timers.push(callback)
        return 3
      },
      clearTimeout: vi.fn(),
    }
    const run = vi.fn()

    afterFirstPaint(run, win)
    timers[0]()
    expect(run).toHaveBeenCalledTimes(1)

    const stop = afterFirstPaint(run, null)
    expect(typeof stop).toBe('function')
    expect(stop()).toBeUndefined()
  })
})
