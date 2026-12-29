// The one place that decides how much 3D the app background may draw.
//
// Everything here is a pure function of plain values (device hints, frame
// times), so the tier policy is unit-tested without a GPU, a WebGL context or a
// real Three.js. src/components/AppBackground3D.vue owns the canvas; this module
// owns the budget.
//
// The tiers, from the design brief. `objectCount` is the cap on every object in
// the scene (the water, the arcade and its reflection, the doorway, steps, hills,
// rocks, lotus, pearls, petals and butterflies; see scenePlan in background-scene.js, which is tested
// against it); particles are counted separately because they are one draw call
// of point sprites. `glassBlur` is the CSS cost the panels may spend at that
// tier, so a mid or low device pays less for the frosting than for the scene.
//
// - high:   up to 120 objects, up to 300 particles, pixel ratio 1.5, screen rate
// - medium: up to 60 objects, up to 120 particles, pixel ratio 1.0, screen rate
// - low:    up to 24 objects, up to 40 particles, pixel ratio 0.75, 30 fps
// - static: no WebGL at all, the CSS gradient only, no glass blur
//
// High and medium cast sun shadows and reflect the courtyard in the water
// (src/lib/water-pass.js); medium redraws its shadows only now
// and then. Only high adds the lens (src/lib/lens-pass.js). The camera follows the mouse on
// every tier that draws. The benchmark drops a device that cannot keep up.
// targetFps sits between the steps of real screens: a limit of exactly 60 dropped every
// third frame of a 60 Hz screen. 95 draws all of 60 and 90 Hz, 60 at 120 Hz and 72 at 144 Hz; 32 draws 30.
export const QUALITY_TIERS = Object.freeze({
  high: Object.freeze({
    name: 'high',
    objectCount: 120,
    waterCols: 60,
    waterRows: 40,
    archSegments: 24,
    mirror: true,
    stepCount: 7,
    hillCount: 2,
    rockCount: 4,
    lotusCount: 5,
    pearlCount: 3,
    petalCount: 12,
    butterflyCount: 2,
    particleCount: 260,
    pixelRatioCap: 1.5,
    targetFps: 95,
    shadows: true,
    postProcessing: true,
    material: 'standard',
    mouseParallax: true,
    glassBlur: 18,
  }),
  medium: Object.freeze({
    name: 'medium',
    objectCount: 60,
    waterCols: 30,
    waterRows: 20,
    archSegments: 14,
    mirror: true,
    stepCount: 5,
    hillCount: 2,
    rockCount: 2,
    lotusCount: 3,
    pearlCount: 2,
    petalCount: 8,
    butterflyCount: 1,
    particleCount: 120,
    pixelRatioCap: 1,
    targetFps: 95,
    shadows: true,
    postProcessing: false,
    material: 'lambert',
    mouseParallax: true,
    glassBlur: 8,
  }),
  low: Object.freeze({
    name: 'low',
    objectCount: 24,
    waterCols: 12,
    waterRows: 8,
    archSegments: 8,
    mirror: false,
    stepCount: 3,
    hillCount: 0,
    rockCount: 1,
    lotusCount: 0,
    pearlCount: 1,
    petalCount: 5,
    butterflyCount: 0,
    particleCount: 32,
    pixelRatioCap: 0.75,
    targetFps: 32,
    shadows: false,
    postProcessing: false,
    material: 'basic',
    mouseParallax: true,
    glassBlur: 8,
  }),
  static: Object.freeze({
    name: 'static',
    objectCount: 0,
    waterCols: 0,
    waterRows: 0,
    archSegments: 0,
    mirror: false,
    stepCount: 0,
    hillCount: 0,
    rockCount: 0,
    lotusCount: 0,
    pearlCount: 0,
    petalCount: 0,
    butterflyCount: 0,
    particleCount: 0,
    pixelRatioCap: 1,
    targetFps: 0,
    shadows: false,
    postProcessing: false,
    material: 'none',
    mouseParallax: false,
    glassBlur: 0,
  }),
})

// The glass panels: a blur inside the 14-20px band at high, the reduced 8px on
// medium and low, and no blur at all on the static tier. The tint is never below
// GLASS_TINT.min, which is what keeps muted text at AA over the darkest scene
// pixel that can show through.
export const GLASS = Object.freeze({
  blurMin: 14,
  blurMax: 20,
  reducedBlur: 8,
  tintMin: 0.9,
  tintMax: 0.98,
})

/** Descending quality: every step down is final for the session. */
export const TIER_SEQUENCE = Object.freeze(['high', 'medium', 'low', 'static'])

// The benchmark window and its three thresholds, from the brief:
// drop one tier above 24 ms, allow one raise below 14 ms, and give up on WebGL
// above 40 ms while already on the lowest 3D tier.
export const BENCHMARK = Object.freeze({
  frames: 60,
  dropAboveMs: 24,
  raiseBelowMs: 14,
  staticAboveMs: 40,
  // Frames right after the scene appears compile shaders and load the page's own
  // data. They say nothing about the device, so they are not measured.
  warmupMs: 1500,
})

// A device hint only counts when it is a usable positive number.
export const DEVICE_HINT_LIMITS = Object.freeze({
  maxMemoryGb: 4,
  maxCores: 4,
})

