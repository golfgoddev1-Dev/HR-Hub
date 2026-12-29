// The one navigation of every signed-in role. On wide screens it is a slim strip:
// brand, the role's four primary links as plain text, the menu button and logout.
// On phones the strip is a floating capsule at the bottom with the same four links.
//
// Both open the same panel, a paper sheet from the right that lists every section
// and item. Labels, order and targets all come from src/lib/nav-config.js.

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { takeDockEntrance } from '../lib/dock-entrance.js'
import { completeLogout, logoutRequestOptions } from '../lib/logout.js'
import { createLogoutFlow, ripplePlacement } from '../lib/logout-flow.js'
import { restoreFocus, trapTabKey } from '../lib/dialog-focus.js'
import { dockPrimaryItems } from '../lib/nav-config.js'

const props = defineProps({
  brandIcon: { type: String, required: true },
  brandTitle: { type: String, required: true },
  brandSubtitle: { type: String, default: '' },
  sections: { type: Array, required: true },
  showBrandBadge: { type: Boolean, default: false },
  // Picks the four primary links (DOCK_PRIMARY_PATHS).
  role: {
    type: String,
    default: 'employee',
    validator: (value) => ['employee', 'hr', 'meeting_controller', 'system_admin'].includes(value),
  },
})

const route = useRoute()
const rail = ref(null)
const dockRoot = ref(null)
const logoutButton = ref(null)
const sheet = ref(null)
const sheetClose = ref(null)
const leaving = ref(false)
const sheetOpen = ref(false)
const dot = ref({ x: 0, y: 0, width: 0, visible: false })
// Vue owns the ripple element: it appears at the click point and is removed on
// its animationend (or by the safety timer if the animation never fires).
const ripple = ref(null)
// Which logout button drew it: the strip's or the panel's.
const rippleIn = ref('strip')
let flashTimer = null
let rippleTimer = null
let observer = null
let restoredOverflow = ''
// The control that opened the panel gets the focus back when it closes.
let opener = null

// True only for the first dock mount in this page load; a later mount skips the
// entrance so navigation never replays the slide-down or the item stagger.
const entering = ref(takeDockEntrance())

const allItems = computed(() => props.sections.flatMap((section) => section.items))
const primaryItems = computed(() => dockPrimaryItems(props.role, props.sections))
// Waiting work that is not one of the primary links still shows on the menu button.
const hiddenBadge = computed(() =>
  allItems.value
    .filter((item) => !primaryItems.value.includes(item))
    .reduce((total, item) => total + (Number(item.badge) || 0), 0)
)

// The one indicator: its x/y come from the active element, never from constants.
const indicatorStyle = computed(() => ({
  transform: `translate(${dot.value.x}px, ${dot.value.y}px)`,
  width: `${dot.value.width}px`,
  opacity: dot.value.visible ? '1' : '0',
}))

const rippleStyle = computed(() => ({
  width: `${ripple.value.size}px`,
  height: `${ripple.value.size}px`,
  left: `${ripple.value.x}px`,
  top: `${ripple.value.y}px`,
}))

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

function activeItem() {
  const railEl = rail.value
  if (!railEl) return null
  // aria-current="page" is the router's exact match; the active class alone can
  // also sit on a parent route, so it is only the fallback.
  return railEl.querySelector('[aria-current="page"]') ?? railEl.querySelector('.dock-item-active')
}

/** Draws the line under whichever item the router marked active. */
function measure() {
  const railEl = rail.value
  if (!railEl) return

  const active = activeItem()
  if (!active) {
    dot.value = { ...dot.value, visible: false }
    return
  }
  dot.value = {
    x: active.offsetLeft,
    // The links may wrap, so the line needs the row as well as the column.
    y: active.offsetTop + active.offsetHeight - 4,
    width: active.offsetWidth,
    visible: true,
  }
}

