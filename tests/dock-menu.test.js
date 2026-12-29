// @vitest-environment happy-dom
// The menu panel as each role sees it. The names, their order and their targets
// are the owner's own wording: a restyle must never change them, so they are
// written out here in full.
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import AppDock from '../src/components/AppDock.vue'
import { navSections } from '../src/lib/nav-config.js'

vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/leave' }) }))

const SIGNED_IN = {
  employee: { role: 'employee' },
  approver: { role: 'employee', isApprover: true, pendingCount: 3 },
  hr: { role: 'hr', isApprover: true, pendingCount: 3 },
  controller: { role: 'meeting_controller' },
  admin: { role: 'system_admin' },
}

const NAMES = {
  employee: [
    ['งานของฉัน', [
      ['ใบลาของฉัน', '/leave'],
      ['ยื่นใบลา', '/leave/new'],
      ['กฎระเบียบและวินัยการลางาน', '/leave/rules'],
      ['ผู้อนุมัติของฉัน', '/leave/my-approvers'],
      ['ข้อมูลส่วนตัว', '/profile'],
    ]],
  ],
  approver: [
    ['งานของฉัน', [
      ['ใบลาของฉัน', '/leave'],
      ['ยื่นใบลา', '/leave/new'],
      ['ปฏิทินการลา', '/leave/calendar'],
      ['กฎระเบียบและวินัยการลางาน', '/leave/rules'],
      ['ผู้อนุมัติของฉัน', '/leave/my-approvers'],
      ['ข้อมูลส่วนตัว', '/profile'],
    ]],
    ['งานหัวหน้า', [
      ['อนุมัติใบลา', '/leave/approvals'],
      ['ประวัติการอนุมัติ', '/leave/approvals/history'],
    ]],
  ],
  hr: [
    ['งานของฉัน', [
      ['ใบลาของฉัน', '/leave'],
      ['ยื่นใบลา', '/leave/new'],
      ['ปฏิทินการลา', '/leave/calendar'],
      ['กฎระเบียบและวินัยการลางาน', '/leave/rules'],
      ['ข้อมูลส่วนตัว', '/profile'],
    ]],
    ['งาน HR', [
      ['หน้าหลัก', '/hr'],
      ['นำเข้าพนักงาน', '/hr/employees/import'],
      ['จัดการข้อมูลพนักงาน', '/hr/employees/manage'],
      ['จัดการรหัสผ่านพนักงาน', '/hr/employees/password'],
      ['ใบลาทั้งหมด', '/hr/leave'],
      ['คีย์ใบลาย้อนหลัง', '/hr/leave/backdated'],
      ['วันหยุด', '/hr/leave/holidays'],
      ['ใบรับรองแพทย์', '/hr/leave/certificates'],
      ['ผู้อนุมัติ', '/hr/leave/approvers'],
      ['ตั้งค่าใบลา', '/hr/leave/settings'],
    ]],
    ['งานหัวหน้า', [
      ['อนุมัติใบลา', '/leave/approvals'],
      ['ประวัติการอนุมัติ', '/leave/approvals/history'],
    ]],
  ],
  controller: [
    ['งานของฉัน', [
      ['ใบลาของฉัน', '/leave'],
      ['ยื่นใบลา', '/leave/new'],
      ['ปฏิทินการลา', '/leave/calendar'],
      ['กฎระเบียบและวินัยการลางาน', '/leave/rules'],
      ['ข้อมูลส่วนตัว', '/profile'],
    ]],
    ['งานประชุม', [
      ['หน้าหลัก', '/meeting/controller'],
      ['QR และรอบประชุม', '/meeting/controller/qr'],
      ['รายชื่อประชุม', '/meeting/controller/roster'],
      ['จัดการข้อมูลพนักงาน', '/meeting/controller/employees'],
      ['ผู้เข้าร่วม', '/meeting/controller/registrants'],
      ['ข้อมูลย้อนหลัง', '/meeting/controller/backfill'],
      ['นำเข้าข้อมูลย้อนหลัง', '/meeting/controller/backfill/import'],
      ['แดชบอร์ด', '/meeting/controller/dashboard'],
    ]],
  ],
  admin: [
    ['งานของฉัน', [
      ['ใบลาของฉัน', '/leave'],
      ['ยื่นใบลา', '/leave/new'],
      ['กฎระเบียบและวินัยการลางาน', '/leave/rules'],
      ['ข้อมูลส่วนตัว', '/profile'],
    ]],
    ['ผู้ดูแลระบบ', [
      ['ภาพรวมผู้ดูแล', '/admin'],
      ['สิทธิ์ผู้ใช้', '/admin/permissions'],
      ['ประวัติการใช้งาน', '/admin/audit'],
      ['สถานะการส่งแจ้งเตือน', '/admin/health'],
      ['สถานะ Supabase', '/admin/supabase'],
      ['เซสชันผู้ใช้', '/admin/sessions'],
      ['ตั้งค่าระบบ', '/admin/settings'],
      ['เปลี่ยน PIN', '/change-pin'],
      ['จัดการผู้ใช้', null],
    ]],
  ],
}

