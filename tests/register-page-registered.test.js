// @vitest-environment happy-dom
// "Already registered" is a fact about the person, not the device: the list
// marks the employee who is already on today's session, everyone else stays
// selectable on the same phone, and a duplicate submit answers with that
// person's saved record instead of a bare error line.
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import RegisterPage from '../src/pages/RegisterPage.vue'

const TOKEN = 'a'.repeat(64)
const EMPLOYEE_A = '123e4567-e89b-42d3-a456-426614174000'
const EMPLOYEE_B = '223e4567-e89b-42d3-a456-426614174000'

// Vuetify's real v-select renders options in a teleported overlay. The stub
// keeps the contract this page uses (items, item-title, item-value,
// item-props) and exposes the resolved props as data attributes.
const VSelectStub = {
  name: 'VSelectStub',
  props: ['modelValue', 'items', 'itemTitle', 'itemValue', 'itemProps'],
  emits: ['update:modelValue'],
  template: `
    <div class="v-select-stub">
      <button
        v-for="(item, index) in items"
        :key="index"
        type="button"
        class="option"
        :data-employee="item[itemValue]"
        :data-disabled="String(optionProps(item).disabled === true)"
        :data-subtitle="optionProps(item).subtitle ?? ''"
        @click="pick(item)"
      >{{ item[itemTitle] }}</button>
    </div>
  `,
  methods: {
    optionProps(item) {
      return typeof this.itemProps === 'function' ? this.itemProps(item) : {}
    },
    pick(item) {
      if (this.optionProps(item).disabled === true) return
      this.$emit('update:modelValue', item[this.itemValue])
    },
  },
}

const VDialogStub = {
  name: 'VDialogStub',
  props: ['modelValue'],
  template: '<div v-if="modelValue" class="v-dialog-stub"><slot /></div>',
}

const EMPLOYEES = [
  {
    employeeId: EMPLOYEE_A,
    fullName: 'สมชาย ใจดี',
    departmentName: 'ฝ่ายบุคคล',
    positionName: 'เจ้าหน้าที่',
    registered: true,
    registeredStatus: 'ลาประชุม',
  },
  {
    employeeId: EMPLOYEE_B,
    fullName: 'สมหญิง ใจงาม',
    departmentName: 'การเงิน',
    positionName: 'หัวหน้างาน',
    registered: false,
    registeredStatus: null,
  },
]

function contextBody() {
  return {
    ok: true,
    meetingName: 'ประชุมหัวหน้างาน',
    state: 'open',
    statuses: ['เข้าร่วมประชุม', 'ไม่เข้าร่วม', 'ติดงานด่วน', 'ลาประชุม'],
    shifts: ['กะ A', 'กะ B'],
    reasonStatuses: ['ติดงานด่วน', 'ลาประชุม'],
    leaveStatus: 'ลาประชุม',
    openTime: '09:00',
    cutoffTime: '12:00',
    employees: EMPLOYEES,
  }
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

function stubFetch(submitResponse) {
  return vi.fn(async (url) => {
    if (String(url).includes('/api/register/context')) return jsonResponse(contextBody())
    if (String(url).includes('/api/register/submit')) return submitResponse()
    throw new Error(`unexpected fetch ${url}`)
  })
}

async function mountPage() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/meeting/register', component: { template: '<div />' } }],
  })
  await router.push(`/meeting/register?t=${TOKEN}`)
  await router.isReady()

  const wrapper = mount(RegisterPage, {
    global: {
      plugins: [router],
      stubs: { 'v-select': VSelectStub, 'v-dialog': VDialogStub },
    },
  })
  await flushPromises()
  return wrapper
}

function option(wrapper, employeeId) {
  return wrapper.findAll('.option').find((node) => node.attributes('data-employee') === employeeId)
}

let originalFetch

beforeEach(() => {
  originalFetch = globalThis.fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('/meeting/register per-person state', () => {
  it('marks the person who already registered and blocks that person only', async () => {
    globalThis.fetch = stubFetch(() => jsonResponse({ ok: false, message: 'unused' }, 500))
    const wrapper = await mountPage()

    const alreadyRegistered = option(wrapper, EMPLOYEE_A)
    const stillOpen = option(wrapper, EMPLOYEE_B)

    expect(alreadyRegistered.attributes('data-subtitle')).toContain('ลงทะเบียนแล้ว')
    expect(alreadyRegistered.attributes('data-subtitle')).toContain('ลาประชุม')
    expect(stillOpen.attributes('data-subtitle')).toBe('')

    // Picking that person explains why, and the form will not submit.
    await alreadyRegistered.trigger('click')
    expect(wrapper.find('.registered-note').text()).toContain('ลงทะเบียนแล้ว')
    await wrapper.findAll('.status-input')[0].setValue(true)
    expect(wrapper.find('.submit-btn').attributes('disabled')).toBeDefined()

    // The same phone can still register whoever is next.
    await stillOpen.trigger('click')
    expect(wrapper.find('.registered-note').exists()).toBe(false)
    expect(wrapper.find('.readout').text()).toContain('การเงิน')
    expect(wrapper.find('.submit-btn').attributes('disabled')).toBeUndefined()

    wrapper.unmount()
  })

  it('shows the saved record when the submit answers 409 for that person', async () => {
    const bodies = []
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      if (String(url).includes('/api/register/context')) return jsonResponse(contextBody())
      bodies.push(JSON.parse(init.body))
      return jsonResponse(
        {
          ok: false,
          message: 'ท่านได้ลงทะเบียนสำหรับประชุมนี้แล้ว',
          existing: {
            name: 'สมหญิง ใจงาม',
            dept: 'การเงิน',
            level: 'หัวหน้างาน',
            status: 'เข้าร่วมประชุม',
            savedAt: '5 ม.ค. 2569 · 10:00 น.',
          },
        },
        409
      )
    })

    const wrapper = await mountPage()
    await option(wrapper, EMPLOYEE_B).trigger('click')
    await wrapper.findAll('.status-input')[0].setValue(true)
    await wrapper.find('.submit-btn').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('คนนี้ลงทะเบียนแล้ว')
    expect(wrapper.text()).toContain('สมหญิง ใจงาม')
    expect(wrapper.text()).toContain('เข้าร่วมประชุม')
    expect(wrapper.text()).not.toContain('เครื่องนี้')

    // The request carries a random browser id only (no fingerprint), and the
    // 409 above shows it never decides who may register.
    expect(bodies).toHaveLength(1)
    expect(Object.keys(bodies[0]).sort()).toEqual([
      'deviceId',
      'employeeId',
      'reason',
      'shift',
      'statusCode',
      't',
    ])
    expect(bodies[0].employeeId).toBe(EMPLOYEE_B)
    expect(bodies[0].deviceId).toMatch(/^[0-9a-f-]{36}$/)
    expect(localStorage.getItem('hr_meeting_device')).toBe(bodies[0].deviceId)

    // The person can hand the phone to whoever is next.
    await wrapper.find('.duplicate-btn').trigger('click')
    expect(wrapper.find('.form-card').exists()).toBe(true)

    wrapper.unmount()
  })
})