onMounted(() => {
  nextTick(measure)
  window.addEventListener('resize', measure)
  if (typeof ResizeObserver !== 'undefined' && rail.value) {
    observer = new ResizeObserver(() => measure())
    observer.observe(rail.value)
  }
  // The Thai labels load late and change the wrapping, so measure again then.
  document.fonts?.ready?.then(measure).catch(() => {})
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', measure)
  window.removeEventListener('keydown', onKeydown)
  if (sheetOpen.value) document.body.style.overflow = restoredOverflow
  observer?.disconnect()
  observer = null
  clearTimeout(flashTimer)
  clearTimeout(rippleTimer)
})

// The dock stays mounted across pages, so the indicator moves with the route
// and an open sheet closes once the item it navigated to is in place.
watch(
  () => route.path,
  () =>
    nextTick(() => {
      measure()
      if (sheetOpen.value) closeSheet()
    })
)

/** Opens the menu panel and puts the first control inside it in focus. */
function openSheet(event) {
  if (sheetOpen.value) return
  opener = event?.currentTarget ?? null
  sheetOpen.value = true
  restoredOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  window.addEventListener('keydown', onKeydown)
  nextTick(() => sheetClose.value?.focus())
}

/** Closes the panel and returns focus to the button that opened it. */
function closeSheet() {
  if (!sheetOpen.value) return
  sheetOpen.value = false
  document.body.style.overflow = restoredOverflow
  window.removeEventListener('keydown', onKeydown)
  nextTick(() => restoreFocus(opener))
}

function onKeydown(event) {
  if (event.key === 'Escape') closeSheet()
  else trapTabKey(event, sheet.value)
}

/** A red ripple from the click point, sized to the button's larger side. */
function spawnRipple(event) {
  const host = event?.target?.closest?.('.dock-sheet-logout') ?? logoutButton.value
  if (!host) return
  rippleIn.value = host === logoutButton.value ? 'strip' : 'sheet'
  const rect = host.getBoundingClientRect()
  // A keyboard activation reports 0,0, so it ripples from the button's centre.
  const hasPoint = (event?.clientX ?? 0) !== 0 || (event?.clientY ?? 0) !== 0
  const point = hasPoint ? { x: event.clientX, y: event.clientY } : null

  ripple.value = ripplePlacement(rect, point)
  clearTimeout(rippleTimer)
  rippleTimer = setTimeout(() => {
    ripple.value = null
  }, 700)
}

/** Short red glow on the dock, or on the panel while it is open; removed when it ends. */
function flashDanger() {
  const dockEl = (sheetOpen.value && sheet.value) || dockRoot.value
  if (!dockEl) return
  dockEl.classList.remove('is-alerting')
  // Without a reflow the browser collapses remove+add and nothing plays.
  void dockEl.offsetWidth
  dockEl.classList.add('is-alerting')
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => dockEl.classList.remove('is-alerting'), 900)
}

// Feedback, request and navigation run as one flow: the POST starts on click,
// but navigation waits for the feedback (and is capped so it cannot hang).
// The server decides whether this browser keeps its push row while signed out.
let keepPushSubscription = false
const logout = createLogoutFlow({
  request: async () => {
    const response = await fetch('/api/auth/logout', await logoutRequestOptions())
    const data = await response.json().catch(() => ({}))
    keepPushSubscription = response.ok && data.keepPushSubscription === true
    return response
  },
  // The cache, web storage and Cache Storage go, then the protected page is
  // replaced in history so Back cannot restore it.
  navigate: () => completeLogout({ keepPushSubscription }),
  isReducedMotion: prefersReducedMotion,
  onStart: () => {
    leaving.value = true
  },
  onRipple: spawnRipple,
  onFlash: flashDanger,
})
</script>

