<script setup>
// The app-wide decorative background on signed-in screens.
//
// It is mounted by src/components/AppLayout.vue only: employee, HR and admin
// pages get it, while /login, /set-pin, /change-pin, /pending, the public meeting
// registration page and the printed leave form never render that layout, so no
// canvas is ever created there. The same holds for the GSAP motion helpers, which
// are installed from here - so the anonymous pages get neither the scene nor the
// motion, and neither library is fetched for them.
//
// The layer is aria-hidden, fixed, pointer-events: none and painted at z-index 0
// under the content box, so it can never cover a link, a field or the dock.
//
// The 3D field itself is TresJS (see ./background/TresBackdrop.vue): this file owns
// the tier decision, the benchmark, the CSS tier flag and the fallback to the flat
// gradient. src/lib/background-quality.js stays the single source of truth for the
// budgets, and src/lib/background-scene.js for what is drawn.
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  BENCHMARK,
  QUALITY_TIERS,
  createBenchmark,
  deviceHints,
  initialTier,
  normalizedTier,
} from '../lib/background-quality.js'
import { fadeRoute, installUiMotion } from '../lib/motion.js'
import { afterFirstPaint } from '../lib/after-first-paint.js'

// Loaded only for a tier that actually draws, so a reduced-motion or static visitor
// never downloads TresJS at all.
const TresBackdrop = defineAsyncComponent(() => import('./background/TresBackdrop.vue'))

// The root element is aria-hidden because the layer carries no information:
// every text node, button and leave row stays ordinary HTML on top of it.
const hints = deviceHints()
// Decided before the first paint, so a phone or a reduced-motion visitor never
// flashes a canvas.
const tier = ref(initialTier(hints))

// Undefined outside a router (unit tests mount this on its own).
const route = useRoute()
const router = useRouter()

const config = computed(() => QUALITY_TIERS[tier.value])
const isStatic = computed(() => tier.value === 'static')
// The scene mounts after the first paint, so the page's own content is never
// held back by the renderer chunk. The tier flag is still set before paint.
const sceneReady = ref(false)
// TresJS clamps devicePixelRatio to this range; low drops below 1 on purpose.
const dpr = computed(() => {
  const cap = config.value.pixelRatioCap
  return cap < 1 ? [cap, cap] : [1, cap]
})

// The panels' frosting is CSS, so the tier is published on <html>: medium and low
// drop to an 8px blur (and lose tilt), static drops the blur entirely. Removing the
// attribute on unmount sends the panels back to the full-strength default, which is
// also what /login (no background at all) uses.
let releaseMotion = () => {}
let unmounted = false

function dropMotion() {
  releaseMotion()
  releaseMotion = () => {}
}

watch(
  tier,
  (value) => {
    if (value === 'static') dropMotion()
    if (typeof document === 'undefined') return
    document.documentElement.dataset.bgTier = value
  },
  { immediate: true }
)

let benchmark = null
let probeId = 0
let lastProbeAt = 0
let warmUntil = 0
let cancelDeferred = () => {}

/**
 * The tier benchmark. It samples raw frame times on its own rAF for at most one
 * 60-frame window, so the tier's own frame cap can never flatter the measurement,
 * and it stops by itself: nothing keeps ticking after the verdict.
 */
function probe(now) {
  probeId = 0
  if (!benchmark || benchmark.done) return

  if (!warmUntil) warmUntil = now + BENCHMARK.warmupMs
  if (now < warmUntil) {
    probeId = requestAnimationFrame(probe)
    return
  }

  const delta = lastProbeAt > 0 ? now - lastProbeAt : 0
  lastProbeAt = now

  // A pause this long is a hidden tab, not a slow frame.
  if (delta > 0 && delta < 1000) {
    const verdict = benchmark.push(delta)
    if (verdict.decided) {
      switchTo(verdict.tier)
      return
    }
    if (verdict.done) return
  }

  probeId = requestAnimationFrame(probe)
}

function onReady() {
  canvasReady = true
  startProbe()
}

/** Called when a canvas is ready: once per tier, so a tier that is still too slow drops again. */
function startProbe() {
  if (probeId || !benchmark || benchmark.done) return
  lastProbeAt = 0
  warmUntil = 0
  probeId = requestAnimationFrame(probe)
}

function switchTo(name) {
  const next = normalizedTier(name)
  if (next === tier.value) return
  // The scene re-renders for the new budget; static unmounts the canvas entirely.
  canvasReady = false
  land()
  tier.value = next
}

