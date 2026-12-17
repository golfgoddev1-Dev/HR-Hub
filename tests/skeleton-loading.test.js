// Skeleton loading: pages share one small global component and one set of
// static bars in the global stylesheet. Bars are decorative, announced once to
// screen readers, and never animate. The component lives in the entry chunk so
// a route never needs a new chunk or request for its loading skeleton.
import { describe, expect, it } from 'vitest'

import { readSource } from './helpers/read-source.js'

const PAGE_LOADING = readSource('src/components/PageLoading.vue')
const SKELETON_LIST = readSource('src/components/SkeletonList.vue')
const MAIN = readSource('src/main.js')
const STYLES = readSource('src/styles.css')

const pages = [
  { path: 'src/pages/LeaveHomePage.vue', rows: [4] },
  { path: 'src/pages/LeaveApprovalsPage.vue', rows: [4] },
  { path: 'src/pages/HrLeaveRequestsPage.vue', rows: [5, 3] },
  { path: 'src/pages/HrEmployeesPage.vue', rows: [4], label: 'กำลังค้นหา…' },
  { path: 'src/pages/AdminAuditPage.vue', rows: [4], label: 'กำลังโหลดประวัติ…' },
  { path: 'src/pages/RegistrantsPage.vue', rows: [5] },
]

describe('PageLoading uses a page-shaped skeleton', () => {
  it('keeps the status role and loading text for assistive tech', () => {
    expect(PAGE_LOADING).toContain('role="status"')
    expect(PAGE_LOADING).toContain('aria-live="polite"')
    expect(PAGE_LOADING).toContain('class="skeleton-status"')
    expect(PAGE_LOADING).toContain('กำลังโหลด')
  })

  it('renders a light header and list skeleton without blur or animation', () => {
    expect(PAGE_LOADING).toContain('page-loading__head')
    expect(PAGE_LOADING).toContain('page-loading__row')
    expect(PAGE_LOADING).toContain('var(--glass-tint-strong)')
    expect(PAGE_LOADING).not.toContain('backdrop-filter')
    expect(PAGE_LOADING).not.toContain('box-shadow')
    expect(PAGE_LOADING).not.toContain('animation:')
  })
})

describe('shared skeleton component', () => {
  it('renders the shared static markup once', () => {
    expect(SKELETON_LIST).toContain('class="skeleton-list"')
    expect(SKELETON_LIST).toContain('class="skeleton-status" role="status" aria-live="polite"')
    expect(SKELETON_LIST).toContain('v-for="n in rows"')
    expect(SKELETON_LIST).toContain('class="skeleton-row" aria-hidden="true"')
    expect(SKELETON_LIST).toContain('v-for="bar in 3"')
    expect(SKELETON_LIST).toContain('class="skeleton-bar"')
    expect(SKELETON_LIST).toContain("default: 'กำลังโหลด…'")
    expect(SKELETON_LIST).not.toContain('<style')
  })

  it('is registered once in the entry so pages need no new chunk or request', () => {
    expect(MAIN).toContain("import SkeletonList from './components/SkeletonList.vue'")
    expect(MAIN).toContain("app.component('SkeletonList', SkeletonList)")
    expect(MAIN).not.toContain("import('./components/SkeletonList.vue')")
  })
})

describe('shared skeleton styles', () => {
  it('defines the static bars and hidden status line once', () => {
    expect(STYLES).toContain('.skeleton-status {')
    expect(STYLES).toContain('.skeleton-list {')
    expect(STYLES).toContain('.skeleton-row {')
    expect(STYLES).toContain('clip-path: inset(50%)')
    expect(STYLES).toContain('background: rgba(30, 27, 75, 0.12)')
    expect(STYLES).toContain('var(--line, rgba(30, 27, 75, 0.12))')
    expect(STYLES).not.toContain('skeleton-bar::after')
    expect(STYLES).not.toContain('shimmerSweep')
  })
})

describe('main pages and lists use the shared inline skeleton while loading', () => {
  for (const page of pages) {
    it(page.path, () => {
      const source = readSource(page.path)
      // Global component: the page template stays one line and imports nothing.
      expect(source).not.toContain('import SkeletonList')
      expect(source).not.toContain('<AppLoader')
      expect(source).toContain('<SkeletonList')
      for (const rows of page.rows) {
        expect(source).toContain(`:rows="${rows}"`)
      }
      if (page.label) expect(source).toContain(`label="${page.label}"`)
      // No duplicated skeleton markup or per-page styles.
      expect(source).not.toContain('class="skeleton-list"')
      expect(source).not.toContain('class="skeleton-row"')
      expect(source).not.toContain('v-for="bar in 3"')
      expect(source).not.toContain('class="skeleton-bar"')
      expect(source).not.toContain('.skeleton-status {')
      expect(source).not.toContain('.skeleton-row {')
      expect(source).not.toContain('.skeleton-bar {')
      expect(source).not.toContain('skeleton-rows')
      expect(source).not.toContain('skeleton-bar::after')
      expect(source).not.toContain('shimmerSweep')
    })
  }

  it('preserves the row counts that reserve the list height', () => {
    expect(pages.map((page) => page.rows.join('+'))).toEqual(['4', '4', '5+3', '4', '4', '5'])
  })

  it('uses the shared skeleton styles in the leave balance panel', () => {
    const source = readSource('src/components/LeaveBalancePanel.vue')
    expect(source).not.toContain('import AppLoader')
    expect(source).not.toContain('<AppLoader')
    expect(source).toContain('class="quota-skeleton"')
    expect(source).toContain('class="quota-card quota-skeleton-card"')
    expect(source).toContain('class="skeleton-status"')
    expect(source).toContain('class="skeleton-bar')
    expect(source).toContain('role="status" aria-live="polite"')
    expect(source).toContain('aria-hidden="true"')
    expect(source).not.toContain('.quota-skeleton-card {')
    expect(source).not.toContain('.quota-skeleton-status')
    expect(source).not.toContain('.quota-skeleton-bar')
    expect(source).not.toContain('animation:')
  })

  it('reserves the leave home showcase while its requests load', () => {
    const source = readSource('src/pages/LeaveHomePage.vue')
    expect(source).toContain('class="showcase showcase-loading"')
    expect(source).toContain('class="stack-skeleton"')
  })
})
