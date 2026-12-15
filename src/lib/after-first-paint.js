// Runs one callback after the browser has painted its first content, so a heavy
// decorative chunk is never fetched or mounted at the same time as the page's
// own code.
//
// The paint signal is the browser's own `first-contentful-paint` entry: a
// PerformanceObserver reports it, and the callback then waits for an idle
// moment (with a timeout, so the scene still arrives on a busy page). Engines
// without the observer fall back to two animation frames, then a zero timer.
//
// If the entry never arrives, a deadline of FCP_DEADLINE_MS still schedules the
// callback, so the scene cannot wait forever.
//
// The return value cancels every pending step, so an unmounted component never
// mounts its scene afterwards.
export const FCP_DEADLINE_MS = 2500

export function afterFirstPaint(callback, win = typeof window === 'undefined' ? null : window) {
  if (!win || typeof callback !== 'function') return () => {}

  let cancelled = false
  let observer = null
  let frame = 0
  let idleId = 0
  let timer = 0
  let deadline = 0

  const schedule = () => {
    if (cancelled) return
    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(() => {
        if (!cancelled) callback()
      }, { timeout: 1200 })
      return
    }
    callback()
  }

  const clearDeadline = () => {
    if (!deadline) return
    if (typeof win.clearTimeout === 'function') win.clearTimeout(deadline)
    deadline = 0
  }

  const cancel = () => {
    cancelled = true
    observer?.disconnect()
    observer = null
    clearDeadline()
    if (frame && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frame)
    if (idleId && typeof win.cancelIdleCallback === 'function') win.cancelIdleCallback(idleId)
    if (timer) win.clearTimeout(timer)
  }

  const perf = win.performance
  if (typeof win.PerformanceObserver === 'function' && typeof perf?.getEntriesByName === 'function') {
    if (perf.getEntriesByName('first-contentful-paint').length > 0) {
      schedule()
      return cancel
    }
    try {
      observer = new win.PerformanceObserver((list) => {
        if (!list.getEntries().some((entry) => entry.name === 'first-contentful-paint')) return
        observer?.disconnect()
        observer = null
        clearDeadline()
        schedule()
      })
      observer.observe({ type: 'paint', buffered: true })
      // A page that never reports the entry must not keep the scene waiting.
      if (typeof win.setTimeout === 'function') {
        deadline = win.setTimeout(() => {
          deadline = 0
          observer?.disconnect()
          observer = null
          schedule()
        }, FCP_DEADLINE_MS)
      }
      return cancel
    } catch {
      observer = null
    }
  }

  if (typeof win.requestAnimationFrame === 'function') {
    frame = win.requestAnimationFrame(() => {
      frame = win.requestAnimationFrame(schedule)
    })
  } else {
    timer = win.setTimeout(schedule, 0)
  }

  return cancel
}
