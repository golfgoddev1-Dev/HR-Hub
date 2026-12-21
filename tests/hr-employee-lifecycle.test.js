// @vitest-environment happy-dom
// New hires and resignations on /hr/employees/manage, and the "keep resigned
// employees for N days" setting on the leave settings page.
//
// - "เพิ่มพนักงาน" opens a dialog that posts one new person to
//   POST /api/hr/directory/employees and then tells HR where the first PIN is
//   issued (/hr/employees/password);
// - "พนักงานลาออก / ปิดการใช้งาน" (and choosing "ไม่ใช้งาน" in the status
//   select) shows a confirm panel first, then sends the existing PATCH with
//   isActive false; a refusal names the blocker;
// - an inactive person shows when they were switched off and can be switched
//   back on, which cancels the erasure;
// - the settings card reads, previews and saves the window through its own
//   endpoint, within 30..3650 days.
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readSource } from './helpers/read-source.js'

import EmployeeDirectoryManager from '../src/components/EmployeeDirectoryManager.vue'
import HrEmployeeAddDialog from '../src/components/HrEmployeeAddDialog.vue'
import HrLeaveSettingsPage from '../src/pages/HrLeaveSettingsPage.vue'

const MANAGER = readSource('src/components/EmployeeDirectoryManager.vue')
const DIALOG = readSource('src/components/HrEmployeeAddDialog.vue')
const PICKER = readSource('src/components/EmployeePicker.vue')
const APPROVERS = readSource('src/pages/HrLeaveApproversPage.vue')
const BACKDATED = readSource('src/pages/HrLeaveBackdatedPage.vue')
const SHIFT_LEADS = readSource('src/components/ShiftLeadsSection.vue')

const EMP_1 = '11111111-1111-4111-8111-111111111111'
const EMP_2 = '22222222-2222-4222-8222-222222222222'
const NEW_ID = '33333333-3333-4333-8333-333333333333'

const CATALOG = {
  ok: true,
  departments: [
    { id: 'd-hr', name: 'บุคคล' },
    { id: 'd-fin', name: 'การเงิน' },
  ],
  positions: [{ id: 'p-acc', name: 'นักบัญชี' }],
}

const ROWS = [
  { id: EMP_1, employeeCode: 'EMP-00001', fullName: 'สมชาย ใจดี', namePrefix: 'นาย', departmentId: 'd-fin', positionId: 'p-acc', isActive: true },
  { id: EMP_2, employeeCode: 'EMP-00002', fullName: 'สมหญิง รักงาน', namePrefix: 'นาง', departmentId: 'd-hr', positionId: null, isActive: false },
]

const DETAILS = {
  [EMP_1]: { ...ROWS[0], firstName: 'สมชาย', lastName: 'ใจดี', email: 'somchai@example.test', phone: '0811111111', deactivatedAt: null },
  [EMP_2]: { ...ROWS[1], firstName: 'สมหญิง', lastName: 'รักงาน', email: '', phone: '', deactivatedAt: '2026-03-01T03:00:00.000Z' },
}

