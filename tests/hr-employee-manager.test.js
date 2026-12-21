// @vitest-environment happy-dom
// One HR employee page: /hr/employees/manage.
//
// The search-only list (/hr/employees) and the one-employee page
// (/hr/employees/:id) merged into EmployeeDirectoryManager. This file pins what
// the merged page must still do, request by request: search, open an editor,
// save the profile fields, export to Excel, reveal the full national ID, and
// read and save the yearly leave quota. Every request shape is the one the old
// pages (or the manager itself) already sent. The route checks run through the
// real router and its guard.
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readSource } from './helpers/read-source.js'

const H = vi.hoisted(() => ({ session: { role: 'hr', hasEmployee: true } }))

// Only the session read is replaced: the real guard runs on top of it.
vi.mock('../src/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getSession: async () => H.session,
}))

import EmployeeDirectoryManager from '../src/components/EmployeeDirectoryManager.vue'
import HrEmployeeDataPage from '../src/pages/HrEmployeeDataPage.vue'
import { router as appRouter } from '../src/router.js'

const SOURCE = readSource('src/components/EmployeeDirectoryManager.vue')
const PAGE_SOURCE = readSource('src/pages/HrEmployeeDataPage.vue')
const ROUTER_SOURCE = readSource('src/router.js')
const STYLES = [...SOURCE.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
  .map((match) => match[1])
  .join('\n')
const CSS = STYLES.replace(/\/\*[\s\S]*?\*\//g, '')

const YEAR = new Date().getFullYear()
const EMP_1 = '11111111-1111-4111-8111-111111111111'
const EMP_2 = '22222222-2222-4222-8222-222222222222'
const TYPE_SICK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TYPE_PERSONAL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const CATALOG = {
  ok: true,
  departments: [
    { id: 'd-hr', name: 'บุคคล' },
    { id: 'd-fin', name: 'การเงิน' },
  ],
  positions: [{ id: 'p-acc', name: 'นักบัญชี' }],
}

const ROWS = [
  { id: EMP_1, employeeCode: 'EMP001', fullName: 'สมชาย ใจดี', namePrefix: 'นาย', departmentId: 'd-fin', positionId: 'p-acc', isActive: true },
  { id: EMP_2, employeeCode: 'EMP002', fullName: 'สมหญิง รักงาน', namePrefix: 'นาง', departmentId: 'd-hr', positionId: null, isActive: false },
]

const DETAILS = {
  [EMP_1]: {
    ...ROWS[0],
    firstName: 'สมชาย',
    lastName: 'ใจดี',
    email: 'somchai@example.test',
    phone: '0811111111',
    nationalIdMasked: '•••••••••1234',
  },
  [EMP_2]: {
    ...ROWS[1],
    firstName: 'สมหญิง',
    lastName: 'รักงาน',
    email: '',
    phone: '',
  },
}

const QUOTAS = [
  { leaveTypeId: TYPE_SICK, name: 'ลาป่วย', quota: 10 },
  { leaveTypeId: TYPE_PERSONAL, name: 'ลากิจ', quota: null },
]

function json(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

function fileResponse() {
  const headers = {
    'Content-Disposition': 'attachment; filename="employees-export.xlsx"',
    'X-Export-Count': '2',
    'X-Export-Truncated': '0',
  }
  return {
    ok: true,
    status: 200,
    blob: async () => new Blob(['xlsx']),
    headers: { get: (key) => headers[key] ?? null },
  }
}

/** A fetch stub that answers like the Worker and records every call. */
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
    if (path.startsWith('/api/hr/directory/employees?')) return json({ ok: true, results: ROWS })
    const detail = /^\/api\/hr\/directory\/employees\/([^/?]+)$/.exec(path)
    if (detail && method === 'GET') return json({ ok: true, employee: DETAILS[decodeURIComponent(detail[1])] })
    if (detail && method === 'PATCH') {
      const body = JSON.parse(init.body)
      return json({ ok: true, employee: { ...DETAILS[decodeURIComponent(detail[1])], ...body } })
    }
    if (path.endsWith('/reveal-national-id')) return json({ ok: true, nationalId: '1103700001234' })
    if (path.includes('/leave-quotas') && method === 'GET') return json({ ok: true, year: YEAR, results: QUOTAS })
    if (path.includes('/leave-quotas') && method === 'PUT') {
      const body = JSON.parse(init.body)
      return json({
        ok: true,
        year: body.year,
        results: QUOTAS.map((row) => ({
          ...row,
          quota: body.quotas.find((entry) => entry.leaveTypeId === row.leaveTypeId)?.days ?? null,
        })),
      })
    }
    if (path.startsWith('/api/hr/employees/export')) return fileResponse()
    return json({ ok: false, message: 'unexpected request' }, 500)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

// The editor is a Vuetify dialog; the stub renders its slot while it is open and
// exposes the two things the component reads from it.
const VDialogStub = {
  name: 'VDialogStub',
  props: ['modelValue', 'persistent'],
  emits: ['update:modelValue', 'after-leave'],
  template: '<div v-if="modelValue" class="v-dialog-stub" :data-persistent="String(!!persistent)"><slot /></div>',
}
const VCardStub = { template: '<div><slot /></div>' }

async function mountManager({ full = true, base = '/api/hr/directory' } = {}) {
  const wrapper = mount(EmployeeDirectoryManager, {
    props: { base, full },
    attachTo: document.body,
    global: { stubs: { 'v-dialog': VDialogStub, 'v-card': VCardStub } },
  })
  await flushPromises()
  return wrapper
}

async function settle() {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

async function search(wrapper, text = 'สม') {
  await wrapper.find('.search input').setValue(text)
  await new Promise((resolve) => setTimeout(resolve, 340))
  await settle()
}

async function openRow(wrapper, index = 0) {
  await wrapper.findAll('.list-row button')[index].trigger('click')
  await settle()
}

function button(wrapper, text) {
  return wrapper.findAll('button').find((item) => item.text().includes(text))
}

async function closeEditor(wrapper) {
  await button(wrapper, 'ยกเลิก').trigger('click')
  wrapper.findComponent(VDialogStub).vm.$emit('after-leave')
  await settle()
}

let api

beforeEach(() => {
  api = installApi()
  URL.createObjectURL = vi.fn(() => 'blob:export')
  URL.revokeObjectURL = vi.fn()
  HTMLAnchorElement.prototype.click = vi.fn()
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('search', () => {
  it('waits for 2 letters, then runs one debounced directory search', async () => {
    const wrapper = await mountManager()
    await wrapper.find('.search input').setValue('ส')
    await new Promise((resolve) => setTimeout(resolve, 340))
    await settle()
    expect(wrapper.text()).toContain('พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา')
    expect(api.calls.some((call) => call.url.includes('/employees?'))).toBe(false)

    await search(wrapper, 'สม')
    const searches = api.calls.filter((call) => call.url.startsWith('/api/hr/directory/employees?'))
    expect(searches).toHaveLength(1)
    expect(searches[0].url).toBe(`/api/hr/directory/employees?q=${encodeURIComponent('สม')}`)
    expect(searches[0].init).toEqual({
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })

    const rows = wrapper.findAll('.list-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('EMP001')
    expect(rows[0].text()).toContain('นาย สมชาย ใจดี')
    expect(rows[0].text()).toContain('การเงิน')
    wrapper.unmount()
  })

  it('says so when nothing matches, and shows the Worker error when it fails', async () => {
    api = installApi({ '/employees?': () => json({ ok: true, results: [] }) })
    let wrapper = await mountManager()
    await search(wrapper, 'zz')
    expect(wrapper.text()).toContain('ไม่พบพนักงานที่ตรงกับคำค้น')
    wrapper.unmount()

    api = installApi({ '/employees?': () => json({ ok: false, message: 'ค้นหาไม่สำเร็จ' }, 500) })
    wrapper = await mountManager()
    await search(wrapper, 'zz')
    expect(wrapper.find('.inline-error').text()).toBe('ค้นหาไม่สำเร็จ')
    wrapper.unmount()
  })
})

describe('the editor', () => {
  it('opens one employee with every field, read from the directory', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)

    const read = api.calls.find((call) => call.url === `/api/hr/directory/employees/${EMP_1}`)
    expect(read.init).toEqual({ method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } })

    const dialog = wrapper.find('.v-dialog-stub')
    expect(dialog.exists()).toBe(true)
    expect(dialog.find('.dialog-title').text()).toBe('แก้ไขข้อมูลพนักงาน')
    for (const label of ['รหัสพนักงาน', 'ชื่อ', 'นามสกุล', 'เลขบัตรประชาชน', 'อีเมล', 'เบอร์โทร', 'แผนก', 'ตำแหน่ง', 'สถานะ']) {
      expect(dialog.text()).toContain(label)
    }
    const inputs = dialog.findAll('.form-grid input')
    expect(inputs[0].element.value).toBe('EMP001')
    expect(inputs[1].element.value).toBe('สมชาย')
    expect(inputs[4].element.value).toBe('somchai@example.test')
    wrapper.unmount()
  })

  it('saves the changed profile with the same PATCH body as before', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)

    await wrapper.findAll('.form-grid input')[5].setValue('0899999999')
    await button(wrapper, 'บันทึก').trigger('click')
    await settle()

    const patch = api.calls.find((call) => call.method === 'PATCH')
    expect(patch.url).toBe(`/api/hr/directory/employees/${EMP_1}`)
    expect(patch.init.credentials).toBe('same-origin')
    expect(patch.init.headers).toEqual({ Accept: 'application/json', 'Content-Type': 'application/json' })
    expect(JSON.parse(patch.init.body)).toEqual({
      employeeCode: 'EMP001',
      firstName: 'สมชาย',
      lastName: 'ใจดี',
      nationalId: '',
      email: 'somchai@example.test',
      phone: '0899999999',
      departmentId: 'd-fin',
      positionId: 'p-acc',
      isActive: true,
    })
    expect(wrapper.find('.v-dialog-stub').exists()).toBe(false)
    expect(wrapper.text()).toContain('บันทึกข้อมูลพนักงานแล้ว')
    wrapper.unmount()
  })

  it('keeps the rename flow for departments and positions', async () => {
    const wrapper = await mountManager()
    await button(wrapper, 'เปลี่ยนชื่อ').trigger('click')
    expect(wrapper.find('.rename-input').exists()).toBe(true)
    expect(SOURCE).toContain('function startRename(kind, item)')
    expect(SOURCE).toContain('async function submitRename()')
    expect(SOURCE).toContain('function cancelRename()')
    wrapper.unmount()
  })
})

describe('export to Excel', () => {
  it('opens the existing picker with the current search, and reports the file', async () => {
    const wrapper = await mountManager()
    await search(wrapper, 'สมชาย')

    const opener = wrapper.find('.toolbar button')
    expect(opener.text()).toContain('ส่งออก Excel')
    expect(document.querySelector('.export-card')).toBeNull()

    await opener.trigger('click')
    await settle()
    const card = document.querySelector('.export-card')
    expect(card).not.toBeNull()
    expect(card.getAttribute('role')).toBe('dialog')
    expect(card.textContent).toContain('ส่งออกเฉพาะผลที่ตรงกับคำค้น “สมชาย”')

    document.querySelector('.export-btn.primary').click()
    await settle()

    const exportCall = api.calls.find((call) => call.url.startsWith('/api/hr/employees/export'))
    expect(exportCall.url).toBe(`/api/hr/employees/export?q=${encodeURIComponent('สมชาย')}`)
    expect(exportCall.init).toEqual({ credentials: 'same-origin' })
    expect(document.querySelector('.export-card')).toBeNull()
    expect(wrapper.find('.export-status').text()).toBe('ส่งออก 2 รายการแล้ว')
    wrapper.unmount()
  })

  it('loads the picker lazily and only for HR', () => {
    expect(SOURCE).toContain("defineAsyncComponent(() => import('./HrEmployeeExportDialog.vue'))")
    expect(SOURCE).not.toMatch(/import HrEmployeeExportDialog from/)
    expect(SOURCE).toMatch(/<HrEmployeeExportDialog\s+v-if="props\.full"/)
  })
})

describe('full national ID', () => {
  it('reveals with the same audited POST and says it was counted', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)

    const row = wrapper.find('.who-id')
    expect(row.text()).toContain('•••••••••1234')
    const reveal = row.find('.reveal-btn')
    expect(reveal.text()).toContain('ดูเลขเต็ม')
    expect(api.calls.some((call) => call.url.endsWith('/reveal-national-id'))).toBe(false)

    await reveal.trigger('click')
    await settle()

    const post = api.calls.find((call) => call.url.endsWith('/reveal-national-id'))
    expect(post.url).toBe(`/api/hr/employees/${EMP_1}/reveal-national-id`)
    expect(post.init).toEqual({ method: 'POST', credentials: 'same-origin' })
    expect(wrapper.find('.who-id .code').text()).toBe('1103700001234')
    expect(wrapper.find('.who-id').text()).toContain('การดูเลขเต็มถูกนับเป็นการเข้าถึงหนึ่งครั้งในวันนี้')
    expect(wrapper.find('.reveal-btn').exists()).toBe(false)
    wrapper.unmount()
  })

  it('offers no reveal when there is no stored number', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 1)

    expect(wrapper.find('.who-id .code').text()).toBe('ไม่พร้อมแสดง')
    expect(wrapper.find('.who-id').text()).toContain('รายการนี้ยังไม่มีเลขบัตรที่เข้ารหัสด้วยกุญแจของระบบปัจจุบัน')
    expect(wrapper.find('.reveal-btn').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the Worker error when the reveal is refused', async () => {
    api = installApi({ '/reveal-national-id': () => json({ ok: false, message: 'ไม่มีสิทธิ์' }, 403) })
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await wrapper.find('.reveal-btn').trigger('click')
    await settle()
    expect(wrapper.find('.v-dialog-stub [role="alert"]').text()).toBe('ไม่มีสิทธิ์')
    expect(wrapper.find('.who-id .code').text()).toBe('•••••••••1234')
    wrapper.unmount()
  })

  it('forgets the full number when the editor closes, and never paints a late answer on the next person', async () => {
    let release
    api = installApi({
      '/reveal-national-id': () =>
        new Promise((resolve) => {
          release = () => resolve(json({ ok: true, nationalId: '1103700001234' }))
        }),
    })
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await wrapper.find('.reveal-btn').trigger('click')
    await settle()
    expect(wrapper.find('.reveal-btn').text()).toContain('กำลังแสดง…')

    // The person closes the editor and opens someone else before the answer.
    await closeEditor(wrapper)
    await openRow(wrapper, 1)
    release()
    await settle()
    expect(wrapper.text()).not.toContain('1103700001234')
    expect(wrapper.find('.who-id .code').text()).toBe('ไม่พร้อมแสดง')
    wrapper.unmount()
  })
})