<template>
  <header ref="dockRoot" class="dock" :class="{ 'is-entering': entering }" data-dock>
    <div class="dock-inner">
      <div class="dock-brand">
        <div class="dock-brand-tile">
          <span class="material-symbols-outlined" aria-hidden="true">{{ brandIcon }}</span>
        </div>
        <span class="dock-title">{{ brandTitle }}</span>
        <span v-if="brandSubtitle" class="dock-subtitle">{{ brandSubtitle }}</span>
        <span v-if="showBrandBadge" class="dock-chip">HR</span>
      </div>

      <nav ref="rail" class="dock-menu" :aria-label="brandTitle">
        <span class="dock-indicator" :style="indicatorStyle" aria-hidden="true"></span>
        <RouterLink
          v-for="(item, index) in primaryItems"
          :key="item.to"
          :to="item.to"
          class="dock-item"
          active-class="dock-item-active"
          :aria-label="item.ariaLabel"
          :style="{ '--i': index }"
        >
          <span class="dock-label dock-roll" :data-text="item.label"><span>{{ item.label }}</span></span>
          <span v-if="item.badge > 0" class="dock-badge">{{ item.badge }}</span>
        </RouterLink>
      </nav>

      <button
        ref="logoutButton"
        type="button"
        class="dock-item dock-logout"
        :class="{ 'is-leaving': leaving }"
        :style="{ '--i': primaryItems.length }"
        :disabled="leaving"
        :aria-busy="leaving ? 'true' : 'false'"
        @click="logout"
      >
        <span
          v-if="ripple && rippleIn === 'strip'"
          class="logout-ripple"
          :style="rippleStyle"
          aria-hidden="true"
          @animationend="ripple = null"
        ></span>
        <span class="material-symbols-outlined" aria-hidden="true">{{ leaving ? 'sync' : 'logout' }}</span>
        <span class="dock-label">{{ leaving ? 'กำลังออก...' : 'ออกจากระบบ' }}</span>
      </button>

      <button
        type="button"
        class="dock-open"
        :aria-expanded="sheetOpen ? 'true' : 'false'"
        aria-haspopup="dialog"
        @click="openSheet"
      >
        <span class="material-symbols-outlined" aria-hidden="true">menu</span>
        <span>เมนู</span>
        <span v-if="hiddenBadge > 0" class="dock-badge dock-open-badge">{{ hiddenBadge }}</span>
      </button>
    </div>
  </header>

  <nav class="dock-tabs" aria-label="เมนูหลัก">
    <RouterLink
      v-for="item in primaryItems"
      :key="item.to"
      :to="item.to"
      class="dock-tab"
      active-class="dock-tab-active"
      :aria-label="item.ariaLabel"
    >
      <span class="material-symbols-outlined dock-tab-icon" aria-hidden="true">{{ item.icon }}</span>
      <span class="dock-tab-label">{{ item.label }}</span>
      <span v-if="item.badge > 0" class="dock-badge dock-tab-badge">{{ item.badge }}</span>
    </RouterLink>

    <button
      type="button"
      class="dock-tab dock-tab-menu"
      :aria-expanded="sheetOpen ? 'true' : 'false'"
      aria-haspopup="dialog"
      @click="openSheet"
    >
      <span class="material-symbols-outlined dock-tab-icon" aria-hidden="true">menu</span>
      <span class="dock-tab-label">เมนู</span>
      <span v-if="hiddenBadge > 0" class="dock-badge dock-tab-badge">{{ hiddenBadge }}</span>
    </button>
  </nav>

  <Transition name="dock-sheet">
    <div v-if="sheetOpen" class="dock-sheet-layer">
      <div class="dock-sheet-backdrop" aria-hidden="true" @click="closeSheet"></div>

      <div
        ref="sheet"
        class="dock-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="เมนูทั้งหมด"
        tabindex="-1"
      >
        <div class="dock-sheet-head">
          <span class="dock-sheet-title">{{ brandTitle }}</span>
          <button
            ref="sheetClose"
            type="button"
            class="dock-sheet-close"
            aria-label="ปิดเมนู"
            @click="closeSheet"
          >
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </div>

        <div class="dock-sheet-body">
          <section v-for="section in sections" :key="section.id" class="dock-sheet-section">
            <h2 class="dock-sheet-label">{{ section.label }}</h2>

            <div class="dock-sheet-items">
              <template v-for="item in section.items" :key="item.to ?? item.label">
                <RouterLink
                  v-if="!item.disabled"
                  :to="item.to"
                  class="dock-sheet-link"
                  active-class="dock-sheet-link-active"
                  :aria-label="item.ariaLabel"
                  @click="closeSheet"
                >
                  <span class="dock-sheet-text dock-swap" :data-text="item.label"><span>{{ item.label }}</span></span>
                  <span v-if="item.badge > 0" class="dock-badge">{{ item.badge }}</span>
                </RouterLink>
                <span v-else class="dock-sheet-link dock-sheet-link-disabled" aria-disabled="true">
                  <span class="dock-sheet-text">{{ item.label }}</span>
                  <span class="dock-sheet-soon">เร็วๆ นี้</span>
                </span>
              </template>
            </div>
          </section>
        </div>

        <div class="dock-sheet-foot">
          <button
            type="button"
            class="dock-sheet-logout"
            :class="{ 'is-leaving': leaving }"
            :disabled="leaving"
            :aria-busy="leaving ? 'true' : 'false'"
            @click="logout"
          >
            <span
              v-if="ripple && rippleIn === 'sheet'"
              class="logout-ripple"
              :style="rippleStyle"
              aria-hidden="true"
              @animationend="ripple = null"
            ></span>
            <span class="material-symbols-outlined" aria-hidden="true">{{ leaving ? 'sync' : 'logout' }}</span>
            <span>{{ leaving ? 'กำลังออก...' : 'ออกจากระบบ' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.material-symbols-outlined {
  font-family: 'Material Symbols Outlined';
  font-weight: normal;
  font-style: normal;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-block;
  white-space: nowrap;
  word-wrap: normal;
  direction: ltr;
  -webkit-font-smoothing: antialiased;
  font-feature-settings: 'liga';
}

/* ---------- The strip: one slim row, brand left, menu button right ---------- */
.dock {
  position: relative;
  z-index: 40;
  padding: 8px 8px 8px 12px;
  border-radius: 32px;
  /* The paper tint (0.95) is what keeps the labels readable over the scene. */
  background: var(--paper-glass-strong);
  -webkit-backdrop-filter: var(--glass-filter, blur(18px));
  backdrop-filter: var(--glass-filter, blur(18px));
  border: 1px solid var(--paper-edge);
}

/* The entrance runs only while the one-shot flag is true. */
.dock.is-entering {
  animation: dock-enter 0.55s var(--motion-ease) both;
}

.dock-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}

.dock-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}

