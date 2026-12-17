import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router.js'
import { sessionNotice, sessionUnavailable, verifySession } from './api.js'
import { clearAll } from './lib/data-cache.js'
import { createVuetify } from 'vuetify'
import 'vuetify/styles/core'
import 'vuetify/styles/colors'
import './vuetify-utilities.css'
import './fonts.css'
import { defaults, theme } from './theme.js'
import './styles.css'
import SkeletonList from './components/SkeletonList.vue'
import sarabunThai600 from '@fontsource/sarabun/files/sarabun-thai-600-normal.woff2?url'
import sarabunThai700 from '@fontsource/sarabun/files/sarabun-thai-700-normal.woff2?url'
import promptThai600 from '@fontsource/prompt/files/prompt-thai-600-normal.woff2?url'
import ibmThai600 from '@fontsource/ibm-plex-sans-thai/files/ibm-plex-sans-thai-thai-600-normal.woff2?url'

// Text swap moves the dock, hero title, eyebrow and counts after first paint.
// Start those faces with the entry script so the layout stays stable.
const fontPreloads = [
  sarabunThai600,
  sarabunThai700,
  promptThai600,
  // The stat figures use IBM Plex Sans Thai 600. On desktop it is preloaded
  // before first paint; on phones it is left to the optional face so the
  // preload does not compete with the resources that paint the hero.
  ...(window.matchMedia('(min-width: 900px)').matches ? [ibmThai600] : []),
]
for (const href of fontPreloads) {
  const link = document.createElement('link')
  link.rel = 'preload'
  link.as = 'font'
  link.type = 'font/woff2'
  link.crossOrigin = 'anonymous'
  link.href = href
  document.head.append(link)
}

const vuetify = createVuetify({ theme, defaults })
const app = createApp(App)

app.component('SkeletonList', SkeletonList)
app.use(vuetify)
app.use(router)
app.mount('#app')

// A page restored from the back/forward cache does not re-run the router guard,
// so the session is checked again before any protected content is shown. A
// revoked session replaces the page instead of painting stale data.
window.addEventListener('pageshow', async (event) => {
  if (!event.persisted) return

  const session = await verifySession()
  if (session) return

  // A failed check is not a sign-out: keep the page and raise the notice, which
  // asks for a retry.
  if (sessionUnavailable.value) {
    sessionNotice.value = true
    return
  }

  clearAll()
  window.location.replace('/login')
})

// The service worker only handles Web Push; it caches nothing. Registration is
// quiet on purpose: a failure (unsupported browser, insecure context) must not
// disturb normal use of the app.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
