// UI motion, in one small module.
//
// GSAP is the animation engine for the interface (not for the 3D field, which
// animates in its own render loop). It is imported lazily, one dynamic import
// inside loadGsap(), so the library keeps its own chunk and the entry bundle never
// sees it. Core only: every animation below is a plain tween, so no plugin is
// needed and none is imported.
//
// Every duration, curve, lift and press here comes from src/lib/motion-tokens.js:
// the same numbers the CSS custom properties carry, so the GSAP side and the CSS
// side can never drift apart.
//
// Rules this module keeps:
// - transform and opacity only, never width, height, top, left or margin;
// - reduced motion jumps straight to the final state, with no animation at all;
// - failure is silent: if the import throws, every helper is a no-op or paints the
//   final value, and the page still renders and works with no motion.
import { afterFirstPaint } from './after-first-paint.js'
import { deviceHints, initialTier, prefersReducedMotion } from './background-quality.js'
import { DURATION, EASE, ENTRANCE, LIFT, PRESS } from './motion-tokens.js'
import { installStudioMotion } from './studio-motion.js'

const PRESS_SELECTOR = 'button, .v-btn, .primary-link, .form-btn, [data-press]'
const LIFT_SELECTOR = '.card, .summary-item, .push-card'
const FINE_POINTER = '(hover: hover) and (pointer: fine)'

const seconds = (ms) => ms / 1000

let gsapPromise = null

function loadGsap() {
  if (!gsapPromise) {
    gsapPromise = import('gsap')
      .then((module) => module.gsap ?? module.default ?? null)
      .catch(() => null)
  }
  return gsapPromise
}

function reduced() {
  return prefersReducedMotion()
}

/**
 * True when the page is on the static tier, so no motion library is needed.
 * The shell publishes the live tier on <html>; before it does, the same device
 * hints the shell starts from decide (reduced motion is the static case).
 */
function staticTier() {
  if (typeof document === 'undefined') return false
  const published = document.documentElement.dataset.bgTier
  if (published) return published === 'static'
  return initialTier(deviceHints()) === 'static'
}

function firstPaintSeen() {
  try {
    return (performance.getEntriesByName?.('first-contentful-paint')?.length ?? 0) > 0
  } catch {
    return false
  }
}

function finePointer() {
  if (typeof window === 'undefined') return false
  try {
    return window.matchMedia?.(FINE_POINTER)?.matches === true
  } catch {
    return false
  }
}

const latestCount = new WeakMap()

/**
 * Count a number up to the value the page already shows.
 *
 * The element keeps its own metrics: only its text changes, so nothing reflows.
 * Resolves to the final value, and paints it immediately when the tween cannot
 * run (reduced motion, no GSAP, an unmounted element).
 */
export async function countUp(element, target, options = {}) {
  const to = Number(target)
  const final = Number.isFinite(to) ? to : 0
  if (!element) return final

  // Only the newest call for an element may paint. A page counts once on mount (to
  // zero) and again when its data lands; the older call must not win the race.
  const call = {}
  latestCount.set(element, call)
  const paint = (value) => {
    if (latestCount.get(element) === call) element.textContent = String(Math.round(value))
  }

  // The static tier asks for no motion, so the number is painted at once and
  // GSAP is never fetched for it.
  if (reduced() || staticTier()) {
    paint(final)
    return final
  }

  // GSAP is fetched only after the first paint, so the page's own content is
  // never held back by the animation chunk. The tier can turn static while we
  // wait (the shell benchmark), so it is checked again.
  const waitedForPaint = !firstPaintSeen()
  if (waitedForPaint) {
    await new Promise((resolve) => {
      afterFirstPaint(() => resolve())
    })
    if (reduced() || staticTier()) {
      paint(final)
      return final
    }
  }

  // After a pre-paint wait the page already painted the number shown in the
  // element. Counting from zero now would flash the value backwards, so count
  // from what is shown and skip the tween when it is already the final value.
  const shown = waitedForPaint ? Number(element.textContent) : 0
  const start = Number.isFinite(shown) ? shown : 0
  if (start === final) {
    paint(final)
    return final
  }

  const gsap = await loadGsap()
  if (!gsap || typeof gsap.to !== 'function') {
    paint(final)
    return final
  }

  const durationMs = options.durationMs ?? DURATION.entrance

  // Tween a plain counter, never the DOM node's text directly. It starts at the
  // shown value (zero for a normal post-paint update) and only steps upward.
  const counter = { value: start }
  try {
    gsap.to(counter, {
      value: final,
      duration: seconds(durationMs),
      ease: EASE.gsap,
      overwrite: true,
      onUpdate: () => paint(counter.value),
      onComplete: () => paint(final),
    })
  } catch {
    paint(final)
  }
  return final
}

/** A route change: the new page fades in and slides the token rise up. */
export async function fadeRoute(element) {
  if (!element) return
  if (reduced()) return

  const gsap = await loadGsap()
  if (!gsap) return
  try {
    gsap.fromTo(
      element,
      { opacity: ENTRANCE.opacityFrom, y: ENTRANCE.rise },
      {
        opacity: ENTRANCE.opacityTo,
        y: 0,
        duration: seconds(DURATION.route),
        ease: EASE.gsap,
        overwrite: true,
        clearProps: 'transform,opacity',
      }
    )
  } catch {
    // No motion is a valid outcome; the page is already visible.
  }
}