.dock-brand-tile {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex: 0 0 auto;
  color: var(--ink);
}

.dock-brand-tile .material-symbols-outlined {
  font-size: 26px;
}

.dock-title {
  max-width: 190px;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--ink);
}

.dock-subtitle {
  max-width: 130px;
  font-size: 13px;
  line-height: 1.35;
  color: var(--ink-muted);
}

.dock-chip {
  flex: 0 0 auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--scene);
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
}

/* ---------- Primary links: plain text over one moving ink line ---------- */
.dock-menu {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 24px;
  min-width: 0;
  margin-right: 16px;
}

.dock-item {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 4px 0;
  box-sizing: border-box;
  border: 0;
  background: transparent;
  color: var(--ink-body);
  font-family: inherit;
  text-decoration: none;
  cursor: pointer;
}

/* Stagger belongs to the one-shot entrance, so it cannot replay on navigation. */
.dock.is-entering .dock-item {
  animation: dock-item-in 0.4s var(--motion-ease) backwards;
  animation-delay: calc(var(--i, 0) * 40ms + 120ms);
}

.dock-item:focus-visible,
.dock-open:focus-visible,
.dock-tab:focus-visible,
.dock-sheet-close:focus-visible,
.dock-sheet-link:focus-visible,
.dock-sheet-logout:focus-visible {
  outline: var(--motion-focus-width) solid var(--motion-focus);
  outline-offset: 2px;
  border-radius: 8px;
}

.dock-label {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  color: inherit;
}

/* On hover the label rolls up and its copy follows from below. The copy is CSS
   content with empty alternative text, so it is read out once. */
.dock-roll {
  position: relative;
  display: inline-block;
  overflow: hidden;
  /* Room for Thai marks above and below, inside the clipped box. */
  line-height: 1.8;
}

