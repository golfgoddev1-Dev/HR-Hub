// @vitest-environment happy-dom
// When /api/auth/me fails — a non-ok status, no answer at all, or a body that is
// not JSON — the session could not be checked. Only a 401 is a sign-out, so every
// other failure keeps the page and asks for a retry. These checks pin that rule,
// the guard's decision and the copy of the notice.

import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ServiceUnavailableNotice from '../src/components/ServiceUnavailableNotice.vue'
import { sessionNotice, sessionUnavailable } from '../src/api.js'

import { readSource } from './helpers/read-source.js'

const MAIN = readSource('src/main.js')
const APP = readSource('src/App.vue')
const NOTICE = readSource('src/components/ServiceUnavailableNotice.vue')

// The notice reads the route to reload a page whose first navigation was blocked.
function testRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/leave', component: { template: '<div />' } },
      { path: '/login', component: { template: '<div />' } },
    ],
  })
}

const SESSION = { employeeId: 'EMP-001', role: 'employee', isApprover: false }

function respond(status, body = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

// The Worker's answer, stubbed at one status.
function answer(status) {
  vi.stubGlobal('fetch', vi.fn(async () => respond(status)))
}

// The way a lost connection shows up in the browser: fetch rejects.
function dropFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
  )
}

// A fresh module graph per test: api.js holds the flag and the read cache.
async function importFresh() {
  vi.resetModules()
  return import('../src/api.js')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// 403 and 404 take the same branch as these two.
for (const status of [500, 503]) {
  it(`getSession treats a ${status} as unavailable, not a sign-out`, async () => {
    answer(status)
    const api = await importFresh()

    await expect(api.getSession()).resolves.toBeNull()
    expect(api.sessionUnavailable.value).toBe(true)
    // A background read must not take the screen over.
    expect(api.sessionNotice.value).toBe(false)
  })
}

it('getSession leaves the mark off for a 401, which is a real sign-out', async () => {
  answer(401)
  const api = await importFresh()

  await expect(api.getSession()).resolves.toBeNull()
  expect(api.sessionUnavailable.value).toBe(false)
})

it('getSession clears the mark on the next read that succeeds', async () => {
  const fetch = vi.fn(async () => respond(503))
  vi.stubGlobal('fetch', fetch)
  const api = await importFresh()

  await api.getSession()
  expect(api.sessionUnavailable.value).toBe(true)

  fetch.mockImplementation(async () => respond(200, SESSION))
  await expect(api.getSession()).resolves.toEqual(SESSION)
  expect(api.sessionUnavailable.value).toBe(false)
})

it('getSession marks a request that gets no answer', async () => {
  dropFetch()
  const api = await importFresh()

  await expect(api.getSession()).resolves.toBeNull()
  expect(api.sessionUnavailable.value).toBe(true)
})

it('getSession marks a 200 whose body is not JSON', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input')
      },
    }))
  )
  const api = await importFresh()

  await expect(api.getSession()).resolves.toBeNull()
  expect(api.sessionUnavailable.value).toBe(true)
})

it('verifySession marks a 503 as unavailable', async () => {
  answer(503)
  const api = await importFresh()

  await expect(api.verifySession()).resolves.toBeNull()
  expect(api.sessionUnavailable.value).toBe(true)
})

it('verifySession marks a request that gets no answer', async () => {
  dropFetch()
  const api = await importFresh()

  await expect(api.verifySession()).resolves.toBeNull()
  expect(api.sessionUnavailable.value).toBe(true)
})

describe('router guard', () => {
  it('keeps the page and raises the notice instead of sending the user to /login', async () => {
    answer(503)
    const api = await importFresh()
    const { router } = await import('../src/router.js')

    await router.push('/leave').catch(() => {})
    await flushPromises()

    expect(api.sessionUnavailable.value).toBe(true)
    expect(api.sessionNotice.value).toBe(true)
    expect(router.currentRoute.value.path).not.toBe('/login')
  })

  it('stays silent for a query change on the page the user is already on', async () => {
    answer(200)
    const api = await importFresh()
    const cache = await import('../src/lib/data-cache.js')
    const { router } = await import('../src/router.js')

    await router.push('/leave').catch(() => {})
    await flushPromises()
    cache.clearAll()

    answer(503)
    await router.push('/leave?tab=2').catch(() => {})
    await flushPromises()

    expect(api.sessionUnavailable.value).toBe(true)
    expect(api.sessionNotice.value).toBe(false)
    expect(router.currentRoute.value.path).toBe('/leave')
  })

  it('still redirects to /login for a 401', async () => {
    answer(401)
    await importFresh()
    const { router } = await import('../src/router.js')

    await router.push('/leave').catch(() => {})
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/login')
  })
})

