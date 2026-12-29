// The one source of truth for the menus. Labels, routes and icon names are
// copied verbatim from the menus they replace; the approvals entry is not in the
// base lists because it depends on the signed-in employee
// (src/lib/leave-nav-items.js).

import { approvalHistoryMenuItem, approvalsMenuItem } from './leave-nav-items.js'

export const NAV_SECTION_LABELS = Object.freeze({
  mine: 'งานของฉัน',
  approver: 'งานหัวหน้า',
  meeting: 'งานประชุม',
  hr: 'งาน HR',
  admin: 'ผู้ดูแลระบบ',
})

export function leaveNavItems() {
  return [
    { label: 'ใบลาของฉัน', to: '/leave', icon: 'event_note' },
    { label: 'ยื่นใบลา', to: '/leave/new', icon: 'edit_calendar' },
    { label: 'ปฏิทินการลา', to: '/leave/calendar', icon: 'calendar_month' },
    { label: 'กฎระเบียบและวินัยการลางาน', to: '/leave/rules', icon: 'info' },
    { label: 'ข้อมูลส่วนตัว', to: '/profile', icon: 'person' },
  ]
}

export function hrNavItems() {
  return [
    { label: 'หน้าหลัก', to: '/hr', icon: 'home' },
    { label: 'นำเข้าพนักงาน', to: '/hr/employees/import', icon: 'upload_file' },
    { label: 'จัดการข้อมูลพนักงาน', to: '/hr/employees/manage', icon: 'edit' },
    { label: 'จัดการรหัสผ่านพนักงาน', to: '/hr/employees/password', icon: 'password' },
    { label: 'ใบลาทั้งหมด', to: '/hr/leave', icon: 'event_note' },
    { label: 'คีย์ใบลาย้อนหลัง', to: '/hr/leave/backdated', icon: 'edit_calendar' },
    { label: 'วันหยุด', to: '/hr/leave/holidays', icon: 'event_busy' },
    { label: 'ใบรับรองแพทย์', to: '/hr/leave/certificates', icon: 'medical_information' },
    { label: 'ผู้อนุมัติ', to: '/hr/leave/approvers', icon: 'how_to_reg' },
    { label: 'ตั้งค่าใบลา', to: '/hr/leave/settings', icon: 'settings' },
  ]
}

export function meetingNavItems() {
  return [
    { label: 'หน้าหลัก', to: '/meeting/controller', icon: 'dashboard' },
    { label: 'QR และรอบประชุม', to: '/meeting/controller/qr', icon: 'qr_code_2' },
    { label: 'รายชื่อประชุม', to: '/meeting/controller/roster', icon: 'groups' },
    { label: 'จัดการข้อมูลพนักงาน', to: '/meeting/controller/employees', icon: 'manage_accounts' },
    { label: 'ผู้เข้าร่วม', to: '/meeting/controller/registrants', icon: 'badge' },
    { label: 'ข้อมูลย้อนหลัง', to: '/meeting/controller/backfill', icon: 'history' },
    { label: 'นำเข้าข้อมูลย้อนหลัง', to: '/meeting/controller/backfill/import', icon: 'upload_file' },
    { label: 'แดชบอร์ด', to: '/meeting/controller/dashboard', icon: 'insights' },
  ]
}

export function adminNavItems() {
  return [
    { label: 'ภาพรวมผู้ดูแล', to: '/admin', icon: 'space_dashboard' },
    { label: 'สิทธิ์ผู้ใช้', to: '/admin/permissions', icon: 'manage_accounts' },
    { label: 'ประวัติการใช้งาน', to: '/admin/audit', icon: 'history' },
    { label: 'สถานะการส่งแจ้งเตือน', to: '/admin/health', icon: 'sync' },
    { label: 'สถานะ Supabase', to: '/admin/supabase', icon: 'insights' },
    { label: 'เซสชันผู้ใช้', to: '/admin/sessions', icon: 'security' },
    { label: 'ตั้งค่าระบบ', to: '/admin/settings', icon: 'settings' },
    { label: 'เปลี่ยน PIN', to: '/change-pin', icon: 'password' },
    // Not built yet: labels only, never a target.
    { label: 'จัดการผู้ใช้', icon: 'manage_accounts', disabled: true },
  ]
}