/**
 * Install the interface motion for a signed-in shell: press feedback on controls
 * and a lift on cards, both delegated so they work for pages that mount later.
 * Returns a cleanup that removes the listeners and any running tweens.
 *
 * Reduced motion, a coarse pointer or a failed import all end here with a no-op:
 * the page is usable, it simply does not move.
 */
export async function installUiMotion(
  root = typeof document === 'undefined' ? null : document,
  tier = 'high'
) {
  // The static tier draws no scene and asks for no motion: GSAP is not fetched.
  if (!root || reduced() || tier === 'static') return () => {}

  const gsap = await loadGsap()
  if (!gsap) return () => {}

  const tweened = new Set()

  const closest = (event, selector) => {
    const target = event.target
    if (!target || typeof target.closest !== 'function') return null
    return target.closest(selector)
  }

  // The control under the finger. Release always lets this one go, because the
  // pointer may be lifted somewhere else after a drag.
  let pressed = null

  const onPointerDown = (event) => {
    release()
    const control = closest(event, PRESS_SELECTOR)
    if (!control || control.disabled || control.getAttribute('aria-disabled') === 'true') return
    pressed = control
    tweened.add(control)
    try {
      gsap.to(control, {
        scale: PRESS.scale,
        duration: seconds(DURATION.press),
        ease: EASE.gsap,
        overwrite: 'auto',
      })
    } catch {
      // A control that cannot tween keeps its CSS state.
    }
  }

  const release = () => {
    const control = pressed
    pressed = null
    if (!control) return
    try {
      gsap.to(control, {
        scale: 1,
        duration: seconds(DURATION.release),
        ease: EASE.gsap,
        overwrite: 'auto',
        clearProps: 'transform',
      })
    } catch {
      // Ignore: the control is back to its resting size in CSS.
    }
  }

  // Lift and tilt follow a real mouse only, never a finger.
  const onPointerOver = (event) => {
    if (!finePointer()) return
    const card = closest(event, LIFT_SELECTOR)
    if (!card || card.contains(event.relatedTarget)) return
    // Forms and tables stay still: a tilt skews the text being typed or compared.
    if (card.querySelector('.form-control, table')) return
    tweened.add(card)
    try {
      gsap.to(card, {
        y: LIFT.y,
        transformPerspective: LIFT.perspective,
        duration: seconds(DURATION.hover),
        ease: EASE.gsap,
        overwrite: 'auto',
      })
    } catch {
      // Ignore: the hover lift is decoration.
    }
  }

  // The card turns to face the pointer. A big card turns less, so its edges never swing far.
  const onPointerMove = (event) => {
    if (!finePointer()) return
    const card = closest(event, LIFT_SELECTOR)
    if (!card || card.querySelector('.form-control, table')) return
    const box = card.getBoundingClientRect()
    if (!box.width || !box.height) return
    const turn = LIFT.rotation * Math.min(1, 320 / Math.max(box.width, box.height))
    tweened.add(card)
    try {
      gsap.to(card, {
        rotationX: (0.5 - (event.clientY - box.top) / box.height) * 2 * turn,
        rotationY: ((event.clientX - box.left) / box.width - 0.5) * 2 * turn,
        duration: seconds(DURATION.hover),
        ease: EASE.gsap,
        overwrite: 'auto',
      })
    } catch {
      // Ignore: the tilt is decoration.
    }
  }

  const onPointerOut = (event) => {
    if (!finePointer()) return
    const card = closest(event, LIFT_SELECTOR)
    if (!card || card.contains(event.relatedTarget)) return
    try {
      gsap.to(card, {
        y: 0,
        rotationX: 0,
        rotationY: 0,
        duration: seconds(DURATION.hoverOut),
        ease: EASE.gsap,
        overwrite: 'auto',
        clearProps: 'transform',
      })
    } catch {
      // Ignore.
    }
  }

  root.addEventListener('pointerdown', onPointerDown, true)
  root.addEventListener('pointerup', release, true)
  root.addEventListener('pointercancel', release, true)
  root.addEventListener('pointerover', onPointerOver, true)
  root.addEventListener('pointermove', onPointerMove, true)
  root.addEventListener('pointerout', onPointerOut, true)
  const releaseStudio = finePointer() ? installStudioMotion(gsap, root) : () => {}

  return () => {
    releaseStudio()
    root.removeEventListener('pointerdown', onPointerDown, true)
    root.removeEventListener('pointerup', release, true)
    root.removeEventListener('pointercancel', release, true)
    root.removeEventListener('pointerover', onPointerOver, true)
    root.removeEventListener('pointermove', onPointerMove, true)
    root.removeEventListener('pointerout', onPointerOut, true)
    for (const element of tweened) {
      try {
        gsap.killTweensOf(element)
      } catch {
        // Nothing to kill.
      }
    }
    tweened.clear()
  }
}