function mountDock(name) {
  const session = SIGNED_IN[name]
  return mount(AppDock, {
    attachTo: document.body,
    props: { brandIcon: 'groups', brandTitle: 'ระบบ', role: session.role, sections: navSections(session) },
    global: {
      stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' }, transition: false },
    },
  })
}

let dock
afterEach(() => dock?.unmount())

describe('the menu panel', () => {
  it.each(Object.keys(NAMES))('lists the exact names, order and targets for %s', async (name) => {
    dock = mountDock(name)
    await dock.find('.dock-open').trigger('click')
    const shown = dock.findAll('.dock-sheet-section').map((section) => [
      section.find('h2').text(),
      section
        .findAll('.dock-sheet-link')
        .map((link) => [link.find('.dock-sheet-text').text(), link.attributes('href') ?? null]),
    ])
    expect(shown).toEqual(NAMES[name])
  })

  it('shows waiting approvals on both menu buttons while they are out of sight', () => {
    dock = mountDock('approver')
    expect(dock.find('.dock-open .dock-badge').text()).toBe('3')
    expect(dock.find('.dock-tab-menu .dock-badge').text()).toBe('3')
    dock.unmount()
    dock = mountDock('employee')
    expect(dock.find('.dock-badge').exists()).toBe(false)
  })

  it.each([
    ['the backdrop', '.dock-sheet-backdrop'],
    ['an item', '.dock-sheet-link'],
    ['the close button', '.dock-sheet-close'],
  ])('closes on %s, unlocks the page and returns focus to the phone menu tab', async (_name, target) => {
    dock = mountDock('employee')
    const tab = dock.find('.dock-tab-menu')
    await tab.trigger('click')
    expect(document.body.style.overflow).toBe('hidden')
    await dock.find(target).trigger('click')
    await nextTick()
    await nextTick()
    expect(dock.find('.dock-sheet').exists()).toBe(false)
    expect(document.body.style.overflow).not.toBe('hidden')
    expect(document.activeElement).toBe(tab.element)
  })

  it('keeps Tab inside, closes on Escape and returns focus to the button used', async () => {
    dock = mountDock('employee')
    const open = dock.find('.dock-open')
    await open.trigger('click')
    await nextTick()
    const close = dock.find('.dock-sheet-close').element
    const last = dock.find('.dock-sheet-logout').element
    expect(document.activeElement).toBe(close)

    const press = (key, shiftKey = false) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, cancelable: true }))
    press('Tab', true)
    expect(document.activeElement).toBe(last)
    press('Tab')
    expect(document.activeElement).toBe(close)

    press('Escape')
    await nextTick()
    await nextTick()
    expect(dock.find('.dock-sheet').exists()).toBe(false)
    expect(document.activeElement).toBe(open.element)
  })
})