function json(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

function installApi(overrides = {}) {
  const calls = []
  const fetchMock = vi.fn(async (url, init) => {
    const path = String(url)
    const method = init?.method ?? 'GET'
    calls.push({ url: path, method, init })
    for (const [pattern, handler] of Object.entries(overrides)) {
      if (path.includes(pattern)) {
        const answer = await handler({ url: path, method, init })
        if (answer) return answer
      }
    }
    if (path === '/api/hr/directory/catalog') return json(CATALOG)
    if (path === '/api/hr/directory/name-prefixes') return json({ ok: true, prefixes: ['นาง', 'นางสาว', 'นาย'] })
    if (path.startsWith('/api/hr/directory/employees?')) return json({ ok: true, results: ROWS })
    if (path === '/api/hr/directory/employees' && method === 'POST') {
      const body = JSON.parse(init.body)
      return json(
        {
          ok: true,
          hasPin: false,
          employee: {
            id: NEW_ID,
            employeeCode: body.employeeCode,
            namePrefix: body.namePrefix,
            fullName: `${body.namePrefix} ${body.firstName} ${body.lastName}`,
            isActive: true,
            nationalIdMasked: '•••••••••1239',
          },
        },
        201
      )
    }
    const detail = /^\/api\/hr\/directory\/employees\/([^/?]+)$/.exec(path)
    if (detail && method === 'GET') return json({ ok: true, employee: DETAILS[decodeURIComponent(detail[1])] })
    if (detail && method === 'PATCH') {
      const body = JSON.parse(init.body)
      return json({
        ok: true,
        employee: {
          ...DETAILS[decodeURIComponent(detail[1])],
          ...body,
          deactivatedAt: body.isActive ? null : '2026-12-21T02:00:00.000Z',
        },
      })
    }
    if (path === '/api/leave/hr/settings/employee-purge') {
      return json({ ok: true, installed: true, configured: true, days: 365, leaveRetentionDays: 1825, effectiveDays: 1825, limits: { min: 30, max: 3650, default: 365 } })
    }
    return json({ ok: false, message: 'unexpected request' }, 500)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls }
}

const VDialogStub = {
  name: 'VDialogStub',
  props: ['modelValue', 'persistent'],
  emits: ['update:modelValue', 'after-leave'],
  template: '<div v-if="modelValue" class="v-dialog-stub"><slot /></div>',
}
const VCardStub = { template: '<div><slot /></div>' }
const RouterLinkStub = { props: ['to'], template: '<a class="router-link-stub" :href="to"><slot /></a>' }

async function settle() {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

async function mountManager() {
  const wrapper = mount(EmployeeDirectoryManager, {
    props: { base: '/api/hr/directory', full: true },
    attachTo: document.body,
    global: { stubs: { 'v-dialog': VDialogStub, 'v-card': VCardStub, RouterLink: RouterLinkStub } },
  })
  await settle()
  return wrapper
}

async function search(wrapper) {
  await wrapper.find('.search input').setValue('สม')
  await new Promise((resolve) => setTimeout(resolve, 340))
  await settle()
}

async function openRow(wrapper, index) {
  await wrapper.findAll('.list-row button')[index].trigger('click')
  await settle()
}

function button(root, text) {
  return root.findAll('button').find((item) => item.text().includes(text))
}

let api

beforeEach(() => {
  api = installApi()
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

// --- add one employee ---------------------------------------------------------

async function mountDialog(props = {}) {
  const wrapper = mount(HrEmployeeAddDialog, {
    props: {
      open: true,
      base: '/api/hr/directory',
      departments: CATALOG.departments,
      positions: CATALOG.positions,
      ...props,
    },
    attachTo: document.body,
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
  await settle()
  return wrapper
}

function dialogEl() {
  return document.body.querySelector('.add-card')
}

async function fillForm(overrides = {}) {
  const values = {
    code: 'new-00001',
    prefix: 'นางสาว',
    first: 'มะลิ',
    last: 'ใจงาม',
    id: '1-1037-00001-23-9',
    email: 'mali@example.test',
    phone: '081-234-5678',
    department: 'd-hr',
    position: 'p-acc',
    ...overrides,
  }
  const card = dialogEl()
  const inputs = card.querySelectorAll('.add-grid input')
  const selects = card.querySelectorAll('.add-grid select')
  const set = (element, value) => {
    element.value = value
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input'))
  }
  set(inputs[0], values.code)
  set(selects[0], values.prefix)
  set(inputs[1], values.first)
  set(inputs[2], values.last)
  set(inputs[3], values.id)
  set(inputs[4], values.email)
  set(inputs[5], values.phone)
  set(selects[1], values.department)
  set(selects[2], values.position)
  await settle()
}

function submitButton() {
  return [...dialogEl().querySelectorAll('button')].find((item) => item.textContent.includes('เพิ่มพนักงาน'))
}

describe('add one employee', () => {
  it('the toolbar button sits after the export button and opens the dialog', async () => {
    const wrapper = await mountManager()
    const toolbar = wrapper.findAll('.toolbar button')
    expect(toolbar[0].classes()).toContain('export-open')
    expect(toolbar[1].classes()).toContain('add-open')
    expect(toolbar[1].text()).toContain('เพิ่มพนักงาน')

    await toolbar[1].trigger('click')
    await settle()
    await settle()
    const card = dialogEl()
    expect(card).not.toBeNull()
    expect(card.getAttribute('role')).toBe('dialog')
    expect(card.getAttribute('aria-modal')).toBe('true')
    expect(api.calls.some((call) => call.url === '/api/hr/directory/name-prefixes')).toBe(true)
    // Prefixes come from the server list, departments from the page catalog.
    const prefixOptions = [...card.querySelectorAll('.add-grid select')[0].options].map((o) => o.value)
    expect(prefixOptions).toEqual(['', 'นาง', 'นางสาว', 'นาย'])
    const deptOptions = [...card.querySelectorAll('.add-grid select')[1].options].map((o) => o.value)
    expect(deptOptions).toEqual(['', 'd-hr', 'd-fin'])
    wrapper.unmount()
  })

  it('posts the form once with digits-only ID and upper-case code, then explains the first PIN', async () => {
    const wrapper = await mountDialog()
    expect(submitButton().disabled).toBe(true)

    await fillForm()
    expect(submitButton().disabled).toBe(false)
    submitButton().click()
    await settle()

    const posts = api.calls.filter((call) => call.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0].url).toBe('/api/hr/directory/employees')
    expect(posts[0].init.credentials).toBe('same-origin')
    expect(JSON.parse(posts[0].init.body)).toEqual({
      employeeCode: 'NEW-00001',
      namePrefix: 'นางสาว',
      firstName: 'มะลิ',
      lastName: 'ใจงาม',
      nationalId: '1103700001239',
      email: 'mali@example.test',
      phone: '081-234-5678',
      departmentId: 'd-hr',
      positionId: 'p-acc',
    })

    const card = dialogEl()
    expect(card.textContent).toContain('เพิ่มพนักงานแล้ว')
    expect(card.textContent).toContain('NEW-00001')
    expect(card.textContent).toContain('ออก PIN ชั่วคราว')
    expect(card.querySelector('a.router-link-stub').getAttribute('href')).toBe('/hr/employees/password')
    // The full national ID is gone from the page once saved.
    expect(document.body.innerHTML).not.toContain('1103700001239')
    expect(wrapper.emitted('created')[0][0].id).toBe(NEW_ID)
    wrapper.unmount()
  })

  it('sends empty optional fields as null', async () => {
    const wrapper = await mountDialog()
    await fillForm({ email: '', phone: '', position: '' })
    submitButton().click()
    await settle()
    const body = JSON.parse(api.calls.find((call) => call.method === 'POST').init.body)
    expect(body.email).toBeNull()
    expect(body.phone).toBeNull()
    expect(body.positionId).toBeNull()
    wrapper.unmount()
  })

  it('needs 13 digits and every required field before it can submit', async () => {
    const wrapper = await mountDialog()
    await fillForm({ id: '12345' })
    expect(submitButton().disabled).toBe(true)
    await fillForm({ last: ' ' })
    expect(submitButton().disabled).toBe(true)
    await fillForm({ department: '' })
    expect(submitButton().disabled).toBe(true)
    wrapper.unmount()
  })

  it('shows the duplicate message from the server on the right field', async () => {
    api = installApi({
      '/api/hr/directory/employees': ({ method }) =>
        method === 'POST'
          ? json(
              {
                ok: false,
                code: 'duplicate_national_id',
                message: 'เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว กรุณาตรวจสอบอีกครั้ง',
                errors: { nationalId: 'เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว กรุณาตรวจสอบอีกครั้ง' },
              },
              409
            )
          : null,
    })
    const wrapper = await mountDialog()
    await fillForm()
    submitButton().click()
    await settle()

    const card = dialogEl()
    const idField = card.querySelectorAll('.add-grid input')[3]
    expect(idField.getAttribute('aria-invalid')).toBe('true')
    expect(card.querySelector('.add-field-error').textContent).toContain('เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว')
    expect(card.querySelector('[role="alert"]').textContent).toContain('เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว')
    // The typed values stay so HR can fix them.
    expect(idField.value).toBe('1103700001239')
    expect(wrapper.emitted('created')).toBeUndefined()
    wrapper.unmount()
  })

  it('Escape closes the dialog and the typed national ID is cleared', async () => {
    const wrapper = await mountDialog()
    await fillForm()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ open: false })
    await settle()
    expect(document.body.innerHTML).not.toContain('1103700001239')
    wrapper.unmount()
  })

  it('the dialog is loaded on demand and uses only allowed icons and touch-size controls', () => {
    expect(MANAGER).toContain("defineAsyncComponent(() => import('./HrEmployeeAddDialog.vue'))")
    expect(DIALOG).toContain("from '../lib/dialog-focus.js'")
    const icons = [...DIALOG.matchAll(/material-symbols-outlined"[^>]*>([a-z_]+)</g)].map((m) => m[1])
    expect(icons.sort()).toEqual(['info', 'password'])
    expect(DIALOG).toMatch(/\.add-btn \{[^}]*min-height: 44px/)
    expect(DIALOG).toMatch(/\.add-field select \{[^}]*min-height: 44px/)
    expect(DIALOG).toContain('@media (hover: hover) and (pointer: fine)')
    expect(DIALOG).toContain('@media (prefers-reduced-motion: reduce)')
  })
})

// --- resignation ----------------------------------------------------------------

describe('resignation', () => {
  it('asks before deactivating, then sends the same PATCH with isActive false', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)

    await button(wrapper, 'พนักงานลาออก / ปิดการใช้งาน').trigger('click')
    await settle()
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false)

    const panel = wrapper.find('.confirm-panel')
    expect(panel.exists()).toBe(true)
    const text = panel.text()
    expect(text).toContain('เข้าสู่ระบบไม่ได้')
    expect(text).toContain('ไม่แสดงในรายชื่อสำหรับเลือกผู้อนุมัติ')
    expect(text).toContain('ลบข้อมูลทั้งหมดของคนนี้ถาวร')
    expect(text).toContain('เปิดใช้งานอีกครั้งก่อนครบกำหนด การลบถาวรจะถูกยกเลิก')

    await button(wrapper, 'ยืนยันปิดการใช้งาน').trigger('click')
    await settle()

    const patches = api.calls.filter((call) => call.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(patches[0].url).toBe(`/api/hr/directory/employees/${EMP_1}`)
    expect(JSON.parse(patches[0].init.body)).toEqual({
      employeeCode: 'EMP-00001',
      firstName: 'สมชาย',
      lastName: 'ใจดี',
      nationalId: '',
      email: 'somchai@example.test',
      phone: '0811111111',
      departmentId: 'd-fin',
      positionId: 'p-acc',
      isActive: false,
    })
    expect(wrapper.find('.v-dialog-stub').exists()).toBe(false)
    expect(wrapper.text()).toContain('ปิดการใช้งาน EMP-00001 แล้ว')
    wrapper.unmount()
  })

  it('cancelling the confirm sends nothing and keeps the person active', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await button(wrapper, 'พนักงานลาออก / ปิดการใช้งาน').trigger('click')
    await button(wrapper, 'ไม่ปิดการใช้งาน').trigger('click')
    await settle()
    expect(wrapper.find('.confirm-panel').exists()).toBe(false)
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false)
    const status = wrapper.findAll('.form-grid select').at(-1)
    expect(status.element.value).toBe('true')
    wrapper.unmount()
  })

  it('choosing "ไม่ใช้งาน" in the status select goes through the same confirm', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)

    const status = wrapper.findAll('.form-grid select').at(-1)
    await status.setValue('false')
    await settle()
    expect(status.element.value).toBe('true')
    expect(wrapper.find('.confirm-panel').exists()).toBe(true)
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false)
    wrapper.unmount()
  })

  it('a refused deactivation shows the blocker and leaves the status active', async () => {
    const message =
      'ปิดการใช้งานไม่ได้ เพราะพนักงานคนนี้เป็นผู้อนุมัติการลาคนเดียวของแผนก การเงิน กรุณาเพิ่มผู้อนุมัติคนอื่นที่หน้า “ผู้อนุมัติ” ก่อน'
    api = installApi({
      [`/api/hr/directory/employees/${EMP_1}`]: ({ method }) =>
        method === 'PATCH' ? json({ ok: false, code: 'sole_approver', message, errors: { isActive: message } }, 409) : null,
    })
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await button(wrapper, 'พนักงานลาออก / ปิดการใช้งาน').trigger('click')
    await button(wrapper, 'ยืนยันปิดการใช้งาน').trigger('click')
    await settle()

    expect(wrapper.find('.v-dialog-stub').exists()).toBe(true)
    expect(wrapper.text()).toContain('ผู้อนุมัติการลาคนเดียวของแผนก การเงิน')
    expect(wrapper.find('.field-error').text()).toContain('ผู้อนุมัติการลาคนเดียว')
    const status = wrapper.findAll('.form-grid select').at(-1)
    expect(status.element.value).toBe('true')
    wrapper.unmount()
  })

  it('an inactive person shows the dates and can be switched back on', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    expect(wrapper.findAll('.status-off')).toHaveLength(1)
    await openRow(wrapper, 1)
    await settle()

    const section = wrapper.find('.lifecycle.is-off')
    expect(section.exists()).toBe(true)
    expect(section.text()).toContain('ปิดการใช้งานเมื่อ')
    expect(section.text()).toContain('2569') // 1 March 2026 in the Thai calendar
    expect(section.text()).toContain('จะถูกลบถาวรประมาณ')
    // 1 March 2026 + max(365, 1825) days = 28 February 2031, Thai year 2574.
    expect(section.text()).toContain('2574')
    expect(api.calls.filter((call) => call.url === '/api/leave/hr/settings/employee-purge')).toHaveLength(1)

    await button(wrapper, 'เปิดใช้งานอีกครั้ง').trigger('click')
    await settle()
    const patch = api.calls.find((call) => call.method === 'PATCH')
    expect(JSON.parse(patch.init.body).isActive).toBe(true)
    expect(wrapper.text()).toContain('เปิดใช้งาน EMP-00002 อีกครั้งแล้ว')
    wrapper.unmount()
  })

  it('an active person never triggers the erase-date read', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    expect(api.calls.some((call) => call.url.includes('employee-purge'))).toBe(false)
    wrapper.unmount()
  })

  it('approver and shift-lead pickers hide inactive people', () => {
    expect(PICKER).toContain('activeOnly: { type: Boolean, default: false }')
    expect(PICKER).toContain("(!props.activeOnly || item.isActive !== false)")
    expect(APPROVERS).toContain('<EmployeePicker v-model="approver" label="ผู้อนุมัติ" active-only />')
    expect(BACKDATED).toContain('label="ผู้อนุมัติ (ต้องไม่ใช่ผู้ลา)" active-only />')
    expect(SHIFT_LEADS).toMatch(/:department-id="departmentId"\s+active-only/)
  })

  it('new buttons use allowed icons and the shared focus ring', () => {
    for (const icon of ['how_to_reg', 'logout']) {
      expect(MANAGER).toContain(`aria-hidden="true">${icon}</span>`)
    }
    expect(MANAGER).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{\s+\.btn-danger-ghost:hover/)
  })
})