// The four primary items the strip and the phone bar show for each role. The paths are
// an explicit choice; the labels, icons and order come from the same sections
// the desktop menu renders, so the two presentations can never drift apart.
export const DOCK_PRIMARY_PATHS = Object.freeze({
  employee: ['/leave', '/leave/new', '/leave/calendar', '/profile'],
  // /hr/employees only redirects now, so the tab points at the page it lands on.
  hr: ['/hr', '/hr/employees/manage', '/hr/leave', '/hr/leave/holidays'],
  meeting_controller: [
    '/meeting/controller',
    '/meeting/controller/qr',
    '/meeting/controller/roster',
    '/meeting/controller/dashboard',
  ],
  system_admin: ['/admin', '/admin/permissions', '/admin/audit', '/admin/settings'],
})

/** The primary tab items for a role, copied from that role's own sections. */
export function dockPrimaryItems(role, sections = []) {
  const paths = DOCK_PRIMARY_PATHS[role] ?? DOCK_PRIMARY_PATHS.employee
  const items = sections.flatMap((section) => section.items)
  return paths.map((path) => items.find((item) => item.to === path)).filter(Boolean)
}

/**
 * The menu as ordered, labelled sections, the same in every shell: my work
 * first (the same five items for every active employee, so nothing moves when a
 * role signs in), then that shell's own work, then the approvals queue.
 * A section with no item is omitted, so a role never sees an empty heading.
 */
/** The calendar is only offered to approvers, HR and meeting controllers. */
export function canSeeLeaveCalendar({ role, isApprover = false } = {}) {
  if (role === 'hr' || role === 'meeting_controller') return true
  return role === 'employee' && isApprover === true
}

export function navSections({ role, isApprover = false, pendingCount = 0 } = {}) {
  const mine = leaveNavItems().filter(
    (item) => item.to !== '/leave/calendar' || canSeeLeaveCalendar({ role, isApprover }),
  )
  // Only the employee role gets this read-only contact page; other shells keep
  // exactly the menu they had.
  if (role === 'employee') {
    const profileIndex = mine.findIndex((item) => item.to === '/profile')
    mine.splice(profileIndex === -1 ? mine.length : profileIndex, 0, {
      label: 'ผู้อนุมัติของฉัน',
      to: '/leave/my-approvers',
      icon: 'support_agent',
    })
  }
  const sections = [
    { id: 'mine', label: NAV_SECTION_LABELS.mine, items: mine },
  ]

  if (role === 'meeting_controller') {
    sections.push({ id: 'meeting', label: NAV_SECTION_LABELS.meeting, items: meetingNavItems() })
  }
  if (role === 'hr') {
    sections.push({ id: 'hr', label: NAV_SECTION_LABELS.hr, items: hrNavItems() })
  }
  if (role === 'system_admin') {
    sections.push({ id: 'admin', label: NAV_SECTION_LABELS.admin, items: adminNavItems() })
  }

  // The approver section holds the queue and its decision log. HR sees the log
  // even when it is not an approver itself; the queue still follows the flag.
  const approverItems = []
  const approval = approvalsMenuItem({ isApprover, pendingCount })
  if (approval) approverItems.push(approval)
  const history = approvalHistoryMenuItem({ isApprover, role })
  if (history) approverItems.push(history)

  if (approverItems.length > 0) {
    sections.push({ id: 'approver', label: NAV_SECTION_LABELS.approver, items: approverItems })
  }

  return sections.filter((section) => section.items.length > 0)
}