function fallbackToStatic() {
  if (probeId) cancelAnimationFrame(probeId)
  probeId = 0
  benchmark = null
  canvasReady = false
  land()
  tier.value = 'static'
}

// ---- Route change: the old page fades, the camera flies, the new page appears ---
// The new page mounts and loads its data at once; it is only held back from view
// until the camera has arrived.
let canvasReady = false
let landingTimer = 0

const mainElement = () => document.querySelector('.app-layout-inner main')

function hold() {
  document.documentElement.dataset.sceneFlying = ''
  clearTimeout(landingTimer)
  // A paused or lost canvas must never keep a page hidden.
  landingTimer = setTimeout(land, 2000)
}

/** Lets the page appear: the CSS entrance plays from here. */
function land() {
  clearTimeout(landingTimer)
  if (typeof document !== 'undefined') delete document.documentElement.dataset.sceneFlying
}

let leaving = null
const stopLeaving = router?.beforeResolve(async (to, from) => {
  // A hidden tab paints nothing, so the fade would never finish there.
  if (!canvasReady || isStatic.value || to.path === from.path || document.hidden) return
  leaving = mainElement()?.animate?.({ opacity: [1, 0] }, { duration: 180, easing: 'ease-out', fill: 'forwards' })
  await leaving?.finished.catch(() => {})
})
// Also runs for a navigation that was cancelled or blocked: the page that stays must come back.
const stopArriving = router?.afterEach(() => {
  leaving?.cancel()
  leaving = null
})

async function onRouteChange() {
  // Static draws no scene and loads no GSAP, so there is no route fade to play.
  if (isStatic.value || !sceneReady.value) return
  if (canvasReady) {
    hold()
    return
  }
  await nextTick()
  const page =
    document.querySelector('.app-layout-inner > main') ||
    document.querySelector('.app-layout-inner > *:last-child')
  await fadeRoute(page)
}

onMounted(() => {
  // Everything costly waits for the first paint: the renderer chunk, the
  // benchmark and GSAP. A static tier draws nothing, so it loads neither.
  cancelDeferred = afterFirstPaint(() => {
    if (!isStatic.value) sceneReady.value = true

    benchmark = createBenchmark(tier.value, {
      coarsePointer: hints.coarsePointer,
      reducedMotion: hints.reducedMotion,
    })

    // Interface motion (GSAP) is installed from the signed-in shell only, and
    // only after its lazy import resolves. A failure leaves a working, still
    // page. The static tier keeps its no-motion state and never fetches GSAP.
    if (!isStatic.value) {
      installUiMotion(document, tier.value).then((release) => {
        if (typeof release !== 'function') return
        // The page may have closed, or dropped to static, while GSAP was loading.
        if (unmounted || isStatic.value) release()
        else releaseMotion = release
      })
    }
    onRouteChange()
  })
})

watch(() => route?.path, onRouteChange)

onBeforeUnmount(() => {
  unmounted = true
  stopLeaving?.()
  stopArriving?.()
  leaving?.cancel()
  land()
  cancelDeferred()
  if (probeId) cancelAnimationFrame(probeId)
  probeId = 0
  benchmark = null
  dropMotion()
  if (typeof document !== 'undefined') delete document.documentElement.dataset.bgTier
})
</script>

<template>
  <div
    class="app-background"
    :class="`app-background--${tier}`"
    :data-tier="tier"
    data-app-background
    aria-hidden="true"
  >
    <TresBackdrop v-if="!isStatic && sceneReady" :key="tier" :config="config" :dpr="dpr" :path="route?.path" @ready="onReady" @arrived="land" @failed="fallbackToStatic" />
    <!-- Film grain and a soft vignette: one still CSS layer, no per-frame work. -->
    <div class="app-background-grain" aria-hidden="true"></div>
  </div>
</template>

<style scoped>
/* Fixed, full viewport, behind the content box (which is z-index 1 in the
   layout). pointer-events: none means even a stray click passes through. */
.app-background {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  /* Also the whole of the "static" tier: no canvas, just this dusty-pink
     field. It is the visible backdrop, so it is not toned down by a veil. */
  background:
    radial-gradient(60% 46% at 50% 40%, rgba(255, 243, 234, 0.9) 0%, rgba(255, 243, 234, 0) 100%),
    linear-gradient(180deg, #dfc3c0 0%, #f0dedb 46%, #e3c0b7 100%);
}

.app-background-grain {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .3 0 0 0 0 .2 0 0 0 0 .18 0 0 0 .22 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E"),
    radial-gradient(120% 110% at 50% 45%, rgba(120, 70, 62, 0) 58%, rgba(120, 70, 62, 0.2) 100%);
}
</style>
