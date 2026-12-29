// @vitest-environment happy-dom
// Approve and reject as a person meets them: where the error lands, what leaves
// the list, what is announced and where focus goes next.
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ rows: [], post: null }))

vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }))
vi.mock('../src/api.js', () => ({ postJson: (...args) => H.post(...args) }))
vi.mock('../src/lib/data-cache.js', () => ({ peekCached: () => null }))
vi.mock('../src/lib/shared-data.js', () => ({
  APPROVALS_TTL_MS: 1,
  DATA_KEYS: { approvals: 'approvals' },
  applyApprovalDecision: vi.fn(),
  invalidateDecidedLeave: vi.fn(),
  errorTextOf: (_error, fallback) => fallback,
  loaders: { approvals: async () => ({ results: H.rows }) },
  loadShared: async (_key, loader, options) => options.onData(await loader()),
}))

import LeaveApprovalsPage from '../src/pages/LeaveApprovalsPage.vue'

let wrapper

beforeEach(async () => {
  H.rows = [
    { id: 'a', requestCode: 'LV-1', days: 1 },
    { id: 'b', requestCode: 'LV-2', days: 1 },
  ]
  H.post = vi.fn(async () => ({ status: 200, data: { ok: true } }))
  wrapper = mount(LeaveApprovalsPage, {
    attachTo: document.body,
    global: { stubs: { 'v-alert': true, SkeletonList: true } },
  })
  await flushPromises()
})
afterEach(() => wrapper.unmount())

const card = (id) => wrapper.find(`#card-${id}`)
const press = async (id, selector) => {
  const button = card(id).find(selector)
  button.element.focus()
  await button.trigger('click')
}

describe('the approvals page', () => {
  it('asks for a reason in the card itself, and sends nothing', async () => {
    await press('b', '.danger-btn')
    await flushPromises()
    expect(H.post).not.toHaveBeenCalled()
    expect(card('b').find('[role="alert"]').text()).toBe('กรุณาระบุเหตุผลที่ไม่อนุมัติ')
    expect(card('a').find('[role="alert"]').exists()).toBe(false)
    expect(document.activeElement.id).toBe('reason-b')
  })

  it('keeps the card, shows the server message in it and returns to the button', async () => {
    let answer
    H.post = vi.fn(() => new Promise((resolve) => (answer = resolve)))
    await press('a', '.form-btn--primary')
    expect(card('b').find('.form-btn--primary').element.disabled).toBe(true)
    answer({ status: 409, data: { ok: false, message: 'พิจารณาไปแล้ว' } })
    await flushPromises()
    expect(card('a').find('[role="alert"]').text()).toBe('พิจารณาไปแล้ว')
    expect(document.activeElement).toBe(card('a').find('.form-btn--primary').element)
  })

  it('announces the decision and moves focus to the next card, then the title', async () => {
    await press('a', '.form-btn--primary')
    await flushPromises()
    expect(wrapper.find('.toast').text()).toBe('อนุมัติใบลา LV-1 เรียบร้อย')
    expect(document.activeElement.id).toBe('card-b')

    await card('b').find('textarea').setValue('ช่วงปิดงบ')
    await press('b', '.danger-btn')
    await flushPromises()
    expect(H.post).toHaveBeenLastCalledWith('/api/leave/requests/b/reject', { reason: 'ช่วงปิดงบ' })
    expect(document.activeElement.id).toBe('approvals-title')
  })
})