describe('ServiceUnavailableNotice', () => {
  it('names both causes and offers one retry, never a sign-out', () => {
    const wrapper = mount(ServiceUnavailableNotice, {
      global: { plugins: [testRouter()] },
    })
    const text = wrapper.text()

    expect(text).toContain('เชื่อมต่อระบบไม่ได้')
    expect(text).toContain('อินเทอร์เน็ต')
    expect(text).toContain('เซิร์ฟเวอร์')
    expect(text).toContain('กรุณาลองใหม่อีกครั้ง')
    expect(text).not.toContain('เข้าสู่ระบบ')
    expect(wrapper.get('button').text()).toBe('ลองใหม่')
  })

  it('is drawn by App.vue only when a navigation or page load raised it, over an inert page', () => {
    expect(APP).toContain('<ServiceUnavailableNotice v-if="sessionNotice" />')
    expect(APP).toContain(':inert="sessionNotice ? true : undefined"')
  })

  it('is a labelled modal dialog', () => {
    const wrapper = mount(ServiceUnavailableNotice, {
      global: { plugins: [testRouter()] },
    })

    expect(wrapper.get('[role="alertdialog"]').attributes('aria-modal')).toBe('true')
    expect(wrapper.get('#service-notice-title').text()).toBe('เชื่อมต่อระบบไม่ได้')
    expect(wrapper.get('#service-notice-body').text()).toContain('กรุณาลองใหม่อีกครั้ง')
  })

  it('takes focus on the retry button and keeps Tab inside the panel', async () => {
    sessionUnavailable.value = true
    sessionNotice.value = true
    const wrapper = mount(ServiceUnavailableNotice, {
      attachTo: document.body,
      global: { plugins: [testRouter()] },
    })
    await flushPromises()

    const button = wrapper.get('button').element
    expect(document.activeElement).toBe(button)

    const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    button.dispatchEvent(forward)
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(button)

    const back = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    button.dispatchEvent(back)
    expect(back.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(button)

    wrapper.unmount()
  })


  it('reads the session again, closes, and leaves the page alone', async () => {
    sessionUnavailable.value = true
    sessionNotice.value = true
    const reload = vi.fn()
    vi.stubGlobal('location', { reload, pathname: '/leave', search: '', hash: '' })
    const router = testRouter()
    await router.push('/leave')
    const wrapper = mount(ServiceUnavailableNotice, {
      global: { plugins: [router] },
    })
    answer(200)

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(sessionUnavailable.value).toBe(false)
    expect(sessionNotice.value).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/leave')
    expect(NOTICE).not.toContain('location.reload')
  })

  it('goes to /login when the retry finds the session really gone', async () => {
    sessionUnavailable.value = true
    sessionNotice.value = true
    const replace = vi.fn()
    vi.stubGlobal('location', { replace, pathname: '/leave', search: '', hash: '' })
    const wrapper = mount(ServiceUnavailableNotice, {
      global: { plugins: [testRouter()] },
    })
    answer(401)

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(replace).toHaveBeenCalledWith('/login')
    expect(sessionNotice.value).toBe(false)
  })

  it('keeps the notice up and the focus on the button when the retry fails', async () => {
    sessionUnavailable.value = true
    sessionNotice.value = true
    const wrapper = mount(ServiceUnavailableNotice, {
      attachTo: document.body,
      global: { plugins: [testRouter()] },
    })
    answer(503)

    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(sessionUnavailable.value).toBe(true)
    expect(sessionNotice.value).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('button').element)

    wrapper.unmount()
  })
})

// A restored page raises the notice and keeps its content, instead of being
// knocked to /login when the check failed.
it('the pageshow check raises the notice and keeps the page', () => {
  expect(MAIN).toContain('sessionNotice.value = true')
  expect(MAIN.indexOf('sessionNotice.value = true')).toBeLessThan(
    MAIN.indexOf("window.location.replace('/login')")
  )
  expect(MAIN).toContain("window.location.replace('/login')")
})