// Nothing is painted over the canvas: the scene is the visible backdrop, and
// readability comes from the frosted panels the text sits on. The panels use a
// translucent white tint over a backdrop blur, so the number below is the floor a
// panel tint may not go under regardless of tier.
export const SURFACE_OPACITY = GLASS.tintMin

function defaultWindow() {
  return typeof window === 'undefined' ? null : window
}

function mediaMatches(win, query) {
  const media = win?.matchMedia
  if (typeof media !== 'function') return false
  try {
    return media.call(win, query)?.matches === true
  } catch {
    return false
  }
}

function finitePositive(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

/** True when the visitor asked the system for less animation. */
export function prefersReducedMotion(win = defaultWindow()) {
  return mediaMatches(win, '(prefers-reduced-motion: reduce)')
}

/** True when the primary pointer cannot point precisely (touch, pen). */
export function hasCoarsePointer(win = defaultWindow()) {
  return mediaMatches(win, '(pointer: coarse)')
}

/** True when a precise pointer is available, so mouse parallax is meaningful. */
export function hasFinePointer(win = defaultWindow()) {
  return mediaMatches(win, '(pointer: fine)')
}

/** The four hints the tier choice is built from, read once at mount. */
export function deviceHints(win = defaultWindow()) {
  const navigator = win?.navigator
  return {
    deviceMemory: finitePositive(navigator?.deviceMemory),
    hardwareConcurrency: finitePositive(navigator?.hardwareConcurrency),
    coarsePointer: hasCoarsePointer(win),
    finePointer: hasFinePointer(win),
    reducedMotion: prefersReducedMotion(win),
  }
}

export function normalizedTier(value) {
  return TIER_SEQUENCE.includes(value) ? value : 'static'
}

export function nextTierDown(tier) {
  const index = TIER_SEQUENCE.indexOf(normalizedTier(tier))
  return TIER_SEQUENCE[Math.min(index + 1, TIER_SEQUENCE.length - 1)]
}

export function nextTierUp(tier) {
  const index = TIER_SEQUENCE.indexOf(normalizedTier(tier))
  return TIER_SEQUENCE[Math.max(index - 1, 0)]
}

/**
 * The opening tier, from device hints only.
 *
 * - reduced motion wins: the scene is static, no WebGL, no motion.
 * - a coarse pointer, 4 GB of memory or 4 cores starts at medium, never high.
 * - everything else starts at high.
 */
export function initialTier(hints = {}) {
  if (hints.reducedMotion === true) return 'static'

  const memory = finitePositive(hints.deviceMemory)
  const cores = finitePositive(hints.hardwareConcurrency)

  if (hints.coarsePointer === true) return 'medium'
  if (memory !== null && memory <= DEVICE_HINT_LIMITS.maxMemoryGb) return 'medium'
  if (cores !== null && cores <= DEVICE_HINT_LIMITS.maxCores) return 'medium'

  return 'high'
}

/**
 * The benchmark that runs on the first frames and may only ever walk down the
 * tier list, with one exception: a device that started at medium or low because
 * of a hint, and turns out to be fast, may move up exactly one tier. Once
 * anything has been dropped, nothing is raised for the rest of the session, and
 * a tier that has been raised once is never measured for another raise.
 *
 * push(frameMs) is fed one frame time per animation frame. It returns
 * { tier, decided, typical, done }: `decided` means the caller must rebuild the
 * scene for the new tier, `done` means the benchmark has finished for good.
 */
export function createBenchmark(startTier, options = {}) {
  const coarsePointer = options.coarsePointer === true
  let tier = normalizedTier(startTier)
  let times = []
  let dropped = false
  let raised = false
  let done = tier === 'static' || options.reducedMotion === true

  const verdict = (decided, typical) => ({ tier, decided, typical, done })

  return {
    get tier() {
      return tier
    },
    get done() {
      return done
    },
    get dropped() {
      return dropped
    },
    push(frameMs) {
      if (done) return verdict(false, null)

      const ms = Number(frameMs)
      if (!Number.isFinite(ms) || ms <= 0) return verdict(false, null)

      times.push(ms)
      if (times.length < BENCHMARK.frames) return verdict(false, null)

      // The middle frame, not the mean: one long hitch says nothing about the device.
      const typical = times.sort((a, b) => a - b)[times.length >> 1]
      times = []

      // The lowest 3D tier gives up entirely, but only past its own threshold:
      // between 24 and 40 ms it stays at low, which is what low is for.
      if (tier === 'low') {
        if (typical > BENCHMARK.staticAboveMs) {
          tier = 'static'
          dropped = true
          done = true
          return verdict(true, typical)
        }
      } else if (typical > BENCHMARK.dropAboveMs) {
        tier = nextTierDown(tier)
        dropped = true
        done = tier === 'static'
        return verdict(true, typical)
      }

      if (
        typical < BENCHMARK.raiseBelowMs &&
        !dropped &&
        !raised &&
        !coarsePointer &&
        (tier === 'low' || tier === 'medium')
      ) {
        tier = nextTierUp(tier)
        raised = true
        // One raise is all a session gets: after that the tier is settled.
        done = true
        return verdict(true, typical)
      }

      done = true
      return verdict(false, typical)
    },
  }
}