describe('employee picker filtering', () => {
  it('drops inactive people only when activeOnly is set', async () => {
    const { default: EmployeePicker } = await import('../src/components/EmployeePicker.vue')
    const results = [
      { id: 'a', employeeCode: 'A-1', fullName: 'ใช้งาน', departmentId: 'd', isActive: true },
      { id: 'b', employeeCode: 'B-1', fullName: 'ลาออก', departmentId: 'd', isActive: false },
    ]
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: true, results })))
    for (const [activeOnly, expected] of [[false, 2], [true, 1]]) {
      const wrapper = mount(EmployeePicker, { props: { activeOnly } })
      await wrapper.find('input').setValue('สม')
      await new Promise((resolve) => setTimeout(resolve, 340))
      await settle()
      const html = wrapper.html()
      expect((html.match(/A-1|B-1/g) ?? []).length).toBe(expected)
      if (activeOnly) expect(html).not.toContain('B-1')
      wrapper.unmount()
    }
  })
})

// --- setting --------------------------------------------------------------------

const DialogStub = {
  props: ['modelValue'],
  template: '<div v-if="modelValue" class="dialog-stub"><slot /></div>',
}
const AlertStub = { template: '<div class="alert-stub"><slot /></div>' }

function mountSettings(calls, { installed = true, putAnswer = null } = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url)
      const method = options.method ?? 'GET'
      calls.push({ url: path, method, options })
      if (path.startsWith('/api/leave/hr/settings/employee-purge/preview')) {
        const days = Number(new URL(path, 'http://x').searchParams.get('days'))
        return json({ ok: true, days, effectiveDays: Math.max(days, 1825), leaveRetentionDays: 1825, due: 2, inactive: 5 })
      }
      if (path === '/api/leave/hr/settings/employee-purge' && method === 'PUT') {
        if (putAnswer) return putAnswer
        const body = JSON.parse(options.body)
        return json({ ok: true, installed: true, configured: true, days: body.days, limits: { min: 30, max: 3650, default: 365 } })
      }
      if (path === '/api/leave/hr/settings/employee-purge') {
        return json({ ok: true, installed, configured: installed, days: 365, limits: { min: 30, max: 3650, default: 365 } })
      }
      return json({
        ok: true,
        configured: true,
        certificateRetentionDays: 90,
        limits: { min: 30, max: 365, default: 90 },
        leaveRetentionEnabled: false,
        leaveRetentionDays: 1825,
        leaveRetentionLimits: { min: 730, max: 3650, default: 1825 },
      })
    })
  )
  return mount(HrLeaveSettingsPage, { global: { stubs: { 'v-dialog': DialogStub, 'v-alert': AlertStub } } })
}

