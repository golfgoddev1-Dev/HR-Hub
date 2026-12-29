<script setup>
// Shown when the session cannot be checked: either the Worker answers with an
// error (503 when the database is down, or any other non-ok status) or the
// request gets no answer at all (no network). None of those is a sign-out, so
// the notice asks for a retry instead.
import { nextTick, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import { sessionNotice, sessionUnavailable, verifySession } from '../api.js'
import { focusPanel, trapTabKey } from '../lib/dialog-focus.js'

const router = useRouter()
const retrying = ref(false)
const panel = ref(null)
const retryButton = ref(null)

// While the panel is up it is the only thing that can take input: focus moves to
// the retry button when it opens, Tab and Shift+Tab stay inside it, and App.vue
// marks the page behind inert. The same helpers the dialogs use do the work.
onMounted(() => focusPanel(panel.value, retryButton.value))

// Reads the session again in place. A successful read clears sessionUnavailable,
// which unmounts this panel, so nothing the user typed is lost to a reload. The
// requested page loads only when the first navigation was blocked before any
// page mounted (a cold load): there the router has no matched route yet and the
// browser URL still holds the target.
async function retry() {
  if (retrying.value) return
  retrying.value = true
  try {
    const session = await verifySession()
    if (sessionUnavailable.value) return
    sessionNotice.value = false
    if (!session) {
      // The session is really gone: the login page is the right place now.
      window.location.replace('/login')
      return
    }
    if (router.currentRoute.value.matched.length === 0) {
      const { pathname, search, hash } = window.location
      await router.replace(pathname + search + hash)
    }
  } finally {
    retrying.value = false
    // A disabled button drops focus, and the button only becomes focusable again
    // after Vue patches the DOM; put focus back while the panel is still up.
    await nextTick()
    if (sessionNotice.value) retryButton.value?.focus()
  }
}
</script>

<template>
  <div
    class="service-notice"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="service-notice-title"
    aria-describedby="service-notice-body"
    @keydown="trapTabKey($event, panel)"
  >
    <section ref="panel" class="service-notice-panel">
      <h1 id="service-notice-title">เชื่อมต่อระบบไม่ได้</h1>
      <p id="service-notice-body">
        อาจเป็นเพราะอินเทอร์เน็ตขาดหรือเซิร์ฟเวอร์ขัดข้อง ข้อมูลของคุณยังอยู่ครบ กรุณาลองใหม่อีกครั้ง
      </p>
      <button
        ref="retryButton"
        type="button"
        class="service-notice-retry"
        :disabled="retrying"
        :aria-busy="retrying ? 'true' : undefined"
        @click="retry"
      >
        ลองใหม่
      </button>
    </section>
  </div>
</template>

<style scoped>
/* Covers the page so a half-loaded shell cannot be clicked, but paints no wash
   of its own: the panel is the only surface and the scene stays visible around
   it. z-index sits above the dock and sheets; dialogs are teleported to the body
   and keep their own higher layer. */
.service-notice {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: grid;
  place-items: center;
  padding: 20px;
}

/* 420px is one column of reading at 390px with the screen padding kept; the
   glass recipe is the app's own (token tint + tier blur), so this reads as
   HR Hub rather than a browser error page. */
.service-notice-panel {
  width: 100%;
  max-width: 420px;
  padding: 24px;
  box-sizing: border-box;
  border-radius: 20px;
  background-color: var(--paper-glass-strong);
  -webkit-backdrop-filter: var(--glass-filter);
  backdrop-filter: var(--glass-filter);
  box-shadow: var(--glass-shadow);
  color: var(--ink-body);
}

h1 {
  margin: 0 0 12px;
  font-family: var(--font-title);
  font-size: 24px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink);
}

p {
  margin: 0 0 24px;
  font-size: 16px;
  line-height: 1.55;
}

/* 44px tall capsule: the one action on the screen, in ink. */
.service-notice-retry {
  min-height: 44px;
  padding: 12px 24px;
  border: 0;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-ink);
  font-size: 16px;
  font-weight: 500;
  cursor: pointer;
}

@media (hover: hover) and (pointer: fine) {
  .service-notice-retry:hover {
    background: var(--ink-body);
  }
}

.service-notice-retry:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

/* The retry is usually one fast request, so the button only stops taking a
   second tap; its colour stays so the label keeps its contrast. */
.service-notice-retry:disabled {
  cursor: progress;
}
</style>