.dock-roll > span,
.dock-roll::after {
  display: block;
  transition: transform var(--motion-hover) var(--motion-ease);
}

.dock-roll::after {
  content: attr(data-text);
  content: attr(data-text) / '';
  position: absolute;
  top: 100%;
  left: 0;
}

.dock-item-active {
  color: var(--ink);
}

.dock-item-active .dock-label {
  font-weight: 700;
}

.dock-indicator {
  position: absolute;
  left: 0;
  top: 0;
  height: 2px;
  background: var(--ink);
  opacity: 0;
  transform: translate(0, 0);
  transition:
    transform 0.4s var(--motion-ease),
    opacity 0.25s ease;
  pointer-events: none;
}

/* The one solid control of the strip: it opens everything else. */
.dock-open {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 0 22px 0 18px;
  border: 0;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-ink);
  font: 600 15px/1.3 'Prompt', 'Sarabun', sans-serif;
  cursor: pointer;
}

.dock-open:focus-visible {
  border-radius: 999px;
}

.dock-open .material-symbols-outlined {
  font-size: 22px;
}

/* Real pending count, absent at zero. */
.dock-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  box-sizing: border-box;
  border-radius: 999px;
  background: #be123c;
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

/* Out of the flow, so a count that arrives late cannot push the links. */
.dock-open-badge {
  position: absolute;
  top: -4px;
  right: -2px;
}

/* ---------- Logout: quiet until it is used, then red ---------- */
.dock-logout {
  padding: 0 14px;
  border-radius: 999px;
  color: #be123c;
}

.dock-logout .material-symbols-outlined {
  font-size: 20px;
}

.dock-logout:active {
  transform: scale(0.96);
}

.dock-logout.is-leaving {
  opacity: 0.9;
}

.dock-logout.is-leaving .material-symbols-outlined {
  animation: logout-spin 0.8s linear infinite;
}

/* Click ripple: red radial gradient that expands past the button and fades. */
.logout-ripple {
  position: absolute;
  z-index: 0;
  border-radius: 50%;
  pointer-events: none;
  background: radial-gradient(
    circle,
    rgba(225, 29, 72, 0.55) 0%,
    rgba(225, 29, 72, 0.3) 42%,
    rgba(225, 29, 72, 0) 70%
  );
  transform: scale(0.2);
  animation: logout-ripple 600ms ease-out forwards;
}

/* Danger flash, on a pseudo-element so it never fights the entrance. */
.dock::after,
.dock-sheet::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  opacity: 0;
}

.dock.is-alerting::after,
.dock-sheet.is-alerting::after {
  animation: dock-danger 900ms ease-out;
}

/* ---------- Phone capsule: hidden until the strip is gone ---------- */
.dock-tabs {
  display: none;
}

/* ---------- The panel: every section and item, then logout ---------- */
.dock-sheet-layer {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  justify-content: flex-end;
}

.dock-sheet-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(61, 40, 35, 0.32);
}

.dock-sheet {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: min(100%, 656px);
  height: 100%;
  padding: 16px 48px calc(16px + env(safe-area-inset-bottom));
  background: var(--paper-raised);
  outline: none;
}

.dock-sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 8px;
}

.dock-sheet-title {
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}

.dock-sheet-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  flex: 0 0 auto;
  border: 0;
  border-radius: 50%;
  background: var(--ink);
  color: var(--on-ink);
  cursor: pointer;
}

.dock-sheet-close:focus-visible {
  border-radius: 50%;
}

.dock-sheet-close .material-symbols-outlined {
  font-size: 24px;
}

.dock-sheet-body {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0 -16px;
  padding: 8px 16px;
  overflow-y: auto;
  counter-reset: dock-link;
  overscroll-behavior: contain;
}

/* The section name sits beside its items, so the names read as one column. */
.dock-sheet-section {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 0 16px;
  padding: 16px 0;
}

.dock-sheet-section + .dock-sheet-section {
  border-top: 1px solid var(--line);
}

.dock-sheet-label {
  margin: 0;
  padding-top: 15px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}

