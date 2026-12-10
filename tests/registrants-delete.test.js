// @vitest-environment happy-dom
// The controller's registrant list: the shared-phone flag and the delete flow.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import RegistrantsPage from '../src/pages/RegistrantsPage.vue'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

const ROW = { name: 'สมชาย ใจดี', status: 'เข้าร่วมประชุม', employeeId: 'e-1', id: 'a-1', sharedDeviceCount: 2 }

async function mountPage({ deleteStatus = 200 } = {}) {
  let items = [ROW, { ...ROW, name: 'สมหญิง', employeeId: 'e-2', id: 'a-2', sharedDeviceCount: 0 }]
  const bodies = []
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    const path = String(url)
    if (path.includes('/attendance-delete')) {
      const body = JSON.parse(init.body)
      bodies.push(body)
      if (deleteStatus !== 200) return jsonResponse({ ok: false, error: 'ลบไม่ได้' }, deleteStatus)
      items = items.filter((item) => item.employeeId !== body.employeeId)
      return jsonResponse({ ok: true })
    }
    if (path.includes('/registrants')) {
      return jsonResponse({ ok: true, cycle: { label: 'รอบทดสอบ' }, total: items.length, items })
    }
    if (path.includes('/overview')) return jsonResponse({ ok: true, today: {} })
    return jsonResponse({
      ok: true,
      statuses: ['เข้าร่วมประชุม'],
      history: { options: [{ key: '2026-12-10', label: 'x' }] },
      current: { key: '2026-12-10' },
      todayKey: '2026-12-10',
    })
  })
  const wrapper = mount(RegistrantsPage, {
    attachTo: document.body,
    global: { stubs: { RouterLink: true, AppLoader: true, teleport: true } },
  })
  await flushPromises()
  return { wrapper, bodies }
}

describe('registrants: shared phone and delete', () => {
  it('flags only the shared row, then deletes after confirming', async () => {
    const { wrapper, bodies } = await mountPage()
    expect(wrapper.findAll('.device-flag').map((flag) => flag.text())).toEqual(['เครื่องเดียวกับอีก 2 คน'])

    await wrapper.find('.delete-btn').trigger('click')
    await flushPromises()
    // Focus starts on cancel, and Escape closes without a request.
    expect(document.activeElement.textContent.trim()).toBe('ยกเลิก')
    await wrapper.find('[aria-labelledby="delete-row-title"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('#delete-row-title').exists()).toBe(false)
    expect(bodies).toEqual([])

    await wrapper.find('.delete-btn').trigger('click')
    await wrapper.find('.btn-danger').trigger('click')
    await flushPromises()
    expect(bodies).toEqual([{ code: 'sup', cycle: '2026-12-10', employeeId: 'e-1' }])
    expect(wrapper.find('.notice-text').text()).toBe('ลบรายการแล้ว')
    expect(wrapper.findAll('tbody tr')).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps the dialog open with the server message when the delete fails', async () => {
    const { wrapper } = await mountPage({ deleteStatus: 500 })
    await wrapper.find('.delete-btn').trigger('click')
    await wrapper.find('.btn-danger').trigger('click')
    await flushPromises()
    expect(wrapper.find('#delete-row-title').exists()).toBe(true)
    expect(wrapper.find('.inline-error').text()).toBe('ลบไม่ได้')
    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
    wrapper.unmount()
  })
})