describe('leave quota', () => {
  async function openQuota(wrapper) {
    await wrapper.find('.quota-toggle').trigger('click')
    await settle()
  }

  it('stays closed and costs no request until it is expanded', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)

    const toggle = wrapper.find('.quota-toggle')
    expect(toggle.text()).toContain('โควตาวันลา')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBe('quota-panel')
    expect(wrapper.find('#quota-panel').exists()).toBe(false)
    expect(api.calls.some((call) => call.url.includes('/leave-quotas'))).toBe(false)

    await openQuota(wrapper)
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const read = api.calls.filter((call) => call.url.includes('/leave-quotas'))
    expect(read).toHaveLength(1)
    expect(read[0].url).toBe(`/api/hr/employees/${EMP_1}/leave-quotas?year=${YEAR}`)
    expect(read[0].init).toEqual({ credentials: 'same-origin' })

    expect(wrapper.find(`#quota-${TYPE_SICK}`).element.value).toBe('10')
    expect(wrapper.find(`#quota-${TYPE_PERSONAL}`).element.value).toBe('')
    const years = wrapper.findAll('#quota-year option').map((option) => Number(option.element.value))
    expect(years).toEqual([YEAR - 2, YEAR - 1, YEAR, YEAR + 1, YEAR + 2])

    // Collapsing and expanding again does not re-read the same year.
    await openQuota(wrapper)
    await openQuota(wrapper)
    expect(api.calls.filter((call) => call.url.includes('/leave-quotas'))).toHaveLength(1)
    wrapper.unmount()
  })

  it('saves the whole year with the same PUT as the old employee page', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await openQuota(wrapper)

    await wrapper.find(`#quota-${TYPE_SICK}`).setValue('12.5')
    await button(wrapper, 'บันทึกโควตาวันลา').trigger('click')
    await settle()

    const put = api.calls.find((call) => call.method === 'PUT')
    expect(put.url).toBe(`/api/hr/employees/${EMP_1}/leave-quotas`)
    expect(put.init).toEqual({
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        year: YEAR,
        quotas: [
          { leaveTypeId: TYPE_SICK, days: 12.5 },
          { leaveTypeId: TYPE_PERSONAL, days: null },
        ],
      }),
    })
    expect(wrapper.text()).toContain('บันทึกโควตาวันลาแล้ว')
    expect(wrapper.find(`#quota-${TYPE_SICK}`).element.value).toBe('12.5')
    // The profile save was not touched by the quota save.
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false)
    wrapper.unmount()
  })

  it('reads another year when the year changes', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await openQuota(wrapper)

    await wrapper.find('#quota-year').setValue(String(YEAR + 1))
    await settle()
    const reads = api.calls.filter((call) => call.url.includes('/leave-quotas')).map((call) => call.url)
    expect(reads).toEqual([
      `/api/hr/employees/${EMP_1}/leave-quotas?year=${YEAR}`,
      `/api/hr/employees/${EMP_1}/leave-quotas?year=${YEAR + 1}`,
    ])
    wrapper.unmount()
  })

  it('blocks a value the Worker would refuse, and shows a refused save with its fix', async () => {
    api = installApi({
      '/leave-quotas': ({ method }) =>
        method === 'PUT' ? json({ ok: false, message: 'จำนวนวันไม่ถูกต้อง ต้องอยู่ระหว่าง 0 ถึง 366 วัน' }, 400) : null,
    })
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await openQuota(wrapper)

    await wrapper.find(`#quota-${TYPE_SICK}`).setValue('1.3')
    expect(wrapper.text()).toContain('จำนวนวันต้องอยู่ระหว่าง 0 ถึง 366 วัน และเพิ่มทีละครึ่งวัน')
    expect(button(wrapper, 'บันทึกโควตาวันลา').attributes('disabled')).toBeDefined()

    await wrapper.find(`#quota-${TYPE_SICK}`).setValue('5')
    await button(wrapper, 'บันทึกโควตาวันลา').trigger('click')
    await settle()
    expect(wrapper.text()).toContain('จำนวนวันไม่ถูกต้อง')
    expect(wrapper.text()).toContain('ตรวจสอบค่าที่กรอกแล้วลองบันทึกอีกครั้ง')
    wrapper.unmount()
  })

  it('shows the read error with its fix instead of an empty ledger', async () => {
    api = installApi({ '/leave-quotas': () => json({ ok: false, message: 'โหลดโควตาวันลาไม่สำเร็จ กรุณาลองใหม่' }, 500) })
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await openQuota(wrapper)
    expect(wrapper.find('.quota-error').text()).toContain('โหลดโควตาวันลาไม่สำเร็จ')
    expect(wrapper.find('.quota-error').text()).toContain('ตรวจสอบการเชื่อมต่อแล้วลองโหลดอีกครั้ง')
    expect(wrapper.text()).not.toContain('ยังไม่มีประเภทการลาในระบบ')
    wrapper.unmount()
  })

  it('holds the editor open while a quota save is in flight', async () => {
    let release
    api = installApi({
      '/leave-quotas': ({ method }) =>
        method === 'PUT'
          ? new Promise((resolve) => {
              release = () => resolve(json({ ok: true, year: YEAR, results: QUOTAS }))
            })
          : null,
    })
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await openQuota(wrapper)
    await button(wrapper, 'บันทึกโควตาวันลา').trigger('click')
    await settle()

    expect(wrapper.find('.v-dialog-stub').attributes('data-persistent')).toBe('true')
    expect(wrapper.find('.dialog-close').attributes('disabled')).toBeDefined()
    wrapper.findComponent(VDialogStub).vm.$emit('update:modelValue', false)
    await settle()
    expect(wrapper.find('.v-dialog-stub').exists()).toBe(true)

    release()
    await settle()
    expect(wrapper.find('.v-dialog-stub').attributes('data-persistent')).toBe('false')
    wrapper.unmount()
  })

  it('starts fresh, closed and on this year, for the next employee', async () => {
    const wrapper = await mountManager()
    await search(wrapper)
    await openRow(wrapper, 0)
    await openQuota(wrapper)
    await wrapper.find('#quota-year').setValue(String(YEAR - 1))
    await settle()

    await closeEditor(wrapper)
    await openRow(wrapper, 1)
    expect(wrapper.find('.quota-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('#quota-panel').exists()).toBe(false)

    await openQuota(wrapper)
    const last = api.calls.filter((call) => call.url.includes('/leave-quotas')).at(-1)
    expect(last.url).toBe(`/api/hr/employees/${EMP_2}/leave-quotas?year=${YEAR}`)
    wrapper.unmount()
  })
})