.dock-sheet-link {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 4px 0;
  box-sizing: border-box;
  color: var(--ink);
  font: 300 clamp(26px, 2.6vw, 36px) / 1.35 var(--font-title);
  text-decoration: none;
  counter-increment: dock-link;
}

.dock-sheet-link::before {
  content: counter(dock-link, decimal-leading-zero);
  content: counter(dock-link, decimal-leading-zero) / '';
  flex: 0 0 24px;
  align-self: flex-start;
  padding-top: 10px;
  color: var(--ink-muted);
  font: 500 13px/1 'Prompt', sans-serif;
}

.dock-sheet-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* On hover the serif squeezes away while the sans opens in its place. */
.dock-swap {
  position: relative;
}

.dock-swap > span {
  display: block;
  transform-origin: 100% 50%;
}

.dock-swap::after {
  content: attr(data-text);
  content: attr(data-text) / '';
  position: absolute;
  inset: 0;
  white-space: nowrap;
  font-family: 'Prompt', sans-serif;
  font-weight: 400;
  opacity: 0;
  transform: scaleX(0.2);
  transform-origin: 0 50%;
}

/* The page you are on: underlined, never colour alone. */
.dock-sheet-link-active .dock-sheet-text {
  text-decoration: underline;
  text-decoration-thickness: 3px;
  text-underline-offset: 8px;
}

.dock-sheet-link-disabled {
  color: var(--ink-muted);
  cursor: not-allowed;
}

.dock-sheet-soon {
  padding: 2px 10px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  font: 600 13px/1.5 'Sarabun', sans-serif;
  white-space: nowrap;
}

