import { ref } from 'vue'

import { clearAll, getCached } from './lib/data-cache.js'
import { logoutRequestOptions } from './lib/logout.js'
import { DATA_KEYS, SESSION_TTL_MS } from './lib/shared-data.js'

// A 401 means "not signed in", not a value worth remembering: it is thrown so
// the cache keeps no entry, and a later login sees a real session at once.
class NoSessionError extends Error {}

// Only a 401 is a real sign-out. Every other failure — a 5xx, a 503 when the
// database did not answer, or no answer at all (offline, DNS, reset) — means the
// session could not be checked, so it is remembered here and the app asks for a
// retry instead of showing the login page. A session read that succeeds clears
// it again.
export const sessionUnavailable = ref(false)

// Raised only when a navigation or a restored page could not be checked. A page
// that reads the session in the background stays quiet: it gets its null back and
// shows its own empty state, and no full-screen panel takes the app over.
export const sessionNotice = ref(false)

async function loadSession() {
  const response = await fetch('/api/auth/me', {
    method: 'GET',
    credentials: 'same-origin',
  })
  if (response.status === 401) throw new NoSessionError()
  if (!response.ok) throw new Error('session unavailable')
  return response.json()
}

// Read by the router guard, the layout and the admin landing page; the cache
// makes those one request for five minutes, and every mutation that can change
// the role or approval rights invalidates it.
export async function getSession() {
  try {
    const session = await getCached(DATA_KEYS.session, loadSession, { ttlMs: SESSION_TTL_MS })
    sessionUnavailable.value = false
    // A readable session closes a notice that is still up; it never opens one.
    sessionNotice.value = false
    return session
  } catch (error) {
    sessionUnavailable.value = !(error instanceof NoSessionError)
    return null
  }
}

// A forced session read that never uses the cache. Used when a page is restored
// from the back/forward cache, where the normal cache could still hold the
// signed-in value from before a logout in this or another tab.
export async function verifySession() {
  try {
    const response = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (response.status === 401) {
      sessionUnavailable.value = false
      clearAll()
      return null
    }
    if (!response.ok) {
      sessionUnavailable.value = true
      return null
    }
    sessionUnavailable.value = false
    return response.json()
  } catch {
    // The request never got an answer: the session is unknown, not gone.
    sessionUnavailable.value = true
    return null
  }
}

export async function postLogout() {
  try {
    // Includes this browser's push endpoint, when it has one.
    const response = await fetch('/api/auth/logout', await logoutRequestOptions())
    const data = await response.json().catch(() => ({}))
    return {
      ok: response.ok,
      keepPushSubscription: response.ok && data.keepPushSubscription === true,
    }
  } catch {
    return { ok: false, keepPushSubscription: false }
  }
}

export async function putJson(url, body) {
  const response = await fetch(url, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data = {}
  try {
    data = await response.json()
  } catch {
    data = {}
  }
  return { status: response.status, data }
}

export async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data = {}
  try {
    data = await response.json()
  } catch {
    data = {}
  }
  return { status: response.status, data }
}
