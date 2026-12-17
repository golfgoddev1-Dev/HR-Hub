// Skeleton loading: each page owns its static placeholder markup so the route
// does not fetch an extra shared chunk before first paint. The bars are
// decorative, announced once to screen readers, and never animate.
import { describe, expect, it } from 'vitest'

import { readSource } from './helpers/read-source.js'

const PAGE_LOADING = readSource('src/components/PageLoading.vue')

const pages = [
  'src/pages/LeaveHomePage.vue',
  'src/pages/LeaveApprovalsPage.vue',
  'src/pages/HrLeaveRequestsPage.vue',
  'src/pages/HrEmployeesPage.vue',
  'src/pages/AdminAuditPage.vue',
  'src/pages/RegistrantsPage.vue',
]

describe('PageLoading uses a page-shaped skeleton', () => {
  it('keeps the status role and loading text for assistive tech', () => {
    expect(PAGE_LOADING).toContain('role="status"')
    expect(PAGE_LOADING).toContain('aria-live="polite"')
    expect(PAGE_LOADING).toContain('aria-label="กำลังโหลดหน้า"')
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

describe('main pages and lists use an inline static skeleton while loading', () => {
  for (const path of pages) {
    it(path, () => {
      const source = readSource(path)
      // Inline markup: no separate SkeletonList chunk on the route path.
      expect(source).not.toContain("import SkeletonList")
      expect(source).not.toContain('<SkeletonList')
      expect(source).toContain('class="skeleton-list"')
      expect(source).toContain('class="skeleton-status" role="status" aria-live="polite"')
      expect(source).toContain('class="skeleton-rows" aria-hidden="true"')
      expect(source).not.toContain('<AppLoader')
      // Decorative bars use the page divider token and no new text ink.
      expect(source).toContain('clip-path: inset(50%)')
      expect(source).toContain('background: rgba(30, 27, 75, 0.12)')
      expect(source).toContain('var(--line, rgba(30, 27, 75, 0.12))')
      // No shimmer layer or loop competes with LCP.
      expect(source).not.toContain('skeleton-bar::after')
      expect(source).not.toContain('shimmerSweep')
    })
  }

  it('uses an inline skeleton in the leave balance panel instead of AppLoader', () => {
    const source = readSource('src/components/LeaveBalancePanel.vue')
    expect(source).not.toContain("import AppLoader")
    expect(source).not.toContain('<AppLoader')
    expect(source).toContain('class="quota-skeleton"')
    expect(source).toContain('class="quota-skeleton-card"')
    expect(source).toContain('role="status" aria-live="polite"')
    expect(source).toContain('aria-hidden="true"')
    expect(source).not.toContain('animation:')
  })

  it('reserves the leave home showcase while its requests load', () => {
    const source = readSource('src/pages/LeaveHomePage.vue')
    expect(source).toContain('class="showcase showcase-loading"')
    expect(source).toContain('class="stack-skeleton"')
  })
})