describe('resigned-employee retention setting', () => {
  it('says erasure waits for the longer of this window and leave retention', async () => {
    const calls = []
    const wrapper = mountSettings(calls)
    await settle()
    // purge 365 < leave retention 1825: the real wait is 1825.
    expect(wrapper.find('.purge-wait').text()).toContain('ลบจริงหลังปิดการใช้งาน 1825 วัน')

    await wrapper.find('#employee-purge-days').setValue('400')
    await wrapper.find('.purge-save').trigger('click')
    await settle()
    const shorter = wrapper.find('.dialog-stub').text()
    expect(shorter).toContain('ปิดการใช้งานเกิน 1825 วัน')
    expect(shorter).toContain('แล้วแต่อย่างไหนนานกว่า')
    await wrapper.find('.dialog-stub .cancel').trigger('click')
    await settle()

    // purge 3000 > leave retention 1825: the HR window wins.
    await wrapper.find('#employee-purge-days').setValue('3000')
    await wrapper.find('.purge-save').trigger('click')
    await settle()
    expect(wrapper.find('.dialog-stub').text()).toContain('ปิดการใช้งานเกิน 3000 วัน')
    wrapper.unmount()
  })


  it('reads the window and shows its range', async () => {
    const calls = []
    const wrapper = mountSettings(calls)
    await settle()
    expect(wrapper.find('#employee-purge-days').element.value).toBe('365')
    expect(wrapper.text()).toContain('เก็บข้อมูลพนักงานที่ลาออกกี่วันก่อนลบถาวร')
    expect(wrapper.text()).toContain('อนุญาต 30–3650 วัน')
    wrapper.unmount()
  })

  it('previews who would be erased, then saves only after confirming', async () => {
    const calls = []
    const wrapper = mountSettings(calls)
    await settle()
    await wrapper.find('#employee-purge-days').setValue('400')
    await wrapper.find('.purge-save').trigger('click')
    await settle()

    expect(calls.some((call) => call.url === '/api/leave/hr/settings/employee-purge/preview?days=400')).toBe(true)
    expect(calls.some((call) => call.method === 'PUT')).toBe(false)
    expect(wrapper.find('.purge-preview-counts').text()).toContain('ครบกำหนดลบตอนนี้: 2 คน')

    await wrapper.find('.confirm-purge-btn').trigger('click')
    await settle()
    const put = calls.find((call) => call.method === 'PUT')
    expect(put.url).toBe('/api/leave/hr/settings/employee-purge')
    expect(JSON.parse(put.options.body)).toEqual({ days: 400 })
    expect(wrapper.text()).toContain('บันทึกจำนวนวันเก็บข้อมูลพนักงานที่ลาออกแล้ว')
    // The leave settings request keeps its shape: nothing new is sent there.
    expect(calls.some((call) => call.url === '/api/leave/hr/settings' && call.method === 'PUT')).toBe(false)
    wrapper.unmount()
  })

  it('refuses values outside 30..3650 with a Thai message and sends nothing', async () => {
    const calls = []
    const wrapper = mountSettings(calls)
    await settle()
    for (const bad of ['29', '3651', '45.5']) {
      await wrapper.find('#employee-purge-days').setValue(bad)
      await settle()
      expect(wrapper.find('.purge-days-error').text()).toContain('ระหว่าง 30 ถึง 3650 วัน')
      await wrapper.find('.purge-save').trigger('click')
      await settle()
      expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    }
    expect(calls.some((call) => call.url.includes('employee-purge/preview'))).toBe(false)
    expect(calls.some((call) => call.method === 'PUT')).toBe(false)
    wrapper.unmount()
  })

  it('before the SQL is installed the field is locked and says which file to run', async () => {
    const calls = []
    const wrapper = mountSettings(calls, { installed: false })
    await settle()
    expect(wrapper.text()).toContain('worker/sql/employee-deactivation-purge.sql')
    expect(wrapper.find('#employee-purge-days').element.disabled).toBe(true)
    expect(wrapper.find('.purge-save').element.disabled).toBe(true)
    wrapper.unmount()
  })

  it('a server refusal is shown and the saved value stays', async () => {
    const calls = []
    const wrapper = mountSettings(calls, {
      putAnswer: json({ ok: false, message: 'จำนวนวันเก็บข้อมูลพนักงานที่ลาออกต้องเป็นจำนวนเต็มระหว่าง 30 ถึง 3650 วัน' }, 400),
    })
    await settle()
    await wrapper.find('#employee-purge-days').setValue('400')
    await wrapper.find('.purge-save').trigger('click')
    await settle()
    await wrapper.find('.confirm-purge-btn').trigger('click')
    await settle()
    expect(wrapper.find('.purge-card [role="alert"]').text()).toContain('ระหว่าง 30 ถึง 3650 วัน')
    wrapper.unmount()
  })
})