describe('the meeting controller keeps its narrow editor', () => {
  it('has no export, no national ID and no quota', async () => {
    api = installApi({
      '/api/meeting/directory/catalog': () => json(CATALOG),
      '/api/meeting/directory/employees?': () => json({ ok: true, results: ROWS }),
    })
    const wrapper = await mountManager({ full: false, base: '/api/meeting/directory' })
    await search(wrapper)
    await openRow(wrapper, 0)

    expect(wrapper.find('.toolbar').exists()).toBe(false)
    expect(wrapper.find('.who-id').exists()).toBe(false)
    expect(wrapper.find('.quota').exists()).toBe(false)
    expect(document.querySelector('.export-card')).toBeNull()
    expect(api.calls.every((call) => !call.url.startsWith('/api/hr/'))).toBe(true)
    wrapper.unmount()
  })
})

describe('the page and its routes', () => {
  it('describes the merged scope and links to the import page', () => {
    const wrapper = mount(HrEmployeeDataPage, {
      global: {
        stubs: {
          EmployeeDirectoryManager: true,
          RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        },
      },
    })
    expect(wrapper.find('h1').text()).toBe('จัดการข้อมูลพนักงาน')
    const sub = wrapper.find('.sub').text()
    for (const word of ['ค้นหา', 'แก้', 'เลขบัตรประชาชน', 'โควตาวันลา', 'Excel']) expect(sub).toContain(word)
    expect(wrapper.find('a.link').attributes('href')).toBe('/hr/employees/import')
    expect(PAGE_SOURCE).not.toContain('to="/hr/employees"')
    expect(PAGE_SOURCE).toContain('<EmployeeDirectoryManager base="/api/hr/directory" full />')
  })

  it('redirects /hr/employees to the merged page through the real router, keeping the query', async () => {
    await appRouter.push('/hr/employees?q=ab')
    expect(appRouter.currentRoute.value.path).toBe('/hr/employees/manage')
    expect(appRouter.currentRoute.value.fullPath).toBe('/hr/employees/manage?q=ab')
    expect(appRouter.currentRoute.value.redirectedFrom?.path).toBe('/hr/employees')

    const record = appRouter.getRoutes().find((route) => route.path === '/hr/employees')
    expect(record.redirect).toBe('/hr/employees/manage')
    expect(ROUTER_SOURCE).not.toContain('HrEmployeesPage')
  })

  it('no longer resolves /hr/employees/:id to an employee page', async () => {
    expect(appRouter.getRoutes().some((route) => route.path === '/hr/employees/:id')).toBe(false)
    expect(ROUTER_SOURCE).not.toContain('HrEmployeeDetailPage')

    const resolved = appRouter.resolve(`/hr/employees/${EMP_1}`)
    expect(resolved.matched.at(-1).path).toBe('/:pathMatch(.*)*')
    expect(resolved.meta.catchAll).toBe(true)

    // The three real children still win over the catch-all.
    for (const path of ['/hr/employees/manage', '/hr/employees/import', '/hr/employees/password']) {
      expect(appRouter.resolve(path).matched.at(-1).path, path).toBe(path)
    }
  })
})

