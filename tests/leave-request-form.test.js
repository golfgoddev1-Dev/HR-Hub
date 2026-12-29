// @vitest-environment happy-dom
// The leave form shows each calculation error under the field it is about: a date
// error under the dates, the missing OT answer under the OT choice.
import { flushPromises, shallowMount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import LeaveRequestPage from '../src/pages/LeaveRequestPage.vue'
import { clearAll } from '../src/lib/data-cache.js'
import { MESSAGES } from '../worker/src/leave-rules.js'

const FULL = { code: 'DAY_FULL', label: 'เต็มวัน', isHalf: false }
const HALF = { code: 'DAY_HALF_AM', label: 'ครึ่งวันเช้า', isHalf: true }

async function mountForm(shift) {
  const replies = {
    '/api/leave/types': { ok: true, types: [{ id: 't1', name: 'ลาพักร้อน' }] },
    '/api/leave/shifts': { ok: true, shifts: [shift] },
  }
  const posts = []
  vi.stubGlobal('fetch', async (url, init) => {
    if (init?.method === 'POST') {
      posts.push(Object.fromEntries(init.body))
      return { ok: false, status: 400, json: async () => ({ ok: false, message: 'ส่งไม่ได้' }) }
    }
    const body = replies[String(url).split('?')[0]] ?? { ok: true, dates: [] }
    return { ok: true, status: 200, json: async () => body }
  })
  const wrapper = shallowMount(LeaveRequestPage, {
    global: { stubs: { RouterLink: true, 'v-select': true, 'v-alert': true } },
  })
  await flushPromises()
  return Object.assign(wrapper, { posts })
}

describe('leave request form errors', () => {
  beforeEach(() => clearAll())

  it('puts a date error under the dates and ties it to the field', async () => {
    const wrapper = await mountForm(FULL)
    expect(wrapper.find('#date-error').exists()).toBe(false)

    await wrapper.find('#start-date').setValue('2026-12-28')
    await wrapper.find('#end-date').setValue('2026-12-21')
    expect(wrapper.find('#date-error').text()).toBe(MESSAGES.endBeforeStart)
    expect(wrapper.find('#end-date').attributes('aria-invalid')).toBe('true')
    expect(wrapper.find('#end-date').attributes('aria-describedby')).toBe('date-error')
    expect(wrapper.find('.submit-btn').attributes('disabled')).toBeDefined()

    await wrapper.find('#end-date').setValue('2026-12-29')
    expect(wrapper.find('#date-error').exists()).toBe(false)
    expect(wrapper.find('.slip-number').text()).toBe('2')
    expect(wrapper.find('.submit-btn').attributes('disabled')).toBeUndefined()
  })

  it('puts the missing OT answer under the OT choice, not under the dates', async () => {
    const wrapper = await mountForm(HALF)
    await wrapper.find('#start-date').setValue('2026-12-28')
    expect(wrapper.find('#date-error').exists()).toBe(false)
    expect(wrapper.find('fieldset .form-error').text()).toBe(MESSAGES.otRequired)
    expect(wrapper.find('fieldset').attributes('aria-describedby')).toBe('ot-error')
  })

  it('marks the start date when a half day falls on a Sunday', async () => {
    const wrapper = await mountForm(HALF)
    await wrapper.find('#start-date').setValue('2026-12-27')
    await wrapper.find('input[type=radio]').setValue()
    expect(wrapper.find('#date-error').text()).toBe(MESSAGES.halfDayNotWorking)
    expect(wrapper.find('#start-date').attributes('aria-invalid')).toBe('true')
  })

  it('sends the same fields as before and shows a refused submit on the slip', async () => {
    const wrapper = await mountForm(FULL)
    await wrapper.find('#start-date').setValue('2026-12-28')
    await wrapper.find('#end-date').setValue('2026-12-29')
    await wrapper.find('.submit-btn').trigger('click')
    await flushPromises()
    expect(wrapper.posts).toEqual([
      { leaveTypeId: 't1', shiftCode: 'DAY_FULL', startDate: '2026-12-28', endDate: '2026-12-29' },
    ])
    expect(wrapper.find('.slip .form-alert').text()).toBe('ส่งไม่ได้')
  })
})