.dock-sheet-foot {
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.dock-sheet-logout {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 48px;
  padding: 0 24px;
  border: 1px solid #be123c;
  border-radius: 999px;
  background: transparent;
  color: #be123c;
  font: 600 15px/1.3 'Prompt', 'Sarabun', sans-serif;
  cursor: pointer;
}

.dock-sheet-logout:disabled {
  opacity: 0.75;
  cursor: progress;
}

.dock-sheet-logout .material-symbols-outlined {
  font-size: 20px;
}

.dock-sheet-logout.is-leaving .material-symbols-outlined {
  animation: logout-spin 0.8s linear infinite;
}

/* ---------- Motion ---------- */
.dock-sheet-enter-active,
.dock-sheet-leave-active {
  transition: opacity 0.4s ease;
}

.dock-sheet-enter-active .dock-sheet,
.dock-sheet-leave-active .dock-sheet {
  transition: transform 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}

.dock-sheet-enter-from,
.dock-sheet-leave-to {
  opacity: 0;
}

.dock-sheet-enter-from .dock-sheet,
.dock-sheet-leave-to .dock-sheet {
  transform: translateX(100%);
}

@keyframes dock-enter {
  from {
    opacity: 0;
    transform: translateY(-16px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes dock-item-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes logout-ripple {
  from {
    transform: scale(0.2);
    opacity: 0.9;
  }
  to {
    transform: scale(3.5);
    opacity: 0;
  }
}

@keyframes logout-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes dock-danger {
  0% {
    opacity: 1;
    box-shadow: 0 0 0 0 rgba(225, 29, 72, 0.5);
  }
  40% {
    opacity: 1;
    box-shadow:
      0 0 0 10px rgba(225, 29, 72, 0.26),
      0 0 30px 4px rgba(225, 29, 72, 0.4);
  }
  100% {
    opacity: 0;
    box-shadow: 0 0 0 16px rgba(225, 29, 72, 0);
  }
}

/* Hover feedback only where a precise pointer exists; touch never needs it. */
@media (hover: hover) and (pointer: fine) {
  .dock-item:hover {
    color: var(--ink);
  }

  .dock-item:hover .dock-roll > span,
  .dock-item:hover .dock-roll::after {
    transform: translateY(-100%);
  }

  .dock-open:hover,
  .dock-sheet-close:hover {
    background: var(--ink-body);
  }

  .dock-logout:hover,
  .dock-sheet-logout:hover {
    background: #be123c;
    color: #ffffff;
  }

  .dock-sheet-link .dock-sheet-text,
  .dock-sheet-close .material-symbols-outlined,
  .dock-swap > span,
  .dock-swap::after {
    transition: transform var(--motion-hover) var(--motion-ease), opacity var(--motion-hover) var(--motion-ease);
  }

  .dock-sheet-close:hover .material-symbols-outlined {
    transform: rotate(90deg);
  }

  a.dock-sheet-link:hover .dock-sheet-text {
    transform: translateX(8px);
  }

  a.dock-sheet-link:hover .dock-swap > span {
    transform: scaleX(0.2);
    opacity: 0;
  }

  a.dock-sheet-link:hover .dock-swap::after {
    transform: none;
    opacity: 1;
  }
}

/* Too narrow for one row: the links take their own row under the brand. */
@media (max-width: 1023px) {
  .dock-menu {
    order: 2;
    flex: 1 1 100%;
    margin-right: 0;
    padding: 0 8px;
  }
}

/* ---------- Phones: a floating ink capsule, no top strip ---------- */
@media (max-width: 720px) {
  .dock {
    display: none;
  }

  .dock-tabs {
    --motion-focus: var(--on-ink);
    position: fixed;
    left: 8px;
    right: 8px;
    bottom: calc(8px + env(safe-area-inset-bottom));
    z-index: 50;
    display: flex;
    align-items: stretch;
    gap: 2px;
    box-sizing: border-box;
    min-height: 64px;
    padding: 4px;
    border-radius: 24px;
    background: var(--ink);
    box-shadow: var(--paper-shadow);
  }

  .dock-tab {
    position: relative;
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    min-height: 44px;
    padding: 4px 2px;
    box-sizing: border-box;
    border: 0;
    border-radius: 20px;
    background: transparent;
    color: #e4dbd7;
    font-family: inherit;
    text-decoration: none;
    cursor: pointer;
  }

  .dock-tab:focus-visible {
    outline-offset: -3px;
    border-radius: 20px;
  }

  .dock-tab-icon {
    font-size: 21px;
  }

  .dock-tab-label {
    font-size: 13px;
    font-weight: 600;
    line-height: 1.25;
    text-align: center;
    overflow-wrap: anywhere;
  }

  .dock-tab-active {
    --motion-focus: var(--ink);
    background: var(--paper-raised);
    color: var(--ink);
  }

  .dock-tab-badge {
    position: absolute;
    top: 2px;
    left: calc(50% + 4px);
    min-width: 20px;
    height: 20px;
    padding: 0 5px;
  }

  .dock-sheet {
    padding: 12px 20px calc(12px + env(safe-area-inset-bottom));
  }

  .dock-sheet-section {
    grid-template-columns: minmax(0, 1fr);
    padding: 12px 0;
  }

  .dock-sheet-label {
    padding-top: 0;
  }

  .dock-sheet-link {
    font-size: 22px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dock,
  .dock.is-entering,
  .dock.is-entering .dock-item,
  .dock-indicator,
  .dock-tab,
  .dock-sheet-text,
  .dock-roll > span,
  .dock-roll::after,
  .dock-swap > span,
  .dock-swap::after {
    animation: none !important;
    transition: none !important;
  }

  /* No panel slide, no indicator slide: the change is instant. */
  .dock-sheet-layer,
  .dock-sheet,
  .dock-sheet-enter-active,
  .dock-sheet-leave-active,
  .dock-sheet-enter-active .dock-sheet,
  .dock-sheet-leave-active .dock-sheet {
    transition: none !important;
    animation: none !important;
  }

  .dock-logout:active,
  a.dock-sheet-link:hover .dock-sheet-text {
    transform: none !important;
  }

  /* No ripple motion, no spinning icon, no dock flash in reduced motion. */
  .logout-ripple {
    display: none !important;
  }

  .dock-logout.is-leaving .material-symbols-outlined,
  .dock-sheet-logout.is-leaving .material-symbols-outlined,
  .dock.is-alerting::after,
  .dock-sheet.is-alerting::after {
    animation: none !important;
  }
}
</style>