// --- colour and motion contract for the new controls ------------------------

function parseColor(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(String(value).trim())
  return { r: parseInt(hex[1].slice(0, 2), 16), g: parseInt(hex[1].slice(2, 4), 16), b: parseInt(hex[1].slice(4, 6), 16) }
}
function luminance({ r, g, b }) {
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}
function contrast(a, b) {
  const [light, dark] = [luminance(parseColor(a)), luminance(parseColor(b))].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

describe('the new controls keep the page contract', () => {
  it('passes the maths self-check first', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 2)
    expect(contrast('#475569', '#ffffff')).toBeCloseTo(7.58, 1)
    expect(contrast('#1e1b4b', '#ffffff')).toBeCloseTo(15.99, 1)
    expect(contrast('#ffffff', '#4f46e5')).toBeCloseTo(6.29, 1)
  })

  it('holds every new ink at 4.5:1 on the fill it sits on', () => {
    const pairs = [
      ['export / reveal ink #4338ca on white', '#4338ca', '#ffffff'],
      ['quota heading #1e1b4b on wash', '#1e1b4b', '#eef2ff'],
      ['quota chevron #4338ca on wash', '#4338ca', '#eef2ff'],
      ['quota names #1e1b4b on white', '#1e1b4b', '#ffffff'],
      ['muted notes #475569 on white', '#475569', '#ffffff'],
      ['muted notes #475569 on wash', '#475569', '#eef2ff'],
      ['save quota #4338ca on white', '#4338ca', '#ffffff'],
      ['error #a01b1b on white', '#a01b1b', '#ffffff'],
      ['saved #1c6b3f on white', '#1c6b3f', '#ffffff'],
    ]
    for (const [name, ink, fill] of pairs) expect(contrast(ink, fill), name).toBeGreaterThanOrEqual(4.5)
    expect(CSS).not.toMatch(/color:\s*#8b5cf6/i)
  })

  it('keeps every new control at 44px with the shared focus ring', () => {
    for (const selector of ['.quota-toggle {', '.quota-year {', '.quota-input {', '.quota-row {']) {
      const start = CSS.indexOf(`\n${selector}`)
      expect(start, selector).toBeGreaterThan(-1)
      expect(CSS.slice(start, CSS.indexOf('}', start)), selector).toContain('min-height: 44px')
    }
    const focus = CSS.slice(CSS.indexOf('.btn:focus-visible,'))
    for (const selector of ['.quota-toggle:focus-visible', '.quota-year:focus-visible', '.quota-input:focus-visible']) {
      expect(focus.slice(0, focus.indexOf('{'))).toContain(selector)
    }
  })

  it('moves only transform and paint, hover only for a fine pointer, nothing under reduced motion', () => {
    const allowed = ['transform', 'opacity', 'background-color', 'border-color', 'color', 'box-shadow', 'outline-color']
    for (const value of [...CSS.matchAll(/transition:\s*([^;]+);/g)].map((match) => match[1])) {
      for (const entry of value.split(',')) {
        const property = entry.trim().split(/\s+/)[0]
        if (property !== 'none') expect(allowed, property).toContain(property)
      }
    }
    expect(CSS.indexOf(':hover')).toBeGreaterThan(CSS.indexOf('@media (hover: hover) and (pointer: fine)'))
    const reduced = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toContain('.quota-chevron')
    expect(reduced).toContain('transition: none')
  })
})
