// Pointer and scroll motion for a real mouse: a ring that trails the pointer,
// controls that lean towards it, and panels that bend with the scroll speed.
// Installed by motion.js only, so touch, reduced motion and the static tier never
// run it. Its one frame loop stops as soon as everything is at rest.
const LINK = 'a, button, select, summary, label, [role="button"], [data-press]'
const TEXT = 'input, textarea, [contenteditable="true"]'
const MAGNET = '.dock-open, .dock-item, .dock-sheet-close, .back, .back-link'
const LIFTED = '.card, .summary-item, .push-card'
const PANEL = '.card, .summary-item, .push-card, main > *'
  .split(', ')
  .map((part) => `.app-layout-inner ${part}`)
  .join(', ')

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value))

/** Degrees a panel bends for a scroll speed; a tall one bends less, or its far edge would swing. */
export function bendFor(speed, height) {
  return clamp(speed * 0.07, 6) * Math.min(1, 360 / Math.max(1, height))
}

export function installStudioMotion(gsap, root = document) {
  const ring = document.createElement('div')
  ring.className = 'cursor-ring'
  ring.setAttribute('aria-hidden', 'true')
  document.body.append(ring)

  const at = { x: 0, y: 0, tx: 0, ty: 0, size: 0, goal: 0, seen: false }
  let frame = 0
  let magnet = null
  let magnetBox = null
  let speed = 0
  let bend = 0
  let lastScroll = window.scrollY
  let panels = []
  let gathered = 0

  const wake = () => {
    if (!frame) frame = requestAnimationFrame(step)
  }

  // A card under the pointer belongs to the hover lift in motion.js.
  const lifted = (element) => element.matches(LIFTED) && element.matches(':hover')

  /** Leaves no transform behind: one would become the frame of any fixed layer inside. */
  function flatten(element) {
    if (!lifted(element)) gsap.set(element, { clearProps: 'transform' })
  }

  /** The outermost panels on screen. Forms and tables stay flat, and so does anything fixed. */
  function gather(now) {
    if (now - gathered < 200) return
    gathered = now
    const next = [...document.querySelectorAll(PANEL)]
      .filter((element) => !element.querySelector('.card, .summary-item, .form-control, table, [role="dialog"]') && !lifted(element))
      .filter((element) => getComputedStyle(element).position !== 'fixed')
      .filter((element) => !element.parentElement?.closest('.card, .summary-item, .push-card'))
      .map((element) => ({ element, box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.height > 0 && box.bottom > 0 && box.top < window.innerHeight)
    for (const { element } of panels) {
      if (!next.some((item) => item.element === element)) flatten(element)
    }
    panels = next
  }

  function step(now) {
    frame = 0
    const dx = at.tx - at.x
    const dy = at.ty - at.y
    at.x += dx * 0.2
    at.y += dy * 0.2
    at.size += (at.goal - at.size) * 0.18
    const pull = Math.min(0.45, Math.hypot(dx, dy) / 260)
    const turn = Math.atan2(dy, dx)
    ring.style.transform =
      `translate3d(${at.x}px, ${at.y}px, 0) rotate(${turn}rad) ` +
      `scale(${at.size * (1 + pull)}, ${at.size * (1 - pull)})`

    speed *= 0.86
    bend += (speed - bend) * 0.16
    const bending = Math.abs(bend) > 0.4
    if (bending) {
      gather(now)
      for (const { element, box } of panels) {
        gsap.set(element, { rotationX: bendFor(bend, box.height), transformPerspective: 1100 })
      }
    } else if (panels.length) {
      for (const { element } of panels) flatten(element)
      panels = []
      gathered = 0
    }

    if (bending || Math.abs(speed) > 0.4 || Math.hypot(dx, dy) > 0.2 || Math.abs(at.goal - at.size) > 0.01) wake()
  }

  function letGo() {
    if (!magnet) return
    gsap.to(magnet, { x: 0, y: 0, duration: 1.1, ease: 'elastic.out(1, 0.35)', overwrite: 'auto', clearProps: 'transform' })
    magnet = null
  }

  function onMove(event) {
    if (event.pointerType === 'touch') return
    at.tx = event.clientX
    at.ty = event.clientY
    if (!at.seen) {
      at.seen = true
      at.x = at.tx
      at.y = at.ty
    }
    const over = event.target?.closest ? event.target : null
    // Away over text fields, where it would sit on the caret; wider over a control.
    if (over?.closest(TEXT)) at.goal = 0
    else at.goal = over?.closest(LINK) ? 1.5 : 1

    const next = over?.closest(MAGNET) ?? null
    if (next !== magnet) {
      letGo()
      magnet = next
      magnetBox = next?.getBoundingClientRect() ?? null
    }
    if (magnet) {
      gsap.to(magnet, {
        x: clamp((event.clientX - magnetBox.left - magnetBox.width / 2) * 0.25, 12),
        y: clamp((event.clientY - magnetBox.top - magnetBox.height / 2) * 0.3, 8),
        duration: 0.5,
        ease: 'expo.out',
        overwrite: 'auto',
      })
    }
    wake()
  }

  function onLeave() {
    at.goal = 0
    letGo()
    wake()
  }

  function onScroll() {
    const now = window.scrollY
    speed = clamp(speed + (now - lastScroll) * 0.5, 120)
    lastScroll = now
    wake()
  }

  root.addEventListener('pointermove', onMove, { passive: true })
  document.documentElement.addEventListener('pointerleave', onLeave)
  window.addEventListener('scroll', onScroll, { passive: true })

  return () => {
    cancelAnimationFrame(frame)
    root.removeEventListener('pointermove', onMove)
    document.documentElement.removeEventListener('pointerleave', onLeave)
    window.removeEventListener('scroll', onScroll)
    if (magnet) gsap.killTweensOf?.(magnet)
    for (const { element } of panels) flatten(element)
    ring.remove()
  }
}
